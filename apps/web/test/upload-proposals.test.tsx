// The upload dialog's proposal flows (docs/design/README.md "Upload „Vorschlag senden“"):
// KeyUsers send a proposal, Experts also send one beside "Übernehmen", and on a proposal ref the
// upload becomes one more commit of that proposal (a KeyUser's own only, ADR-0023).
import type { Audience, ProposalListItem, UserRole } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type ApiRequest, apiCalls, apiErrorResponse, json, renderApp, session } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import {
  firstUploadPreview,
  proposedUpload,
  REF_ERROR,
  type ReviewApiOptions,
  reviewRoutes,
  uploadPreview,
} from "./review-fixtures";
import { queriesSettled } from "./settle";

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

function c4v(name: string): File {
  return new File(["department vertrieb {}\n"], name, { type: "text/plain" });
}

/** Who created proposal #14 and from where: by default the KeyUser's own ordinary upload. */
interface ProposalAt {
  readonly origin?: "interview" | "upload";
  readonly createdBy?: ProposalListItem["createdBy"];
}

/**
 * `reviewRoutes` with proposal #14 open at its ref (`ProposalAt`): the session user's own open
 * proposals (`createdBy`) list it when they created it, the open interview proposals
 * (`origin=interview`) when it is one (`useProposalAuthor`).
 */
function proposalRoutes(at: ProposalAt = {}, options: ReviewApiOptions = {}) {
  const origin = at.origin ?? "upload";
  const fourteen = proposal(14, { origin, createdBy: at.createdBy ?? KEYUSER.user });
  const review = reviewRoutes(options);
  return (request: ApiRequest) => {
    if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
      const url = new URL(request.url, "http://localhost");
      const createdBy = url.searchParams.get("createdBy");
      const origins = url.searchParams.getAll("origin");
      const listed =
        (createdBy === null || createdBy === fourteen.createdBy.id) &&
        (origins.length === 0 || origins.includes(origin));
      return json(200, page(listed ? [fourteen] : []));
    }
    return review(request);
  };
}

interface Opened {
  readonly user: UserEvent;
  readonly fetchMock: Parameters<typeof apiCalls>[0];
  readonly dialog: HTMLElement;
  readonly proposed: { uploadId: string; body: unknown; ref: string }[];
}

/**
 * Opens the upload at `ref` as `role` (in `audience`, if given: Management mode offers no upload),
 * stages one file of Vertrieb and waits for the preview.
 */
async function stagePreview(
  options: ReviewApiOptions & {
    readonly role?: UserRole;
    readonly ref?: string;
    readonly audience?: Audience;
    /** On a proposal ref: who created it (default: the KeyUser's own ordinary proposal). */
    readonly proposalAt?: ProposalAt;
  } = {},
): Promise<Opened> {
  const proposed: Opened["proposed"] = [];
  const ref = options.ref ?? "main";
  // The mode `session()`'s user picked last, as the mode switcher stores it.
  if (options.audience !== undefined) {
    localStorage.setItem("c4v.audience.u-dirk", options.audience);
  }
  const { user, fetchMock } = await renderApp({
    url: `/r/${encodeURIComponent(ref)}/diagnostics`,
    session: options.role === undefined ? KEYUSER : session({ role: options.role }),
    routes: proposalRoutes(options.proposalAt, {
      propose: (uploadId, body, at) => {
        proposed.push({ uploadId, body, ref: at });
        return json(201, proposedUpload());
      },
      ...options,
    }),
  });
  await user.click(await screen.findByRole("button", { name: "Hochladen" }));
  const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  await user.upload(input, c4v("vertrieb.c4v"));
  await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
  await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
  await within(dialog).findByText("Änderungen am Modell");
  return { user, fetchMock, dialog, proposed };
}

function button(dialog: HTMLElement, name: string): HTMLButtonElement {
  return within(dialog).getByRole<HTMLButtonElement>("button", { name });
}

function countCalls(fetchMock: Opened["fetchMock"], call: string): number {
  return apiCalls(fetchMock).filter((item) => item === call).length;
}

