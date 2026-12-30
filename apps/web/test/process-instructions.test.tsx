// „Anleitungen“ beside the diagram (#561): the rail's second tab with the documents of the process and of its steps in
// order, the chosen step's text read in place, what a change of the tab keeps, the marks on the steps, the presentation
// bar, and the rail on a scenario and in a proposal, where there are no comments. BpmnView is a stub that records its
// props, as in process-comments.test.tsx.
import type {
  DocumentStatesResponse,
  DocumentTextResponse,
  ProcessComment,
} from "@c4visual/api-contract";
import type { BpmnViewHandle, BpmnViewProps } from "@c4visual/diagram-ui";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { processDocuments } from "../src/features/documents/process-documents";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { queriesSettled, viewsSettled } from "./settle";

const bpmn = vi.hoisted(() => ({ props: undefined as BpmnViewProps | undefined }));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  const { useImperativeHandle } = await import("react");
  return {
    ...actual,
    BpmnView: (props: BpmnViewProps) => {
      bpmn.props = props;
      useImperativeHandle(props.ref, () => null as unknown as BpmnViewHandle);
      return <div data-testid="bpmn-view" />;
    },
  };
});

const COMMIT = "5555555555555555555555555555555555555555";
const HASH = "b".repeat(64);
const SCENARIO = "scenario/neues-erp";
const PROPOSAL = "proposal/7";
const SNAPSHOT = "snapshot/ist";

/** Drawn from the right to the left in the file: the order is the flow's, not the file's or the ids'. */
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="x">
  <bpmn:process id="P">
    <bpmn:task id="A_ablegen" name="Ablegen"><bpmn:incoming>f3</bpmn:incoming></bpmn:task>
    <bpmn:task id="M_versenden" name="Versenden"><bpmn:incoming>f2</bpmn:incoming><bpmn:outgoing>f3</bpmn:outgoing></bpmn:task>
    <bpmn:task id="S_pruefen" name="Prüfen"><bpmn:incoming>f1</bpmn:incoming><bpmn:outgoing>f2</bpmn:outgoing></bpmn:task>
    <bpmn:task id="Z_erfassen" name="Erfassen"><bpmn:outgoing>f1</bpmn:outgoing></bpmn:task>
    <bpmn:sequenceFlow id="f1" sourceRef="Z_erfassen" targetRef="S_pruefen" />
    <bpmn:sequenceFlow id="f2" sourceRef="S_pruefen" targetRef="M_versenden" />
    <bpmn:sequenceFlow id="f3" sourceRef="M_versenden" targetRef="A_ablegen" />
  </bpmn:process>
</bpmn:definitions>
`;
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster GmbH" {}\nsystem erp "ERP" {}\n'],
  ["catalog/value-streams.c4v", 'valueStream auftrag "Auftrag" {\n  stage kern "Kern"\n}\n'],
  ["departments/vertrieb/angebot.bpmn", BPMN],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  process angebot "Angebot" {
    bpmn "angebot.bpmn"
    step Z_erfassen "Erfassen" { system erp }
    step S_pruefen "Prüfen" { system erp }
    step M_versenden "Versenden" { system erp calls versand }
  }
  process versand "Versand" {
    step packen "Packen" { manual }
    step laden "Laden" { manual }
    step melden "Melden" { manual }
  }
  process leer "Reklamation" {
    stage auftrag.kern
    step annehmen "Annehmen" { manual }
  }
  process still "Archiv" {
    step suchen "Suchen" { manual }
  }
  document ueberblick "Überblick" {
    kind work_instruction
    file "ueberblick.md"
    describes angebot
  }
  document ablegen "Ablegen im Archiv" {
    kind work_instruction
    file "ablegen.md"
    describes angebot step "A_ablegen"
  }
  document erfassen "Erfassen im ERP" {
    kind work_instruction
    file "erfassen.md"
    describes angebot step "Z_erfassen"
  }
  document maske "Maske im DMS" {
    kind work_instruction
    url "https://dms.example/a/1"
    describes angebot step "Z_erfassen"
  }
  document pruefen "Prüfen im ERP" {
    kind work_instruction
    file "pruefen.md"
    describes angebot step "S_pruefen"
  }
  document laden "Laden mit dem Stapler" {
    kind work_instruction
    file "laden.md"
    describes versand step "laden"
  }
  document packen "Packen am Tisch" {
    kind work_instruction
    file "packen.md"
    describes versand step "packen"
  }
}
`,
  ],
]);
const texts = new Map(
  ["ueberblick", "ablegen", "erfassen", "pruefen", "laden", "packen"].map((id) => [
    `departments/vertrieb/${id}.md`,
    `# Text ${id}\n\nSo geht ${id}.\n\n![Maske](picture:${HASH})\n`,
  ]),
);

