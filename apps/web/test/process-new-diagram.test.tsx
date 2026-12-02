// A BPMN diagram for a process without one (web-process-new-diagram), with the bpmn-js surfaces
// stubbed (`test/modeler-stub.tsx`: the modeler's `saveXML` answers the imported diagram) and the
// working copy compiled in process (jsdom has no Worker), on the example plus a process without
// BPMN and without steps (`reklamation`): the template parses and draws one pool with one start
// event under ids from the process id; `setProcessBpmn` is a one-line DSL edit; the journey offers
// "Diagramm anlegen" (and, for a process with DSL steps, the hint at the generator); the
// editor starts from the template and its save sends the new `.bpmn` and the `.c4v` in one change.
// When a save is refused because the ref's new head gave the process a diagram meanwhile,
// the rebase dialog asks which diagram stays instead of replacing the other one unasked. A test
// waits for the work, not a deadline: the modeler's mount, the working copy's answers
// (`test/working-copy-probe.ts`, also the save dialog's own working copy) and the queries.
import type { CommitChangesRequest, CreateProposalRequest, Session } from "@c4visual/api-contract";
import { parseBpmn, stepOrder } from "@c4visual/bpmn";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import { diagnosticsDelta, type Process } from "@c4visual/model";
import type { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { hasDiagramInterchange } from "../src/features/process-edit/diagram-interchange";
import type { GenerateDiagramResult } from "../src/features/process-edit/generate-diagram-plan";
import {
  diagramEntry,
  newDiagram,
  newDiagramPath,
  newDiagramTemplate,
  rebasedDiagramPath,
} from "../src/features/process-edit/new-diagram";
import { diagramMeanwhile, ProcessRebaseDialog } from "../src/features/process-edit/rebase-dialog";
import { createI18n } from "../src/i18n";
import { APP_VERSION } from "../src/lib/version";
import { saveAudience } from "../src/preferences/audience";
import { discardConfirmed } from "./discard";
import { EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, currentPath, json, refInfo, renderApp, session } from "./helpers";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { proposal } from "./proposal-fixtures";
import { queriesSettled } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const generationProbe = vi.hoisted(() => ({
  paused: false,
  signal: undefined as AbortSignal | undefined,
  finish: undefined as ((result: GenerateDiagramResult) => void) | undefined,
}));
vi.mock("../src/features/process-edit/generate-diagram", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/features/process-edit/generate-diagram")>();
  return {
    ...actual,
    generateDiagram: (...args: Parameters<typeof actual.generateDiagram>) => {
      if (!generationProbe.paused) return actual.generateDiagram(...args);
      generationProbe.signal = args[1];
      return new Promise<GenerateDiagramResult>((resolve) => {
        generationProbe.finish = resolve;
      });
    },
  };
});

vi.mock("@c4visual/diagram-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@c4visual/diagram-ui")>()),
  BpmnView: () => <figure data-testid="bpmn-view" />,
  BpmnModelerView: (await import("./modeler-stub")).StubModeler,
}));

// Counts what the page (and the save dialog) send to their working copies, so a test waits for
// their answers.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NEW_FILE = "departments/vertrieb/processes/reklamation.bpmn";
const PROCESS = `
  process reklamation "Reklamation & Rücksendung" {
    category support
  }
`;
/** vertrieb.c4v with a process without BPMN and without steps before the department's `}`. */
const ORIGINAL = (EXAMPLE_FILES.get(VERTRIEB) ?? "").replace(/\}\n$/, `${PROCESS}}\n`);
const FILES: ReadonlyMap<string, string> = new Map(EXAMPLE_FILES).set(VERTRIEB, ORIGINAL);
// Compiled once while the file loads, so no test spends its timeout on it.
const RESULT = await compile(FILES);
const TEMPLATE = newDiagramTemplate({
  id: "reklamation",
  name: "Reklamation & Rücksendung",
  exporterVersion: APP_VERSION,
});
// The same with a `.bpmn` at the new diagram's path that no process names.
const STRAY_FILES: ReadonlyMap<string, string> = new Map(FILES).set(
  NEW_FILE,
  `${TEMPLATE}<!-- stray -->\n`,
);
const STRAY_RESULT = await compile(STRAY_FILES);
const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

function processOf(id: string): Process {
  const element = RESULT.model.elements[`process:${id}`];
  if (element?.kind !== "process") throw new Error(`no process ${id}`);
  return element;
}

// --- the template -------------------------------------------------------------------------------

