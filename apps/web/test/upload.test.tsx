import type { Audience, UploadPreview, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { apiCalls, apiErrorResponse, json, renderApp, session } from "./helpers";
import {
  COMMITTED,
  firstUploadPreview,
  MEDIENBRUCH,
  REF_ERROR,
  type ReviewApiOptions,
  reviewRoutes,
  uploadPreview,
} from "./review-fixtures";

const EXPERT = session({ role: "expert" });

/** The mode the test user (`session()`'s u-dirk) picked last, as the mode switcher stores it. */
function pickAudience(audience: Audience): void {
  localStorage.setItem("c4v.audience.u-dirk", audience);
}

function c4v(name: string, content = "department vertrieb {}\n"): File {
  return new File([content], name, { type: "text/plain" });
}

async function openExpertList(
  options: ReviewApiOptions = {},
  role: UserRole = "expert",
  audience?: Audience,
) {
  if (audience !== undefined) pickAudience(audience);
  const app = await renderApp({
    url: "/r/main/diagnostics",
    session: session({ role }),
    routes: reviewRoutes(options),
  });
  await screen.findByRole("table");
  return app;
}

async function openDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Hochladen" }));
  return screen.getByRole("dialog", { name: "Dateien hochladen" });
}

function fileInput(dialog: HTMLElement): HTMLInputElement {
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  return input;
}

function stageCalls(fetchMock: Parameters<typeof apiCalls>[0]) {
  return fetchMock.mock.calls
    .filter(([url, init]) => init?.method === "POST" && String(url).endsWith("/uploads"))
    .map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body)) as unknown }));
}

function countCalls(fetchMock: Parameters<typeof apiCalls>[0], call: string): number {
  return apiCalls(fetchMock).filter((item) => item === call).length;
}

