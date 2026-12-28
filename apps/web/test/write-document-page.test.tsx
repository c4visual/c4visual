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
import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { saveLocale } from "../src/i18n";
import { type Drafts, guardDrafts, memoryDraftAdapter } from "../src/lib/drafts";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  type MockWorkspace,
  pasteInto,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { page, proposal } from "./proposal-fixtures";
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
    readonly workspace?: MockWorkspace;
    readonly workspaceLocale?: "de" | "en";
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

  /** Writes "Ware scannen" and answers what is sent as its declaration. */
  async function declared(
    { sent, routes }: ReturnType<typeof server>,
    more: Parameters<typeof open>[2] = {},
  ) {
    const { locale = "de" } = more;
    // Chosen by the person: else the page would speak the workspace's language.
    saveLocale(locale);
    const { user } = await open(NEW, routes, { ...more, locale });
    const save = locale === "en" ? "Save …" : "Speichern …";
    await pasteInto(user, await screen.findByRole("textbox", { name: "Name" }), "Ware scannen");
    await write(user, "Neu\n");
    const button = () => screen.getAllByRole<HTMLButtonElement>("button", { name: save })[0];
    await waitFor(() => expect(button()?.disabled).toBe(false));
    await user.click(button() as HTMLElement);
    const dialog = within(await screen.findByRole("dialog"));
    await previewSettled();
    const primary = /^(Als Vorschlag speichern|Save as proposal)$/;
    await user.click(await dialog.findByRole("button", { name: primary }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const [operation] = (sent[0]?.body.operations ?? []) as { id: string; file: string }[];
    return { id: operation?.id, file: operation?.file };
  }

  test("its folder follows the workspace's language, not the person's", async () => {
    expect(await declared(server({}), { locale: "en", workspaceLocale: "de" })).toEqual({
      id: "ware_scannen",
      file: "departments/lager/anleitungen/ware-scannen.md",
    });
  });

  test("a workspace in English has English folders for everybody", async () => {
    expect((await declared(server({}), { workspaceLocale: "en" })).file).toBe(
      "departments/lager/instructions/ware-scannen.md",
    );
  });

  test("two of one name do not meet when both proposals are merged", async () => {
    const made = server({});
    const routes = async (request: ApiRequest) =>
      request.url === "/api/v1/proposed-documents?target=main"
        ? json(200, {
            documents: [
              { proposal: 7, document: "document:lager.ware_scannen", name: "Ware scannen" },
              {
                proposal: 8,
                document: "document:lager.regeln",
                file: "departments/lager/anleitungen/ware-scannen-2.md",
              },
            ],
          })
        : made.routes(request);
    expect(await declared({ ...made, routes })).toEqual({
      id: "ware_scannen_3",
      file: "departments/lager/anleitungen/ware-scannen-3.md",
    });
  });

  test("offline the dialog opens all the same, and nothing is locked", async () => {
    const { routes } = server({});
    const { user } = await open(NEW, routes);
    await pasteInto(user, await screen.findByRole("textbox", { name: "Name" }), "Ware scannen");
    await write(user, "Neu\n");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    onlineManager.setOnline(false);
    try {
      await user.click(saveButton());
      await screen.findByRole("dialog", { name: "Dokument speichern" });
      const field = document.querySelector<HTMLTextAreaElement>("textarea[aria-label=Markdown]");
      expect(field?.disabled).toBe(false);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("without the list of files it says why nothing can be saved, and asks again", async () => {
    const { routes } = server({});
    let fails = true;
    const { user } = await open(NEW, async (request) =>
      fails && request.url === `/api/v1/refs/${COMMIT}/workspace`
        ? apiErrorResponse(500, "internal_error")
        : routes(request),
    );
    await pasteInto(user, await screen.findByRole("textbox", { name: "Name" }), "Ware scannen");
    await write(user, "Neu\n");
    expect(await screen.findByText("Die Liste der Dateien ließ sich nicht laden.")).toBeDefined();
    expect(saveButton().disabled).toBe(true);
    fails = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(screen.queryByText("Die Liste der Dateien ließ sich nicht laden.")).toBeNull();
  });

  test("a test case without its table gets a hint that stops nobody", async () => {
    const { routes } = server({});
    const { user } = await open(NEW, routes);
    await pasteInto(user, await screen.findByRole("textbox", { name: "Name" }), "Test");
    await user.selectOptions(screen.getByRole("combobox", { name: "Art" }), "Testfall");
    await screen.findByText(/fehlt noch die Tabelle/);
    await user.click(screen.getByRole("button", { name: "Testfall" }));
    // The empty table of the template is not filled in yet, and a second one would not help.
    expect(await screen.findByText(/noch kein Schritt eingetragen/)).toBeDefined();
    expect(screen.queryByText(/fehlt noch die Tabelle/)).toBeNull();
    expect(document.querySelector("[data-no-steps-table] button")).toBeNull();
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
          origin: "form",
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

  /** Gives the document a new name and a new text, and opens the dialog that saves both. */
  async function renameAndWrite(routes: ReturnType<typeof server>["routes"]) {
    const { user } = await open(EDIT, routes, { role: "expert" });
    await write(user, "Meins\n");
    await user.click(screen.getByRole("button", { name: "Angaben ändern" }));
    await pasteInto(user, screen.getByRole("textbox", { name: "Name" }), " am Tor");
    return user;
  }

  test("nor with a new name: the page says so and lets the person choose", async () => {
    const texts = { [SCAN]: "Alt\n" };
    const { sent, routes } = server(texts);
    const user = await renameAndWrite(routes);
    texts[SCAN] = "Deren Text\n";
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await user.click(saveButton());
    await screen.findByText("Der Text wurde inzwischen geändert.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(sent).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Texte vergleichen" }));
    const both = within(await screen.findByRole("dialog", { name: "Welcher Text gilt?" }));
    await user.click(both.getByRole("button", { name: "Meinen Text behalten" }));
    const dialog = await openSave(user);
    await user.click(await dialog.findByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    expect(sent[0]?.body).toMatchObject({
      operations: [{ op: "renameDocument", name: "Ware scannen am Tor" }],
      extraChanges: { upsert: [{ path: SCAN, content: "Meins\n" }] },
    });
  });

  test("the dialog opened again plans on the version as it is by then", async () => {
    const { routes } = server({ [SCAN]: "Alt\n" });
    let plans = 0;
    const user = await renameAndWrite(async (request) => {
      if (request.url.endsWith("/edits/preview")) plans += 1;
      return routes(request);
    });
    const dialog = await openSave(user);
    await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
    await openSave(user);
    expect(plans).toBe(2);
  });

  test("a stored text that cannot be read is a problem with a way on, not a wait without end", async () => {
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    let fails = true;
    const user = await renameAndWrite(async (request) =>
      fails && request.url.startsWith(`/api/v1/refs/${COMMIT}/documents/`)
        ? apiErrorResponse(404, "element_not_found")
        : routes(request),
    );
    const dialog = await openSave(user);
    const retry = await dialog.findByRole("button", { name: "Erneut versuchen" });
    fails = false;
    await user.click(retry);
    await user.click(await dialog.findByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    expect(sent).toHaveLength(1);
  });

  test("the text goes into the file that the newest version names", async () => {
    const newer = "5".repeat(40);
    const moved = "departments/lager/anleitungen/tor/scan.md";
    const files = new Map(FILES);
    const path = "departments/lager/lager.c4v";
    files.set(
      path,
      (FILES.get(path) as string).replace("anleitungen/scan", "anleitungen/tor/scan"),
    );
    const there = await compile(files, [documentFileOf(moved, "Alt\n")]);
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    const user = await renameAndWrite(async (request) => {
      // The page still has the older version; the plan is made on the newer one.
      if (request.url === `/api/v1/refs/${newer}/model`)
        return json(200, {
          commit: newer,
          model: there.model,
          stepSequences: there.stepSequences,
          bpmnCoverage: there.bpmnCoverage,
        });
      const answer = await routes(request);
      return request.url.endsWith("/edits/preview") && answer !== undefined
        ? json(200, { ...(await answer.json()), baseCommit: newer })
        : answer;
    });
    const dialog = await openSave(user);
    await waitFor(() =>
      expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Speichern" }).disabled).toBe(
        false,
      ),
    );
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await dialog.findByText("Gespeichert");
    expect(sent[0]?.body).toMatchObject({
      expectedHead: newer,
      extraChanges: { upsert: [{ path: moved, content: "Meins\n" }] },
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
    [{ code: "ref_not_found" }, "Vorschlag gesendet", /main gibt es inzwischen nicht mehr/],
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

describe("when nothing can be saved there any more", () => {
  const OWN = EDIT.replace("main", "proposal%2F12");
  /** The Key-User's own proposal: open, closed with its branch still there, or gone with it. */
  function proposalServer() {
    const { routes } = server({ [SCAN]: "Alt\n" });
    const at = { state: "open" as "open" | "closed" | "gone" | "unknown" };
    const mine = proposal(12, { createdBy: session().user });
    return {
      at,
      routes: async (request: ApiRequest) => {
        if (request.url.startsWith("/api/v1/proposals?") && at.state === "unknown")
          return apiErrorResponse(400, "bad_request");
        if (request.url.startsWith("/api/v1/proposals?"))
          return json(200, page(at.state === "open" ? [mine] : []));
        if (at.state === "gone" && request.url.startsWith("/api/v1/refs/proposal%2F12/"))
          return apiErrorResponse(404, "ref_not_found");
        return routes(request);
      },
    };
  }

  test("the own proposal is closed while writing: the text stays, and is there to copy later", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { at, routes } = proposalServer();
    const first = await open(OWN, routes, { drafts });
    await write(first.user, "Eine Stunde Arbeit\n");
    await waitFor(() => expect(adapter.size()).toBe(1));
    at.state = "closed";
    // What the badge's poll does once a colleague closed it.
    await act(() => first.queryClient.invalidateQueries({ queryKey: ["proposals", "mine"] }));
    expect(await screen.findByText(/Der Vorschlag ist inzwischen geschlossen\./)).toBeDefined();
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Markdown" });
    expect(field.value).toBe("Eine Stunde Arbeit\n");
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Dokument löschen" })).toBeNull();
    await first.user.click(screen.getAllByRole("button", { name: "Schließen" })[0] as HTMLElement);
    const leave = within(await screen.findByRole("dialog", { name: "Seite verlassen?" }));
    expect(leave.getByText(/lässt sich hier nicht mehr speichern/)).toBeDefined();
    first.unmount();

    for (const state of ["closed", "gone"] as const) {
      at.state = state;
      const { user, unmount } = await open(OWN, routes, { drafts });
      const kept = await screen.findByRole<HTMLTextAreaElement>("textbox", {
        name: "Text des Dokuments",
      });
      expect(kept.value).toBe("Eine Stunde Arbeit\n");
      expect(kept.readOnly).toBe(true);
      expect(screen.getByText(/Der Vorschlag ist inzwischen geschlossen\./)).toBeDefined();
      if (state === "gone") {
        await user.click(screen.getByRole("button", { name: "Entwurf verwerfen" }));
        expect(await screen.findByText(/Die Version proposal\/12 gibt es nicht/)).toBeDefined();
        await waitFor(() => expect(adapter.size()).toBe(0));
      }
      unmount();
    }
  });

  test("when nobody knows whose proposal it is, the draft is not offered to be thrown away", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { at, routes } = proposalServer();
    const first = await open(OWN, routes, { drafts });
    await write(first.user, "Eine Stunde Arbeit\n");
    await waitFor(() => expect(adapter.size()).toBe(1));
    first.unmount();
    at.state = "unknown";
    await open(OWN, routes, { drafts });
    expect(await screen.findByText(/Sie können hier keine Dokumente schreiben/)).toBeDefined();
    expect(screen.queryByText(/inzwischen geschlossen/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Entwurf verwerfen" })).toBeNull();
    expect(adapter.size()).toBe(1);
  });

  /** `main` after an Expert renamed the document's id, or deleted it. */
  async function later(change: (lager: string) => string): Promise<MockWorkspace> {
    const path = "departments/lager/lager.c4v";
    const files = new Map([...FILES, [path, change(FILES.get(path) as string)]]);
    const documents = new Map([
      [SCAN, "x\n"],
      [GUIDE, "x\n"],
    ]);
    return {
      result: await compile(
        files,
        [...documents].map(([file, text]) => documentFileOf(file, text)),
      ),
      files,
      commit: "4".repeat(40),
      documents,
    };
  }
  const renamed = () => later((lager) => lager.replace("document scan ", "document scannen "));
  const NEW_KEY = "document:lager.scannen";
  /** A draft of the document under its first key, and a server that knows where the document is now. */
  async function leftBehind(now: string | null) {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const { routes } = server({ [SCAN]: "Alt\n" });
    const first = await open(EDIT, routes, { drafts });
    await write(first.user, "Angefangen\n");
    await waitFor(() => expect(adapter.size()).toBe(1));
    first.unmount();
    return {
      adapter,
      drafts,
      routes: async (request: ApiRequest) =>
        request.url === "/api/v1/documents/document%3Alager.scan"
          ? json(200, {
              main: now === null ? null : { ref: "main", document: now, content: null },
              scenario: null,
            })
          : request.url.endsWith("/documents/document%3Alager.scannen")
            ? routes({ ...request, url: request.url.replace("scannen", "scan") })
            : routes(request),
    };
  }

  test.each([
    ["the old address", EDIT],
    ["the new one", EDIT.replace("lager.scan", "lager.scannen")],
  ])("a draft follows its renamed document: %s", async (_name, url) => {
    const { adapter, drafts, routes } = await leftBehind(NEW_KEY);
    const workspace = await renamed();
    const { user, router } = await open(url, routes, { drafts, workspace });
    expect(await screen.findByText("Entwurf wiederhergestellt.")).toBeDefined();
    expect(decodeURIComponent(router.state.location.pathname)).toBe(
      `/r/main/e/documents/${NEW_KEY}/edit`,
    );
    const text = await screen.findByRole("textbox", { name: "Text des Dokuments" });
    expect(text.textContent).toBe("Angefangen");
    expect(adapter.size()).toBe(1);
    const dialog = await openSave(user);
    await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
    await dialog.findByText("Vorschlag gesendet");
    await waitFor(() => expect(adapter.size()).toBe(0));
  });

  test("a draft under the new name is not overwritten: the old one is there to copy", async () => {
    const { adapter, drafts, routes } = await leftBehind(NEW_KEY);
    const [old] = await adapter.list("u-dirk");
    if (old === undefined) throw new Error("no draft");
    const slot = old.ref.replace("lager.scan", "lager.scannen");
    await drafts.replace("u-dirk", slot, { ...old, ref: slot });
    await open(EDIT, routes, { drafts, workspace: await renamed() });
    const kept = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Text des Dokuments",
    });
    expect(kept.value).toBe("Angefangen\n");
    expect(adapter.size()).toBe(2);
  });

  test("a draft of a deleted document is there to copy", async () => {
    const { drafts, routes } = await leftBehind(null);
    const workspace = await later((lager) =>
      lager.replace(/ {2}document scan [\s\S]*?\n {2}\}\n/, ""),
    );
    await open(EDIT, routes, { drafts, workspace });
    const kept = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Text des Dokuments",
    });
    expect(kept.value).toBe("Angefangen\n");
    expect(screen.getByText("Dieses Dokument gibt es nicht mehr.")).toBeDefined();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ware scannen bearbeiten");
  });
});

describe("who saves", () => {
  const OTHER = session({
    user: { id: "u-kim", displayName: "Kim" },
    role: "keyuser",
    departments: ["org:lager"],
  });
  const WRITER = session({ role: "keyuser", departments: ["org:lager"] });

  test.each([
    ["the text alone", false, "Speichern und freigeben", false],
    ["a new name too", true, "Speichern und freigeben", true],
    ["the text as a proposal", false, "Als Vorschlag speichern", true],
    ["a new name too as a proposal", true, "Als Vorschlag speichern", false],
  ])("nothing goes out for somebody else or nobody: %s", async (_name, renames, button, hears) => {
    const adapter = memoryDraftAdapter();
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    const { user, startSession, endSession, queryClient } = await open(EDIT, routes, {
      drafts: guardDrafts(() => adapter),
    });
    await write(user, "Neu\n");
    if (renames) {
      await user.click(screen.getByRole("button", { name: "Angaben ändern" }));
      await pasteInto(user, screen.getByRole("textbox", { name: "Name" }), " am Tor");
    }
    const dialog = await openSave(user);
    // In another tab of this browser: this page hears of it only when it asks for the session.
    startSession(OTHER);
    if (hears) await act(() => queryClient.refetchQueries({ queryKey: ["session"] }));
    await user.click(await dialog.findByRole("button", { name: button }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(/eine andere Person angemeldet/);
    endSession();
    await user.click(dialog.getByRole("button", { name: button }));
    await waitFor(() =>
      expect(dialog.getByRole("alert").textContent).toMatch(/^Ihre Sitzung ist beendet/),
    );
    expect(sent).toEqual([]);
    await waitFor(() => expect(adapter.size()).toBe(1));
    // The writer again: the same dialog goes on.
    startSession(WRITER);
    await user.click(dialog.getByRole("button", { name: button }));
    await dialog.findByText(button.startsWith("Als") ? "Vorschlag gesendet" : "Freigegeben");
    expect(sent).toHaveLength(1);
  });

  test("sent again after a lost answer, a changed text is the same request", async () => {
    const { sent, routes } = server({ [SCAN]: "Alt\n" });
    let lost = 2;
    const { user } = await open(EDIT, async (request) => {
      const answer = await routes(request);
      if (request.url.startsWith("/api/v1/proposals") && request.method === "POST" && lost-- > 0)
        throw new TypeError("Failed to fetch");
      return answer;
    });
    await write(user, "Neu\n");
    const dialog = await openSave(user);
    await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
    await user.click(await dialog.findByRole("button", { name: "Erneut versuchen" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    // Another title is another proposal.
    await dialog.findByRole("button", { name: "Erneut versuchen" });
    await pasteInto(user, dialog.getByRole("textbox"), "!");
    await user.click(dialog.getByRole("button", { name: "Als Vorschlag speichern" }));
    await dialog.findByText("Vorschlag gesendet");
    const [first, second, third] = sent.map(({ body }) => body.requestId);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  test.each(["Als Vorschlag speichern", "Speichern und freigeben"])(
    "it stays the same request when the version moved meanwhile: %s",
    async (button) => {
      const { sent, routes } = server({ [SCAN]: "Alt\n" });
      let lost = true;
      const { user } = await open(EDIT, async (request) => {
        const answer = await routes(request);
        if (request.method === "POST" && request.url.startsWith("/api/v1/proposals") && lost) {
          lost = false;
          throw new TypeError("Failed to fetch");
        }
        // Somebody commits something else to `main` before the second try.
        if (!lost && answer !== undefined && request.url.includes("/documents/"))
          return json(200, { ...(await answer.json()), commit: "4".repeat(40) });
        return answer;
      });
      await write(user, "Neu\n");
      const dialog = await openSave(user);
      await user.click(await dialog.findByRole("button", { name: button }));
      await user.click(await dialog.findByRole("button", { name: "Erneut versuchen" }));
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1]).toEqual(sent[0]);
    },
  );
});
