// The writing page (#568) in the app, with a server that plans with the engine: who gets there and from where, what each
// role sends, the draft of this browser, and another person's change of the same text. Typing in the visual editor is
// the E2E's (`e2e/writes/write-document.spec.ts`); here the text is written in the Markdown view.
import type {
  CreateAndMergeProposalResponse,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import { diff, documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type Drafts, guardDrafts, memoryDraftAdapter } from "../src/lib/drafts";
import { type ApiRequest, json, pasteInto, REFS, refInfo, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { previewSettled } from "./settle";

const COMMIT = "2".repeat(40);
const SCAN = "departments/lager/anleitungen/scan.md";
const GUIDE = "catalog/anleitungen/neustart.md";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {
  category erp
}
document neustart "Neustart" {
  kind system_guide
  file "anleitungen/neustart.md"
  describes erp
}
`,
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  local system liste "Scanliste" {
    category spreadsheet
  }
  process annehmen "Ware annehmen" {
    step scannen "Scannen" { role lagerist }
    step buchen "Buchen" { role lagerist }
  }
  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen step "scannen"
  }
}
`,
  ],
]);
const EDIT = "/r/main/e/documents/document%3Alager.scan/edit";
const NEW = "/r/main/instructions/new?process=process%3Aannehmen&step=buchen";

let result: CompileResult;
const rects = Range.prototype.getClientRects;
beforeAll(async () => {
  result = await compile(FILES, [documentFileOf(SCAN, "x\n"), documentFileOf(GUIDE, "x\n")]);
  // jsdom lays nothing out; the editor asks where the cursor is.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterAll(() => {
  Range.prototype.getClientRects = rects;
});

/** The server: `texts` can change under the page, as when another person saves. */
function server(texts: Record<string, string>, answer?: CreateAndMergeProposalResponse) {
  const closed = proposal(41, { origin: "form", status: "merged" });
  const sent: { readonly url: string; readonly body: Record<string, unknown> }[] = [];
  const routes = async (request: ApiRequest): Promise<Response | undefined> => {
    const text = /^\/api\/v1\/refs\/[^/]+\/documents\/([^/]+)$/.exec(request.url);
    if (text !== null) {
      const key = decodeURIComponent(text[1] ?? "");
      const path = key.endsWith("scan") ? SCAN : GUIDE;
      return json(200, {
        document: key,
        commit: COMMIT,
        text: texts[path] ?? null,
        pictures: [],
        approval: null,
        target: null,
        basis: [],
        standing: {
          changes: [],
          confirmation: null,
          comparable: true,
          noKeyUser: false,
          confirm: null,
        },
      });
    }
    if (request.method !== "POST") return undefined;
    if (request.url.endsWith("/edits/preview")) {
      const { operations, extraChanges } = request.body as PreviewEditsRequest;
      const applied = await applyOperations(FILES, operations, {
        documents: Object.entries(texts).map(([path, content]) => documentFileOf(path, content)),
        ...(extraChanges === undefined
          ? {}
          : { extraChanges: { upsert: extraChanges.upsert ?? [], delete: [] } }),
      });
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      const preview: EditPreview = {
        baseCommit: COMMIT,
        planHash: applied.planHash,
        files: [...applied.files.keys()].map((path) => ({ path, change: "modified" as const })),
        changes: diff(result.model, applied.result.model, {}),
        renamedKeys: {},
        introduced: [...applied.introduced],
        resolved: [...applied.resolved],
        names: {},
        parents: {},
        steps: {},
        summaries: [...applied.summaries],
        canSubmit: true,
      };
      return json(200, preview);
    }
    sent.push({ url: request.url, body: request.body as Record<string, unknown> });
    if (request.url === "/api/v1/proposals") return json(201, proposal(41, { origin: "form" }));
    if (request.url === "/api/v1/proposals/create-and-merge")
      return json(201, answer ?? { merged: true, proposal: closed, commit: "3".repeat(40) });
    if (request.url.endsWith("/edits"))
      return json(200, { ref: "main", commit: "3".repeat(40), parent: COMMIT });
    if (request.url.endsWith("/commits"))
      return json(201, { ref: "main", commit: "3".repeat(40), files: [] });
    return undefined;
  };
  return { sent, routes };
}