describe("KeyUsers send the upload as a proposal", () => {
  test("offered to KeyUsers, with only their departments as folders", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: KEYUSER,
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
    expect(
      within(dialog).getByText(
        "Die Dateien werden gegen main geprüft. Als Key-User senden Sie sie als Vorschlag; die IT prüft und übernimmt ihn.",
      ),
    ).toBeTruthy();
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, c4v("vertrieb.c4v"));
    const options = [...dialog.querySelectorAll("datalist option")].map((option) =>
      option.getAttribute("value"),
    );
    expect(options).toEqual(["departments/vertrieb"]);
  });

  test("'Vorschlag senden' needs a title; the sent state links to the proposal", async () => {
    const { user, fetchMock, dialog, proposed } = await stagePreview();

    // The proposal's title and description stand in for the commit message; no "Übernehmen".
    expect(within(dialog).queryByLabelText("Beschreibung der Änderung (optional)")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Übernehmen" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Als Vorschlag senden" })).toBeNull();
    const section = within(dialog).getByRole("region", { name: "Vorschlag" });
    const title = within(section).getByLabelText<HTMLInputElement>("Titel des Vorschlags");
    expect(title.required).toBe(true);
    expect(title.maxLength).toBe(120);
    expect(within(section).getByText("Pflichtfeld · höchstens 120 Zeichen")).toBeTruthy();
    expect(button(dialog, "Vorschlag senden").disabled).toBe(true);
    expect(within(dialog).getByText("Erst einen Titel eingeben")).toBeTruthy();

    // Only spaces are no title either.
    await user.type(title, "   ");
    expect(button(dialog, "Vorschlag senden").disabled).toBe(true);
    await user.clear(title);
    await user.type(title, "  Vertriebsinnendienst: 14 Personen ");
    await user.type(
      within(section).getByLabelText("Beschreibung (optional)"),
      "Seit Oktober auch der Webshop.",
    );
    expect(within(dialog).queryByText("Erst einen Titel eingeben")).toBeNull();
    const refsBefore = countCalls(fetchMock, "GET /api/v1/refs");
    await user.click(button(dialog, "Vorschlag senden"));

    const sent = await within(dialog).findByRole("status");
    expect(sent.textContent).toBe(
      "Vorschlag gesendet#14 „Vertriebsinnendienst: 14 Personen“ wartet auf die Prüfung durch die IT. Sie finden ihn unter „Meine Vorschläge“.",
    );
    expect(proposed).toEqual([
      {
        uploadId: "upload-0001",
        ref: "main",
        body: {
          title: "Vertriebsinnendienst: 14 Personen",
          description: "Seit Oktober auch der Webshop.",
        },
      },
    ]);
    // A new proposal is a new branch: the ref list loads again.
    await waitFor(() => expect(countCalls(fetchMock, "GET /api/v1/refs")).toBe(refsBefore + 1));
    expect(
      within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/14");
    await user.click(button(dialog, "Schließen"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("errors block the proposal", async () => {
    const blocked = await stagePreview({
      stage: () => json(201, uploadPreview({ diagnostics: [REF_ERROR], canCommit: false })),
    });
    expect(within(blocked.dialog).getByRole("alert").textContent).toBe(
      "1 neuer Fehler verhindert den Vorschlag. Korrigieren Sie die Dateien und prüfen Sie erneut.",
    );
    expect(within(blocked.dialog).queryByRole("region", { name: "Vorschlag" })).toBeNull();
    expect(button(blocked.dialog, "Vorschlag senden").disabled).toBe(true);
    expect(within(blocked.dialog).queryByText("Erst einen Titel eingeben")).toBeNull();
  });

  test("an empty main: the first upload is IT's", async () => {
    const { dialog } = await stagePreview({
      model: 404,
      diagnostics: 404,
      stage: () => json(201, firstUploadPreview()),
    });
    expect(
      within(dialog).getByText("main hat noch keinen Stand. Den ersten Upload übernimmt die IT."),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();
    expect(within(dialog).queryByRole("region", { name: "Vorschlag" })).toBeNull();
  });

  test.each([
    [
      json(403, { code: "forbidden", message: "x", details: { reason: "department" } }),
      "Einige Dateien liegen außerhalb Ihrer Bereiche. Als Key-User senden Sie nur Dateien Ihrer Abteilungen (departments/…).",
      false,
    ],
    [
      json(422, {
        code: "compile_errors",
        message: "x",
        details: { introduced: [] },
      }),
      "Der Server lehnt die Dateien ab, weil sie neue Fehler bringen:",
      false,
    ],
    [
      apiErrorResponse(404, "upload_not_found"),
      "Die Prüfung ist abgelaufen. Prüfen Sie die Dateien erneut.",
      true,
    ],
  ])("maps a refused proposal to its message (%#)", async (answer, text, restage) => {
    const { user, dialog } = await stagePreview({ propose: () => answer.clone() });
    await user.type(within(dialog).getByLabelText("Titel des Vorschlags"), "Webshop");
    await user.click(button(dialog, "Vorschlag senden"));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(text);
    expect(within(dialog).queryByRole("button", { name: "Erneut prüfen" }) !== null).toBe(restage);
  });
});

describe("Experts keep 'Übernehmen' and may send a proposal", () => {
  test("'Als Vorschlag senden' beside 'Übernehmen', with the same title and description", async () => {
    const { user, dialog, proposed } = await stagePreview({ role: "expert" });
    expect(
      within(dialog).getByText(
        "Die Dateien werden gegen main geprüft. Übernommen wird erst nach Ihrer Bestätigung.",
      ),
    ).toBeTruthy();
    const footer = button(dialog, "Übernehmen").parentElement as HTMLElement;
    expect(
      within(footer)
        .getAllByRole("button")
        .map((item) => item.textContent),
    ).toEqual(["Andere Dateien", "Als Vorschlag senden", "Übernehmen"]);
    expect(button(dialog, "Übernehmen").disabled).toBe(false);
    // The title is needed only for the proposal.
    expect(button(dialog, "Als Vorschlag senden").disabled).toBe(true);
    const title = within(dialog).getByLabelText<HTMLInputElement>("Titel des Vorschlags");
    expect(title.required).toBe(false);
    expect(
      within(dialog).getByText("Für „Als Vorschlag senden“ · höchstens 120 Zeichen"),
    ).toBeTruthy();
    expect(within(dialog).queryByText("Erst einen Titel eingeben")).toBeNull();

    await user.type(title, "PPS ans ERP");
    await user.type(within(dialog).getByLabelText("Beschreibung der Änderung (optional)"), "PPS");
    await user.click(button(dialog, "Als Vorschlag senden"));

    expect((await within(dialog).findByRole("status")).textContent).toBe(
      "Vorschlag gesendet#14 „Vertriebsinnendienst: 14 Personen“ wartet auf die Prüfung.",
    );
    expect(proposed).toEqual([
      { uploadId: "upload-0001", ref: "main", body: { title: "PPS ans ERP", message: "PPS" } },
    ]);
  });

  test("the preview shows field lines under 'Geändert'", async () => {
    const { dialog } = await stagePreview({ role: "admin", audience: "keyuser" });
    const changes = within(dialog).getByRole("region", { name: "Änderungen am Modell" });
    const block = changes.querySelector<HTMLElement>('[data-fields="process:o2c"]');
    expect(block?.textContent).toBe("Schritt Angebot erstellen · SystemERP →wird zu CRM");
  });
});

describe("uploads onto a proposal ref", () => {
  test.each<UserRole>(["keyuser", "expert"])(
    "%s: 'Zum Vorschlag hinzufügen' adds a commit, without title and description",
    async (role) => {
      const { user, fetchMock, dialog, proposed } = await stagePreview({
        role,
        ref: "proposal/14",
        stage: () => json(201, uploadPreview({ ref: "proposal/14" })),
      });
      expect(
        within(dialog).getByText(
          "Die Dateien werden gegen proposal/14 geprüft und nach Ihrer Bestätigung ein weiterer Stand des Vorschlags.",
        ),
      ).toBeTruthy();
      expect(within(dialog).queryByRole("region", { name: "Vorschlag" })).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Übernehmen" })).toBeNull();
      expect(within(dialog).queryByRole("button", { name: /Vorschlag senden/ })).toBeNull();
      await user.type(
        within(dialog).getByLabelText("Beschreibung der Änderung (optional)"),
        "Nachtrag",
      );
      const modelBefore = countCalls(fetchMock, "GET /api/v1/refs/proposal%2F14/model");
      await user.click(button(dialog, "Zum Vorschlag hinzufügen"));

      expect((await within(dialog).findByRole("status")).textContent).toBe(
        "Zum Vorschlag hinzugefügtDie Dateien sind jetzt ein weiterer Stand von #14 „Vertriebsinnendienst: 14 Personen“.",
      );
      expect(proposed).toEqual([
        { uploadId: "upload-0001", ref: "proposal/14", body: { message: "Nachtrag" } },
      ]);
      // The proposal's branch moved: what is compiled at it loads again.
      await waitFor(() =>
        expect(countCalls(fetchMock, "GET /api/v1/refs/proposal%2F14/model")).toBe(modelBefore + 1),
      );
      expect(
        within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
      ).toBe("/r/proposal%2F14/review/proposals/14");
    },
  );

  test("a proposal that moved since the check asks to check again; a closed one says so", async () => {
    let answer = apiErrorResponse(409, "proposal_changed");
    const { user, dialog } = await stagePreview({
      role: "expert",
      ref: "proposal/14",
      propose: () => answer.clone(),
    });
    await user.click(button(dialog, "Zum Vorschlag hinzufügen"));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Der Vorschlag proposal/14 wurde inzwischen geändert. Prüfen Sie die Dateien erneut.",
    );
    await user.click(button(dialog, "Erneut prüfen"));

    answer = apiErrorResponse(409, "proposal_not_open");
    await user.click(
      await within(dialog).findByRole("button", { name: "Zum Vorschlag hinzufügen" }),
    );
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Der Vorschlag proposal/14 ist nicht mehr offen.",
    );
    expect(within(dialog).queryByRole("button", { name: "Erneut prüfen" })).toBeNull();
  });
});