let result: CompileResult;
beforeAll(async () => {
  result = await compile(
    files,
    [...texts].map(([path, text]) => documentFileOf(path, text)),
  );
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});

beforeEach(() => localStorage.setItem("c4v.processComments.rail", "open"));

function processOf(id: string) {
  const element = result.model.elements[`process:${id}`];
  if (element?.kind !== "process") throw new Error(`no process ${id}`);
  return element;
}

const COMMENT: ProcessComment = {
  id: "1",
  process: "process:angebot",
  kind: "note",
  state: "open",
  body: "Rabatt fehlt",
  author: { id: "u-anna", displayName: "Anna Huber" },
  createdAt: "2026-12-01T09:00:00.000Z",
  commit: COMMIT,
  changedSince: false,
  stateChangedBy: null,
  stateChangedAt: null,
  replies: [],
  canResolve: false,
  canDelete: false,
};

async function open(
  options: {
    ref?: string;
    process?: string;
    search?: string;
    approval?: DocumentTextResponse["approval"];
    /** Another compile result of the same files. */
    result?: CompileResult;
    role?: "viewer" | "expert";
    /** The answer to a new comment waits for it. */
    saved?: () => Promise<void>;
    states?: DocumentStatesResponse["documents"];
    /** Names of the knowledge sources of whatever is asked for. */
    sources?: readonly string[];
    /** The answer with them waits for it. */
    asking?: Promise<void>;
  } = {},
) {
  const written: unknown[] = [];
  const read: string[] = [];
  const asked: string[] = [];
  const ref = options.ref ?? "main";
  const app = await renderApp({
    url: `/r/${encodeURIComponent(ref)}/process/${options.process ?? "angebot"}${options.search ?? ""}`,
    refs: [...REFS, refInfo(SCENARIO, "scenario"), refInfo(PROPOSAL, "proposal")],
    workspace: { result: options.result ?? result, files, commit: COMMIT, documents: texts },
    ...(options.role === undefined ? {} : { session: session({ role: options.role }) }),
    routes: async ({ method, url, body }: ApiRequest) => {
      if (url.startsWith("/api/v1/knowledge/sources?")) {
        asked.push(new URL(url, "http://localhost").searchParams.get("element") ?? "");
        await options.asking;
        const about = { element: "element:erp", ai: false, details: null };
        const id = (at: number) => `0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a000${at}`;
        return json(200, {
          sources: (options.sources ?? []).map((name, at) => ({ ...about, id: id(at), name })),
        });
      }
      if (url.endsWith("/documents/states")) {
        return json(200, { commit: COMMIT, documents: options.states ?? [] });
      }
      const text = /\/documents\/([^/]+)$/.exec(url);
      if (text !== null) {
        const document = decodeURIComponent(text[1] ?? "") as DocumentTextResponse["document"];
        read.push(document);
        return json(200, {
          document,
          commit: COMMIT,
          text: texts.get(`departments/vertrieb/${document.split(".")[1]}.md`) ?? null,
          pictures: [
            {
              hash: HASH,
              state: "stored",
              url: `/api/v1/pictures/${HASH}`,
              type: "image/png",
              width: 640,
              height: 480,
            },
          ],
          approval:
            options.approval === undefined
              ? {
                  state: "approved",
                  person: "Kai Keyuser",
                  at: "2026-12-12T09:00:00.000Z",
                  commit: COMMIT,
                  channel: "rest",
                }
              : options.approval,
          target: null,
          basis: [],
          standing: {
            changes: [],
            confirmation: null,
            comparable: true,
            noKeyUser: false,
            confirm: null,
          },
        } satisfies DocumentTextResponse);
      }
      if (!url.startsWith("/api/v1/process-comments")) return undefined;
      if (method === "GET") return json(200, { commit: COMMIT, comments: [COMMENT] });
      written.push(body);
      await options.saved?.();
      return json(201, { ...COMMENT, id: "9" });
    },
  });
  await viewsSettled(app.queryClient);
  if (options.asking === undefined) await queriesSettled(app.queryClient);
  return { ...app, written, read, asked };
}