describe("the template", () => {
  test("parses: one pool named after the process, one start event, ids from the process id", async () => {
    expect(hasDiagramInterchange(TEMPLATE)).toBe(true);
    const parsed = await parseBpmn(TEMPLATE);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.warnings).toEqual([]);
    const { document } = parsed;
    expect(document.participants).toEqual([
      expect.objectContaining({ id: "Participant_reklamation", name: "Reklamation & Rücksendung" }),
    ]);
    expect(document.processes.map((process) => process.id)).toEqual(["Process_reklamation"]);
    expect(document.lanes).toEqual([]);
    expect(document.flowNodes.map(({ id, type }) => ({ id, type }))).toEqual([
      { id: "StartEvent_reklamation", type: "bpmn:StartEvent" },
    ]);
    // Deterministic: the same process gives the same text; the name is escaped, not trusted.
    expect(
      newDiagramTemplate({
        id: "reklamation",
        name: "Reklamation & Rücksendung",
        exporterVersion: APP_VERSION,
      }),
    ).toBe(TEMPLATE);
    expect(TEMPLATE).toContain('name="Reklamation &amp; Rücksendung"');
    expect(TEMPLATE).toContain('exporter="C4visual"');
  });

  test("goes to departments/<id>/processes/<process>.bpmn, never onto another process's file", () => {
    const reklamation = processOf("reklamation");
    expect(newDiagram(reklamation, RESULT.model, APP_VERSION)).toEqual({
      path: NEW_FILE,
      xml: TEMPLATE,
    });
    // A path another process names gets a suffix.
    const taken = { ...reklamation, id: "order-to-cash" } as Process;
    expect(newDiagramPath(taken, RESULT.model)).toBe(
      "departments/vertrieb/processes/order-to-cash-2.bpmn",
    );
    // A file of the loaded commit that no process names gets the next free suffix too.
    const stray = new Map(FILES)
      .set(NEW_FILE, TEMPLATE)
      .set("departments/vertrieb/processes/reklamation-2.bpmn", TEMPLATE);
    expect(newDiagramPath(reklamation, RESULT.model, stray)).toBe(
      "departments/vertrieb/processes/reklamation-3.bpmn",
    );
    expect(newDiagramPath(reklamation, RESULT.model, FILES)).toBe(NEW_FILE);
  });

  test("a process whose id is a Windows device name gets a file Windows can check out", () => {
    const reklamation = processOf("reklamation");
    for (const id of ["aux", "nul", "prn", "con", "COM1", "lpt9"]) {
      const process = { ...reklamation, id } as Process;
      expect(newDiagramPath(process, RESULT.model, FILES), id).toBe(
        `departments/vertrieb/processes/${id}-2.bpmn`,
      );
      // The next free suffix when that file is there too.
      const stray = new Map(FILES).set(`departments/vertrieb/processes/${id}-2.bpmn`, TEMPLATE);
      expect(newDiagramPath(process, RESULT.model, stray), id).toBe(
        `departments/vertrieb/processes/${id}-3.bpmn`,
      );
    }
    // An id that only starts like one keeps its own name.
    expect(
      newDiagramPath({ ...reklamation, id: "aux_lager" } as Process, RESULT.model, FILES),
    ).toBe("departments/vertrieb/processes/aux_lager.bpmn");
  });

  test("an id that differs from a diagram's only in letter case gets the next free path", () => {
    const reklamation = processOf("reklamation");
    // `order-to-cash.bpmn` is another process's: `Order-To-Cash.bpmn` would be its case twin,
    // which every save refuses.
    const upper = { ...reklamation, id: "Order-To-Cash" } as Process;
    expect(newDiagramPath(upper, RESULT.model, FILES)).toBe(
      "departments/vertrieb/processes/Order-To-Cash-2.bpmn",
    );
    // A file no process names, and the suffixed path in another spelling.
    const stray = new Map(FILES)
      .set(NEW_FILE, TEMPLATE)
      .set("departments/vertrieb/processes/reklamation-2.bpmn", TEMPLATE);
    const capital = { ...reklamation, id: "Reklamation" } as Process;
    expect(newDiagramPath(capital, RESULT.model, stray)).toBe(
      "departments/vertrieb/processes/Reklamation-3.bpmn",
    );
    // On a new head that gained a case twin of the decided path, it moves too.
    expect(
      rebasedDiagramPath(
        "departments/vertrieb/processes/Reklamation.bpmn",
        capital,
        RESULT.model,
        stray,
      ),
    ).toBe("departments/vertrieb/processes/Reklamation-3.bpmn");
  });

  test("on a new head, a path another process or a file took moves to a free one", () => {
    const reklamation = processOf("reklamation");
    // Still free on the new head: it stays.
    expect(rebasedDiagramPath(NEW_FILE, reklamation, RESULT.model, FILES)).toBe(NEW_FILE);
    // The new head has the file, which no process names.
    expect(rebasedDiagramPath(NEW_FILE, reklamation, STRAY_RESULT.model, STRAY_FILES)).toBe(
      "departments/vertrieb/processes/reklamation-2.bpmn",
    );
    // Another process of the new head names it.
    const taken = { ...reklamation, id: "order-to-cash" } as Process;
    expect(
      rebasedDiagramPath(
        "departments/vertrieb/processes/order-to-cash.bpmn",
        taken,
        RESULT.model,
        FILES,
      ),
    ).toBe("departments/vertrieb/processes/order-to-cash-2.bpmn");
    // The process's own diagram at that path, made meanwhile: "Mein neues Diagramm"
    // replaces it there.
    const own = { ...reklamation, bpmnFile: NEW_FILE } as Process;
    expect(rebasedDiagramPath(NEW_FILE, own, STRAY_RESULT.model, STRAY_FILES)).toBe(NEW_FILE);
  });

  test("the journey's entry per kind of process", () => {
    expect(diagramEntry(processOf("o2c"))).toBe("edit");
    expect(diagramEntry(processOf("reklamation"))).toBe("create");
    expect(diagramEntry(processOf("p2p"))).toBe("generator");
  });

  test("setProcessBpmn is one line in the .c4v, and the template adds no error", async () => {
    const applied = await applyOperations(
      FILES,
      [{ op: "setProcessBpmn", process: "process:reklamation", bpmn: NEW_FILE }],
      {
        base: RESULT,
        extraChanges: { upsert: [{ path: NEW_FILE, content: TEMPLATE }], delete: [] },
      },
    );
    if (!applied.ok) throw new Error(applied.failure.reason);
    expect([...applied.files.keys()].sort()).toEqual([NEW_FILE, VERTRIEB]);
    const edited = applied.files.get(VERTRIEB) ?? "";
    expect(edited).toBe(
      ORIGINAL.replace(
        "    category support\n",
        '    category support\n    bpmn "processes/reklamation.bpmn"\n',
      ),
    );
    const process = applied.result.model.elements["process:reklamation"];
    expect(process?.kind === "process" ? process.bpmnFile : undefined).toBe(NEW_FILE);
    const delta = diagnosticsDelta(RESULT.diagnostics, applied.result.diagnostics);
    expect(delta.introduced.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });
});

// --- the journey's entries ----------------------------------------------------------------------

function workspace() {
  return { result: RESULT, files: FILES, commit: EXAMPLE_COMMIT };
}

