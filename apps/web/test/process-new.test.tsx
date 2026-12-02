// "Neuer Prozess" on Mein Bereich (web-process-new): the dialog's fields as operations
// (`addProcess`, then `setDescription`), a minimal DSL edit for both paths, and the dialog of the
// ProcessEntry design: "Schritte auflisten" sends one operation proposal (an Expert also commits),
// "Diagramm zeichnen" sends `addProcess` (with `bpmn`) and the template `.bpmn` as `extraChanges`,
// previewed with them, then opens the process editor on the ref that has the process: a Key-User's
// proposal, an Expert's commit on main or a scenario, or one more commit of the proposal at a
// proposal ref. The template's path skips every file of the preview's base commit, also a
// `.bpmn` that no process names.
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { applyOperations, summarizeOperation } from "@c4visual/engine";
import { diagnosticsDelta, type EditOperation } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  newProcessDiagram,
  newProcessId,
  newProcessOperations,
  newProcessProposal,
  suggestedProcessId,
} from "../src/features/edit/new-process";
import { newDiagramTemplate } from "../src/features/process-edit/new-diagram";
import { APP_VERSION } from "../src/lib/version";
import { saveAudience } from "../src/preferences/audience";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, currentPath, json, REFS, refInfo, renderApp, session } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { previewSettled } from "./settle";

const PREVIEW_URL = /^\/api\/v1\/refs\/([^/]+)\/edits\/preview$/;
const COMMIT_URL = /^\/api\/v1\/refs\/([^/]+)\/edits$/;
const APPEND_URL = /^\/api\/v1\/proposals\/(\d+)\/commits$/;
const PROPOSALS_URL = "/api/v1/proposals";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NEW_FILE = "departments/vertrieb/processes/reklamation.bpmn";
const NEXT_FILE = "departments/vertrieb/processes/reklamation-2.bpmn";
/** A `.bpmn` in Vertrieb's processes folder that no process names. */
const STRAY = '<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions id="Stray" />\n';
const BASE_WORKSPACE_URL = `/api/v1/refs/${BASE_COMMIT}/workspace`;

const KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
const EXPERT = session({ role: "expert" });

const TEMPLATE = newDiagramTemplate({
  id: "reklamation",
  name: "Reklamation",
  exporterVersion: APP_VERSION,
});

const DRAW: EditOperation[] = [
  { op: "addProcess", department: "org:vertrieb", name: "Reklamation", id: "reklamation" },
  {
    op: "setDescription",
    element: "process:reklamation",
    description: "Von der Kundenreklamation bis zur Gutschrift",
  },
];

const STEPS: EditOperation[] = [
  {
    op: "addProcess",
    department: "org:vertrieb",
    name: "Reklamation",
    id: "reklamation",
    steps: [{ name: "Reklamation erfassen" }, { name: "Ware prüfen" }],
  },
];

/** The preview of `operations` as the server would answer it (only what the dialog reads). */
function previewOf(operations: readonly EditOperation[]): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0366",
    files: [{ path: VERTRIEB, change: "modified" }],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: { "process:reklamation": "Reklamation", "org:vertrieb": "Vertrieb" },
    parents: {},
    steps: {},
    summaries: operations.map(summarizeOperation),
    canSubmit: true,
  };
}

// --- the operations -----------------------------------------------------------------------------