const rail = () => screen.getByRole("region", { name: "Kommentare und Anleitungen" });
const tab = (name: RegExp) => within(rail()).getByRole("tab", { name });
/** The visible cards: name → whether the text is open. */
const cards = (within_: ParentNode = document) =>
  [...within_.querySelectorAll<HTMLElement>("[data-listed-document]")].map((card) => [
    card.dataset.listedDocument?.split(".")[1],
    card.querySelector("button")?.getAttribute("aria-expanded") === "true",
  ]);
const choose = (id: string) => act(async () => bpmn.props?.onTaskSelect?.(id));

describe("the documents of a process", () => {
  test("the process first, then the steps as the process runs, a called process's behind the step's own", () => {
    const { groups, count, perStep, missing } = processDocuments(result, processOf("angebot"));
    expect(
      groups.map(({ step, documents }) => [
        step?.name,
        ...documents.map(({ document, from }) => [document.name, from?.name]),
      ]),
    ).toEqual([
      [undefined, ["Überblick", undefined]],
      ["Erfassen", ["Erfassen im ERP", undefined], ["Maske im DMS", undefined]],
      ["Prüfen", ["Prüfen im ERP", undefined]],
      // „Packen“ comes before „Laden“ in the called process, whatever the ids say.
      ["Versenden", ["Packen am Tisch", "Versand"], ["Laden mit dem Stapler", "Versand"]],
      ["Ablegen", ["Ablegen im Archiv", undefined]],
    ]);
    expect(count).toBe(7);
    expect(Object.fromEntries(perStep)).toEqual({
      Z_erfassen: 2,
      S_pruefen: 1,
      M_versenden: 2,
      A_ablegen: 1,
    });
    expect(missing).toBe(false);
  });

  test("a step that is gone keeps its document in the list, but cannot be chosen", async () => {
    const changed = new Map(files);
    changed.set(
      "departments/vertrieb/vertrieb.c4v",
      (files.get("departments/vertrieb/vertrieb.c4v") ?? "").replace(
        'describes angebot step "S_pruefen"',
        'describes angebot step "weg"',
      ),
    );
    const other = await compile(
      changed,
      [...texts].map(([path, text]) => documentFileOf(path, text)),
    );
    const process = other.model.elements["process:angebot"];
    if (process?.kind !== "process") throw new Error("no process");
    expect(processDocuments(other, process).groups.at(-1)?.step).toEqual({
      id: "weg",
      name: "weg",
      shown: false,
      gone: true,
    });
  });
});