describe("the journey's entries", () => {
  test("'Diagramm anlegen' opens the editor for a process without BPMN and steps", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/process/reklamation",
      session: KEYUSER,
      workspace: workspace(),
    });
    const create = await screen.findByRole("link", { name: "Diagramm anlegen" });
    expect(screen.queryByRole("link", { name: "BPMN bearbeiten" })).toBeNull();
    await user.click(create);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process/reklamation/edit"));
  });

  test("a process with DSL steps offers the generator", async () => {
    await renderApp({
      url: "/r/main/process/p2p",
      session: session({ role: "expert" }),
      workspace: workspace(),
    });
    await screen.findByRole("link", { name: "Diagramm erzeugen" });
    expect(screen.queryByRole("link", { name: "Diagramm anlegen" })).toBeNull();
  });

  test("Management mode shows neither 'Diagramm anlegen' nor the generator hint", async () => {
    for (const [user, url] of [
      [KEYUSER, "/r/main/process/reklamation"],
      [session({ role: "expert" }), "/r/main/process/p2p"],
    ] as const) {
      saveAudience(user.user.id, "management");
      const app = await renderApp({ url, session: user, workspace: workspace() });
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("link", { name: "Diagramm anlegen" })).toBeNull();
      expect(screen.queryByText(/BPMN-Generator des Interview-Assistenten/)).toBeNull();
      app.unmount();
    }
  });

  test("a viewer and a keyuser of another department see no entry", async () => {
    for (const user of [
      session({ role: "viewer" }),
      session({ role: "keyuser", departments: ["org:einkauf"] }),
    ]) {
      const app = await renderApp({
        url: "/r/main/process/reklamation",
        session: user,
        workspace: workspace(),
      });
      await screen.findByRole("heading", { level: 1, name: /Reklamation/ });
      expect(screen.queryByRole("link", { name: "Diagramm anlegen" })).toBeNull();
      app.unmount();
    }
  });
});

// --- the editor ---------------------------------------------------------------------------------

interface Sent {
  readonly proposals: CreateProposalRequest[];
  readonly commits: CommitChangesRequest[];
}

/** The query client of the page rendered last. */
let shown: QueryClient | undefined;

/**
 * Waits until the working copies have answered everything sent to them (the load's compile and
 * `setProcessBpmn` in jsdom on the main thread, and the save dialog's own) and no query fetches:
 * then "Speichern" and the save dialog show what the page has.
 */
async function settled(): Promise<void> {
  await workingCopySettled();
  if (shown === undefined) throw new Error("no page rendered");
  await queriesSettled(shown);
}

/** "Speichern", once the page has worked out whether it can save. */
async function saveButton(): Promise<HTMLButtonElement> {
  await settled();
  const save = button("Speichern");
  expect(save.disabled).toBe(false);
  return save;
}

/** The save dialog's gate, once its own working copy has compiled the save. */
async function gatePassed(dialog: HTMLElement): Promise<void> {
  await settled();
  await within(dialog).findByText("Keine neuen Fehler");
}

/**
 * After a save the journey opens: wait for its queries (its view's layout among them), so they do
 * not run on into the next test. The editor's working copy is gone with the editor.
 */
async function journeyOpened(router: Awaited<ReturnType<typeof renderApp>>["router"]) {
  await waitFor(() => expect(currentPath(router)).toMatch(/\/process\/[^/]+$/));
  if (shown === undefined) throw new Error("no page rendered");
  await queriesSettled(shown);
}

async function openEditor(
  user: Session,
  url = "/r/main/process/reklamation/edit",
  served = workspace(),
) {
  resetModeler();
  const sent: Sent = { proposals: [], commits: [] };
  const app = await renderApp({
    url,
    session: user,
    workspace: served,
    routes: (request) => {
      if (request.method === "POST" && request.url === "/api/v1/proposals") {
        sent.proposals.push(request.body as CreateProposalRequest);
        const body = request.body as CreateProposalRequest;
        return json(201, proposal(13, { title: body.title, origin: "bpmn", createdBy: user.user }));
      }
      if (request.method === "POST" && request.url === "/api/v1/refs/main/commits") {
        const body = request.body as CommitChangesRequest;
        sent.commits.push(body);
        const files = body.changes.upsert.map((file) => ({ path: file.path, change: "added" }));
        return json(201, { ref: "main", commit: "a".repeat(40), files });
      }
      return undefined;
    },
  });
  shown = app.queryClient;
  return { ...app, sent };
}

function saveBar(): HTMLElement {
  return screen.getByRole("region", { name: "Ungespeicherte Änderungen" });
}

function button(name: string): HTMLButtonElement {
  return within(saveBar()).getByRole("button", { name }) as HTMLButtonElement;
}

describe("the editor of a new diagram", () => {
  test("starts from the template; a Key-User's proposal sends the .bpmn and the .c4v", async () => {
    const { user, sent, router } = await openEditor(KEYUSER);
    await modelerMounted();
    expect(modeler().xml).toBe(TEMPLATE);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Reklamation & Rücksendung bearbeiten",
    );
    expect(saveBar().textContent).toContain("Neues Diagramm, noch nicht gespeichert");
    // The template as it is: nothing to discard; saved once the .c4v names the diagram.
    expect(button("Verwerfen").disabled).toBe(true);

    await user.click(await saveButton());
    const dialog = await screen.findByRole("dialog", { name: "Als Vorschlag speichern" });
    await gatePassed(dialog);
    expect(
      within(dialog).getByRole("region", { name: "Änderungen am Diagramm" }).textContent,
    ).toContain("Ein neues Diagramm aus der Vorlage: ein Pool und ein Startereignis.");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Reklamation zeichnen",
    );
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));

    await waitFor(() => expect(sent.proposals).toHaveLength(1));
    const [request] = sent.proposals;
    expect(request?.origin).toBe("bpmn");
    expect(request?.baseCommit).toBe(EXAMPLE_COMMIT);
    // One change: the new diagram and the bpmn statement.
    expect(request?.changes).toEqual({
      upsert: [
        { path: NEW_FILE, content: TEMPLATE },
        {
          path: VERTRIEB,
          content: ORIGINAL.replace(
            "    category support\n",
            '    category support\n    bpmn "processes/reklamation.bpmn"\n',
          ),
        },
      ],
      delete: [],
    });
    await journeyOpened(router);
  });

  test("an Expert's commit lists the .bpmn as new", async () => {
    const { user, sent, router } = await openEditor(session({ role: "expert" }));
    await user.click(await saveButton());
    const dialog = await screen.findByRole("dialog", { name: "Änderungen speichern" });
    await gatePassed(dialog);
    const files = within(dialog).getByRole("region", { name: "Dateien" });
    const rows = within(files)
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    expect(rows).toEqual([`${NEW_FILE}neu`, `${VERTRIEB}geändert`]);
    expect(files.textContent).toContain(
      "Das Diagramm wird als neue .bpmn-Datei angelegt; die .c4v des Prozesses verweist mit bpmn darauf.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent.commits).toHaveLength(1));
    expect(sent.commits[0]?.changes.upsert.map((file) => file.path)).toEqual([NEW_FILE, VERTRIEB]);
    await journeyOpened(router);
  });

  test("a stray .bpmn at the path stays as it is: the new diagram takes the next suffix", async () => {
    const served = { result: STRAY_RESULT, files: STRAY_FILES, commit: EXAMPLE_COMMIT };
    const { user, sent, router } = await openEditor(session({ role: "expert" }), undefined, served);
    await user.click(await saveButton());
    const dialog = await screen.findByRole("dialog", { name: "Änderungen speichern" });
    await gatePassed(dialog);
    const rows = within(within(dialog).getByRole("region", { name: "Dateien" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);
    const next = "departments/vertrieb/processes/reklamation-2.bpmn";
    expect(rows).toEqual([`${next}neu`, `${VERTRIEB}geändert`]);
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(sent.commits).toHaveLength(1));
    expect(sent.commits[0]?.changes).toEqual({
      upsert: [
        { path: next, content: TEMPLATE },
        {
          path: VERTRIEB,
          content: ORIGINAL.replace(
            "    category support\n",
            '    category support\n    bpmn "processes/reklamation-2.bpmn"\n',
          ),
        },
      ],
      delete: [],
    });
    await journeyOpened(router);
  });

  test("a process with DSL steps waits for explicit generation without opening a template", async () => {
    await openEditor(session({ role: "expert" }), "/r/main/process/p2p/edit");
    await screen.findByRole("button", { name: "Diagramm erzeugen" });
    expect(modelerSurface.modeler).toBeUndefined();
    expect(screen.queryByRole("region", { name: "Ungespeicherte Änderungen" })).toBeNull();
  });
});