describe("who gets the upload", () => {
  test.each<UserRole | null>(["viewer", null])(
    "hidden for %s: no button, no palette action",
    async (role) => {
      const { user, fetchMock } = await renderApp({
        url: "/r/main/diagnostics",
        session: session({ role }),
        routes: reviewRoutes(),
      });
      await screen.findByRole("heading", { level: 1 });

      expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
      await user.keyboard("{Control>}k{/Control}");
      if (role === null) {
        expect(screen.getByRole("heading", { level: 1, name: "Kein Zugriff" })).toBeTruthy();
        expect(screen.queryByRole("navigation")).toBeNull();
        expect(screen.queryByRole("dialog", { name: "Befehlspalette" })).toBeNull();
        expect(screen.queryByText("Aktionen")).toBeNull();
        expect(screen.queryByRole("option", { name: /Dateien hochladen/ })).toBeNull();
        expect(screen.getByRole("link", { name: "Meine Interviews" })).toBeTruthy();
        expect(apiCalls(fetchMock).some((call) => call.includes("/api/v1/refs"))).toBe(false);
        return;
      }
      const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
      expect(within(palette).queryByText("Aktionen")).toBeNull();
      expect(within(palette).queryByRole("option", { name: /Dateien hochladen/ })).toBeNull();
    },
  );

  test("hidden on refs that take no uploads (snapshots, commit ids)", async () => {
    await renderApp({
      url: "/r/snapshot%2Fist-2026-q4/diagnostics",
      session: EXPERT,
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
  });

  test.each<[UserRole, Audience | undefined]>([
    ["keyuser", undefined],
    ["expert", undefined],
    ["admin", "expert"],
  ])("offered to %s on main and scenarios, in Key-User or Expert mode", async (role, audience) => {
    if (audience !== undefined) pickAudience(audience);
    const { user } = await renderApp({
      url: "/r/scenario%2Ferp-2027/diagnostics",
      session: session({ role }),
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");

    const button = screen.getByRole("button", { name: "Hochladen" });
    button.focus();
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    await user.click(within(palette).getByRole("option", { name: /Dateien hochladen/ }));
    const dialog = await screen.findByRole("dialog", { name: "Dateien hochladen" });
    expect(within(dialog).getByText(/gegen scenario\/erp-2027 geprüft/)).toBeTruthy();
    // Closed, the focus is back where it was before the palette opened.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  // Upload is an edit entry, so Management mode hides it like the others, whatever the role
  // (it is an admin's default mode). The mode is a preset; the server still authorizes by role.
  test.each<[UserRole, Audience | undefined]>([
    ["admin", undefined],
    ["expert", "management"],
    ["keyuser", "management"],
  ])("hidden for %s in Management mode: no button, no palette action", async (role, audience) => {
    if (audience !== undefined) pickAudience(audience);
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role }),
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");
    expect(screen.getByRole("button", { name: "Management", pressed: true })).toBeTruthy();

    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
    await user.keyboard("{Control>}k{/Control}");
    const palette = screen.getByRole("dialog", { name: "Befehlspalette" });
    expect(within(palette).queryByText("Aktionen")).toBeNull();
    expect(within(palette).queryByRole("option", { name: /Dateien hochladen/ })).toBeNull();
  });

  test("switching between Management and Key-User mode hides and shows the upload", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "admin" }),
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Key-User" }));
    await openDialog(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Management" }));
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
  });
});

describe("upload dialog", () => {
  test("single files go into the chosen folder; errors block the import", async () => {
    const { user, fetchMock } = await openExpertList({
      stage: () =>
        json(201, uploadPreview({ diagnostics: [REF_ERROR, MEDIENBRUCH], canCommit: false })),
    });
    const dialog = await openDialog(user);
    expect(within(dialog).getByRole("button", { name: "Prüfen" }).hasAttribute("disabled")).toBe(
      true,
    );

    await user.upload(fileInput(dialog), [
      c4v("vertrieb.c4v"),
      c4v("order-to-cash.bpmn", "<definitions/>"),
    ]);
    // At the workspace root the files are outside the layout: the dialog says so.
    expect(within(dialog).getAllByText("außerhalb des Workspace, wird ignoriert")).toHaveLength(2);
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb/");
    expect(within(dialog).queryByText("außerhalb des Workspace, wird ignoriert")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    await within(dialog).findByText("Änderungen am Modell");
    expect(stageCalls(fetchMock)).toEqual([
      {
        url: "/api/v1/refs/main/uploads",
        body: {
          kind: "files",
          files: [
            { path: "departments/vertrieb/vertrieb.c4v", content: "department vertrieb {}\n" },
            { path: "departments/vertrieb/order-to-cash.bpmn", content: "<definitions/>" },
          ],
        },
      },
    ]);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "1 neuer Fehler verhindert die Übernahme. Korrigieren Sie die Dateien und prüfen Sie erneut.",
    );
    const rows = within(within(dialog).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.getAttribute("data-code"))).toEqual(["C4V-REF-001", "C4V-PR-003"]);
    expect(within(dialog).getByText(/Meinten Sie „erp.vertrieb“\?/)).toBeTruthy();
    // Preview targets are not committed yet: no links into the model.
    expect(within(within(dialog).getByRole("table")).queryAllByRole("link")).toEqual([]);
    // Expert mode: the findings delta with code and source (its header is for screen readers).
    expect(
      within(within(dialog).getByRole("table"))
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Schwere", "Meldung", "Quelle", "Code", "Status"]);
    expect(rows[0]?.querySelectorAll("td")[2]?.textContent).toBe(
      "departments/vertrieb/vertrieb.c4v:11",
    );
    expect(within(dialog).getByText("1 Fehler").getAttribute("data-tone")).toBe("error");
    // The name of a finding opens its explanation below the row; Esc closes that and leaves the dialog, also after
    // a click on its text.
    await user.click(
      within(dialog).getByRole("button", { name: /^Medienbruch: Daten von Hand übergeben/ }),
    );
    await user.click(within(dialog).getByText("So beheben Sie es"));
    await user.keyboard("{Escape}");
    expect(within(dialog).queryByText("So beheben Sie es")).toBeNull();
    expect(document.contains(dialog)).toBe(true);
    const commit = within(dialog).getByRole("button", { name: "Übernehmen" });
    expect(commit.hasAttribute("disabled")).toBe(true);
    expect(apiCalls(fetchMock).some((call) => call.endsWith("/commit"))).toBe(false);
  });

  test("a clean preview shows the diff, and confirming commits and refreshes the ref", async () => {
    const commits: { uploadId: string; body: unknown }[] = [];
    // An admin in Key-User mode: element names instead of DSL paths.
    const { user, fetchMock } = await openExpertList(
      {
        commit: (uploadId, body) => {
          commits.push({ uploadId, body });
          return json(200, COMMITTED);
        },
      },
      "admin",
      "keyuser",
    );
    const dialog = await openDialog(user);
    const zip = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00])], "workspace.zip", {
      type: "application/zip",
    });

    await user.upload(fileInput(dialog), zip);
    expect(within(dialog).getByText("Zip-Archiv: Die Pfade kommen aus dem Archiv.")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Ordner im Workspace")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    await within(dialog).findByText("Änderungen am Modell");
    expect(stageCalls(fetchMock)[0]?.body).toEqual({ kind: "zip", data: "UEsDBP8A" });
    expect(within(dialog).getByText("Geprüft gegen main, Stand 0123456")).toBeTruthy();
    // File changes and the element diff (names for Key-User, also for new elements).
    const files = within(dialog).getByRole("region", { name: "Dateien" });
    expect(
      within(files)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "departments/vertrieb/order-to-cash.bpmnunverändert",
      "departments/vertrieb/vertrieb.c4vgeändert",
    ]);
    const changes = within(dialog).getByRole("region", { name: "Änderungen am Modell" });
    expect(changes.querySelector('[data-changes="added"]')?.textContent).toBe("Neu · 1Messeleads");
    expect(changes.querySelector('[data-changes="changed"]')?.textContent).toBe(
      "Geändert · 1Order-to-Cash",
    );
    expect(changes.querySelector('[data-changes="removed"]')).toBeNull();
    expect(within(dialog).queryByRole("alert")).toBeNull();

    const diagnosticsBefore = countCalls(fetchMock, "GET /api/v1/refs/main/diagnostics");
    // The compiled model the views share (`compiledQuery`) is keyed under the ref as well.
    const modelBefore = countCalls(fetchMock, "GET /api/v1/refs/main/model");
    const refsBefore = countCalls(fetchMock, "GET /api/v1/refs");
    const message = within(dialog).getByLabelText<HTMLInputElement>(
      "Beschreibung der Änderung (optional)",
    );
    // The commit route's limit, `CommitMessage`.
    expect(message.maxLength).toBe(4000);
    await user.type(message, "Messeleads ergänzt");
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));

    expect((await within(dialog).findByRole("status")).textContent).toBe(
      "Übernommenmain steht jetzt auf 89abcde.",
    );
    expect(commits).toEqual([{ uploadId: "upload-0001", body: { message: "Messeleads ergänzt" } }]);
    await waitFor(() => {
      expect(countCalls(fetchMock, "GET /api/v1/refs/main/diagnostics")).toBe(
        diagnosticsBefore + 1,
      );
      expect(countCalls(fetchMock, "GET /api/v1/refs/main/model")).toBe(modelBefore + 1);
      expect(countCalls(fetchMock, "GET /api/v1/refs")).toBe(refsBefore + 1);
    });

    await user.click(within(dialog).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  // The uploader picked these files, so the preview names their paths in every mode that
  // offers the upload, also in Key-User mode, where the content rules hide file paths otherwise
  // (docs/design/README.md, "Content rules"). Management mode offers no upload.
  test.each<[string, UserRole, string | undefined]>([
    ["Key-User", "admin", "Key-User"],
    ["Expert", "expert", undefined],
  ])(
    "%s mode: the preview lists the uploaded and the ignored file paths",
    async (mode, role, pick) => {
      const { user } = await openExpertList(
        { stage: () => json(201, uploadPreview({ ignored: ["README.md", "notes/todo.txt"] })) },
        role,
      );
      if (pick !== undefined) await user.click(screen.getByRole("button", { name: pick }));
      expect(screen.getByRole("button", { name: mode, pressed: true })).toBeTruthy();
      const dialog = await openDialog(user);
      await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
      await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
      await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

      const files = await within(dialog).findByRole("region", { name: "Dateien" });
      expect(
        within(files)
          .getAllByRole("listitem")
          .map((item) => item.querySelector(".font-mono")?.textContent),
      ).toEqual(["departments/vertrieb/order-to-cash.bpmn", "departments/vertrieb/vertrieb.c4v"]);
      const ignored = within(dialog).getByRole("region", {
        name: "Ignoriert (außerhalb des Workspace)",
      });
      expect(
        within(ignored)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["README.md", "notes/todo.txt"]);
    },
  );

  test("texts that cannot be stored are listed with their reason, not as outside the workspace", async () => {
    const skippedDocuments: NonNullable<UploadPreview["skippedDocuments"]> = [
      { path: "departments/vertrieb/Alt.md", reason: "name" },
      { path: "departments/vertrieb/gross.md", reason: "size" },
      { path: "departments/vertrieb/latin1.md", reason: "encoding" },
    ];
    const ignored = ["README.md", ...skippedDocuments.map(({ path }) => path)];
    const { user } = await openExpertList({
      stage: () => json(201, uploadPreview({ ignored, skippedDocuments })),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    const items = (region: HTMLElement) =>
      within(region)
        .getAllByRole("listitem")
        .map((item) => [...item.children].map((part) => part.textContent));
    const skipped = await within(dialog).findByRole("region", {
      name: "Texte, die nicht übernommen werden",
    });
    expect(items(skipped)).toEqual([
      [
        "departments/vertrieb/Alt.md",
        "Dateiname nicht erlaubt oder nur in der Groß- und Kleinschreibung anders als ein anderer",
      ],
      ["departments/vertrieb/gross.md", "größer als 1 MB"],
      ["departments/vertrieb/latin1.md", "kein UTF-8-Text"],
    ]);
    const outside = within(dialog).getByRole("region", {
      name: "Ignoriert (außerhalb des Workspace)",
    });
    expect(
      within(outside)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["README.md"]);
  });

  test("a check that keeps no file says so instead of naming no changes", async () => {
    const path = "departments/vertrieb/Alt.md";
    const { user } = await openExpertList({
      stage: () =>
        json(
          201,
          uploadPreview({
            files: [],
            ignored: [path],
            skippedDocuments: [{ path, reason: "name" }],
            diagnostics: [],
            canCommit: false,
          }),
        ),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), new File(["x"], "Alt.md"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    expect(
      await within(dialog).findByText("Keine der Dateien lässt sich übernehmen."),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "Dateien" })).toBeNull();
    expect(within(dialog).queryByText(/ändern nichts/)).toBeNull();
  });

  test("an upload of nothing but texts that cannot be stored names each reason, at most five", async () => {
    const skippedDocuments = Array.from({ length: 7 }, (_, index) => ({
      path: `catalog/${index}.md`,
      reason: index === 0 ? "size" : "encoding",
    }));
    const { user } = await openExpertList({
      stage: () =>
        apiErrorResponse(422, "invalid_upload", { reason: "no-workspace-files", skippedDocuments }),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), new File(["x"], "0.md"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.querySelector("p")?.textContent).toBe("Keine der Dateien lässt sich übernehmen.");
    const rows = within(alert).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "catalog/0.mdgrößer als 1 MB",
      ...[1, 2, 3, 4].map((index) => `catalog/${index}.mdkein UTF-8-Text`),
    ]);
    expect(alert.textContent).toContain("und 2 weitere");
    expect(alert.textContent).not.toContain("gehört zum Workspace");
  });

  test("without a message the server writes the default one", async () => {
    const bodies: unknown[] = [];
    const { user } = await openExpertList({
      commit: (_id, body) => {
        bodies.push(body);
        return json(200, { ref: "main", commit: "89abcdef".repeat(5), parent: null });
      },
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));

    await within(dialog).findByRole("status");
    expect(bodies).toEqual([{}]);
  });

  test("a branch that moved since the check asks to check again", async () => {
    const { user, fetchMock } = await openExpertList({
      stage: (_body, call) =>
        json(201, uploadPreview({ id: call === 1 ? "upload-0001" : "upload-0002" })),
      commit: (uploadId) =>
        uploadId === "upload-0001"
          ? apiErrorResponse(409, "ref_changed")
          : json(200, { ref: "main", commit: "89abcdef".repeat(5), parent: null }),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "main wurde inzwischen geändert. Prüfen Sie die Dateien erneut.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Erneut prüfen" }));
    await user.click(await within(dialog).findByRole("button", { name: "Übernehmen" }));

    await within(dialog).findByRole("status");
    expect(stageCalls(fetchMock)).toHaveLength(2);
    expect(stageCalls(fetchMock)[1]?.body).toEqual(stageCalls(fetchMock)[0]?.body);
  });

  test.each([
    [apiErrorResponse(422, "invalid_upload"), "Das hat nicht geklappt. Versuchen Sie es erneut."],
    [
      json(422, {
        code: "invalid_upload",
        message: "x",
        details: { reason: "no-workspace-files" },
      }),
      "Keine der Dateien gehört zum Workspace (c4visual.json, catalog/…, departments/…).",
    ],
    [
      json(422, {
        code: "invalid_upload",
        message: "x",
        details: { reason: "unsafe-path", path: "departments/x/.git/config" },
      }),
      'Der Pfad departments/x/.git/config ist nicht erlaubt: kein / am Anfang, kein \\, kein :, keine leeren, . oder .. Teile und kein .git. Außerdem muss sich jeder Name unter Windows auschecken lassen: kein Gerätename (con, prn, aux, nul, com1–9, lpt1–9), keines der Zeichen < > " | ? *, kein Punkt oder Leerzeichen am Ende und kein Name, der sich von einem anderen nur in der Groß- und Kleinschreibung unterscheidet.',
    ],
    [
      json(413, {
        code: "payload_too_large",
        message: "x",
        details: { limit: "maxBytes", maxBytes: 20 * 1024 * 1024, maxFiles: 500 },
      }),
      "Der Upload ist zu groß (höchstens 20 MB).",
    ],
    [
      json(413, {
        code: "payload_too_large",
        message: "x",
        details: { limit: "maxFiles", maxBytes: 1, maxFiles: 500 },
      }),
      "Der Upload hat zu viele Dateien (höchstens 500).",
    ],
    [apiErrorResponse(403, "forbidden"), "Sie dürfen in main nicht hochladen."],
  ])("explains a rejected check (%#)", async (answer, text) => {
    const { user } = await openExpertList({ stage: () => answer.clone() });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(text);
    // Still on the first step: other files can be picked.
    expect(within(dialog).getByRole("button", { name: "Prüfen" })).toBeTruthy();
  });

  test("long element lists are cut off with a count", async () => {
    const added = Array.from({ length: 30 }, (_, index) => `element:neu_${index}` as const);
    const { user } = await openExpertList({
      stage: () =>
        json(
          201,
          uploadPreview({ elements: { added, removed: [], changed: [] }, diagnostics: [] }),
        ),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    const group = (await within(dialog).findByText("Neu · 30")).parentElement as HTMLElement;
    expect(within(group).getByText("und 6 weitere")).toBeTruthy();
    expect(within(group).getByText("neu_23")).toBeTruthy();
    expect(within(group).queryByText("neu_24")).toBeNull();
  });

  test("the upload preview uses the same named relationship field values", async () => {
    const { user } = await openExpertList({
      stage: () =>
        json(
          201,
          uploadPreview({
            elements: { added: [], removed: [], changed: ["element:erp"] },
            diff: {
              added: [],
              removed: [],
              changed: [
                {
                  key: "element:erp",
                  kind: "system",
                  fields: [
                    {
                      type: "items",
                      path: ["relationships"],
                      added: [
                        {
                          source: "element:erp.app",
                          target: "element:erp.db",
                          label: "Aufträge",
                          technology: "REST",
                        },
                      ],
                      removed: [
                        {
                          source: "element:erp.app",
                          target: "element:erp.reports",
                          label: "Auswertung",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          }),
        ),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("systems.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "catalog/");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await within(dialog).findByText("Änderungen am Modell");
    const line = dialog.querySelector('[data-field="relationships"]');
    expect(line?.textContent).toContain("element:erp.app → element:erp.db (Aufträge, REST)");
    expect(line?.textContent).toContain("element:erp.app → element:erp.reports (Auswertung)");
    expect(line?.textContent).not.toContain("{");
  });

  test("a preview without changes cannot be imported", async () => {
    const { user } = await openExpertList({
      stage: () =>
        json(
          201,
          uploadPreview({
            files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "unchanged" }],
            elements: { added: [], removed: [], changed: [] },
            diagnostics: [],
            canCommit: false,
          }),
        ),
    });
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    expect(await within(dialog).findByText("Die Dateien ändern nichts an main.")).toBeTruthy();
    expect(within(dialog).getByText("Keine Elemente geändert.")).toBeTruthy();
    expect(within(dialog).getByText("Keine Befunde: alle Prüfungen bestanden.")).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Übernehmen" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(within(dialog).queryByLabelText("Beschreibung der Änderung (optional)")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Andere Dateien" }));
    expect(within(dialog).getByRole("button", { name: "Prüfen" })).toBeTruthy();
  });

  test("a zip cannot be mixed with other files; a bad folder is refused", async () => {
    const { user } = await openExpertList();
    const dialog = await openDialog(user);

    await user.upload(fileInput(dialog), [c4v("vertrieb.c4v"), c4v("workspace.zip")]);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Wählen Sie entweder ein Zip-Archiv oder einzelne Dateien.",
    );
    expect(within(dialog).getByRole("button", { name: "Prüfen" }).hasAttribute("disabled")).toBe(
      true,
    );

    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "../departments");
    expect(within(dialog).getByText("Dieser Ordner ist nicht erlaubt.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Prüfen" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  test("a zip is checked whatever folder was typed for single files before", async () => {
    const { user, fetchMock } = await openExpertList();
    const dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "../departments");

    const zip = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "workspace.zip", {
      type: "application/zip",
    });
    await user.upload(fileInput(dialog), zip);
    expect(within(dialog).queryByLabelText("Ordner im Workspace")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await within(dialog).findByText("Änderungen am Modell");
    expect(stageCalls(fetchMock).map((call) => call.body)).toEqual([
      { kind: "zip", data: "UEsDBA==" },
    ]);
  });

  test("a workspace file that is not UTF-8 text is refused before anything is sent", async () => {
    const { user, fetchMock } = await openExpertList();
    const dialog = await openDialog(user);
    // „München“ in Windows-1252: 0xFC is no UTF-8.
    const latin1 = new File(
      [new Uint8Array([...new TextEncoder().encode('site muenchen "M'), 0xfc, 0x6e, 0x22, 0x0a])],
      "werke.c4v",
      { type: "text/plain" },
    );
    await user.upload(fileInput(dialog), latin1);
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "catalog");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "catalog/werke.c4v ist keine UTF-8-Textdatei.",
    );
    expect(stageCalls(fetchMock)).toEqual([]);
    expect(within(dialog).getByRole("button", { name: "Prüfen" }).hasAttribute("disabled")).toBe(
      false,
    );
  });

  test("Cancel closes the dialog and the next one starts empty", async () => {
    const { user } = await openExpertList();
    let dialog = await openDialog(user);
    await user.upload(fileInput(dialog), c4v("vertrieb.c4v"));

    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await openDialog(user);
    expect(within(dialog).getByText("Noch keine Dateien ausgewählt.")).toBeTruthy();
  });

  test("in English", async () => {
    const app = await renderApp({
      url: "/r/main/diagnostics",
      locale: "en",
      session: EXPERT,
      routes: reviewRoutes({
        stage: () => json(201, uploadPreview({ diagnostics: [REF_ERROR], canCommit: false })),
      }),
    });
    await screen.findByRole("table");
    await app.user.click(screen.getByRole("button", { name: "Upload" }));
    const dialog = screen.getByRole("dialog", { name: "Upload files" });
    await app.user.upload(fileInput(dialog), c4v("vertrieb.c4v"));
    await app.user.type(within(dialog).getByLabelText("Folder in the workspace"), "catalog");
    await app.user.click(within(dialog).getByRole("button", { name: "Check" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "1 new error blocks the import. Fix the files and check again.",
    );
    expect(within(dialog).getByRole("button", { name: "Import" }).hasAttribute("disabled")).toBe(
      true,
    );
  });
});

describe("a first upload into an empty main", () => {
  /**
   * Opens the dialog where `main` has no commit yet (so no model), in the role's default mode or
   * the given one, and stages a zip.
   */
  async function stageFirstUpload(role: UserRole, mode?: string) {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role }),
      routes: reviewRoutes({
        model: 404,
        diagnostics: 404,
        stage: () => json(201, firstUploadPreview()),
      }),
    });
    await screen.findByText(/Für diese Version gibt es noch keine Architekturdateien\./);
    if (mode !== undefined) await user.click(screen.getByRole("button", { name: mode }));
    const dialog = await openDialog(user);
    const zip = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "workspace.zip", {
      type: "application/zip",
    });
    await user.upload(fileInput(dialog), zip);
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
    await within(dialog).findByText("Änderungen am Modell");
    expect(within(dialog).getByText("Erster Upload nach main")).toBeTruthy();
    const added = dialog.querySelector<HTMLElement>('[data-changes="added"]');
    if (added === null) throw new Error("no added elements");
    const chips = [...added.querySelectorAll<HTMLElement>("[data-tone]")];
    const rows = within(within(dialog).getByRole("table")).getAllByRole("row").slice(1);
    return { dialog, chips, rows };
  }

  /**
   * Message and source cell of a findings row (Expert mode has a code column before the message
   * and the source after it; the last cell is the empty state cell: every finding is new).
   */
  function cells(row: HTMLElement, expert: boolean) {
    const [, finding, place] = within(row).getAllByRole("cell");
    // The message stands below the name of its code.
    const message = finding?.querySelector(":scope > div")?.textContent ?? "";
    const source = place?.textContent ?? "";
    return expert ? { message, source } : { message };
  }

  test.each<[string, UserRole, string | undefined]>([
    ["Key-User (an admin's pick)", "admin", "Key-User"],
    ["Key-User", "expert", "Key-User"],
  ])("%s: display names, parts with their system, step names", async (_mode, role, mode) => {
    const { chips, rows } = await stageFirstUpload(role, mode);

    // Every element is new and named from the staged compile, in key order.
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "Qualitätsprüfung",
      "Angebot",
      "CRM",
      "Lieferantenbewertung.xlsx",
      "ERP",
      "ERP · Produktionsplanung",
      "Einkauf",
      "Muster Fertigung",
      "Vertrieb",
      "Order-to-Cash",
    ]);
    expect(chips.some((chip) => chip.classList.contains("font-mono"))).toBe(false);

    const [gap, shadowIt, medienbruch] = rows.map((row) => cells(row, false));
    expect(gap).toEqual({
      message:
        "Die Fähigkeit „Qualitätsprüfung“ wird von keinem System und keinem Modul unterstützt (Lücke).",
    });
    expect(shadowIt?.message).toMatch(
      /^„Lieferantenbewertung\.xlsx“ ist ein lokales Element der Abteilung „Einkauf“/,
    );
    // The BPMN step ids read as step names.
    expect(medienbruch).toEqual({
      message:
        "Medienbruch im Prozess „Order-to-Cash“: „Angebot“ geht von „CRM“ (Schritt „Angebot erstellen“) an „ERP“ (Schritt „Auftrag erfassen“), aber keine Schnittstelle überträgt die Daten. Sie werden von Hand übergeben.",
    });
    // A first upload: every finding is new, none is the branch's.
    expect(rows).toHaveLength(3);
  });

  test("Expert mode: DSL paths and step ids in Plex Mono", async () => {
    const expert = await stageFirstUpload("expert");
    expect(expert.chips.map((chip) => chip.textContent)).toEqual([
      "qualitaetspruefung",
      "angebot",
      "crm",
      "einkauf.lieferantenbewertung",
      "erp",
      "erp.pps",
      "einkauf",
      "muster",
      "vertrieb",
      "o2c",
    ]);
    expect(expert.chips.every((chip) => chip.classList.contains("font-mono"))).toBe(true);
    const medienbruch = cells(expert.rows[2] as HTMLElement, true);
    expect(medienbruch.message).toContain("(Schritt „Task_Angebot“)");
    expect(medienbruch.source).toBe("departments/vertrieb/vertrieb.c4v:34");
  });
});