describe("„Anleitungen“ in the rail", () => {
  test("the second tab lists everything without a chosen step and is found again in this browser", async () => {
    const { user, read, unmount } = await open();
    expect(tab(/^Kommentare/).getAttribute("aria-selected")).toBe("true");
    expect(tab(/^Anleitungen/).textContent).toBe("Anleitungen (7)");
    // The keyboard changes the tab, and the focus goes with it.
    tab(/^Kommentare/).focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tab(/^Anleitungen/));
    const panel = within(rail()).getByRole("tabpanel", { name: /^Anleitungen/ });
    expect(
      within(panel)
        .getAllByRole("heading", { level: 3 })
        .map(({ textContent }) => textContent),
    ).toEqual([
      "Zum ganzen Prozess",
      "Schritt „Erfassen“",
      "Schritt „Prüfen“",
      "Schritt „Versenden“",
      "Schritt „Ablegen“",
    ]);
    expect(cards(panel).every(([, open]) => open === false)).toBe(true);
    expect(within(panel).getAllByText(/aus dem Prozess „Versand“/)).toHaveLength(2);
    expect(read).toEqual([]);
    unmount();
    await open();
    expect(tab(/^Anleitungen/).getAttribute("aria-selected")).toBe("true");
  });

  test("a chosen step shows only its documents, the text of a single one at once", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { user, read } = await open();
    await choose("S_pruefen");
    expect(cards()).toEqual([["pruefen", true]]);
    expect(await screen.findByText("So geht pruefen.")).toBeTruthy();
    expect(screen.getByText("Freigegeben von Kai Keyuser am 12.12.2026")).toBeTruthy();
    expect(read).toEqual(["document:vertrieb.pruefen"]);
    const link = within(rail()).getByRole("link", { name: "Öffnen: Prüfen im ERP" });
    expect(link.getAttribute("href")).toBe("/r/main/e/documents/document%3Avertrieb.pruefen");
    // The picture enlarges without leaving the page.
    await user.click(screen.getByRole("button", { name: "Bild vergrößern: Maske" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Bild" })).getByRole("button", {
        name: "Schließen",
      }),
    );
    // Two documents: which one, the reader says.
    await choose("Z_erfassen");
    expect(cards()).toEqual([
      ["erfassen", false],
      ["maske", false],
    ]);
    await user.click(within(rail()).getByRole("button", { name: /^Maske im DMS/ }));
    expect(
      within(rail())
        .getByRole("link", { name: /Im anderen System öffnen/ })
        .getAttribute("href"),
    ).toBe("https://dms.example/a/1");
    // A called process's documents stand with the step.
    await choose("M_versenden");
    expect(cards().map(([id]) => id)).toEqual(["packen", "laden"]);
  });

  test("below a step's documents one link leads to the knowledge about its system, with what there is", async () => {
    const { user, asked } = await open({ sources: ["Hersteller-Wiki"] });
    const way = () => within(rail()).queryByRole("link", { name: "Wissen zu ERP" });
    // Only the comments are seen: nobody is asked about any system.
    expect(asked).toEqual([]);
    await user.click(tab(/^Anleitungen/));
    // The page marks its first step, and nobody has clicked on it (#806). The list stays the whole one.
    expect(bpmn.props?.highlighted).toEqual(["Z_erfassen"]);
    expect(cards()).toHaveLength(7);
    await waitFor(() => expect(way()?.parentElement?.textContent).toContain("1 Wissensquelle"));
    // Those of the steps in it, each once.
    expect(way()?.parentElement?.textContent).toMatch(
      /Wissen zu ERP \d+ Dokumente, 1 Wissensquelle$/,
    );
    expect(way()?.getAttribute("href")).toBe("/r/main/e/element%3Aerp#knowledge");
    // Among the documents of that step, whose name stands above them.
    const group = () => way()?.closest<HTMLElement>("[data-document-group]")?.dataset.documentGroup;
    expect(group()).toBe("Z_erfassen");
    await choose("S_pruefen");
    expect(group()).toBe("S_pruefen");
    expect(asked).toEqual(["element:erp"]);
    // A drawn task without a step has no system.
    await choose("A_ablegen");
    expect(way()).toBeNull();
  });

  test.each([
    ["with a source", ["Hersteller-Wiki"]],
    ["without one", []],
  ])(
    "a process without a document, its marked step in a system %s: „keine Dokumente“ only where there is nothing",
    async (_, sources) => {
      localStorage.setItem("c4v.processRail.tab", "instructions");
      const vertrieb = "departments/vertrieb/vertrieb.c4v";
      const other = await compile(
        new Map(files)
          .set("catalog/mes.c4v", 'system mes "MES" {}\n')
          .set(
            vertrieb,
            (files.get(vertrieb) ?? "").replace(
              'step suchen "Suchen" { manual }',
              'step suchen "Suchen" { system mes }',
            ),
          ),
        [...texts].map(([path, text]) => documentFileOf(path, text)),
      );
      const answered = Promise.withResolvers<void>();
      await open({ process: "still", result: other, sources, asking: answered.promise });
      const none = () => within(rail()).queryByText("Zu diesem Prozess gibt es keine Dokumente.");
      // Not while nobody knows yet.
      expect(none()).toBeNull();
      await act(async () => answered.resolve());
      if (sources.length > 0) {
        const way = await within(rail()).findByRole("link", { name: "Wissen zu MES" });
        expect(none()).toBeNull();
        expect(way.closest("section")?.querySelector("h3")?.textContent).toBe("Schritt „Suchen“");
      } else {
        await waitFor(() => expect(none()).toBeTruthy());
        expect(within(rail()).queryByRole("link", { name: "Wissen zu MES" })).toBeNull();
      }
    },
  );

  test("where the marked step has no document of its own, its knowledge stands first, below its name", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const vertrieb = "departments/vertrieb/vertrieb.c4v";
    const source = (files.get(vertrieb) ?? "").replaceAll(
      'describes angebot step "Z_erfassen"',
      'describes angebot step "S_pruefen"',
    );
    const other = await compile(
      new Map(files).set(vertrieb, source),
      [...texts].map(([path, text]) => documentFileOf(path, text)),
    );
    const { user } = await open({ result: other });
    expect(bpmn.props?.highlighted).toEqual(["Z_erfassen"]);
    const headings = () =>
      within(rail())
        .getAllByRole("heading", { level: 3 })
        .map(({ textContent }) => textContent);
    const way = () => within(rail()).getByRole("link", { name: "Wissen zu ERP" });
    expect(headings().slice(0, 2)).toEqual(["Schritt „Erfassen“", "Zum ganzen Prozess"]);
    expect(way().closest("section")?.querySelector("h3")?.textContent).toBe("Schritt „Erfassen“");
    // Chosen, its name is the heading of the whole panel, and stands there once.
    await choose("Z_erfassen");
    expect(headings()).toEqual(["Schritt „Erfassen“"]);
    expect(way()).toBeTruthy();
    await user.click(within(rail()).getByRole("button", { name: /^Alle Anleitungen/ }));
    expect(headings().slice(0, 2)).toEqual(["Schritt „Erfassen“", "Zum ganzen Prozess"]);
  });

  test("„Alle Anleitungen“ widens the list and keeps the focus; the same step chosen again narrows it", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { user } = await open();
    await choose("S_pruefen");
    await user.click(within(rail()).getByRole("button", { name: "Alle Anleitungen (7)" }));
    expect(cards()).toHaveLength(7);
    expect(document.activeElement).toBe(within(rail()).getByRole("group", { name: "Anleitungen" }));
    await choose("S_pruefen");
    expect(cards()).toEqual([["pruefen", true]]);
  });

  test("a document opened from the whole list chooses its step: the comment is noted there, and typed text stays", async () => {
    const { user, written, read } = await open();
    await user.click(within(rail()).getByLabelText("Kommentar zum Prozess"));
    await user.paste("Absatz 2 stimmt nicht mehr");
    await user.selectOptions(within(rail()).getByLabelText("Art"), "problem");
    await user.click(tab(/^Anleitungen/));
    const card = within(rail()).getByRole("button", { name: /^Erfassen im ERP/ });
    await user.click(card);
    // The card stays the same one, open and with the focus, while the list narrows around it.
    expect(document.activeElement).toBe(card);
    expect(card.getAttribute("aria-expanded")).toBe("true");
    expect(cards()).toEqual([
      ["erfassen", true],
      ["maske", false],
    ]);
    expect(await screen.findByText("So geht erfassen.")).toBeTruthy();
    expect(bpmn.props?.highlighted).toEqual(["Z_erfassen"]);

    await user.click(tab(/^Kommentare/));
    const field = within(rail()).getByLabelText<HTMLTextAreaElement>("Kommentar zu „Erfassen“");
    expect(field.value).toBe("Absatz 2 stimmt nicht mehr");
    // Collapsing the rail keeps it too.
    await user.click(
      within(rail()).getByRole("button", { name: "Kommentare und Anleitungen einklappen" }),
    );
    await user.click(
      within(rail()).getByRole("button", {
        name: "Kommentare und Anleitungen aufklappen, 1 offener Kommentar, 7 Anleitungen",
      }),
    );
    expect(within(rail()).getByLabelText<HTMLTextAreaElement>(/^Kommentar zu „/).value).toBe(
      "Absatz 2 stimmt nicht mehr",
    );
    await user.click(within(rail()).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() =>
      expect(written).toEqual([
        {
          process: "process:angebot",
          step: "Z_erfassen",
          kind: "problem",
          body: "Absatz 2 stimmt nicht mehr",
        },
      ]),
    );
    // With the comments shown, a step chosen on the diagram loads no text.
    await choose("S_pruefen");
    expect(read).toEqual(["document:vertrieb.erfassen"]);
  });

  test("a save that runs while the rail is collapsed is sent once and clears only what it sent", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user, written } = await open({ saved: () => gate });
    const field = () => within(rail()).getByLabelText<HTMLTextAreaElement>("Kommentar zum Prozess");
    const submit = () => within(rail()).getByRole("button", { name: "Kommentieren" });
    await user.click(field());
    await user.paste("Gesendet");
    await user.click(submit());
    await user.click(field());
    await user.paste(" und mehr");
    await user.click(within(rail()).getByRole("button", { name: /einklappen$/ }));
    await user.click(within(rail()).getByRole("button", { name: /aufklappen/ }));
    expect(submit().hasAttribute("disabled")).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(field().value).toBe("und mehr"));
    expect(written).toHaveLength(1);
  });

  test("collapsing keeps „Bezug“, „Alle“ and the text that was opened", async () => {
    const { user } = await open();
    const collapseAndExpand = async () => {
      await user.click(within(rail()).getByRole("button", { name: /einklappen$/ }));
      await user.click(within(rail()).getByRole("button", { name: /aufklappen/ }));
    };
    await choose("S_pruefen");
    await user.selectOptions(within(rail()).getByLabelText("Bezug"), "process");
    await user.click(within(rail()).getByRole("button", { name: "Alle" }));
    await collapseAndExpand();
    expect(within(rail()).getByLabelText("Kommentar zum Prozess")).toBeTruthy();
    expect(within(rail()).getByRole("button", { name: "Alle" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await user.click(tab(/^Anleitungen/));
    await user.click(within(rail()).getByRole("button", { name: "Alle Anleitungen (7)" }));
    await user.click(within(rail()).getByRole("button", { name: /^Überblick/ }));
    await collapseAndExpand();
    expect(cards().filter(([, isOpen]) => isOpen)).toEqual([["ueberblick", true]]);
  });

  test("text typed in the step details asks before a document chooses another step", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { user } = await open();
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    await user.click(within(details).getByRole("button", { name: "Kommentar zum Schritt" }));
    await user.paste("Halb fertig");
    await user.click(within(rail()).getByRole("button", { name: /^Prüfen im ERP/ }));
    const ask = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    await user.click(within(ask).getByRole("button", { name: "Weiter bearbeiten" }));
    expect(cards()).toHaveLength(7);
    // A later choice of another step does not open the document that was not chosen.
    await user.click(within(rail()).getByRole("button", { name: /^Prüfen im ERP/ }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Verwerfen" }),
    );
    expect(cards()).toEqual([["pruefen", true]]);
  });

  test("a drawn task without a step is chosen for its document, also by the address", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { router, unmount } = await open();
    await choose("A_ablegen");
    expect(cards()).toEqual([["ablegen", true]]);
    expect(bpmn.props?.highlighted).toEqual(["A_ablegen"]);
    expect(router.state.location.search).toMatchObject({ step: "A_ablegen" });
    // No step declares it: there are no details to show, and it stays unlinked on the diagram.
    expect(screen.queryByRole("region", { name: "Schritt-Details" })).toBeNull();
    expect(bpmn.props?.tasks?.A_ablegen).toEqual({ systems: [], data: [], documents: 1 });
    await choose("S_pruefen");
    expect(screen.getByRole("region", { name: "Schritt-Details" })).toBeTruthy();
    unmount();
    await open({ search: "?step=A_ablegen" });
    expect(cards()).toEqual([["ablegen", true]]);
  });

  test("a process that needs an instruction says so, a step and any other process do not", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { unmount } = await open({ process: "leer" });
    const missing = "Für diesen Prozess gibt es noch keine Arbeitsanweisung.";
    expect(within(rail()).getByText(missing)).toBeTruthy();
    expect(document.querySelector("[data-step-documents]")).toBeNull();
    unmount();
    await open({ process: "still" });
    expect(screen.queryByText(missing)).toBeNull();
    expect(within(rail()).getByText("Zu diesem Prozess gibt es keine Dokumente.")).toBeTruthy();
  });

  test.each(["main", SCENARIO])(
    "on %s it says so and offers to link one, also where nobody is warned (ADR-0050)",
    async (ref) => {
      localStorage.setItem("c4v.processRail.tab", "instructions");
      const silent = await compile(
        new Map(files).set(
          "c4visual.json",
          '{ "dslVersion": "0", "workInstructionWarnings": { "departments": { "vertrieb": "never" } } }',
        ),
        [...texts].map(([path, text]) => documentFileOf(path, text)),
      );
      const warned = ({ diagnostics }: CompileResult) =>
        diagnostics.some(({ code }) => code === "C4V-DOC-006");
      expect([warned(result), warned(silent)]).toEqual([true, false]);
      await open({ ref, process: "leer", result: silent, role: "expert" });
      const shown = document.querySelector<HTMLElement>("[data-process-rail]") as HTMLElement;
      expect(
        within(shown).getByText("Für diesen Prozess gibt es noch keine Arbeitsanweisung."),
      ).toBeTruthy();
      expect(
        within(shown).getByRole("button", { name: "Vorhandenes Dokument verknüpfen" }),
      ).toBeTruthy();
    },
  );

  test("a chosen step without a document shows its name and the way to the others, no gap", async () => {
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { user } = await open({ process: "versand" });
    const steps = screen.getByRole("region", { name: "Ablauf" });
    await user.click(within(steps).getByRole("button", { name: /Melden/ }));
    expect(cards()).toEqual([]);
    // Under it only the way to say that one is missing (#572).
    expect(within(rail()).getByRole("group", { name: "Anleitungen" }).textContent).toBe(
      "Schritt „Melden“Alle Anleitungen (2)Stimmt nicht oder fehlt?",
    );
  });
});

