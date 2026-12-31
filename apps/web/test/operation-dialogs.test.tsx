// The confirmation dialogs of the process page that send one operation: „Prozess archivieren“,
// „Prozess wiederherstellen“, „Prozess löschen“ and the hand-off dialog of „Vorher / Nachher“. One
// table over all four: the buttons and the request per role and ref, why a button is off, what
// a running submit holds, what a failure leaves, and that a typed title survives a new preview.
// What each dialog says of its own is in archive-process.test, remove-process.test and
// hand-offs-section's tests.
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
  Session,
} from "@c4visual/api-contract";
import { type CompileResult, compile, summarizeOperation } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  pasteInto,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT, REF_ERROR } from "./review-fixtures";
import { holds, previewSettled, shown } from "./settle";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  // A value stream, so the process page shows „Vorher / Nachher“.
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}\n',
  ],
  [
    VERTRIEB,
    [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" {',
      "    triggers fax",
      '    step bauen "Bauen"',
      "  }",
      '  process fax "Auftrag per Fax" {',
      '    step abtippen "Abtippen" { manual }',
      "  }",
      '  process alt "Alter Auftrag" {',
      '    properties { lifecycle "end_of_life" }',
      '    step erfassen "Erfassen"',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);
const COMMIT = "2222222222222222222222222222222222222222";
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

interface DialogCase {
  /** The process whose page opens it. */
  readonly process: string;
  /** The button or menu item, and the dialog's title. */
  readonly name: string;
  readonly fromMenu: boolean;
  readonly operation: EditOperation;
  /** Says "Die Änderung ändert nichts." when the plan writes no file. */
  readonly saysNothing: boolean;
  /** Where the page is once the sent state of a commit is closed. */
  readonly after: string;
}

const CASES: readonly (readonly [string, DialogCase])[] = [
  [
    "archive",
    {
      process: "fax",
      name: "Prozess archivieren",
      fromMenu: true,
      operation: { op: "archiveProcess", process: "process:fax" },
      saysNothing: false,
      after: "/r/main/process/fax",
    },
  ],
  [
    "restore",
    {
      process: "alt",
      name: "Prozess wiederherstellen",
      fromMenu: true,
      operation: { op: "restoreProcess", process: "process:alt" },
      saysNothing: false,
      after: "/r/main/process/alt",
    },
  ],
  [
    "delete",
    {
      process: "alt",
      name: "Prozess löschen",
      fromMenu: true,
      operation: { op: "removeProcess", process: "process:alt" },
      saysNothing: false,
      after: "/r/main/process",
    },
  ],
  [
    "hand-off",
    {
      process: "angebot",
      name: "„Auftrag per Fax“ als Nachfolger entfernen",
      fromMenu: false,
      operation: { op: "removeFollowUp", process: "process:angebot", followUp: "process:fax" },
      saysNothing: true,
      after: "/r/main/process/angebot",
    },
  ],
];

let small: CompileResult;
beforeAll(async () => {
  small = await compile(FILES);
});

function planned(operation: EditOperation, overrides: Partial<EditPreview> = {}): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-519",
    files: [{ path: VERTRIEB, change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {
      "process:fax": "Auftrag per Fax",
      "process:alt": "Alter Auftrag",
      "process:angebot": "Angebot",
      "org:vertrieb": "Vertrieb",
    },
    parents: {},
    steps: {},
    summaries: [summarizeOperation(operation)],
    canSubmit: true,
    ...overrides,
  };
}

/** A request the test answers later. */
function deferred<T>() {
  let release: (value: T) => void = () => undefined;
  const answer = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { answer, release: (value: T) => release(value) };
}

interface Answers {
  readonly preview?: (operation: EditOperation, count: number) => Response | Promise<Response>;
  readonly submit?: (count: number) => Response | Promise<Response> | undefined;
}

const OWN = proposal(12, { origin: "form", createdBy: KEYUSER.user });

async function open(dialog: DialogCase, user: Session, ref = "main", answers: Answers = {}) {
  const previews: PreviewEditsRequest[] = [];
  const proposals: CreateOperationsProposalRequest[] = [];
  const commits: CommitEditsRequest[] = [];
  const appended: CommitOperationsToProposalRequest[] = [];
  const at = encodeURIComponent(ref);
  const app = await renderApp({
    url: `/r/${at}/process/${dialog.process}`,
    session: user,
    refs: [
      ...REFS,
      { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Vorschlag 12" } },
    ],
    workspace: { result: small, files: FILES, commit: COMMIT },
    routes: (request: ApiRequest) => {
      if (request.method === "GET") {
        return request.url.startsWith("/api/v1/proposals?") ? json(200, page([OWN])) : undefined;
      }
      if (request.url === `/api/v1/refs/${at}/edits/preview`) {
        const body = request.body as PreviewEditsRequest;
        previews.push(body);
        const operation = body.operations[0] as EditOperation;
        return answers.preview?.(operation, previews.length) ?? json(200, planned(operation));
      }
      const submits = () => proposals.length + commits.length + appended.length;
      if (request.url === "/api/v1/proposals") {
        proposals.push(request.body as CreateOperationsProposalRequest);
        return answers.submit?.(submits()) ?? json(201, proposal(42, { origin: "form" }));
      }
      if (request.url === `/api/v1/refs/${at}/edits`) {
        commits.push(request.body as CommitEditsRequest);
        return (
          answers.submit?.(submits()) ??
          json(200, { ref, commit: "3".repeat(40), parent: BASE_COMMIT })
        );
      }
      if (request.url === "/api/v1/proposals/12/commits") {
        appended.push(request.body as CommitOperationsToProposalRequest);
        return answers.submit?.(submits()) ?? json(200, OWN);
      }
      return undefined;
    },
  });
  const opener = await shown(() =>
    screen.queryByRole("button", { name: dialog.fromMenu ? "Weitere Aktionen" : dialog.name }),
  );
  await app.user.click(opener);
  if (dialog.fromMenu) {
    await app.user.click(await screen.findByRole("menuitem", { name: dialog.name }));
  }
  const element = await screen.findByRole("dialog", { name: dialog.name });
  return { ...app, dialog: element, previews, proposals, commits, appended };
}

function button(dialog: HTMLElement, name: string): HTMLButtonElement {
  return within(dialog).getByRole("button", { name }) as HTMLButtonElement;
}

/** The names of the footer's buttons, in order. */
function footer(dialog: HTMLElement): (string | null)[] {
  const rows = dialog.querySelectorAll(".border-t");
  return [...(rows[rows.length - 1]?.querySelectorAll("button") ?? [])].map(
    (entry) => entry.textContent,
  );
}

function titleField(dialog: HTMLElement): HTMLInputElement {
  return within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }) as HTMLInputElement;
}

