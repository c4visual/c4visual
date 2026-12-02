// The upload dialog on a branch that already has errors (ADR-0021): only the errors the
// upload brings count, the branch's own are "wie bisher in main", and a refusal names its reason.
import type { Diagnostic } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { json, renderApp, session } from "./helpers";
import {
  MEDIENBRUCH,
  REF_ERROR,
  type ReviewApiOptions,
  reviewRoutes,
  uploadPreview,
} from "./review-fixtures";

/** An error the upload brings: another unknown reference. */
const NEW_ERROR: Diagnostic = {
  ...REF_ERROR,
  params: { reference: "mes", suggestion: "erp" },
  source: {
    file: "departments/vertrieb/vertrieb.c4v",
    range: { start: { line: 20, character: 2 }, end: { line: 20, character: 5 } },
  },
};

/** main has REF_ERROR; the upload adds the Medienbruch and no error. */
const INHERITED = uploadPreview({
  diagnostics: [REF_ERROR, MEDIENBRUCH],
  delta: { introduced: [MEDIENBRUCH], resolved: [] },
  canCommit: true,
});

/** main has REF_ERROR; the upload brings NEW_ERROR. */
const BLOCKED = uploadPreview({
  diagnostics: [REF_ERROR, NEW_ERROR],
  delta: { introduced: [NEW_ERROR], resolved: [] },
  canCommit: false,
});

/** main has REF_ERROR; the upload changes nothing. */
const UNCHANGED = uploadPreview({
  files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "unchanged" }],
  elements: { added: [], removed: [], changed: [] },
  diff: { added: [], removed: [], changed: [] },
  diagnostics: [REF_ERROR],
  delta: { introduced: [], resolved: [] },
  canCommit: false,
});

/** main has REF_ERROR and the Medienbruch; the upload fixes the error. */
const FIXES = uploadPreview({
  diagnostics: [MEDIENBRUCH],
  delta: { introduced: [], resolved: [REF_ERROR] },
  canCommit: true,
});

/** main has REF_ERROR; the upload fixes it and brings the Medienbruch. */
const FIXES_AND_ADDS = uploadPreview({
  diagnostics: [MEDIENBRUCH],
  delta: { introduced: [MEDIENBRUCH], resolved: [REF_ERROR] },
  canCommit: true,
});

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

/** Opens the upload on main as `role` (an Expert by default), stages one file, waits for it. */
async function stagePreview(options: ReviewApiOptions & { readonly keyuser?: boolean } = {}) {
  const { user, fetchMock } = await renderApp({
    url: "/r/main/diagnostics",
    session: options.keyuser === true ? KEYUSER : session({ role: "expert" }),
    routes: reviewRoutes(options),
  });
  await user.click(await screen.findByRole("button", { name: "Hochladen" }));
  const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  await user.upload(input, new File(["department vertrieb {}\n"], "vertrieb.c4v"));
  await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "departments/vertrieb");
  await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
  await within(dialog).findByText("Änderungen am Modell");
  return { user, fetchMock, dialog };
}

function findings(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole("region", { name: "Diagnosen" });
}

/** The rows of the DIAGNOSEN table: the code of each finding, then the closing lines. */
function findingRows(dialog: HTMLElement): string[] {
  const table = within(findings(dialog)).getByRole("table");
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.getAttribute("data-code") ?? row.textContent ?? "");
}