const open = (
  url: string,
  routes: ReturnType<typeof server>["routes"],
  more: {
    readonly role?: "viewer" | "keyuser" | "expert";
    readonly departments?: readonly `org:${string}`[];
    readonly drafts?: Drafts;
    readonly locale?: "de" | "en";
  } = {},
) => {
  const { role = "keyuser", departments = role === "keyuser" ? ["org:lager"] : [], ...rest } = more;
  return renderApp({
    url,
    session: session({ role, departments: [...departments] }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot")],
    workspace: {
      result,
      files: FILES,
      commit: COMMIT,
      documents: new Map([
        [SCAN, "x\n"],
        [GUIDE, "x\n"],
      ]),
    },
    routes,
    ...rest,
  });
};

type User = Awaited<ReturnType<typeof renderApp>>["user"];
/** Turns to the Markdown view and puts `text` in the place of what is there. */
async function write(user: User, text: string) {
  await user.click(await screen.findByRole("button", { name: "Markdown" }));
  const field = await screen.findByRole("textbox", { name: "Markdown" });
  await user.clear(field);
  await pasteInto(user, field, text);
}
const saveButton = () =>
  screen.getAllByRole<HTMLButtonElement>("button", { name: "Speichern …" })[0] as HTMLButtonElement;
async function openSave(user: User) {
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  await user.click(saveButton());
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await previewSettled();
  return dialog;
}

describe("a new document", () => {
  test("a Key-User proposes the text, the declaration and its step as one change", async () => {
    const { sent, routes } = server({});
    const { user, router } = await open(NEW, routes);
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(document.activeElement).toBe(name);
    expect(saveButton().disabled).toBe(true);
    await pasteInto(user, name, "Ware buchen");
    // The three beginnings hold headings only.
    await user.click(screen.getByRole("button", { name: "Arbeitsanweisung" }));
    const text = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    expect(
      within(text)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toEqual(["Wofür", "Voraussetzungen", "Schritte", "Wenn etwas nicht klappt"]);
    await write(user, "* Menge **eintragen**\n");
    const dialog = await openSave(user);
    // Said before anything is stored for good.
    expect(dialog.getByText(/Namen und Kundendaten/)).toBeDefined();
    await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
    await dialog.findByText("Vorschlag gesendet");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({
      source: "operations",
      target: "main",
      operations: [
        {
          op: "addDocument",
          department: "org:lager",
          name: "Ware buchen",
          id: "ware_buchen",
          kind: "work_instruction",
          file: "departments/lager/anleitungen/ware-buchen.md",
          describes: [{ target: "process:annehmen", step: "buchen" }],
        },
      ],
      // In the one form the app writes.
      extraChanges: {
        upsert: [
          {
            path: "departments/lager/anleitungen/ware-buchen.md",
            content: "- Menge **eintragen**\n",
          },
        ],
      },
    });
    await user.click(dialog.getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/r/main/instructions"));
  });

  test("a test case without its table gets a hint that stops nobody", async () => {
    const { routes } = server({});
    const { user } = await open(NEW, routes);
    await pasteInto(user, await screen.findByRole("textbox", { name: "Name" }), "Test");
    await user.selectOptions(screen.getByRole("combobox", { name: "Art" }), "Testfall");
    const hint = await screen.findByText(/fehlt noch die Tabelle/);
    await user.click(screen.getByRole("button", { name: "Testfall" }));
    // The empty table of the template is not filled in yet.
    expect(hint.isConnected).toBe(true);
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });

  test("an Expert writes a guide from a system's page; a local one offers none", async () => {
    const { routes } = server({});
    const { user, router } = await open("/r/main/e/element%3Aerp", routes, { role: "expert" });
    await user.click(await screen.findByRole("link", { name: "Dokument schreiben" }));
    const system = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "System, Zuordnung 1",
    });
    expect(system.value).toBe("element:erp");
    expect(within(system).queryByText("Scanliste")).toBeNull();
    await act(() =>
      router.navigate({
        to: "/r/$ref/e/$key",
        params: { ref: "main", key: "element:lager.liste" },
      }),
    );
    await screen.findByRole("heading", { level: 1, name: /Scanliste/ });
    expect(screen.queryByRole("link", { name: "Dokument schreiben" })).toBeNull();
  });

  test.each([
    ["a viewer", NEW, { role: "viewer" as const }],
    ["another department's Key-User", NEW, { departments: ["org:zoll" as const] }],
    ["a snapshot", NEW.replace("main", "snapshot%2Falt"), {}],
    ["a guide for a Key-User", "/r/main/instructions/new?about=element%3Aerp", {}],
  ])("%s gets no page to write on", async (_name, url, who) => {
    const { routes } = server({});
    await open(url, routes, who);
    expect(await screen.findByText(/Sie können hier keine Dokumente schreiben/)).toBeDefined();
  });
});

describe("a document that is there", () => {
  test("nothing changed is nothing to save, also after a look at the Markdown", async () => {
    const { routes } = server({ [SCAN]: "Titel\n=====\n\n* eins\n* zwei\n" });
    const { user } = await open(EDIT, routes);
    await screen.findByRole("textbox", { name: "Text des Dokuments" });
    await user.click(screen.getByRole("button", { name: "Markdown" }));
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" });
    expect(field.value).toBe("# Titel\n\n- eins\n- zwei\n");
    expect(saveButton().disabled).toBe(true);
    expect(screen.getAllByText("Noch nichts geändert").length).toBeGreaterThan(0);
  });

  test("an Expert saves a corrected text on the version it was read from", async () => {
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    const { user } = await open(EDIT, routes, { role: "expert" });
    await write(user, "Neu\n");
    const dialog = await openSave(user);
    expect(dialog.getByRole("button", { name: "Als Vorschlag speichern" })).toBeDefined();
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    expect(sent).toEqual([
      {
        url: "/api/v1/refs/main/commits",
        body: {
          expectedParent: COMMIT,
          changes: { upsert: [{ path: SCAN, content: "Neu\n" }], delete: [] },
          message: "Text von „Ware scannen“ ändern",
          origin: "editor",
        },
      },
    ]);
  });

  test("a new name and a corrected text go together", async () => {
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    const { user } = await open(EDIT, routes);
    await write(user, "Neu\n");
    await user.click(screen.getByRole("button", { name: "Angaben ändern" }));
    await pasteInto(user, screen.getByRole("textbox", { name: "Name" }), " am Tor");
    const dialog = await openSave(user);
    await user.click(await dialog.findByRole("button", { name: "Als Vorschlag speichern" }));
    await dialog.findByText("Vorschlag gesendet");
    expect(sent[0]?.body).toMatchObject({
      base: COMMIT,
      operations: [
        { op: "renameDocument", document: "document:lager.scan", name: "Ware scannen am Tor" },
      ],
      extraChanges: { upsert: [{ path: SCAN, content: "Neu\n" }] },
    });
  });

  test("another person's text is never overwritten unasked", async () => {
    const texts = { [SCAN]: "Alt\n" };
    const { sent, routes } = server(texts);
    const { user } = await open(EDIT, routes, { role: "expert" });
    await write(user, "Meins\n");
    texts[SCAN] = "Deren Text\n";
    const dialog = await openSave(user);
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await screen.findByText("Der Text wurde inzwischen geändert.");
    expect(sent).toEqual([]);
    expect(saveButton().disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Texte vergleichen" }));
    const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
    expect(await both.findByText("Deren Text")).toBeDefined();
    expect(await both.findByText("Meins")).toBeDefined();
    await user.click(both.getByRole("button", { name: "Meinen Text behalten" }));
    const again = await openSave(user);
    await user.click(again.getByRole("button", { name: "Speichern" }));
    await again.findByText("Gespeichert");
    expect(sent[0]?.body.changes).toEqual({
      upsert: [{ path: SCAN, content: "Meins\n" }],
      delete: [],
    });
  });

  test("what was written is back after the tab was closed, and gone once it is saved", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { routes } = server({ [SCAN]: "Alt\n" });
    const first = await open(EDIT, routes, { role: "expert", drafts });
    await write(first.user, "Angefangen\n");
    await waitFor(() => expect(adapter.size()).toBe(1));
    first.unmount();
    const { user } = await open(EDIT, routes, { role: "expert", drafts });
    expect(await screen.findByText("Entwurf wiederhergestellt.")).toBeDefined();
    const text = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    expect(text.textContent).toBe("Angefangen");
    const dialog = await openSave(user);
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    await waitFor(() => expect(adapter.size()).toBe(0));
  });

  test("deleting it is one operation", async () => {
    const { sent, routes } = server({ [SCAN]: "Alt\n", [GUIDE]: "x\n" });
    const { user } = await open(EDIT, routes, { role: "expert" });
    await user.click(await screen.findByRole("button", { name: "Dokument löschen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Dokument löschen" }));
    await previewSettled();
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    expect(sent[0]?.body.operations).toEqual([
      { op: "removeDocument", document: "document:lager.scan" },
    ]);
  });

  test("in English no word is left in German", async () => {
    const { routes } = server({ [SCAN]: "Text\n" });
    const { user, container } = await open(EDIT, routes, { locale: "en" });
    await screen.findByRole("textbox", { name: "Text of the document" });
    await user.click(screen.getByRole("button", { name: "Change details" }));
    const names = [...container.querySelectorAll("main button, main label, main [aria-label]")].map(
      (element) => element.getAttribute("aria-label") ?? element.textContent,
    );
    expect(names).toContain("Insert table");
    expect(names.join(" ")).not.toMatch(/[äöüß]|Zuordnung|einfügen|Speichern/);
  });
});

describe("saving and approving in one step (ADR-0051)", () => {
  const SAVE = "Speichern und freigeben";
  const saveText = async (
    more: Parameters<typeof open>[2],
    answer?: CreateAndMergeProposalResponse,
  ) => {
    const made = server({ [SCAN]: "# Alt\n" }, answer);
    const { user, router } = await open(EDIT, made.routes, more);
    await write(user, "# Neu\n");
    return { ...made, user, router, dialog: await openSave(user) };
  };

  test("a Key-User of the department, beside „Als Vorschlag speichern“", async () => {
    const { sent, user, router, dialog } = await saveText({});
    expect(
      dialog.getByText(/Als Key-User von Lager können Sie den Text gleich freigeben/),
    ).toBeDefined();
    expect(dialog.getByRole("button", { name: "Als Vorschlag speichern" })).toBeDefined();
    await user.click(dialog.getByRole("button", { name: SAVE }));
    await dialog.findByText("Freigegeben");
    expect(dialog.queryByText(/können Sie den Text gleich freigeben/)).toBeNull();
    expect(
      dialog.getByText(/Vorschlag #41 hält fest, dass Sie sie geschrieben und freigegeben haben/),
    ).toBeDefined();
    expect(sent).toMatchObject([
      {
        url: "/api/v1/proposals/create-and-merge",
        body: {
          target: "main",
          baseCommit: COMMIT,
          origin: "form",
          changes: { upsert: [{ path: SCAN, content: "# Neu\n" }], delete: [] },
        },
      },
    ]);
    await user.click(dialog.getByRole("button", { name: "Schließen" }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/r/main/e/documents/document%3Alager.scan"),
    );
  });

  test.each([
    [{ code: "ref_changed" }, "Gesendet, noch nicht freigegeben", /main hat sich gerade geändert/],
    [
      { code: "forbidden", details: { reason: "role", expertsOnly: "content" } },
      "Gesendet, noch nicht freigegeben",
      /mehr als die Dokumente Ihrer Abteilung/,
    ],
    [{ code: "compile_errors" }, "Gesendet, noch nicht freigegeben", /neue Fehler/],
    // Nobody knows whether it is in, so nothing claims that it is not.
    [{ code: "internal_error" }, "Vorschlag gesendet", /Ob der Text schon gilt/],
    [{ code: "proposal_not_open" }, "Vorschlag gesendet", /ist schon geschlossen/],
  ] as const)(
    "a merge refused with %o stays a proposal, and the dialog says why",
    async (refused, chip, why) => {
      const { dialog, user } = await saveText(
        {},
        {
          merged: false,
          proposal: proposal(41, { origin: "form" }),
          refused: { message: "", ...refused },
        },
      );
      await user.click(dialog.getByRole("button", { name: SAVE }));
      await dialog.findByText(chip);
      expect(dialog.getByText(why)).toBeDefined();
      expect(dialog.getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href")).toContain(
        "/41",
      );
    },
  );

  test("not for an Expert, who saves directly", async () => {
    const { dialog } = await saveText({ role: "expert", departments: ["org:lager"] });
    expect(dialog.queryByRole("button", { name: SAVE })).toBeNull();
    expect(dialog.getByRole("button", { name: "Speichern" })).toBeDefined();
  });
});