describe("on a proposal ref a KeyUser adds files to their own proposal only (ADR-0023)", () => {
  const KAI = { id: "u-kai", displayName: "Kai Berger" };

  /** Renders the diagnostics list at proposal #14 and waits until every query settled. */
  async function renderAt(at: ProposalAt, role?: UserRole, options: ReviewApiOptions = {}) {
    // An admin starts in Management mode, which offers no upload.
    if (role === "admin") localStorage.setItem("c4v.audience.u-dirk", "expert");
    const rendered = await renderApp({
      url: "/r/proposal%2F14/diagnostics",
      session: role === undefined ? KEYUSER : session({ role }),
      routes: proposalRoutes(at, options),
    });
    await screen.findByRole("table");
    await queriesSettled(rendered.queryClient);
    return rendered;
  }

  test.each<[string, ProposalAt]>([
    ["someone else's ordinary proposal", { origin: "upload", createdBy: KAI }],
    ["someone else's interview proposal", { origin: "interview", createdBy: KAI }],
    ["their own interview proposal (#1116)", { origin: "interview" }],
  ])("a KeyUser on %s is not offered the upload", async (_name, at) => {
    const { fetchMock } = await renderAt(at);
    // The process editor's author answer (`useProposalAuthor`): the own and the interview list.
    const calls = apiCalls(fetchMock);
    expect(calls.some((call) => call.includes("createdBy=u-dirk"))).toBe(true);
    expect(calls.some((call) => call.includes("origin=interview"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Hochladen" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Dateien hochladen" })).toBeNull();
  });

  test("a KeyUser on their own ordinary proposal still is", async () => {
    await renderAt({ origin: "upload" });
    expect(screen.getByRole("button", { name: "Hochladen" })).toBeTruthy();
  });

  test.each<[UserRole, string, ProposalAt]>([
    ["expert", "someone else's ordinary proposal", { origin: "upload", createdBy: KAI }],
    ["expert", "an interview proposal", { origin: "interview", createdBy: KAI }],
    ["admin", "someone else's ordinary proposal", { origin: "upload", createdBy: KAI }],
    ["admin", "an interview proposal", { origin: "interview", createdBy: KAI }],
  ])("%s on %s still is", async (role, _name, at) => {
    const { user } = await renderAt(at, role);
    await user.click(screen.getByRole("button", { name: "Hochladen" }));
    expect(screen.getByRole("dialog", { name: "Dateien hochladen" })).toBeTruthy();
  });

  test.each([
    [
      "de",
      "Hochladen",
      "Dateien hochladen",
      "Ordner im Workspace",
      "Prüfen",
      "Dateien zu proposal/14 fügen nur die Autorin oder der Autor des Vorschlags und die IT hinzu.",
    ],
    [
      "en",
      "Upload",
      "Upload files",
      "Folder in the workspace",
      "Check",
      "Only the proposal's author and IT add files to proposal/14.",
    ],
  ] as const)(
    "%s: the server's refusal of a stale list keeps its text",
    async (locale, open, title, folder, check, text) => {
      const { user, queryClient } = await renderApp({
        url: "/r/proposal%2F14/diagnostics",
        locale,
        session: KEYUSER,
        // The list still names the KeyUser as the author; the server answers otherwise.
        routes: proposalRoutes(
          { origin: "upload" },
          {
            stage: () =>
              json(403, { code: "forbidden", message: "forbidden", details: { reason: "role" } }),
          },
        ),
      });
      await queriesSettled(queryClient);
      await user.click(await screen.findByRole("button", { name: open }));
      const dialog = screen.getByRole("dialog", { name: title });
      const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
      if (input === null) throw new Error("no file input");
      await user.upload(input, c4v("vertrieb.c4v"));
      await user.type(within(dialog).getByLabelText(folder), "departments/vertrieb");
      await user.click(button(dialog, check));
      expect((await within(dialog).findByRole("alert")).textContent).toBe(text);
    },
  );
});