describe("on a branch with errors of its own", () => {
  test("an upload without new errors can be imported; the branch's errors are counted apart", async () => {
    const { dialog } = await stagePreview({ stage: () => json(201, INHERITED) });

    expect(within(dialog).queryByRole("alert")).toBeNull();
    // The chips count every finding of the staged workspace, the table only the new ones.
    expect(within(dialog).getByText("1 Fehler").getAttribute("data-tone")).toBe("error");
    expect(findingRows(dialog)).toEqual(["C4V-PR-003", "und 1 weitere wie bisher in main"]);
    expect(
      within(dialog).getByRole<HTMLButtonElement>("button", { name: "Übernehmen" }).disabled,
    ).toBe(false);
  });

  test.each([
    [
      false,
      "1 neuer Fehler verhindert die Übernahme. Korrigieren Sie die Dateien und prüfen Sie erneut.",
      "Übernehmen",
    ],
    [
      true,
      "1 neuer Fehler verhindert den Vorschlag. Korrigieren Sie die Dateien und prüfen Sie erneut.",
      "Vorschlag senden",
    ],
  ])("blocked by the new errors only (KeyUser: %s)", async (keyuser, text, send) => {
    const { dialog } = await stagePreview({ keyuser, stage: () => json(201, BLOCKED) });

    // Two errors in the workspace, one of them the branch's own: "1 neuer Fehler".
    expect(within(dialog).getByText("2 Fehler")).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toBe(text);
    expect(findingRows(dialog)).toEqual(["C4V-REF-001", "und 1 weitere wie bisher in main"]);
    expect(within(findings(dialog)).getByText(/„mes“/)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: send }).disabled).toBe(
      true,
    );
  });

  test.each([
    [false, "Übernehmen"],
    [true, "Vorschlag senden"],
  ])(
    "an upload that changes nothing says so, not 'blocked' (KeyUser: %s)",
    async (keyuser, send) => {
      const { dialog } = await stagePreview({ keyuser, stage: () => json(201, UNCHANGED) });

      expect(within(dialog).getByRole("status").textContent).toBe(
        "Die Dateien ändern nichts an main.",
      );
      expect(within(dialog).queryByRole("alert")).toBeNull();
      expect(within(findings(dialog)).queryByRole("table")).toBeNull();
      expect(
        within(findings(dialog)).getByText("Keine neuen Diagnosen; 1 wie bisher in main."),
      ).toBeTruthy();
      expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: send }).disabled).toBe(
        true,
      );
    },
  );

  test("in English", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      locale: "en",
      session: session({ role: "expert" }),
      routes: reviewRoutes({ stage: () => json(201, BLOCKED) }),
    });
    await user.click(await screen.findByRole("button", { name: "Upload" }));
    const dialog = screen.getByRole("dialog", { name: "Upload files" });
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, new File(["x"], "vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Folder in the workspace"), "catalog");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "1 new error blocks the import. Fix the files and check again.",
    );
    const table = within(within(dialog).getByRole("region", { name: "Diagnostics" })).getByRole(
      "table",
    );
    expect(within(table).getByText("and 1 more as before in main")).toBeTruthy();
  });
});