// Real authored order differs from alphabetical order; explicit role/manual/data facts must survive.
const GENERATOR_STEPS = `
    // keep the authored facts and comment
    step z_check "Anfrage prüfen" { system crm writes angebot role innendienst manual }
    step a_book "Angebot erfassen" { system crm reads angebot role aussendienst }
`;
const GENERATOR_ORIGINAL = ORIGINAL.replace(
  "    category support\n",
  `    category support\n${GENERATOR_STEPS}`,
);
const GENERATOR_FILES = new Map(FILES).set(VERTRIEB, GENERATOR_ORIGINAL);
const GENERATOR_RESULT = await compile(GENERATOR_FILES);
const GENERATOR_WORKSPACE = {
  result: GENERATOR_RESULT,
  files: GENERATOR_FILES,
  commit: EXAMPLE_COMMIT,
};

async function generatePreview(user: User): Promise<void> {
  const action = await screen.findByRole("button", { name: "Diagramm erzeugen" });
  if (shown === undefined) throw new Error("no page rendered");
  await queriesSettled(shown);
  await user.click(action);
  await modelerMounted();
  await settled();
}

describe("generate an existing DSL-only process", () => {
  test("actual session role or department-scope withdrawal fences a running preview", async () => {
    for (const withdrawn of [
      session({ role: "viewer" }),
      session({ role: "keyuser", departments: ["org:einkauf"] }),
    ]) {
      generationProbe.paused = true;
      const app = await openEditor(KEYUSER, undefined, GENERATOR_WORKSPACE);
      try {
        await queriesSettled(app.queryClient);
        await app.user.click(await screen.findByRole("button", { name: "Diagramm erzeugen" }));
        await screen.findByRole("button", { name: "Diagramm wird vorbereitet…" });
        act(() => app.queryClient.setQueryData(["session"], withdrawn));
        await waitFor(() => expect(generationProbe.signal?.aborted).toBe(true));
        await act(async () =>
          generationProbe.finish?.({
            ok: true,
            diagram: { path: NEW_FILE, xml: TEMPLATE, generated: true },
          }),
        );
        expect(screen.queryByTestId("bpmn-modeler")).toBeNull();
        expect(screen.queryByRole("button", { name: "Diagramm erzeugen" })).toBeNull();
        expect(app.sent).toEqual({ proposals: [], commits: [] });
      } finally {
        app.unmount();
        generationProbe.paused = false;
        generationProbe.finish = undefined;
        generationProbe.signal = undefined;
      }
    }
  });

  test("explicit preview preserves authored IDs, links, roles and manual intent; discard writes nothing", async () => {
    const { user, sent } = await openEditor(KEYUSER, undefined, GENERATOR_WORKSPACE);
    expect(modelerSurface.modeler).toBeUndefined();
    await generatePreview(user);
    const parsed = await parseBpmn(modeler().xml);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(stepOrder(parsed.document).filter((id) => ["z_check", "a_book"].includes(id))).toEqual([
      "z_check",
      "a_book",
    ]);
    expect(button("Verwerfen").disabled).toBe(false);
    expect(sent).toEqual({ proposals: [], commits: [] });
    discardConfirmed(button("Verwerfen"));
    const generate = await screen.findByRole("button", { name: "Diagramm erzeugen" });
    expect(screen.queryByTestId("bpmn-modeler")).toBeNull();
    // No modeler is left to take the focus: it goes to "Diagramm erzeugen", not to <body>.
    await waitFor(() => expect(document.activeElement).toBe(generate));
    expect(screen.queryByRole("region", { name: "Ungespeicherte Änderungen" })).toBeNull();
    expect(sent).toEqual({ proposals: [], commits: [] });
    expect(GENERATOR_FILES.get(VERTRIEB)).toBe(GENERATOR_ORIGINAL);
    expect(GENERATOR_FILES.has(NEW_FILE)).toBe(false);
  });

  test("save uses the existing proposal gate and CAS with actual XML, targeted lane setters and original steps", async () => {
    const { user, sent, router } = await openEditor(KEYUSER, undefined, GENERATOR_WORKSPACE);
    await generatePreview(user);
    const xml = modeler().xml;
    await user.click(await saveButton());
    const dialog = await screen.findByRole("dialog", { name: "Als Vorschlag speichern" });
    await gatePassed(dialog);
    expect(dialog.textContent).toContain(
      "Ein neues Diagramm aus den vorhandenen Schritten und Zuständigkeiten.",
    );
    expect(dialog.textContent).not.toContain("ein Pool und ein Startereignis");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Vorhandenen Ablauf zeichnen",
    );
    await user.click(within(dialog).getByRole("button", { name: "Vorschlag senden" }));
    await waitFor(() => expect(sent.proposals).toHaveLength(1));
    const body = sent.proposals[0];
    if (body === undefined) throw new Error("missing sent proposal");
    expect(body.baseCommit).toBe(EXAMPLE_COMMIT);
    expect(body.origin).toBe("bpmn");
    expect(body.changes.upsert.find((file) => file.path === NEW_FILE)?.content).toBe(xml);
    const dsl = body.changes.upsert.find((file) => file.path === VERTRIEB)?.content;
    expect(dsl).toContain(GENERATOR_STEPS);
    expect(dsl).toContain('bpmn "processes/reklamation.bpmn"');
    expect(dsl).toMatch(/lane .*role innendienst/);
    expect(dsl).toMatch(/lane .*role aussendienst/);
    const saved = new Map(GENERATOR_FILES);
    for (const file of body.changes.upsert) saved.set(file.path, file.content);
    const result = await compile(saved);
    expect(
      diagnosticsDelta(GENERATOR_RESULT.diagnostics, result.diagnostics).introduced.filter(
        (diagnostic) => diagnostic.severity === "error",
      ),
    ).toEqual([]);
    const before = GENERATOR_RESULT.model.elements["process:reklamation"];
    const after = result.model.elements["process:reklamation"];
    if (before?.kind !== "process" || after?.kind !== "process") throw new Error("missing process");
    expect(after.steps.map(({ provenance: _provenance, ...facts }) => facts)).toEqual(
      before.steps.map(({ provenance: _provenance, ...facts }) => facts),
    );
    await journeyOpened(router);
  });

  test("missing performers and occupied imported files refuse without drawing or writes", async () => {
    for (const [files, message] of [
      [
        new Map(GENERATOR_FILES).set(
          VERTRIEB,
          GENERATOR_ORIGINAL.replace("role innendienst manual", "manual"),
        ),
        /Mindestens einem Schritt fehlt/,
      ],
      [new Map(GENERATOR_FILES).set(NEW_FILE, TEMPLATE), /belegte Zieldatei/],
    ] as const) {
      const app = await openEditor(EXPERT, undefined, {
        result: await compile(files),
        files,
        commit: EXAMPLE_COMMIT,
      });
      await queriesSettled(app.queryClient);
      await app.user.click(await screen.findByRole("button", { name: "Diagramm erzeugen" }));
      await screen.findByText(message);
      expect(screen.queryByTestId("bpmn-modeler")).toBeNull();
      expect(app.sent).toEqual({ proposals: [], commits: [] });
      app.unmount();
    }
  });

  test("viewer, foreign Key-User, immutable ref and Management receive no generation action", async () => {
    for (const [person, ref, audience] of [
      [session({ role: "viewer" }), "main", "keyuser"],
      [session({ role: "keyuser", departments: ["org:einkauf"] }), "main", "keyuser"],
      [EXPERT, "snapshot/ist-2026-q4", "expert"],
      [
        session({
          role: "expert",
          user: { id: "management-generator", displayName: "Management" },
        }),
        "main",
        "management",
      ],
    ] as const) {
      saveAudience(person.user.id, audience);
      const app = await renderApp({
        url: `/r/${encodeURIComponent(ref)}/process/reklamation`,
        session: person,
        workspace: GENERATOR_WORKSPACE,
      });
      await screen.findByRole("heading", { level: 1, name: /Reklamation/ });
      expect(screen.queryByRole("link", { name: "Diagramm erzeugen" })).toBeNull();
      app.unmount();
    }
  });
});