describe("a proposal whose head commit is gone (404 proposal_head_missing)", () => {
  const words = {
    de: {
      open: "Hochladen",
      dialog: "Dateien hochladen",
      folder: "Ordner im Workspace",
      check: "Prüfen",
      append: "Zum Vorschlag hinzufügen",
      revalidate: "Erneut prüfen",
      text: "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
    },
    en: {
      open: "Upload",
      dialog: "Upload files",
      folder: "Folder in the workspace",
      check: "Check",
      append: "Add to proposal",
      revalidate: "Check again",
      text: "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    },
  };

  test.each(["de", "en"] as const)(
    "%s: the stage and the propose onto the proposal ref name the admin restore",
    async (locale) => {
      const said = words[locale];
      const { user } = await renderApp({
        url: "/r/proposal%2F14/diagnostics",
        locale,
        session: KEYUSER,
        routes: proposalRoutes(undefined, {
          // The first check meets the gone head; the second stages (the head came back for it).
          stage: (_body, call) =>
            call === 1
              ? apiErrorResponse(404, "proposal_head_missing")
              : json(201, uploadPreview({ ref: "proposal/14" })),
          propose: () => apiErrorResponse(404, "proposal_head_missing"),
        }),
      });
      await user.click(await screen.findByRole("button", { name: said.open }));
      const dialog = screen.getByRole("dialog", { name: said.dialog });
      const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
      if (input === null) throw new Error("no file input");
      await user.upload(input, c4v("vertrieb.c4v"));
      await user.type(within(dialog).getByLabelText(said.folder), "departments/vertrieb");
      await user.click(button(dialog, said.check));
      expect((await within(dialog).findByRole("alert")).textContent).toBe(said.text);

      await user.click(button(dialog, said.check));
      await user.click(await within(dialog).findByRole("button", { name: said.append }));
      expect((await within(dialog).findByRole("alert")).textContent).toBe(said.text);
      // Checking the files again cannot help: no "Erneut prüfen".
      expect(within(dialog).queryByRole("button", { name: said.revalidate })).toBeNull();
    },
  );
});

test("in English", async () => {
  const { user } = await renderApp({
    url: "/r/main/diagnostics",
    locale: "en",
    session: KEYUSER,
    routes: reviewRoutes(),
  });
  await screen.findByRole("table");
  await user.click(screen.getByRole("button", { name: "Upload" }));
  const dialog = screen.getByRole("dialog", { name: "Upload files" });
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  await user.upload(input, c4v("vertrieb.c4v"));
  await user.type(within(dialog).getByLabelText("Folder in the workspace"), "departments/vertrieb");
  await user.click(within(dialog).getByRole("button", { name: "Check" }));
  await user.type(await within(dialog).findByLabelText("Proposal title"), "Webshop");
  await user.click(within(dialog).getByRole("button", { name: "Send proposal" }));

  expect((await within(dialog).findByRole("status")).textContent).toBe(
    "Proposal sent#14 “Vertriebsinnendienst: 14 Personen” waits for review by IT. You find it under “My proposals”.",
  );
  expect(within(dialog).getByRole("link", { name: "Open proposal" })).toBeTruthy();
});