describe("the operations", () => {
  test("the id comes from the name; a process id taken anywhere gets a suffix", async () => {
    const { model } = await exampleCompiled();
    expect(newProcessId("Reklamation", model)).toBe("reklamation");
    expect(newProcessId("System", model)).toBe("system_2");
    expect(
      suggestedProcessId({
        reason: "invalid_id",
        params: { id: "system", suggestion: "system_2" },
      }),
    ).toBe("system_2");
    expect(newProcessId("Angebot & Auftrag", model)).toBe("angebot_auftrag");
    expect(newProcessId("8D-Report", model)).toBe("process_8d_report");
    // Process ids are global (spec §4): Einkauf's p2p is taken for Vertrieb too.
    expect(newProcessId("o2c", model)).toBe("o2c_2");
    expect(newProcessId("P2P", model)).toBe("p2p_2");
    expect(
      suggestedProcessId({ reason: "id_taken", params: { id: "system", suggestion: "system_2" } }),
    ).toBe("system_2");
    expect(suggestedProcessId({ reason: "not_found", params: {} })).toBeUndefined();
  });

  test("addProcess, with the named steps; a Kurzbeschreibung adds setDescription", () => {
    const input = {
      department: "org:vertrieb",
      name: " Reklamation ",
      id: "reklamation",
      description: " Von der Kundenreklamation bis zur Gutschrift ",
      mode: "draw",
      steps: ["Reklamation erfassen"],
    } as const;
    // "Diagramm zeichnen": no steps; the description of the new process.
    expect(newProcessOperations(input)).toEqual(DRAW);
    // "Schritte auflisten": blank rows are left out.
    expect(
      newProcessOperations({
        ...input,
        description: " ",
        mode: "steps",
        steps: ["Reklamation erfassen", " ", "Ware prüfen", ""],
      }),
    ).toEqual(STEPS);
    expect(newProcessOperations({ ...input, mode: "steps", steps: [""] })[0]).toEqual(DRAW[0]);
    // Nothing without a name.
    expect(newProcessOperations({ ...input, name: "  " })).toEqual([]);
  });

  test("'Diagramm zeichnen' sends bpmn and the template at the path of 'Diagramm anlegen'", async () => {
    const { model } = await exampleCompiled();
    const diagram = newProcessDiagram(
      { department: "org:vertrieb", id: "reklamation", name: "Reklamation" },
      model,
      APP_VERSION,
      EXAMPLE_FILES,
    );
    expect(diagram).toEqual({ path: NEW_FILE, xml: TEMPLATE });
    expect(newProcessProposal(DRAW, diagram)).toEqual({
      operations: [{ ...DRAW[0], bpmn: NEW_FILE }, DRAW[1]],
      extraChanges: { upsert: [{ path: NEW_FILE, content: TEMPLATE }], delete: [] },
    });
  });

  test("a .bpmn of the base commit that no process names keeps its path", async () => {
    const { model } = await exampleCompiled();
    const files = new Map(EXAMPLE_FILES).set(NEW_FILE, STRAY);
    const input = { department: "org:vertrieb", id: "reklamation", name: "Reklamation" } as const;
    expect(newProcessDiagram(input, model, APP_VERSION, files)).toEqual({
      path: NEXT_FILE,
      xml: TEMPLATE,
    });
    // Also its -2: the next free path.
    expect(
      newProcessDiagram(input, model, APP_VERSION, new Map(files).set(NEXT_FILE, STRAY)).path,
    ).toBe("departments/vertrieb/processes/reklamation-3.bpmn");
  });
});

// --- a minimal DSL edit -------------------------------------------------------------------------