describe("findings the upload fixes", () => {
  test.each([false, true])(
    "an upload that fixes a finding lists it as 'behoben' (KeyUser: %s)",
    async (keyuser) => {
      const { dialog } = await stagePreview({ keyuser, stage: () => json(201, FIXES) });

      expect(findingRows(dialog)).toEqual(["C4V-REF-001", "und 1 weitere wie bisher in main"]);
      const row = within(findings(dialog))
        .getAllByRole("row")
        .find((element) => element.getAttribute("data-code") === "C4V-REF-001");
      if (row === undefined) throw new Error("no row of the fixed finding");
      expect(row.getAttribute("data-state")).toBe("resolved");
      expect(row.className).toContain("text-text-3");
      expect(within(row).getByText("behoben").getAttribute("data-tone")).toBe("ok");
      // The count chips count the staged workspace's findings: the fixed error is not among them.
      expect(within(dialog).queryByText("1 Fehler")).toBeNull();
      expect(within(dialog).getByText("1 Warnung").getAttribute("data-tone")).toBe("warning");
    },
  );

  test("the new findings come first, with an empty state cell, then the fixed ones", async () => {
    const { dialog } = await stagePreview({ stage: () => json(201, FIXES_AND_ADDS) });

    expect(findingRows(dialog)).toEqual(["C4V-PR-003", "C4V-REF-001"]);
    const [added, fixed] = within(findings(dialog))
      .getAllByRole("row")
      .filter((row) => row.hasAttribute("data-state"));
    expect(added?.getAttribute("data-state")).toBe("introduced");
    expect(added?.lastElementChild?.textContent).toBe("");
    expect(fixed?.getAttribute("data-state")).toBe("resolved");
    expect(fixed?.lastElementChild?.textContent).toBe("behoben");
  });

  test.each([
    { added: 45, fixed: 10, lines: ["und 5 weitere behobene"] },
    { added: 60, fixed: 10, lines: ["und 10 weitere neue", "und 10 weitere behobene"] },
  ])("a cut table counts the hidden fixed findings ($added new, $fixed fixed)", async (cut) => {
    // main has REF_ERROR and `fixed` other errors; the upload fixes those and brings `added`
    // Medienbrüche.
    const introduced = Array.from({ length: cut.added }, () => MEDIENBRUCH);
    const preview = uploadPreview({
      diagnostics: [...introduced, REF_ERROR],
      delta: { introduced, resolved: Array.from({ length: cut.fixed }, () => NEW_ERROR) },
      canCommit: true,
    });
    const { dialog } = await stagePreview({ stage: () => json(201, preview) });

    const rows = findingRows(dialog);
    expect(rows.slice(0, 50)).toEqual([
      ...Array.from({ length: Math.min(50, cut.added) }, () => "C4V-PR-003"),
      ...Array.from({ length: Math.max(0, 50 - cut.added) }, () => "C4V-REF-001"),
    ]);
    expect(rows.slice(50)).toEqual([...cut.lines, "und 1 weitere wie bisher in main"]);
  });

  test("in English", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      locale: "en",
      session: session({ role: "expert" }),
      routes: reviewRoutes({ stage: () => json(201, FIXES) }),
    });
    await user.click(await screen.findByRole("button", { name: "Upload" }));
    const dialog = screen.getByRole("dialog", { name: "Upload files" });
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, new File(["x"], "vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Folder in the workspace"), "catalog");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));

    const region = await within(dialog).findByRole("region", { name: "Diagnostics" });
    expect(within(region).getByText("fixed").getAttribute("data-tone")).toBe("ok");
  });
});

describe("refused sends", () => {
  test("a compile_errors answer on commit lists the errors it introduces", async () => {
    const commits: string[] = [];
    const { user, dialog } = await stagePreview({
      stage: () => json(201, INHERITED),
      commit: (uploadId) => {
        commits.push(uploadId);
        return json(422, {
          code: "compile_errors",
          message: "The change introduces 1 error",
          details: { introduced: [NEW_ERROR] },
        });
      },
    });
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));

    const alert = await within(dialog).findByRole("alert");
    expect(
      within(alert).getByText("Der Server lehnt die Dateien ab, weil sie neue Fehler bringen:"),
    ).toBeTruthy();
    const items = within(alert).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-introduced-error"))).toEqual([
      "C4V-REF-001",
    ]);
    expect(items[0]?.textContent).toMatch(/„mes“/);
    // The same staged upload would be refused again.
    expect(
      within(dialog).getByRole<HTMLButtonElement>("button", { name: "Übernehmen" }).disabled,
    ).toBe(true);
    expect(commits).toEqual(["upload-0001"]);
  });

  test("a read-only token's commit names the missing permission", async () => {
    const { user, dialog } = await stagePreview({
      commit: () =>
        json(403, {
          code: "forbidden",
          message: "The API token lacks the scope commit",
          details: { reason: "token-scope", scope: "commit" },
        }),
    });
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Ihrem API-Token fehlt dafür die Berechtigung „Ändern“.",
    );
  });

  test("a refused stage names its reason", async () => {
    const { user } = await renderApp({
      url: "/r/main/diagnostics",
      session: session({ role: "expert" }),
      routes: reviewRoutes({
        stage: () =>
          json(403, {
            code: "forbidden",
            message: "Your role may not commit an upload to main",
            details: { reason: "role" },
          }),
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Hochladen" }));
    const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, new File(["x"], "vertrieb.c4v"));
    await user.type(within(dialog).getByLabelText("Ordner im Workspace"), "catalog");
    await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Ihre Rolle erlaubt diesen Upload nach main nicht.",
    );
  });
});