// --- the process got a diagram meanwhile -------------------------------------------------

const NEXT = `9b31e07${"0".repeat(33)}`;
const EXPERT = session({ role: "expert" });
const OTHER_FILE = "departments/vertrieb/processes/reklamation-alt.bpmn";
/** Someone else's diagram of the process: the template with a task of its own. */
const THEIRS = TEMPLATE.replace(
  '    <bpmn:startEvent id="StartEvent_reklamation" />\n',
  '    <bpmn:startEvent id="StartEvent_reklamation" />\n    <bpmn:task id="Task_Pruefen" name="Reklamation prüfen" />\n',
).replace(
  "    </bpmndi:BPMNPlane>",
  '      <bpmndi:BPMNShape id="Task_Pruefen_di" bpmnElement="Task_Pruefen">\n        <dc:Bounds x="320" y="165" width="100" height="80" />\n      </bpmndi:BPMNShape>\n    </bpmndi:BPMNPlane>',
);
/** The step of the other diagram's task. */
const THEIR_STEP = "\n    step Task_Pruefen { system crm }\n";

/** The new head: the process names `bpmn` (with `statements` after it) and the file is there. */
function headWith(bpmn: string, file: string, statements = ""): ReadonlyMap<string, string> {
  const named = ORIGINAL.replace(
    "    category support\n",
    `    category support\n    bpmn "${bpmn}"\n${statements}`,
  );
  return new Map(FILES).set(VERTRIEB, named).set(file, THEIRS);
}

/** Another process that names the new diagram's path. */
const OTHER_PROCESS = `
  process ruecksendung "Rücksendung" {
    category support
    bpmn "processes/reklamation.bpmn"
  }
`;
/** Where the new diagram goes once another process took its path. */
const NEXT_FREE = "departments/vertrieb/processes/reklamation-2.bpmn";

/** The new head: another process names the new diagram's path, and its file is there. */
function takenHead(): ReadonlyMap<string, string> {
  return new Map(FILES)
    .set(VERTRIEB, ORIGINAL.replace(/\}\n$/, `${OTHER_PROCESS}}\n`))
    .set(NEW_FILE, THEIRS);
}

/** The new head of "another path": the process names the other diagram, which has a step. */
const ALT_HEAD = headWith("processes/reklamation-alt.bpmn", OTHER_FILE, THEIR_STEP);
/** The new head of "the same path": the other diagram is at the new diagram's path. */
const SAME_HEAD = headWith("processes/reklamation.bpmn", NEW_FILE);
/** `ALT_HEAD` moved on once more, without touching the diagrams. */
const LATER_HEAD = new Map(ALT_HEAD).set(VERTRIEB, `${ALT_HEAD.get(VERTRIEB) ?? ""}// later\n`);
const TAKEN_HEAD = takenHead();
/**
 * What the server answers for each tree it serves, compiled once while the file loads: a test that
 * is refused twice spent much of its timeout on the server's compiles of the new heads.
 */