test("a text whose step changed is marked while it is closed; open, the text says it in full", async () => {
  const { user } = await open({
    states: [{ document: "document:vertrieb.pruefen", state: "approved", changed: true }],
  });
  await user.click(tab(/^Anleitungen/));
  const card = rail().querySelector('[data-listed-document="document:vertrieb.pruefen"]');
  await waitFor(() =>
    expect(card?.querySelector("[data-standing-mark]")?.textContent).toBe(
      "Schritt seit der Freigabe geändert",
    ),
  );
  expect(rail().querySelectorAll("[data-standing-mark]")).toHaveLength(1);
});

describe("the marks", () => {
  test("the diagram gets each step's number, the step list the mark, beside the open comments", async () => {
    const { unmount } = await open();
    expect(
      Object.entries(bpmn.props?.tasks ?? {}).map(([id, { documents }]) => [id, documents]),
    ).toEqual([
      ["Z_erfassen", 2],
      ["S_pruefen", 1],
      ["M_versenden", 2],
      ["A_ablegen", 1],
    ]);
    unmount();
    await open({ process: "versand" });
    const steps = screen.getByRole("region", { name: "Ablauf" });
    expect(within(steps).getByRole("button", { name: /Packen.*1 Anleitung/ })).toBeTruthy();
    expect(steps.querySelectorAll("[data-step-documents] svg")).toHaveLength(2);
  });
});