describe("a minimal DSL edit", () => {
  const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";
  /** vertrieb.c4v with `lines` after Order-to-Cash, the department's last process. */
  function withProcess(lines: string): string {
    const gap = "  }\n\n  // A KPI before its definition";
    const end = ORIGINAL.lastIndexOf(gap);
    return `${ORIGINAL.slice(0, end)}  }\n\n${lines}\n${ORIGINAL.slice(end + "  }\n\n".length)}`;
  }

  test("'Diagramm zeichnen': one process block in the .c4v and the template, no new error", async () => {
    const base = await compiledExample();
    const { model } = await exampleCompiled();
    const sent = newProcessProposal(
      DRAW,
      newProcessDiagram(
        { department: "org:vertrieb", id: "reklamation", name: "Reklamation" },
        model,
        APP_VERSION,
        EXAMPLE_FILES,
      ),
    );
    const applied = await applyOperations(EXAMPLE_FILES, sent.operations, {
      base,
      extraChanges: sent.extraChanges,
    });
    if (!applied.ok) throw new Error(applied.failure.reason);
    expect([...applied.files.keys()].sort()).toEqual([NEW_FILE, VERTRIEB]);
    expect(applied.files.get(NEW_FILE)).toBe(TEMPLATE);
    expect(applied.files.get(VERTRIEB)).toBe(
      withProcess(
        '  process reklamation "Reklamation" {\n' +
          '    description "Von der Kundenreklamation bis zur Gutschrift"\n' +
          '    bpmn "processes/reklamation.bpmn"\n' +
          "  }\n",
      ),
    );
    const process = applied.result.model.elements["process:reklamation"];
    expect(process?.kind === "process" ? process.bpmnFile : undefined).toBe(NEW_FILE);
    const delta = diagnosticsDelta(base.diagnostics, applied.result.diagnostics);
    expect(delta.introduced.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  test("'Schritte auflisten': the process with its steps, nothing else", async () => {
    const base = await compiledExample();
    const applied = await applyOperations(EXAMPLE_FILES, STEPS, { base });
    if (!applied.ok) throw new Error(applied.failure.reason);
    expect([...applied.files.keys()]).toEqual([VERTRIEB]);
    expect(applied.files.get(VERTRIEB)).toBe(
      withProcess(
        '  process reklamation "Reklamation" {\n' +
          '    step reklamation_erfassen "Reklamation erfassen"\n' +
          '    step ware_pruefen "Ware prüfen"\n' +
          "  }\n",
      ),
    );
    expect(applied.introduced.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });
});

// --- the dialog ---------------------------------------------------------------------------------

interface Sent {
  /** By the ref they were sent to. */
  readonly previews: (PreviewEditsRequest & { readonly ref: string })[];
  readonly proposals: CreateOperationsProposalRequest[];
  readonly commits: (CommitEditsRequest & { readonly ref: string })[];
  readonly appends: (CommitOperationsToProposalRequest & { readonly number: number })[];
}

/** Proposal #12 of the Key-User, open on `proposal/12`. */
const PROPOSAL_REFS = [
  ...REFS,
  { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
];

async function openDialog(options: {
  readonly user?: ReturnType<typeof session>;
  readonly url?: string;
  /** The files of the preview's base commit (default: the example's, as every ref answers). */
  readonly baseFiles?: ReadonlyMap<string, string>;
  /** With proposal #12 of the Key-User (`PROPOSAL_REFS`). */
  readonly onProposal?: boolean;
  /** The proposal routes answer once this settles (a submit that is still running). */
  readonly held?: Promise<void>;
}) {
  const sent: Sent = { previews: [], proposals: [], commits: [], appends: [] };
  const answer = (request: ApiRequest) => {
    if (request.method === "GET" && request.url === BASE_WORKSPACE_URL && options.baseFiles) {
      const files = [...options.baseFiles]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([path, content]) => ({ path, content }));
      return json(200, { commit: BASE_COMMIT, files });
    }
    if (
      options.onProposal === true &&
      request.method === "GET" &&
      request.url.startsWith("/api/v1/proposals?")
    ) {
      return json(200, page([proposal(12, { title: "Messeleads", createdBy: KEYUSER.user })]));
    }
    if (request.method !== "POST") return undefined;
    const previewed = PREVIEW_URL.exec(request.url);
    if (previewed !== null) {
      const body = request.body as PreviewEditsRequest;
      sent.previews.push({ ...body, ref: decodeURIComponent(previewed[1] as string) });
      return json(200, previewOf(body.operations));
    }
    if (request.url === PROPOSALS_URL) {
      const body = request.body as CreateOperationsProposalRequest;
      sent.proposals.push(body);
      return json(201, proposal(16, { title: body.title, origin: "form" }));
    }
    const committed = COMMIT_URL.exec(request.url);
    if (committed !== null) {
      const ref = decodeURIComponent(committed[1] as string);
      sent.commits.push({ ...(request.body as CommitEditsRequest), ref });
      return json(200, { ref, commit: "e4f5a6b".padEnd(40, "0"), parent: BASE_COMMIT });
    }
    const appended = APPEND_URL.exec(request.url);
    if (appended !== null) {
      const number = Number(appended[1]);
      sent.appends.push({ ...(request.body as CommitOperationsToProposalRequest), number });
      return json(200, proposal(number, { title: "Messeleads", createdBy: KEYUSER.user }));
    }
    return undefined;
  };
  const routes = async (request: ApiRequest) => {
    if (options.held !== undefined && request.url.startsWith(PROPOSALS_URL)) await options.held;
    return answer(request);
  };
  const app = await renderApp({
    url: options.url ?? "/r/main/my-area",
    session: options.user ?? KEYUSER,
    ...(options.onProposal === true ? { refs: PROPOSAL_REFS } : {}),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes,
  });
  const processes = await screen.findByRole("region", { name: "Meine Prozesse" });
  await app.user.click(within(processes).getByRole("button", { name: "Neuer Prozess" }));
  const dialog = await screen.findByRole("dialog", { name: "Neuer Prozess" });
  return { ...app, dialog, sent };
}

function field(dialog: HTMLElement, name: string): HTMLInputElement {
  return within(dialog).getByRole("textbox", { name }) as HTMLInputElement;
}

function button(dialog: HTMLElement, name: string): HTMLButtonElement {
  return within(dialog).getByRole("button", { name }) as HTMLButtonElement;
}

/** The batch "Diagramm zeichnen" previews and sends once the base commit's files are there. */
function drawn(path: string) {
  return {
    operations: [{ ...DRAW[0], bpmn: path }, DRAW[1]],
    extraChanges: { upsert: [{ path, content: TEMPLATE }], delete: [] },
  };
}

describe("the dialog", () => {
  test("'Diagramm zeichnen': one proposal with the template, then the editor on its ref", async () => {
    const { dialog, user, router, sent } = await openDialog({});
    expect(
      within(dialog).getByText("Für Vertrieb. Der Prozess geht als Vorschlag an die IT."),
    ).toBeTruthy();
    const how = within(dialog).getByRole("radiogroup", { name: "Wie beschreiben Sie den Ablauf?" });
    expect(
      (within(how).getByRole("radio", { name: "Diagramm zeichnen" }) as HTMLInputElement).checked,
    ).toBe(true);
    // Key-User mode: no id, no files; nothing to send without a name.
    expect(within(dialog).queryByRole("textbox", { name: "ID" })).toBeNull();
    expect(within(dialog).queryByText(NEW_FILE)).toBeNull();
    expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(true);
    expect(within(dialog).getByText("Erst einen Namen eingeben")).toBeTruthy();

    await user.type(field(dialog, "Name"), "Reklamation");
    await user.type(
      field(dialog, "Kurzbeschreibung"),
      "Von der Kundenreklamation bis zur Gutschrift",
    );
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(false));
    // The first preview names the base commit; then the batch is previewed with bpmn and the
    // template at the path its files leave free.
    expect(sent.previews[0]?.extraChanges).toBeUndefined();
    expect(sent.previews[0]?.operations[0]).toEqual(DRAW[0]);
    expect(sent.previews.at(-1)).toEqual({ ref: "main", ...drawn(NEW_FILE) });

    await user.click(button(dialog, "Weiter zum Diagramm"));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/proposal%2F16/process/reklamation/edit"),
    );
    // One proposal: addProcess with bpmn, its description, and the template as extraChanges.
    expect(sent.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title: "Prozess „Reklamation“ in Vertrieb anlegen und 1 weitere Änderung",
        target: "main",
        base: BASE_COMMIT,
        ...drawn(NEW_FILE),
      },
    ]);
  });

  test("from a direct comparison the proposal's editor opens without compare", async () => {
    const { dialog, user, router } = await openDialog({
      url: "/r/main/my-area?compare=snapshot%2Fist-2026-q3",
    });
    expect(router.state.location.search).toEqual({ compare: "snapshot/ist-2026-q3" });

    await user.type(field(dialog, "Name"), "Reklamation");
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(false));
    await user.click(button(dialog, "Weiter zum Diagramm"));

    // The comparison names main, the ref it was picked on: the proposal's ref opens without it.
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/proposal%2F16/process/reklamation/edit"),
    );
    expect(router.state.location.search.compare).toBeUndefined();
    expect(router.state.location.href).not.toContain("compare");
  });

  test("'Diagramm zeichnen' never overwrites a .bpmn of the base commit", async () => {
    saveAudience(EXPERT.user.id, "expert");
    // The Expert's "Als Vorschlag speichern" proposes the drawing too.
    // The loaded commit has no such file; the commit the preview plans on has it, no process
    // names it.
    const { dialog, user, router, sent, fetchMock } = await openDialog({
      user: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
      baseFiles: new Map(EXAMPLE_FILES).set(NEW_FILE, STRAY),
    });
    await user.type(field(dialog, "Name"), "Reklamation");
    // The Expert's files show the next free path once the base commit's files are there.
    await previewSettled();
    expect(await within(dialog).findByText(NEXT_FILE)).toBeTruthy();
    expect(within(dialog).queryByText(NEW_FILE)).toBeNull();
    await waitFor(() => expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(false));
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === BASE_WORKSPACE_URL)).toHaveLength(
      1,
    );

    await user.click(button(dialog, "Als Vorschlag speichern"));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/proposal%2F16/process/reklamation/edit"),
    );
    // The template goes to the next free path; the stray file stays as it is.
    expect(sent.commits).toEqual([]);
    expect(sent.proposals).toHaveLength(1);
    expect(sent.proposals[0]?.operations).toEqual([{ ...DRAW[0], bpmn: NEXT_FILE }]);
    expect(sent.proposals[0]?.extraChanges).toEqual({
      upsert: [{ path: NEXT_FILE, content: TEMPLATE }],
      delete: [],
    });
  });

  test("'Schritte auflisten': one operation proposal with the named steps", async () => {
    const { dialog, user, sent } = await openDialog({});
    await user.type(field(dialog, "Name"), "Reklamation");
    await user.click(within(dialog).getByRole("radio", { name: "Schritte auflisten" }));
    expect(
      within(dialog).getByText("System und Daten verknüpfen Sie danach in der Journey."),
    ).toBeTruthy();
    await user.type(field(dialog, "Schritt 1"), "Reklamation erfassen");
    await user.click(button(dialog, "Schritt hinzufügen"));
    await user.click(button(dialog, "Schritt hinzufügen"));
    // A blank row is left out.
    await user.type(field(dialog, "Schritt 3"), "Ware prüfen");
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Vorschlag senden").disabled).toBe(false));
    expect(sent.previews.at(-1)).toEqual({ ref: "main", operations: STEPS });

    await user.click(button(dialog, "Vorschlag senden"));
    const status = await within(dialog).findByRole("status");
    expect(within(status).getByText("Vorschlag gesendet")).toBeTruthy();
    expect(status.textContent).toContain("#16 „Prozess „Reklamation“ in Vertrieb anlegen");
    expect(sent.proposals).toEqual([
      {
        source: "operations",
        requestId: expect.any(String),
        title:
          "Prozess „Reklamation“ in Vertrieb anlegen, mit den Schritten Reklamation erfassen, Ware prüfen",
        target: "main",
        base: BASE_COMMIT,
        operations: STEPS,
      },
    ]);
    expect(
      within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/main/review/proposals/16");
    await user.click(button(dialog, "Schließen"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("Expert mode: the id and the files; 'Speichern' commits the steps", async () => {
    saveAudience(EXPERT.user.id, "expert");
    const { dialog, user, sent } = await openDialog({
      user: EXPERT,
      url: "/r/main/my-area?department=org%3Avertrieb",
    });
    expect(within(dialog).getByText("Für Vertrieb auf main.")).toBeTruthy();
    await user.type(field(dialog, "Name"), "Reklamation");
    expect(field(dialog, "ID").value).toBe("reklamation");
    expect(within(dialog).getByText(NEW_FILE)).toBeTruthy();
    expect(within(dialog).getByText(VERTRIEB)).toBeTruthy();
    // "Diagramm zeichnen": "Weiter zum Diagramm" commits, "Als Vorschlag speichern" proposes.
    expect(within(dialog).queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(button(dialog, "Als Vorschlag speichern")).toBeTruthy();

    await user.click(within(dialog).getByRole("radio", { name: "Schritte auflisten" }));
    expect(within(dialog).queryByText(NEW_FILE)).toBeNull();
    await user.clear(field(dialog, "ID"));
    await user.type(field(dialog, "ID"), "rekla");
    await user.type(field(dialog, "Schritt 1"), "Reklamation erfassen");
    expect(button(dialog, "Als Vorschlag speichern")).toBeTruthy();
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Speichern").disabled).toBe(false));
    await user.click(button(dialog, "Speichern"));
    const status = await within(dialog).findByRole("status");
    expect(within(status).getByText("Gespeichert")).toBeTruthy();
    expect(sent.proposals).toEqual([]);
    expect(sent.commits).toEqual([
      {
        operations: [
          {
            op: "addProcess",
            department: "org:vertrieb",
            name: "Reklamation",
            id: "rekla",
            steps: [{ name: "Reklamation erfassen" }],
          },
        ],
        expectedHead: BASE_COMMIT,
        planHash: "planhash-0366",
        ref: "main",
      },
    ]);
  });

  test("Expert mode: 'Diagramm zeichnen' commits the process and its template on main and a scenario", async () => {
    saveAudience(EXPERT.user.id, "expert");
    for (const ref of ["main", "scenario/erp-2027"]) {
      const { dialog, user, router, sent, unmount } = await openDialog({
        user: EXPERT,
        url: `/r/${encodeURIComponent(ref)}/my-area?department=org%3Avertrieb`,
      });
      expect(within(dialog).getByText(`Für Vertrieb auf ${ref}.`)).toBeTruthy();
      expect(
        within(dialog).getByText(
          `Legt den Prozess mit der Vorlage (ein Pool, ein Startereignis) auf ${ref} an und öffnet ihn auf der Bearbeitungsseite. Dort zeichnen Sie den Ablauf und speichern ihn.`,
        ),
      ).toBeTruthy();
      await user.type(field(dialog, "Name"), "Reklamation");
      await user.type(
        field(dialog, "Kurzbeschreibung"),
        "Von der Kundenreklamation bis zur Gutschrift",
      );
      await previewSettled();
      await waitFor(() => expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(false));
      // The planHash the commit sends is that of the preview with the template.
      expect(sent.previews.at(-1)).toEqual({ ref, ...drawn(NEW_FILE) });

      await user.click(button(dialog, "Weiter zum Diagramm"));
      await waitFor(() =>
        expect(currentPath(router)).toBe(`/r/${encodeURIComponent(ref)}/process/reklamation/edit`),
      );
      expect(sent.proposals).toEqual([]);
      expect(sent.commits).toEqual([
        { ref, ...drawn(NEW_FILE), expectedHead: BASE_COMMIT, planHash: "planhash-0366" },
      ]);
      unmount();
    }
  });

  test("not for a viewer, a Key-User of another department or in Management mode", async () => {
    for (const [user, url] of [
      [session({ role: "viewer" }), "/r/main/my-area?department=org%3Avertrieb"],
      [KEYUSER, "/r/main/my-area?department=org%3Alogistik"],
      [session({ role: "admin" }), "/r/main/my-area?department=org%3Avertrieb"],
      [KEYUSER, "/r/snapshot%2Fist-2026-q4/my-area"],
    ] as const) {
      const app = await renderApp({
        url,
        session: user,
        workspace: {
          result: await compiledExample(),
          files: EXAMPLE_FILES,
          commit: EXAMPLE_COMMIT,
        },
      });
      const processes = await screen.findByRole("region", { name: "Meine Prozesse" });
      expect(within(processes).queryByRole("button", { name: "Neuer Prozess" })).toBeNull();
      app.unmount();
    }
  });

  test("on the author's proposal ref: 'Zum Vorschlag hinzufügen' and the drawing added to it", async () => {
    const url = "/r/proposal%2F12/my-area?department=org%3Avertrieb";
    const { dialog, user, router, sent } = await openDialog({ url, onProposal: true });
    expect(
      within(dialog).getByText("Für Vertrieb. Der Prozess kommt zu diesem Vorschlag hinzu."),
    ).toBeTruthy();
    await user.type(field(dialog, "Name"), "Reklamation");
    await user.type(
      field(dialog, "Kurzbeschreibung"),
      "Von der Kundenreklamation bis zur Gutschrift",
    );
    // "Schritte auflisten" adds to the proposal as the panel's forms do.
    await user.click(within(dialog).getByRole("radio", { name: "Schritte auflisten" }));
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Zum Vorschlag hinzufügen").disabled).toBe(false));
    expect(within(dialog).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(within(dialog).getByRole("radio", { name: "Diagramm zeichnen" }));
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Weiter zum Diagramm").disabled).toBe(false));
    expect(sent.previews.at(-1)).toEqual({ ref: "proposal/12", ...drawn(NEW_FILE) });
    await user.click(button(dialog, "Weiter zum Diagramm"));
    await waitFor(() =>
      expect(currentPath(router)).toBe("/r/proposal%2F12/process/reklamation/edit"),
    );
    expect([sent.proposals, sent.commits]).toEqual([[], []]);
    expect(sent.appends).toEqual([
      { number: 12, source: "operations", expectedHead: BASE_COMMIT, ...drawn(NEW_FILE) },
    ]);
  });

  test("on the author's proposal ref, 'Schritte auflisten' added: the sent state opens the proposal", async () => {
    const url = "/r/proposal%2F12/my-area?department=org%3Avertrieb";
    const { dialog, user, sent } = await openDialog({ url, onProposal: true });
    await user.type(field(dialog, "Name"), "Reklamation");
    await user.click(within(dialog).getByRole("radio", { name: "Schritte auflisten" }));
    await user.type(field(dialog, "Schritt 1"), "Reklamation erfassen");
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Zum Vorschlag hinzufügen").disabled).toBe(false));
    await user.click(button(dialog, "Zum Vorschlag hinzufügen"));
    const status = await within(dialog).findByRole("status");
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    // The panel's sent state: the outcome has the focus, and the proposal opens from here.
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(
      within(dialog).getByRole("link", { name: "Vorschlag öffnen" }).getAttribute("href"),
    ).toBe("/r/proposal%2F12/review/proposals/12");
    expect(sent.appends.map((body) => body.number)).toEqual([12]);
  });

  test("while its submit runs the dialog stays open, also on Escape", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dialog, user } = await openDialog({ held });
    await user.type(field(dialog, "Name"), "Reklamation");
    await user.click(within(dialog).getByRole("radio", { name: "Schritte auflisten" }));
    await user.type(field(dialog, "Schritt 1"), "Reklamation erfassen");
    await previewSettled();
    await waitFor(() => expect(button(dialog, "Vorschlag senden").disabled).toBe(false));
    await user.click(button(dialog, "Vorschlag senden"));
    await within(dialog).findByRole("button", { name: "Wird gesendet …" });
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Neuer Prozess" })).toBe(dialog);

    release();
    const status = await within(dialog).findByRole("status");
    expect(within(status).getByText("Vorschlag gesendet")).toBeTruthy();
    // Sent, the dialog closes again.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("on a proposal ref the Expert commits; not for a Key-User who is not the author", async () => {
    saveAudience(EXPERT.user.id, "expert");
    const url = "/r/proposal%2F12/my-area?department=org%3Avertrieb";
    const expert = await openDialog({ user: EXPERT, url, onProposal: true });
    await expert.user.type(field(expert.dialog, "Name"), "Reklamation");
    await previewSettled();
    await waitFor(() => expect(button(expert.dialog, "Weiter zum Diagramm").disabled).toBe(false));
    // No proposal of its own on a proposal ref: the commit adds to proposal 12.
    expect(
      within(expert.dialog).queryByRole("button", { name: "Als Vorschlag speichern" }),
    ).toBeNull();
    await expert.user.click(button(expert.dialog, "Weiter zum Diagramm"));
    await waitFor(() =>
      expect(currentPath(expert.router)).toBe("/r/proposal%2F12/process/reklamation/edit"),
    );
    expect(expert.sent.commits).toEqual([
      {
        ref: "proposal/12",
        operations: [{ ...DRAW[0], bpmn: NEW_FILE }],
        extraChanges: { upsert: [{ path: NEW_FILE, content: TEMPLATE }], delete: [] },
        expectedHead: BASE_COMMIT,
        planHash: "planhash-0366",
      },
    ]);
    expert.unmount();

    const colleague = session({
      role: "keyuser",
      departments: ["org:vertrieb"],
      user: { id: "u-vera", displayName: "Vera Vertrieb" },
    });
    const app = await renderApp({
      url,
      session: colleague,
      refs: PROPOSAL_REFS,
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) =>
        request.method === "GET" && request.url.startsWith("/api/v1/proposals?")
          ? json(200, page([proposal(12, { title: "Messeleads", createdBy: KEYUSER.user })]))
          : undefined,
    });
    const processes = await screen.findByRole("region", { name: "Meine Prozesse" });
    expect(within(processes).queryByRole("button", { name: "Neuer Prozess" })).toBeNull();
    app.unmount();
  });
});