const SERVED = new Map<ReadonlyMap<string, string>, CompileResult>([
  [FILES, RESULT],
  [GENERATOR_FILES, GENERATOR_RESULT],
]);
for (const tree of [ALT_HEAD, SAME_HEAD, LATER_HEAD, TAKEN_HEAD]) {
  SERVED.set(tree, await compile(tree));
}

const ROUTE = /^\/api\/v1\/refs\/([^/?]+)\/(model|diagnostics|workspace|files\/([^/?]+))(?:\?.*)?$/;

/** A second head after `NEXT`, for a ref that moves twice. */
const LATER = `c0ffee1${"0".repeat(33)}`;

/**
 * The editor against a server whose `main` moves to `next` when the first save comes in (and to
 * `later`, when given, on the second), which it refuses with `ref_changed`; later saves are
 * commits on the new head.
 */
async function openMoving(
  next: ReadonlyMap<string, string>,
  later?: ReadonlyMap<string, string>,
  initial: ReadonlyMap<string, string> = FILES,
) {
  resetModeler();
  const trees = new Map<string, ReadonlyMap<string, string>>([[EXAMPLE_COMMIT, initial]]);
  let head = EXAMPLE_COMMIT;
  const commits: CommitChangesRequest[] = [];
  const answer = async (match: RegExpExecArray): Promise<Response> => {
    const ref = decodeURIComponent(match[1] ?? "");
    const commit = trees.has(ref) ? ref : head;
    const files = trees.get(commit) ?? new Map<string, string>();
    if (match[2] === "workspace") {
      const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return json(200, { commit, files: sorted.map(([path, content]) => ({ path, content })) });
    }
    if (match[2]?.startsWith("files/")) {
      const path = decodeURIComponent(match[3] ?? "");
      const content = files.get(path);
      return content === undefined
        ? json(404, { code: "file_not_found", message: "x" })
        : json(200, { commit, path, content });
    }
    const compiled = SERVED.get(files) ?? (await compile(files));
    if (match[2] === "diagnostics") return json(200, { commit, diagnostics: compiled.diagnostics });
    return json(200, {
      commit,
      model: compiled.model,
      stepSequences: compiled.stepSequences,
      bpmnCoverage: compiled.bpmnCoverage,
    });
  };
  const app = await renderApp({
    url: "/r/main/process/reklamation/edit",
    session: EXPERT,
    routes: (request: ApiRequest) => {
      if (request.method === "GET") {
        const match = ROUTE.exec(request.url);
        return match === null ? undefined : answer(match);
      }
      if (request.method === "POST" && request.url === "/api/v1/refs/main/commits") {
        if (head === EXAMPLE_COMMIT) {
          // Someone else gave the process a diagram meanwhile.
          trees.set(NEXT, next);
          head = NEXT;
          return json(409, {
            code: "ref_changed",
            message: "x",
            details: { expected: EXAMPLE_COMMIT, actual: NEXT },
          });
        }
        if (later !== undefined && head === NEXT) {
          // And moves once more, without touching the diagrams.
          trees.set(LATER, later);
          head = LATER;
          return json(409, {
            code: "ref_changed",
            message: "x",
            details: { expected: NEXT, actual: LATER },
          });
        }
        const body = request.body as CommitChangesRequest;
        commits.push(body);
        const files = body.changes.upsert.map((file) => ({ path: file.path, change: "modified" }));
        return json(201, { ref: "main", commit: "a".repeat(40), files });
      }
      return undefined;
    },
  });
  shown = app.queryClient;
  if (initial === GENERATOR_FILES) await generatePreview(app.user);
  else {
    await modelerMounted();
    expect(modeler().xml).toBe(TEMPLATE);
  }
  return { ...app, commits };
}

type User = Awaited<ReturnType<typeof renderApp>>["user"];

/**
 * The rebase dialog, once the page has refetched the new head (the server above compiles it, on
 * the main thread) and shows it.
 */
async function rebaseDialog(): Promise<HTMLElement> {
  await settled();
  return screen.findByRole("dialog", { name: "main wurde inzwischen geändert" });
}

/** Saves once (refused: the ref moved) and returns the rebase dialog. */
async function refusedSave(user: User): Promise<HTMLElement> {
  await user.click(await saveButton());
  const dialog = await screen.findByRole("dialog", { name: "Änderungen speichern" });
  await gatePassed(dialog);
  await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
  return rebaseDialog();
}

/** The new head loaded into the page and its working copy. */
async function loadedOnNext(commit = NEXT) {
  await settled();
  expect(screen.getByRole("heading", { level: 1 }).parentElement?.textContent).toContain(
    `geladen auf Stand ${commit.slice(0, 7)}`,
  );
}

/** Saves again after the update: the dialog, once its gate passed, then "Speichern". */
async function saveAgain(user: User, check?: (dialog: HTMLElement) => void): Promise<void> {
  // The button, not `Strg S`: its handler is bound in render, the shortcut's only after an effect.
  await user.click(await saveButton());
  const dialog = await screen.findByRole("dialog", { name: "Änderungen speichern" });
  await gatePassed(dialog);
  check?.(dialog);
  await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
}

function choices(group: HTMLElement): (string | null)[] {
  return within(group)
    .getAllByRole("button")
    .map((choice) => choice.textContent);
}