describe.each(CASES)("the %s dialog", (_, dialogCase) => {
  const { operation } = dialogCase;

  test("a Key-User proposes the previewed operation under the suggested title", async () => {
    const { user, dialog, proposals } = await open(dialogCase, KEYUSER);
    await previewSettled();
    expect(footer(dialog)).toEqual(["Abbrechen", "Vorschlag senden"]);
    const title = titleField(dialog).value;
    expect(title).not.toBe("");
    await user.click(button(dialog, "Vorschlag senden"));
    await within(dialog).findByText("Vorschlag gesendet");
    expect(proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title,
        target: "main",
        base: BASE_COMMIT,
        operations: [operation],
      },
    ]);
    expect(
      within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/42");
  });

  test("an Expert commits the previewed plan; the sent state closes the dialog", async () => {
    const { user, dialog, commits, proposals, router } = await open(dialogCase, EXPERT);
    await previewSettled();
    expect(footer(dialog)).toEqual(["Abbrechen", "Als Vorschlag speichern", "Speichern"]);
    await user.click(button(dialog, "Speichern"));
    await within(dialog).findByText("Gespeichert");
    expect(dialog.textContent).toContain("main steht jetzt auf 3333333.");
    expect(commits).toEqual([
      { operations: [operation], expectedHead: BASE_COMMIT, planHash: "planhash-519" },
    ]);
    expect(proposals).toEqual([]);
    await user.click(button(dialog, "Schließen"));
    await shown(() => (screen.queryByRole("dialog") === null ? true : null));
    await holds(() => currentPath(router) === dialogCase.after);
  });

  test("an Expert's alternative proposes; a typed title survives a new preview and is sent", async () => {
    // The first submit fails; "Erneut versuchen" then plans the preview again and sends nothing.
    const { user, dialog, proposals, previews } = await open(dialogCase, EXPERT, "main", {
      submit: (count) => (count === 1 ? apiErrorResponse(500, "internal_error") : undefined),
    });
    await previewSettled();
    await user.clear(titleField(dialog));
    await pasteInto(user, titleField(dialog), "Mein Titel");
    await user.click(button(dialog, "Als Vorschlag speichern"));
    await within(dialog).findByRole("alert");
    const before = previews.length;
    await user.click(button(dialog, "Erneut versuchen"));
    await holds(() => previews.length === before + 1);
    await previewSettled();
    expect(titleField(dialog).value).toBe("Mein Titel");
    expect(proposals).toHaveLength(1);
    await user.click(button(dialog, "Als Vorschlag speichern"));
    await within(dialog).findByText("Vorschlag gesendet");
    expect(proposals.map((body) => body.title)).toEqual(["Mein Titel", "Mein Titel"]);
    expect(proposals[1]?.operations).toEqual([operation]);
  });

  test("on the own proposal's ref a Key-User adds to it, without a title", async () => {
    const { user, dialog, appended } = await open(dialogCase, KEYUSER, "proposal/12");
    await previewSettled();
    expect(footer(dialog)).toEqual(["Abbrechen", "Zum Vorschlag hinzufügen"]);
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    await user.click(button(dialog, "Zum Vorschlag hinzufügen"));
    await within(dialog).findByText("Zum Vorschlag hinzugefügt");
    expect(appended).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [operation] },
    ]);
  });

  test("off until the preview is there, on a new error and for a proposal without a title", async () => {
    const preview = deferred<Response>();
    const waiting = await open(dialogCase, EXPERT, "main", {
      // Asked again on the newest state, since the page has another commit.
      preview: async () => (await preview.answer).clone(),
    });
    const both = ["Als Vorschlag speichern", "Speichern"];
    const off = (dialog: HTMLElement) => both.map((name) => button(dialog, name).disabled);
    /** The reason each button that is off names (`aria-describedby`). */
    const reasons = (dialog: HTMLElement) =>
      both.map((name) => {
        const id = button(dialog, name).getAttribute("aria-describedby");
        return id === null ? null : document.getElementById(id)?.textContent;
      });
    expect(off(waiting.dialog)).toEqual([true, true]);
    expect(within(waiting.dialog).getByText("Erst nach der Vorschau")).toBeTruthy();
    expect(reasons(waiting.dialog)).toEqual(["Erst nach der Vorschau", "Erst nach der Vorschau"]);
    preview.release(json(200, planned(operation)));
    await previewSettled();
    expect(off(waiting.dialog)).toEqual([false, false]);
    expect(within(waiting.dialog).queryByText("Erst nach der Vorschau")).toBeNull();
    expect(reasons(waiting.dialog)).toEqual([null, null]);
    // Without a title only the proposal waits.
    await waiting.user.clear(titleField(waiting.dialog));
    expect(off(waiting.dialog)).toEqual([true, false]);
    expect(reasons(waiting.dialog)).toEqual(["Erst einen Titel eingeben", null]);
    waiting.unmount();

    const refused = await open(dialogCase, EXPERT, "main", {
      preview: () => json(200, planned(operation, { introduced: [REF_ERROR], canSubmit: false })),
    });
    await previewSettled();
    expect(off(refused.dialog)).toEqual([true, true]);
    expect(reasons(refused.dialog)).toEqual(["Erst den Fehler beheben", "Erst den Fehler beheben"]);
  });

  test("a running submit holds the dialog: its label, the title and Escape", async () => {
    const answer = deferred<Response>();
    const { user, dialog, proposals } = await open(dialogCase, EXPERT, "main", {
      submit: () => answer.answer,
    });
    await previewSettled();
    await user.click(button(dialog, "Als Vorschlag speichern"));
    await holds(() => proposals.length === 1);
    expect(footer(dialog)).toEqual(["Abbrechen", "Wird gesendet …", "Speichern"]);
    for (const name of ["Abbrechen", "Wird gesendet …", "Speichern"]) {
      expect(button(dialog, name).disabled, name).toBe(true);
    }
    expect(titleField(dialog).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: dialogCase.name })).toBe(dialog);
    answer.release(json(201, proposal(42, { origin: "form" })));
    await within(dialog).findByText("Vorschlag gesendet");
  });

  test("a failed preview: 'Erneut versuchen' plans it once more and sends nothing", async () => {
    const { user, dialog, previews, commits } = await open(dialogCase, EXPERT, "main", {
      preview: (current, count) =>
        count === 1 ? apiErrorResponse(500, "internal_error") : json(200, planned(current)),
    });
    await previewSettled();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Erneut versuchen$/);
    expect(button(dialog, "Speichern").disabled).toBe(true);
    await user.click(button(dialog, "Erneut versuchen"));
    await holds(() => previews.length === 2);
    await previewSettled();
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(button(dialog, "Speichern").disabled).toBe(false);
    expect(commits).toEqual([]);
  });

  test("a plan that writes no file", async () => {
    const { dialog } = await open(dialogCase, EXPERT, "main", {
      preview: () => json(200, planned(operation, { files: [], canSubmit: false })),
    });
    await previewSettled();
    expect(within(dialog).queryByText("Die Änderung ändert nichts.") !== null).toBe(
      dialogCase.saysNothing,
    );
    expect(button(dialog, "Speichern").disabled).toBe(true);
  });
});