describe("where comments are not shown", () => {
  test("a scenario's rail holds the instructions alone, also for a process without any, where one can be reported", async () => {
    const { unmount } = await open({ ref: SCENARIO });
    const region = screen.getByRole("region", { name: "Anleitungen" });
    expect(within(region).getByRole("heading", { level: 2 }).textContent).toBe("Anleitungen (7)");
    expect(screen.queryByRole("tab")).toBeNull();
    await choose("S_pruefen");
    expect(await within(region).findByText("So geht pruefen.")).toBeTruthy();
    expect(
      within(region).getByRole("link", { name: "Öffnen: Prüfen im ERP" }).getAttribute("href"),
    ).toBe("/r/scenario%2Fneues-erp/e/documents/document%3Avertrieb.pruefen");
    unmount();
    const other = await open({ ref: SCENARIO, process: "still" });
    const empty = screen.getByRole("region", { name: "Anleitungen" });
    expect(within(empty).getByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeTruthy();
    other.unmount();
    // A snapshot can be neither corrected nor reported on.
    const old = await open({ ref: SNAPSHOT, process: "still" });
    expect(document.querySelector("[data-process-rail]")).toBeNull();
    old.unmount();
    await open({ ref: SCENARIO, process: "leer" });
    expect(document.querySelector("[data-no-instruction]")).toBeTruthy();
  });

  test("a text that only a proposal has reads as proposed", async () => {
    await open({ ref: PROPOSAL, approval: null });
    await choose("S_pruefen");
    expect(await screen.findByText("Vorschlag, noch nicht freigegeben")).toBeTruthy();
  });
});

describe("presenting", () => {
  test("„Anleitung“ shows the chosen step's text, and a comment typed before waits", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    await choose("S_pruefen");
    await user.click(screen.getByRole("button", { name: "Kommentar" }));
    const field = () =>
      screen.getByLabelText<HTMLTextAreaElement>("Kommentar zu „Prüfen“", {
        selector: "[data-slot=popover-content] *",
      });
    await user.click(field());
    await user.paste("Siehe Punkt 3");
    await user.click(screen.getByRole("button", { name: "Anleitung" }));
    const popover = await screen.findByRole("dialog", { name: "Anleitungen" });
    expect(cards(popover)).toEqual([["pruefen", true]]);
    expect(await within(popover).findByText("So geht pruefen.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Kommentar" }));
    expect(field().value).toBe("Siehe Punkt 3");
    await user.click(screen.getByRole("button", { name: "Abbrechen" }));
    await user.click(screen.getByRole("button", { name: "Kommentar" }));
    expect(field().value).toBe("");
  });

  test("„Kommentar“ closed for a moment keeps „Bezug“, and a running or failed save", async () => {
    let answer: (error?: Error) => void = () => {};
    const { user, written } = await open({
      saved: () =>
        new Promise<void>((resolve, reject) => {
          answer = (error) => (error === undefined ? resolve() : reject(error));
        }),
    });
    const inPopover = () =>
      within(document.querySelector("[data-slot=popover-content]") as HTMLElement);
    const press = (name: string) => user.click(screen.getByRole("button", { name }));
    await press("Präsentieren");
    await choose("S_pruefen");
    await press("Kommentar");
    await user.selectOptions(inPopover().getByLabelText("Bezug"), "process");
    await user.click(inPopover().getByLabelText("Kommentar zum Prozess"));
    await user.paste("Gilt überall");
    await press("Anleitung");
    await press("Kommentar");
    const field = () => inPopover().getByLabelText<HTMLTextAreaElement>("Kommentar zum Prozess");
    expect(field().value).toBe("Gilt überall");
    const submit = () => inPopover().getByRole("button", { name: "Kommentieren" });
    // The first save fails while the instruction is open: the text and the reason are there again.
    await user.click(submit());
    await press("Anleitung");
    await act(async () => answer(new Error("offline")));
    await press("Kommentar");
    // The page first asks the server whether it came in.
    expect(await inPopover().findByRole("alert")).toBeTruthy();
    expect(field().value).toBe("Gilt überall");
    // The second one succeeds after the popover was closed and opened again: sent once, and gone.
    await user.click(submit());
    await press("Anleitung");
    await press("Kommentar");
    expect(submit().hasAttribute("disabled")).toBe(true);
    await act(async () => answer());
    await waitFor(() => expect(field().value).toBe(""));
    expect(written).toHaveLength(2);
    // „Abbrechen“ empties the kind too.
    await user.selectOptions(inPopover().getByLabelText("Art"), "problem");
    await user.click(inPopover().getByRole("button", { name: "Abbrechen" }));
    await press("Kommentar");
    expect(inPopover().getByLabelText<HTMLSelectElement>("Art").value).toBe("note");
  });

  test("a process without documents offers none", async () => {
    await open({ process: "still" });
    expect(document.querySelector("[data-present-instruction]")).toBeNull();
  });
});