describe("the process got a diagram meanwhile", () => {
  test("generated DSL preview also asks before replacing a concurrently attached diagram", async () => {
    const { user, commits } = await openMoving(ALT_HEAD, undefined, GENERATOR_FILES);
    const rebase = await refusedSave(user);
    const group = within(rebase).getByRole("group", { name: "Welches Diagramm bleibt" });
    expect(choices(group)).toEqual(["Mein neues Diagramm", "Diagramm aus main"]);
    expect(commits).toEqual([]);
    await user.click(within(group).getByRole("button", { name: "Diagramm aus main" }));
    const mounts = modelerSurface.mounts;
    await user.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await modelerMounted(mounts + 1);
    await loadedOnNext();
    expect(modeler().xml).toBe(THEIRS);
    expect(button("Speichern").disabled).toBe(true);
    expect(commits).toEqual([]);
  });

  test("another path: the dialog asks, and 'Diagramm aus main' opens that diagram", async () => {
    const { user, commits } = await openMoving(ALT_HEAD);
    const rebase = await refusedSave(user);
    // Not a file changed only on one side, compared with a missing base.
    expect(rebase.textContent).not.toContain("nur bei Ihnen geändert");
    const row = within(rebase).getByText(OTHER_FILE).closest("li") as HTMLElement;
    expect(row.textContent).toContain("in main angelegt");
    expect(row.textContent).toContain(
      "Der Prozess hat in main inzwischen ein Diagramm bekommen. Diagramme werden nicht zusammengeführt: Wählen Sie eines.",
    );
    const update = within(rebase).getByRole("button", { name: "Aktualisieren" });
    expect(update).toHaveProperty("disabled", true);
    expect(rebase.textContent).toContain("Wählen Sie, welches Diagramm bleibt.");
    const group = within(rebase).getByRole("group", { name: "Welches Diagramm bleibt" });
    expect(choices(group)).toEqual(["Mein neues Diagramm", "Diagramm aus main"]);

    await user.click(within(group).getByRole("button", { name: "Diagramm aus main" }));
    expect(row.textContent).toContain(
      "Das Diagramm aus main wird geöffnet; Ihre Zeichnung und ihre Verknüpfungen entfallen.",
    );
    const mounts = modelerSurface.mounts;
    await user.click(update);

    // The head's diagram, edited as any other: nothing unsaved, nothing sent.
    await modelerMounted(mounts + 1);
    await loadedOnNext();
    expect(modeler().xml).toBe(THEIRS);
    expect(saveBar().textContent).not.toContain("Neues Diagramm");
    expect(button("Speichern").disabled).toBe(true);
    expect(commits).toEqual([]);
  });

  test("another path: 'Mein neues Diagramm' replaces it, and the links to its tasks go", async () => {
    const { user, commits, router } = await openMoving(ALT_HEAD);
    const rebase = await refusedSave(user);
    const group = within(rebase).getByRole("group", { name: "Welches Diagramm bleibt" });
    await user.click(within(group).getByRole("button", { name: "Mein neues Diagramm" }));
    expect(rebase.textContent).toContain(
      `Ihr neues Diagramm bleibt: Beim Speichern verweist der Prozess auf ${NEW_FILE} statt auf ${OTHER_FILE}; die Datei ${OTHER_FILE} bleibt erhalten.`,
    );
    await user.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await loadedOnNext();
    expect(modeler().xml).toBe(TEMPLATE);

    // The step of the other diagram's task has no element any more: removed, no new error.
    await saveAgain(user, (dialog) =>
      expect(
        within(dialog).getByRole("region", { name: "Verknüpfungen, die entfernt werden" })
          .textContent,
      ).toContain("Reklamation prüfen"),
    );
    await waitFor(() => expect(commits).toHaveLength(1));
    await journeyOpened(router);
    expect(commits[0]?.expectedParent).toBe(NEXT);
    const [diagram, c4v] = commits[0]?.changes.upsert ?? [];
    expect(diagram).toEqual({ path: NEW_FILE, content: TEMPLATE });
    expect(c4v?.path).toBe(VERTRIEB);
    expect(c4v?.content).toContain('    category support\n    bpmn "processes/reklamation.bpmn"\n');
    expect(c4v?.content).not.toContain("reklamation-alt.bpmn");
    expect(c4v?.content).not.toContain("Task_Pruefen");
  });

  test("the same path: no comparison with a missing base; 'Mein neues Diagramm' writes the .bpmn alone", async () => {
    const { user, commits, router } = await openMoving(SAME_HEAD);
    const rebase = await refusedSave(user);
    expect(rebase.textContent).not.toContain("auf beiden Seiten geändert");
    const row = within(rebase).getByText(NEW_FILE).closest("li") as HTMLElement;
    expect(row.textContent).toContain("in main angelegt");
    const group = within(rebase).getByRole("group", { name: "Welches Diagramm bleibt" });
    await user.click(within(group).getByRole("button", { name: "Mein neues Diagramm" }));
    expect(row.textContent).toContain(
      "Ihr neues Diagramm bleibt: Beim Speichern ersetzt es das Diagramm aus main.",
    );
    await user.click(within(rebase).getByRole("button", { name: "Aktualisieren" }));
    await loadedOnNext();

    // The .c4v names the path already: only the drawing is written, over the other one.
    await saveAgain(user);
    await waitFor(() => expect(commits).toHaveLength(1));
    await journeyOpened(router);
    expect(commits[0]).toEqual({
      expectedParent: NEXT,
      changes: { upsert: [{ path: NEW_FILE, content: TEMPLATE }], delete: [] },
      origin: "bpmn",
    });
  });

  test("after 'Mein neues Diagramm' a later move does not ask again", async () => {
    const { user, commits } = await openMoving(ALT_HEAD, LATER_HEAD);
    const first = await refusedSave(user);
    const group = within(first).getByRole("group", { name: "Welches Diagramm bleibt" });
    await user.click(within(group).getByRole("button", { name: "Mein neues Diagramm" }));
    await user.click(within(first).getByRole("button", { name: "Aktualisieren" }));
    await loadedOnNext();

    // Refused once more: the other diagram is no longer one made meanwhile, the pick stands.
    await saveAgain(user);
    const second = await rebaseDialog();
    expect(second.textContent).not.toContain("in main angelegt");
    expect(within(second).queryByRole("group", { name: "Welches Diagramm bleibt" })).toBe(null);
    const update = within(second).getByRole("button", { name: "Aktualisieren" });
    expect(update).toHaveProperty("disabled", false);
    await user.click(update);
    await loadedOnNext(LATER);
    expect(modeler().xml).toBe(TEMPLATE);
    // The pick still stands on the later head: the new diagram is what the save sends, and the link
    // to the other diagram's task goes. The test stops here; the save after a rebase onto the pick
    // is tested above ('Mein neues Diagramm' replaces it), and a third save round with its gate
    // took this test past its timeout on a busy runner.
    expect(saveBar().textContent).toContain("Neues Diagramm, noch nicht gespeichert");
    expect(saveBar().textContent).toContain("1 Verknüpfung wird entfernt");
    expect(commits).toEqual([]);
  });

  test("another process took the path meanwhile: the save writes the new diagram to the next free path", async () => {
    const { user, commits, router } = await openMoving(TAKEN_HEAD);
    const rebase = await refusedSave(user);
    // No diagram of the process meanwhile and no conflict with the other process's file: the
    // new diagram moves on to a free path.
    expect(within(rebase).queryByRole("group", { name: "Welches Diagramm bleibt" })).toBe(null);
    expect(rebase.textContent).not.toContain("auf beiden Seiten geändert");
    expect(rebase.textContent).not.toContain(NEW_FILE);
    expect(rebase.textContent).toContain(NEXT_FREE);
    const update = within(rebase).getByRole("button", { name: "Aktualisieren" });
    expect(update).toHaveProperty("disabled", false);
    await user.click(update);
    await loadedOnNext();
    expect(modeler().xml).toBe(TEMPLATE);

    await saveAgain(user, (dialog) => {
      const rows = within(within(dialog).getByRole("region", { name: "Dateien" }))
        .getAllByRole("listitem")
        .map((row) => row.textContent);
      expect(rows).toEqual([`${NEXT_FREE}neu`, `${VERTRIEB}geändert`]);
    });
    await waitFor(() => expect(commits).toHaveLength(1));
    await journeyOpened(router);
    expect(commits[0]?.expectedParent).toBe(NEXT);
    const [diagram, c4v] = commits[0]?.changes.upsert ?? [];
    // The other process's file stays as it is.
    expect(diagram).toEqual({ path: NEXT_FREE, content: TEMPLATE });
    expect(commits[0]?.changes.upsert).toHaveLength(2);
    expect(c4v?.path).toBe(VERTRIEB);
    expect(c4v?.content).toContain(
      '    category support\n    bpmn "processes/reklamation-2.bpmn"\n',
    );
    expect(c4v?.content).toContain(OTHER_PROCESS);
  });

  test("the dialog in English", async () => {
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={createI18n("en")}>
        <ProcessRebaseDialog
          open
          currentRef="main"
          from={EXAMPLE_COMMIT}
          to={NEXT}
          diagram={undefined}
          meanwhile={{ ours: NEW_FILE, theirs: OTHER_FILE, xml: THEIRS }}
          changedLinks={1}
          onCancel={() => undefined}
          onUpdate={() => undefined}
        />
      </I18nextProvider>,
    );
    const rebase = await screen.findByRole("dialog", { name: "main has changed" });
    expect(rebase.textContent).toContain("created in main");
    expect(rebase.textContent).toContain(
      "The process got a diagram in main meanwhile. Diagrams are not merged: pick one.",
    );
    expect(rebase.textContent).toContain("Pick which diagram stays.");
    const group = within(rebase).getByRole("group", { name: "Which diagram stays" });
    expect(choices(group)).toEqual(["My new diagram", "Diagram from main"]);
    await user.click(within(group).getByRole("button", { name: "My new diagram" }));
    expect(rebase.textContent).toContain(
      `Your new diagram stays: saving points the process to ${NEW_FILE} instead of ${OTHER_FILE}; the file ${OTHER_FILE} is kept.`,
    );
    expect(rebase.textContent).toContain("1 changed link is applied again on the new state.");
    await user.click(within(group).getByRole("button", { name: "Diagram from main" }));
    expect(rebase.textContent).toContain(
      "The diagram from main opens; your drawing and its links are dropped.",
    );
    // Taking their diagram drops the new drawing's links: none is applied again.
    expect(rebase.textContent).not.toContain("applied again on the new state");
  });

  test("the dialog names who moved the ref and when, as the Editor's", async () => {
    // Another day: the date too. Without an author name: the time alone.
    const at = new Date(2025, 10, 4, 10, 42);
    const head = {
      ...refInfo("main", "main"),
      commit: NEXT,
      committedAt: at.toISOString(),
      author: "Sabine Krüger",
    };
    const dialogOf = (locale: "de" | "en", author: string) =>
      render(
        <I18nextProvider i18n={createI18n(locale)}>
          <ProcessRebaseDialog
            open
            currentRef="main"
            from={EXAMPLE_COMMIT}
            to={NEXT}
            head={{ ...head, author }}
            diagram={undefined}
            changedLinks={0}
            onCancel={() => undefined}
            onUpdate={() => undefined}
          />
        </I18nextProvider>,
      );
    const description = (dialog: HTMLElement) =>
      document.getElementById(dialog.getAttribute("aria-describedby") ?? "")?.textContent;

    const en = dialogOf("en", "Sabine Krüger");
    const moved = await screen.findByRole("dialog", { name: "main has changed" });
    expect(description(moved)).toMatch(
      /^Sabine Krüger moved main to 9b31e07 on 4 Nov 2025 at 10:42. /,
    );
    en.unmount();

    dialogOf("de", " ");
    const unnamed = await screen.findByRole("dialog", { name: "main wurde inzwischen geändert" });
    expect(description(unnamed)).toMatch(
      /^main wurde am 04.11.2025 um 10:42 auf 9b31e07 gesetzt. /,
    );
  });

  test("a bpmn statement without its file is no diagram to keep", () => {
    const files = new Map([[OTHER_FILE, THEIRS]]);
    expect(diagramMeanwhile({ ours: NEW_FILE, theirs: OTHER_FILE, files })).toEqual({
      ours: NEW_FILE,
      theirs: OTHER_FILE,
      xml: THEIRS,
    });
    expect(diagramMeanwhile({ ours: NEW_FILE, theirs: "departments/x.bpmn", files })).toBe(
      undefined,
    );
    expect(diagramMeanwhile({ ours: NEW_FILE, theirs: undefined, files })).toBe(undefined);
    expect(diagramMeanwhile({ ours: undefined, theirs: OTHER_FILE, files })).toBe(undefined);
    // Named by the loaded commit already: not made meanwhile.
    expect(
      diagramMeanwhile({ ours: NEW_FILE, theirs: OTHER_FILE, loaded: OTHER_FILE, files }),
    ).toBe(undefined);
  });
});
