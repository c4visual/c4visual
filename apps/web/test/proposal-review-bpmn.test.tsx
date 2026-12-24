// "Änderungen im Ablauf" on the review page of a proposal (ProcessReview design): which
// processes it shows, the change kinds per task from `diffBpmn` of both `.bpmn` sides and the
// review's model diff, the lines under the diagram, the header counts, and the states. BpmnView is
// replaced by a stub that records its props and renders its `details`: bpmn-js needs SVG layout
// that jsdom lacks (diagram-ui tests the chips and outlines, test/bpmn-view-changes.test.tsx).
import type { ProposalReview, Session } from "@c4visual/api-contract";
import { parseBpmn } from "@c4visual/bpmn";
import type { BpmnViewProps } from "@c4visual/diagram-ui";
import type { ChangedElement } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import {
  changeCounts,
  processChanges,
  reviewedProcesses,
} from "../src/features/proposals/process-changes";
import { compiledQuery } from "../src/features/views/compiled";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { proposalReview, proposalReviewRoutes, TARGET_HEAD } from "./proposal-review-fixtures";

const bpmn = vi.hoisted(() => ({ props: undefined as BpmnViewProps | undefined }));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return {
    ...actual,
    BpmnView: (props: BpmnViewProps) => {
      bpmn.props = props;
      return <div data-testid="bpmn-view">{props.details}</div>;
    },
  };
});

const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const AFTER = EXAMPLE_FILES.get(BPMN_FILE) ?? "";

function replaced(xml: string, from: string | RegExp, to: string): string {
  const next = xml.replace(from, to);
  if (next === xml) throw new Error(`not found: ${String(from)}`);
  return next;
}

/**
 * The example's diagram as `main` had it before the proposal: no Auftragsbestätigung yet (so the
 * proposal draws it), Versand with a shorter name, Kommissionieren in the Innendienst lane, the
 * Versand lane called "Logistik", and a "Lieferavis senden" task the proposal removes.
 */
const BEFORE = [
  (xml: string) =>
    replaced(xml, /<bpmn:sendTask id="Task_Auftragsbestaetigung"[\s\S]*?<\/bpmn:sendTask>/, ""),
  (xml: string) =>
    replaced(xml, "<bpmn:flowNodeRef>Task_Auftragsbestaetigung</bpmn:flowNodeRef>", ""),
  (xml: string) =>
    replaced(xml, 'name="Versand an Spediteur übergeben"', 'name="Versand übergeben"'),
  (xml: string) =>
    replaced(
      xml,
      '<bpmn:lane id="Lane_Versand" name="Versand">',
      '<bpmn:lane id="Lane_Versand" name="Logistik">',
    ),
  (xml: string) =>
    replaced(
      xml,
      "        <bpmn:flowNodeRef>Task_Kommissionieren</bpmn:flowNodeRef>\n",
      "        <bpmn:flowNodeRef>Task_Lieferavis</bpmn:flowNodeRef>\n",
    ),
  (xml: string) =>
    replaced(
      xml,
      "        <bpmn:flowNodeRef>Task_Rechnung</bpmn:flowNodeRef>\n",
      "        <bpmn:flowNodeRef>Task_Rechnung</bpmn:flowNodeRef>\n        <bpmn:flowNodeRef>Task_Kommissionieren</bpmn:flowNodeRef>\n",
    ),
  (xml: string) =>
    replaced(
      xml,
      '<bpmn:endEvent id="EndEvent_Abgeschlossen"',
      '<bpmn:task id="Task_Lieferavis" name="Lieferavis senden" />\n    <bpmn:endEvent id="EndEvent_Abgeschlossen"',
    ),
].reduce((xml, edit) => edit(xml), AFTER);

/** The example's diagram with Versand as a plain `bpmn:task`: the proposal makes it a user task. */
const BEFORE_RETYPED = replaced(
  AFTER,
  /<bpmn:userTask id="Task_Versand"([\s\S]*?)<\/bpmn:userTask>/,
  '<bpmn:task id="Task_Versand"$1</bpmn:task>',
);

/** Also Auftragsbestätigung as a plain `bpmn:task`: the proposal retypes two tasks. */
const BEFORE_TWO_RETYPED = replaced(
  BEFORE_RETYPED,
  /<bpmn:sendTask id="Task_Auftragsbestaetigung"([\s\S]*?)<\/bpmn:sendTask>/,
  '<bpmn:task id="Task_Auftragsbestaetigung"$1</bpmn:task>',
);

/**
 * `xml` with Rechnung before Versand: the same flow ids reconnected. The proposal, which has Versand
 * before Rechnung, reconnects them back; task ids, names and shapes stay.
 */
function reordered(xml: string): string {
  const flow5 = replaced(
    xml,
    'id="Flow_5" sourceRef="Task_Kommissionieren" targetRef="Task_Versand"',
    'id="Flow_5" sourceRef="Task_Kommissionieren" targetRef="Task_Rechnung"',
  );
  const flow6 = replaced(
    flow5,
    'id="Flow_6" sourceRef="Task_Versand" targetRef="Task_Rechnung"',
    'id="Flow_6" sourceRef="Task_Rechnung" targetRef="Task_Versand"',
  );
  return replaced(
    flow6,
    'id="Flow_7" sourceRef="Task_Rechnung" targetRef="EndEvent_Abgeschlossen"',
    'id="Flow_7" sourceRef="Task_Versand" targetRef="EndEvent_Abgeschlossen"',
  );
}

/** process:o2c in the model diff: Rechnung reads Kundenstamm too, Lieferavis's step is gone. */
const O2C_CHANGED: ChangedElement = {
  key: "process:o2c",
  kind: "process",
  department: "org:vertrieb",
  fields: [
    {
      type: "value",
      path: ["steps", "Task_Auftragsbestaetigung"],
      after: {
        id: "Task_Auftragsbestaetigung",
        manual: false,
        reads: ["data:kundenauftrag"],
        system: "element:erp.vertrieb",
        via: [],
        writes: [],
      },
    },
    {
      type: "value",
      path: ["steps", "Task_Lieferavis"],
      before: {
        id: "Task_Lieferavis",
        manual: false,
        reads: ["data:kundenauftrag"],
        system: "element:erp.vertrieb",
        via: [],
        writes: [],
      },
    },
    {
      type: "items",
      path: ["steps", "Task_Rechnung", "reads"],
      added: ["data:kunde"],
      removed: [],
    },
    // The engine fills a step's name from the BPMN: not a link.
    {
      type: "value",
      path: ["steps", "Task_Versand", "name"],
      before: "Versand übergeben",
      after: "Versand an Spediteur übergeben",
    },
  ],
};

/**
 * process:o2c in a link-only change: the Versand lane's role is now Außendienst, the
 * Innendienst lane has no role any more, and a mapping for a lane the diagram dropped goes with it.
 */
const LANES_CHANGED: ChangedElement = {
  key: "process:o2c",
  kind: "process",
  department: "org:vertrieb",
  fields: [
    {
      type: "value",
      path: ["lanes", "Lane_Alt"],
      before: { id: "Lane_Alt", performer: "role:vertrieb.innendienst" },
    },
    {
      type: "value",
      path: ["lanes", "Lane_Innendienst"],
      before: { id: "Lane_Innendienst", performer: "role:vertrieb.innendienst" },
    },
    {
      type: "value",
      path: ["lanes", "Lane_Versand", "performer"],
      before: "role:logistik.versand",
      after: "role:vertrieb.aussendienst",
    },
  ],
};

function bpmnReview(overrides: Partial<ProposalReview> = {}): ProposalReview {
  return proposalReview({
    files: [
      { path: BPMN_FILE, change: "modified" },
      { path: "departments/vertrieb/vertrieb.c4v", change: "modified" },
    ],
    diff: { added: [], removed: [], changed: [O2C_CHANGED] },
    diagnostics: { introduced: [], resolved: [] },
    names: { "process:o2c": "Order-to-Cash" },
    ...overrides,
  });
}

/** process:o2c in a change of the processes its steps are described in. */
const CALLS_CHANGED: ChangedElement = {
  key: "process:o2c",
  kind: "process",
  department: "org:vertrieb",
  fields: [
    { type: "value", path: ["steps", "Task_Angebot", "calls"], after: "process:ware_annehmen" },
    { type: "value", path: ["steps", "Task_Auftrag", "calls"], before: "process:p2p" },
    {
      type: "value",
      path: ["steps", "Task_Rechnung"],
      after: {
        id: "Task_Rechnung",
        manual: false,
        reads: [],
        via: [],
        writes: [],
        calls: "process:ware_annehmen",
      },
    },
  ],
};

function callsReview(): ProposalReview {
  return bpmnReview({
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    diff: { added: [], removed: [], changed: [CALLS_CHANGED] },
  });
}

const KEYUSER = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});
const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });

async function open(options: {
  readonly review?: ProposalReview;
  readonly session?: Session;
  /** The "from" side's `.bpmn`; a number fails its request with that status. */
  readonly before?: string | number;
  readonly locale?: "de" | "en";
  /** The stored audience mode, else the role's default. */
  readonly audience?: "management" | "keyuser" | "expert";
}) {
  bpmn.props = undefined;
  const proposals = proposalReviewRoutes({ review: options.review ?? bpmnReview() });
  const files: string[] = [];
  const before = options.before ?? BEFORE;
  const routes = (request: ApiRequest): Response | undefined => {
    const answer = proposals.routes(request);
    if (answer !== undefined) return answer;
    const match = /^\/api\/v1\/refs\/([^/?]+)\/files\/([^/?]+)$/.exec(request.url);
    if (match === null) return undefined;
    const [, ref, path] = match.map((part) => decodeURIComponent(part));
    files.push(`${ref} ${path}`);
    if (ref !== TARGET_HEAD) return undefined;
    return typeof before === "number"
      ? apiErrorResponse(before, "file_not_found")
      : json(200, { commit: TARGET_HEAD, path, content: before });
  };
  const result = await renderApp({
    url: "/r/main/review/proposals/10",
    session: options.session ?? KEYUSER,
    locale: options.locale,
    ...(options.audience === undefined ? {} : { preferences: { audience: options.audience } }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes,
  });
  return { ...result, files };
}

describe("Änderungen im Ablauf: the rules", () => {
  test("a process is reviewed when its .bpmn changes or its step links do", async () => {
    const { model } = await compiledExample();
    expect(reviewedProcesses(bpmnReview(), model)).toEqual([
      { process: "process:o2c", bpmnFile: BPMN_FILE, file: "modified", changed: O2C_CHANGED },
    ]);
    // Links only (a link-only save writes the .c4v alone, ADR-0025).
    const linksOnly = bpmnReview({
      files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    });
    expect(reviewedProcesses(linksOnly, model).map((entry) => entry.file)).toEqual(["unchanged"]);
    // A step's name is no link; a .bpmn the change deletes has nothing to draw.
    const nameOnly: ChangedElement = { ...O2C_CHANGED, fields: O2C_CHANGED.fields.slice(3) };
    expect(
      reviewedProcesses(
        bpmnReview({ files: [], diff: { added: [], removed: [], changed: [nameOnly] } }),
        model,
      ),
    ).toEqual([]);
    expect(
      reviewedProcesses(
        bpmnReview({
          files: [{ path: BPMN_FILE, change: "deleted" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        model,
      ),
    ).toEqual([]);
  });

  test("tasks added, removed, renamed, moved and relinked, lanes renamed", async () => {
    const before = await parseBpmn(BEFORE);
    const after = await parseBpmn(AFTER);
    if (!before.ok || !after.ok) throw new Error("does not parse");
    const changes = processChanges(before.document, after.document, O2C_CHANGED, true);

    expect(changes.elements).toEqual({
      Task_Auftragsbestaetigung: ["added"],
      Task_Kommissionieren: ["moved"],
      Task_Rechnung: ["relinked"],
      Task_Versand: ["renamed"],
    });
    expect(changes.removed).toEqual([
      {
        id: "Task_Lieferavis",
        name: "Lieferavis senden",
        lane: { id: "Lane_Versand", name: "Logistik" },
        links: [
          { kind: "system", key: "element:erp.vertrieb" },
          { kind: "reads", keys: ["data:kundenauftrag"] },
        ],
      },
    ]);
    expect(changes.renamed).toEqual([
      {
        id: "Task_Versand",
        lane: false,
        before: "Versand übergeben",
        after: "Versand an Spediteur übergeben",
      },
      { id: "Lane_Versand", lane: true, before: "Logistik", after: "Versand" },
    ]);
    expect(changes.moved).toEqual([
      {
        id: "Task_Kommissionieren",
        name: "Kommissionieren",
        before: { id: "Lane_Innendienst", name: "Vertriebsinnendienst" },
        after: { id: "Lane_Versand", name: "Versand" },
      },
    ]);
    expect(changes.relinked).toEqual([
      {
        id: "Task_Rechnung",
        name: "Rechnung stellen",
        words: [{ kind: "readsAdded", keys: ["data:kunde"] }],
      },
    ]);
    expect(changes.layoutOnly).toBe(false);

    // No earlier diagram: every task is new. The same diagram: only the link changes.
    const added = processChanges(undefined, after.document, undefined, true);
    expect(Object.values(added.elements).flat()).toEqual(Array(6).fill("added"));
    // Kept tasks with a new step count as relinked; a gone task's step is not listed.
    const same = processChanges(after.document, after.document, O2C_CHANGED, false);
    expect(same.elements).toEqual({
      Task_Auftragsbestaetigung: ["relinked"],
      Task_Rechnung: ["relinked"],
    });
    expect(processChanges(after.document, after.document, undefined, true).layoutOnly).toBe(true);
  });

  test("a retyped task: the chip 'retyped', no line, no layout note", async () => {
    const before = await parseBpmn(BEFORE_RETYPED);
    const after = await parseBpmn(AFTER);
    if (!before.ok || !after.ok) throw new Error("does not parse");
    const changes = processChanges(before.document, after.document, undefined, true);

    expect(changes.elements).toEqual({ Task_Versand: ["retyped"] });
    expect(changes.retyped).toEqual(["Task_Versand"]);
    expect(changes.layoutOnly).toBe(false);
    expect(changeCounts(changes)).toEqual([{ kind: "retyped", count: 1 }]);

    // Renamed and retyped at once: one chip per kind, in chip order.
    const renamedToo = replaced(BEFORE_RETYPED, "Versand an Spediteur übergeben", "Versand");
    const both = await parseBpmn(renamedToo);
    if (!both.ok) throw new Error("does not parse");
    expect(processChanges(both.document, after.document, undefined, true).elements).toEqual({
      Task_Versand: ["renamed", "retyped"],
    });

    // A task made a gateway keeps its id (and its step): still marked. Events and gateways that
    // change type among themselves are not tasks: not marked.
    const gateway = await parseBpmn(
      replaced(
        AFTER,
        /<bpmn:userTask id="Task_Versand"([\s\S]*?)<\/bpmn:userTask>/,
        '<bpmn:exclusiveGateway id="Task_Versand"$1</bpmn:exclusiveGateway>',
      ),
    );
    if (!gateway.ok) throw new Error("does not parse");
    expect(processChanges(after.document, gateway.document, undefined, true).elements).toEqual({
      Task_Versand: ["retyped"],
    });
    const event = await parseBpmn(
      replaced(
        AFTER,
        /<bpmn:endEvent id="EndEvent_Abgeschlossen"([\s\S]*?)<\/bpmn:endEvent>/,
        '<bpmn:intermediateThrowEvent id="EndEvent_Abgeschlossen"$1</bpmn:intermediateThrowEvent>',
      ),
    );
    if (!event.ok) throw new Error("does not parse");
    const untouched = processChanges(after.document, event.document, undefined, true);
    expect(untouched.elements).toEqual({});
    expect(untouched.layoutOnly).toBe(false);
    // Not marked, still said under the diagram, with its change.
    expect(untouched.others).toEqual([
      {
        id: "EndEvent_Abgeschlossen",
        lane: false,
        name: "Auftrag abgeschlossen",
        type: "bpmn:IntermediateThrowEvent",
        changes: [
          { kind: "retyped", before: "bpmn:EndEvent", after: "bpmn:IntermediateThrowEvent" },
        ],
      },
    ]);
    expect(untouched.flows).toEqual([]);
  });

  test("reconnected flows and other elements are counted, not only the layout", async () => {
    const after = await parseBpmn(AFTER);
    const before = await parseBpmn(reordered(AFTER));
    const lane = await parseBpmn(
      replaced(
        AFTER,
        "    </bpmn:laneSet>",
        '      <bpmn:lane id="Lane_Neu" name="Lager" />\n    </bpmn:laneSet>',
      ),
    );
    if (!after.ok || !before.ok || !lane.ok) throw new Error("does not parse");

    const flows = processChanges(before.document, after.document, undefined, true);
    expect(flows).toMatchObject({ elements: {}, others: [], layoutOnly: false });
    // The flows by id with their ends on the "to" side.
    expect(
      flows.flows.map((flow) => [flow.id, flow.change, flow.source.name, flow.target.name]),
    ).toEqual([
      ["Flow_5", "reconnected", "Kommissionieren", "Versand an Spediteur übergeben"],
      ["Flow_6", "reconnected", "Versand an Spediteur übergeben", "Rechnung stellen"],
      ["Flow_7", "reconnected", "Rechnung stellen", "Auftrag abgeschlossen"],
    ]);
    expect(changeCounts(flows)).toEqual([]);
    // A lane drawn is no chip or group of its own: named with the other elements.
    expect(processChanges(after.document, lane.document, undefined, true)).toMatchObject({
      flows: [],
      others: [{ id: "Lane_Neu", lane: true, name: "Lager", changes: [{ kind: "added" }] }],
      layoutOnly: false,
    });
    // No earlier diagram: every task is new, its flows and events are not listed again.
    expect(processChanges(undefined, after.document, undefined, true)).toMatchObject({
      flows: [],
      others: [],
    });
  });

  test("a step that is new or gone on a kept task, and system and role changes", async () => {
    const after = await parseBpmn(AFTER);
    if (!after.ok) throw new Error("does not parse");
    const changed: ChangedElement = {
      key: "process:o2c",
      kind: "process",
      fields: [
        {
          type: "value",
          path: ["steps", "Task_Angebot"],
          before: {
            id: "Task_Angebot",
            manual: false,
            reads: [],
            system: "element:crm",
            via: [],
            writes: [],
          },
        },
        { type: "value", path: ["steps", "Task_Auftrag", "manual"], before: false, after: true },
        {
          type: "value",
          path: ["steps", "Task_Auftrag", "system"],
          before: "element:erp.vertrieb",
        },
        {
          type: "value",
          path: ["steps", "Task_Kommissionieren", "performer"],
          after: "role:vertrieb.innendienst",
        },
        {
          type: "items",
          path: ["steps", "Task_Versand", "via"],
          added: [],
          removed: ["interface:wms_spedition"],
        },
        {
          type: "value",
          path: ["steps", "Task_Rechnung#2"],
          after: {
            id: "Task_Rechnung",
            manual: false,
            reads: [],
            system: "element:erp.fibu",
            via: [],
            writes: [],
          },
        },
      ],
    };
    const words = Object.fromEntries(
      processChanges(after.document, after.document, changed, false).relinked.map((task) => [
        task.id,
        task.words,
      ]),
    );
    expect(words).toEqual({
      Task_Angebot: [{ kind: "unlinked" }],
      Task_Auftrag: [{ kind: "manualNow" }],
      Task_Kommissionieren: [{ kind: "roleNow", key: "role:vertrieb.innendienst" }],
      Task_Rechnung: [{ kind: "linked", links: [{ kind: "system", key: "element:erp.fibu" }] }],
      Task_Versand: [{ kind: "viaRemoved", keys: ["interface:wms_spedition"] }],
    });
  });

  test("a step's process alone is a link change: set, removed, and on a new step", async () => {
    const { model } = await compiledExample();
    const linksOnly = callsReview();
    expect(reviewedProcesses(linksOnly, model)).toEqual([
      { process: "process:o2c", bpmnFile: BPMN_FILE, file: "unchanged", changed: CALLS_CHANGED },
    ]);
    const after = await parseBpmn(AFTER);
    if (!after.ok) throw new Error("does not parse");
    const { relinked } = processChanges(after.document, after.document, CALLS_CHANGED, false);
    expect(Object.fromEntries(relinked.map((task) => [task.id, task.words]))).toEqual({
      Task_Angebot: [{ kind: "callsNow", key: "process:ware_annehmen" }],
      Task_Auftrag: [{ kind: "callsNone" }],
      Task_Rechnung: [{ kind: "linked", links: [{ kind: "calls", key: "process:ware_annehmen" }] }],
    });
  });
});

describe("Änderungen im Ablauf: lane roles", () => {
  test("a lane's role is a link change: the process is reviewed, the lane listed", async () => {
    const { model } = await compiledExample();
    const review = bpmnReview({
      files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      diff: { added: [], removed: [], changed: [LANES_CHANGED] },
    });
    expect(reviewedProcesses(review, model).map((entry) => entry.file)).toEqual(["unchanged"]);

    const after = await parseBpmn(AFTER);
    const before = await parseBpmn(
      replaced(
        AFTER,
        "    </bpmn:laneSet>",
        '      <bpmn:lane id="Lane_Alt" name="Alt" />\n    </bpmn:laneSet>',
      ),
    );
    if (!after.ok || !before.ok) throw new Error("does not parse");
    const same = processChanges(after.document, after.document, LANES_CHANGED, false);
    expect(same.relinkedLanes).toEqual([
      { id: "Lane_Alt" },
      { id: "Lane_Innendienst", name: "Vertriebsinnendienst" },
      { id: "Lane_Versand", name: "Versand", performer: "role:vertrieb.aussendienst" },
    ]);
    // Not marked on the diagram; counted with the relinked tasks.
    expect(same.elements).toEqual({});
    expect(changeCounts(same)).toEqual([{ kind: "relinked", count: 3 }]);
    // A lane the diagram drops is under "Entfernt" only; a role change is no layout-only change.
    const dropped = processChanges(before.document, after.document, LANES_CHANGED, true);
    expect(dropped.removedLanes).toEqual([{ id: "Lane_Alt", name: "Alt" }]);
    expect(dropped.relinkedLanes.map((lane) => lane.id)).toEqual([
      "Lane_Innendienst",
      "Lane_Versand",
    ]);
    expect(dropped.layoutOnly).toBe(false);
    // A lane drawn with a role is only "neu", as a new task is.
    const laneAdded: ChangedElement = {
      ...LANES_CHANGED,
      fields: [
        {
          type: "value",
          path: ["lanes", "Lane_Alt"],
          after: { id: "Lane_Alt", performer: "role:vertrieb.innendienst" },
        },
        ...LANES_CHANGED.fields.slice(2),
      ],
    };
    const drawn = processChanges(after.document, before.document, laneAdded, true);
    expect(drawn.relinkedLanes.map((lane) => lane.id)).toEqual(["Lane_Versand"]);
    expect(drawn.others).toEqual([
      { id: "Lane_Alt", lane: true, name: "Alt", changes: [{ kind: "added" }] },
    ]);
    expect(changeCounts(drawn)).toEqual([{ kind: "relinked", count: 1 }]);
    // Without an earlier diagram every lane is new: none is listed as relinked.
    const kept = { ...LANES_CHANGED, fields: LANES_CHANGED.fields.slice(1) };
    expect(processChanges(undefined, after.document, kept, true).relinkedLanes).toEqual([]);
  });

  for (const [locale, region, session, lines] of [
    [
      "de",
      "Änderungen im Ablauf",
      KEYUSER,
      "Neu verknüpft: Rechnung stellen liest jetzt auch Kundenstamm; " +
        "Lane Vertriebsinnendienst, keine Rolle mehr; Lane Versand, Rolle jetzt Außendienst",
    ],
    [
      "en",
      "Changes to the flow",
      EXPERT,
      "Relinked: Rechnung stellen Task_Rechnung now also reads kunde; " +
        "Lane Vertriebsinnendienst, no role any more; " +
        "Lane Versand, role now vertrieb.aussendienst",
    ],
  ] as const) {
    test(`'Neu verknüpft' lists the lanes after the tasks, ${locale}`, async () => {
      // Rechnung reads Kundenstamm too; the lanes the diagram keeps.
      const fields = [...O2C_CHANGED.fields.slice(2, 3), ...LANES_CHANGED.fields.slice(1)];
      await open({
        review: bpmnReview({
          files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
          diff: { added: [], removed: [], changed: [{ ...LANES_CHANGED, fields }] },
        }),
        session,
        locale,
      });

      const panel = await screen.findByRole("region", { name: region });
      await within(panel).findByTestId("bpmn-view");
      expect(bpmn.props?.changes?.elements).toEqual({ Task_Rechnung: ["relinked"] });
      expect(
        within(panel).getByText(locale === "de" ? "3 neu verknüpft" : "3 relinked"),
      ).toBeTruthy();
      expect(within(panel).getByTestId("bpmn-view").textContent).toBe(lines);
    });
  }
});

describe("Änderungen im Ablauf on the review page", () => {
  test("Key-User: the proposed diagram with its changes, the counts and the lines below it", async () => {
    const { files } = await open({});

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(
      within(panel).getByText("Vorgeschlagenes Diagramm gegenüber main, nur lesen"),
    ).toBeTruthy();
    // Above Änderungen am Modell, in the main column.
    const model = screen.getByRole("region", { name: "Was sich ändert" });
    expect(panel.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Both sides of the .bpmn: the proposal's commit and the review's "from".
    expect(files).toEqual(
      expect.arrayContaining([`${EXAMPLE_COMMIT} ${BPMN_FILE}`, `${TARGET_HEAD} ${BPMN_FILE}`]),
    );
    expect(bpmn.props?.xml).toBe(AFTER);
    expect(bpmn.props?.minFitZoom).toBeUndefined();
    expect(bpmn.props?.label).toBe("Vorgeschlagener Ablauf Order-to-Cash, nur lesen");
    expect(bpmn.props?.changes).toEqual({
      elements: {
        Task_Auftragsbestaetigung: ["added"],
        Task_Kommissionieren: ["moved"],
        Task_Rechnung: ["relinked"],
        Task_Versand: ["renamed"],
      },
      against: "main",
    });
    // Unchanged tasks keep their badges and findings, the Medienbruch too.
    expect(bpmn.props?.tasks?.Task_Auftrag?.findings?.[0]?.code).toBe("C4V-PR-003");
    expect(bpmn.props?.tasks?.Task_Auftrag?.systems).toEqual([{ label: "ERP · Vertrieb" }]);

    // The counts in the header row: neutral chips.
    for (const text of ["1 neu", "2 umbenannt", "1 verschoben", "1 neu verknüpft", "1 entfernt"]) {
      expect(within(panel).getByText(text).getAttribute("data-tone")).toBe("neutral");
    }
    const lines = within(panel).getByTestId("bpmn-view");
    expect(lines.textContent).toContain(
      "Entfernt: Lieferavis senden (Logistik) · Verknüpfung mit ERP · Vertrieb (liest Kundenauftrag) entfernt",
    );
    expect(lines.textContent).toContain(
      "Umbenannt: Versand übergeben → Versand an Spediteur übergeben; Lane Logistik → Versand · " +
        "Verschoben: Kommissionieren (Vertriebsinnendienst → Versand) · " +
        "Neu verknüpft: Rechnung stellen liest jetzt auch Kundenstamm",
    );
  });

  test("Expert mode: BPMN ids and DSL paths; English", async () => {
    await open({ session: EXPERT, locale: "en" });

    const panel = await screen.findByRole("region", { name: "Changes to the flow" });
    await within(panel).findByTestId("bpmn-view");
    expect(within(panel).getByText("Proposed diagram against main, read-only")).toBeTruthy();
    for (const text of ["1 added", "2 renamed", "1 moved", "1 relinked", "1 removed"]) {
      expect(within(panel).getByText(text)).toBeTruthy();
    }
    const lines = within(panel).getByTestId("bpmn-view").textContent ?? "";
    expect(lines).toContain(
      "Removed: Lieferavis senden Task_Lieferavis (Logistik) · link to erp.vertrieb (reads kundenauftrag) removed",
    );
    expect(lines).toContain("Relinked: Rechnung stellen Task_Rechnung now also reads kunde");
    expect(bpmn.props?.tasks?.Task_Auftrag?.systems).toEqual([{ label: "erp.vertrieb" }]);
  });

  test("links only: the diagram of the proposal, only the relinked tasks, no second file", async () => {
    const { files } = await open({
      review: bpmnReview({
        files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      }),
    });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(bpmn.props?.changes?.elements).toEqual({
      Task_Auftragsbestaetigung: ["relinked"],
      Task_Rechnung: ["relinked"],
    });
    expect(files).toEqual([`${EXAMPLE_COMMIT} ${BPMN_FILE}`]);
    expect(within(panel).getByText("2 neu verknüpft")).toBeTruthy();
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
      "Neu verknüpft: Auftragsbestätigung senden verknüpft mit ERP · Vertrieb (liest Kundenauftrag); " +
        "Rechnung stellen liest jetzt auch Kundenstamm",
    );
    expect(within(panel).queryByText(/Entfernt:/)).toBeNull();
  });

  for (const [locale, title, lines] of [
    [
      "de",
      "Änderungen im Ablauf",
      "Neu verknüpft: Angebot erstellen jetzt beschrieben in Prozess Ware annehmen und einlagern; " +
        "Auftrag erfassen nicht mehr in einem Prozess beschrieben; " +
        "Rechnung stellen verknüpft mit Prozess Ware annehmen und einlagern",
    ],
    [
      "en",
      "Changes to the flow",
      "Relinked: Angebot erstellen now described in process Ware annehmen und einlagern; " +
        "Auftrag erfassen no longer described in a process; " +
        "Rechnung stellen linked to process Ware annehmen und einlagern",
    ],
  ] as const) {
    test(`a step's process in plain words, ${locale}`, async () => {
      await open({ review: callsReview(), locale });
      const panel = await screen.findByRole("region", { name: title });
      const view = await within(panel).findByTestId("bpmn-view");
      expect(view.textContent).toBe(lines);
    });
  }

  test("a retyped task: its chip and the count, no line under the diagram", async () => {
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: BEFORE_RETYPED,
    });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(bpmn.props?.changes?.elements).toEqual({ Task_Versand: ["retyped"] });
    expect(within(panel).getByText("1 Typ geändert").getAttribute("data-tone")).toBe("neutral");
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe("");
  });

  const REORDERED_FLOWS =
    "Kommissionieren → Versand an Spediteur übergeben, " +
    "Versand an Spediteur übergeben → Rechnung stellen, Rechnung stellen → Auftrag abgeschlossen";
  for (const [locale, region, sentence] of [
    [
      "de",
      "Änderungen im Ablauf",
      `Die Verbindungen im Ablauf haben sich geändert (3): ${REORDERED_FLOWS}`,
    ],
    ["en", "Changes to the flow", `The connections in the flow changed (3): ${REORDERED_FLOWS}`],
  ] as const) {
    test(`reconnected flows alone: the sentence instead of the layout line, ${locale}`, async () => {
      await open({
        review: bpmnReview({
          files: [{ path: BPMN_FILE, change: "modified" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        before: reordered(AFTER),
        locale,
      });

      const panel = await screen.findByRole("region", { name: region });
      await within(panel).findByTestId("bpmn-view");
      expect(bpmn.props?.changes?.elements).toEqual({});
      expect(within(panel).getByTestId("bpmn-view").textContent).toBe(sentence);
    });
  }

  for (const [locale, region, sentence] of [
    [
      "de",
      "Änderungen im Ablauf",
      "Die Nachrichtenflüsse zwischen den Pools haben sich geändert (1): " +
        "Auftragsbestätigung senden → Kunde (entfernt)",
    ],
    [
      "en",
      "Changes to the flow",
      "The message flows between the pools changed (1): " +
        "Auftragsbestätigung senden → Kunde (removed)",
    ],
  ] as const) {
    test(`a message flow alone: the sentence instead of the layout line, ${locale}`, async () => {
      // `main` had a black-box pool "Kunde" and a message flow to it; the proposal deletes the flow.
      const messaged = replaced(
        AFTER,
        "</bpmn:collaboration>",
        '  <bpmn:participant id="Participant_Kunde" name="Kunde" />\n' +
          '    <bpmn:messageFlow id="MessageFlow_AB" sourceRef="Task_Auftragsbestaetigung" targetRef="Participant_Kunde" />\n' +
          "  </bpmn:collaboration>",
      );
      await open({
        review: bpmnReview({
          files: [{ path: BPMN_FILE, change: "modified" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        before: messaged,
        locale,
      });

      const panel = await screen.findByRole("region", { name: region });
      await within(panel).findByTestId("bpmn-view");
      expect(bpmn.props?.changes?.elements).toEqual({});
      expect(within(panel).getByTestId("bpmn-view").textContent).toBe(sentence);
      expect(panel.querySelector('[data-changes="messageFlows"]')).not.toBeNull();
    });
  }

  test("Expert mode: each name in the flow sentence with its BPMN id in Plex Mono", async () => {
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: reordered(AFTER),
      session: EXPERT,
      locale: "en",
    });

    const panel = await screen.findByRole("region", { name: "Changes to the flow" });
    await within(panel).findByTestId("bpmn-view");
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
      "The connections in the flow changed (3): " +
        "Kommissionieren Task_Kommissionieren → Versand an Spediteur übergeben Task_Versand, " +
        "Versand an Spediteur übergeben Task_Versand → Rechnung stellen Task_Rechnung, " +
        "Rechnung stellen Task_Rechnung → Auftrag abgeschlossen EndEvent_Abgeschlossen",
    );
    // The ids as the groups write them: Plex Mono, muted.
    const ids = panel.querySelectorAll('[data-changes="flows"] span.font-mono.text-text-muted');
    expect(Array.from(ids, (id) => id.textContent)).toEqual([
      "Task_Kommissionieren",
      "Task_Versand",
      "Task_Versand",
      "Task_Rechnung",
      "Task_Rechnung",
      "EndEvent_Abgeschlossen",
    ]);
  });

  test("Expert mode: each element in the other-elements sentence with its BPMN id", async () => {
    // Two unnamed gateways read alike without their ids.
    const gateways =
      '<bpmn:exclusiveGateway id="Gateway_1" />\n    <bpmn:exclusiveGateway id="Gateway_2" />\n    ';
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: replaced(
        AFTER,
        '<bpmn:endEvent id="EndEvent_Abgeschlossen"',
        `${gateways}<bpmn:endEvent id="EndEvent_Abgeschlossen"`,
      ),
      session: EXPERT,
    });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
      "Weitere Elemente im Diagramm haben sich geändert (2): " +
        "Exklusives Gateway Gateway_1 (entfernt), Exklusives Gateway Gateway_2 (entfernt)",
    );
    const ids = panel.querySelectorAll('[data-changes="others"] span.font-mono');
    expect(Array.from(ids, (id) => id.textContent)).toEqual(["Gateway_1", "Gateway_2"]);
  });

  for (const audience of ["keyuser", "management"] as const) {
    test(`an Expert in ${audience} mode: the sentences without BPMN ids`, async () => {
      const gateway = '<bpmn:exclusiveGateway id="Gateway_1" />\n    ';
      await open({
        review: bpmnReview({
          files: [{ path: BPMN_FILE, change: "modified" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        before: replaced(
          reordered(AFTER),
          '<bpmn:endEvent id="EndEvent_Abgeschlossen"',
          `${gateway}<bpmn:endEvent id="EndEvent_Abgeschlossen"`,
        ),
        session: EXPERT,
        audience,
      });

      const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
      await within(panel).findByTestId("bpmn-view");
      expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
        `Die Verbindungen im Ablauf haben sich geändert (3): ${REORDERED_FLOWS}` +
          "Weitere Elemente im Diagramm haben sich geändert (1): Exklusives Gateway (entfernt)",
      );
      expect(panel.querySelector("[data-changes] .font-mono")).toBeNull();
    });
  }

  test("reconnected flows beside other changes: the sentence after the groups", async () => {
    await open({ before: reordered(BEFORE) });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    const lines = within(panel).getByTestId("bpmn-view").textContent ?? "";
    // Flow_3 and Flow_4 come with the new Auftragsbestätigung, Flow_5 to Flow_7 are reconnected.
    expect(lines).toBe(
      "Entfernt: Lieferavis senden (Logistik) · Verknüpfung mit ERP · Vertrieb (liest Kundenauftrag) entfernt" +
        "Umbenannt: Versand übergeben → Versand an Spediteur übergeben; Lane Logistik → Versand · " +
        "Verschoben: Kommissionieren (Vertriebsinnendienst → Versand) · " +
        "Neu verknüpft: Rechnung stellen liest jetzt auch Kundenstamm" +
        "Die Verbindungen im Ablauf haben sich geändert (5): " +
        "Auftrag erfassen → Auftragsbestätigung senden (neu), " +
        "Auftragsbestätigung senden → Kommissionieren (neu), " +
        "Kommissionieren → Versand an Spediteur übergeben, " +
        "Versand an Spediteur übergeben → Rechnung stellen, " +
        "Rechnung stellen → Auftrag abgeschlossen",
    );
  });

  test("a retyped event: not marked, but the panel says other elements changed", async () => {
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: replaced(
        AFTER,
        /<bpmn:endEvent id="EndEvent_Abgeschlossen"([\s\S]*?)<\/bpmn:endEvent>/,
        '<bpmn:intermediateThrowEvent id="EndEvent_Abgeschlossen"$1</bpmn:intermediateThrowEvent>',
      ),
    });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(bpmn.props?.changes?.elements).toEqual({});
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
      "Weitere Elemente im Diagramm haben sich geändert (1): " +
        "Auftrag abgeschlossen (Zwischenereignis → Endereignis)",
    );
  });

  for (const [locale, region, sentence] of [
    [
      "de",
      "Änderungen im Ablauf",
      "Weitere Elemente im Diagramm haben sich geändert (2): Ereignis (entfernt), " +
        "Kundenanfrage eingegangen (vorher Anfrage da, Versand → Vertriebsinnendienst)",
    ],
    [
      "en",
      "Changes to the flow",
      "Other elements of the diagram changed (2): Event (removed), " +
        "Kundenanfrage eingegangen (was Anfrage da, Versand → Vertriebsinnendienst)",
    ],
  ] as const) {
    test(`events by name with their changes, ${locale}`, async () => {
      // On main the start event was "Anfrage da" in Versand, and an unnamed catch event (no
      // modeler label: its kind) the proposal removes.
      const before = [
        (xml: string) => replaced(xml, 'name="Kundenanfrage eingegangen"', 'name="Anfrage da"'),
        (xml: string) =>
          replaced(xml, "<bpmn:flowNodeRef>StartEvent_Anfrage</bpmn:flowNodeRef>", ""),
        (xml: string) =>
          replaced(
            xml,
            '<bpmn:lane id="Lane_Versand" name="Versand">',
            '<bpmn:lane id="Lane_Versand" name="Versand">\n        <bpmn:flowNodeRef>StartEvent_Anfrage</bpmn:flowNodeRef>',
          ),
        (xml: string) =>
          replaced(
            xml,
            '<bpmn:endEvent id="EndEvent_Abgeschlossen"',
            '<bpmn:intermediateCatchEvent id="Event_Warten" />\n    <bpmn:endEvent id="EndEvent_Abgeschlossen"',
          ),
      ].reduce((xml, edit) => edit(xml), AFTER);
      await open({
        review: bpmnReview({
          files: [{ path: BPMN_FILE, change: "modified" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        before,
        locale,
      });

      const panel = await screen.findByRole("region", { name: region });
      await within(panel).findByTestId("bpmn-view");
      expect(bpmn.props?.changes?.elements).toEqual({});
      expect(within(panel).getByTestId("bpmn-view").textContent).toBe(sentence);
    });
  }

  test("six events removed: five by name, then 'und 1 weitere'", async () => {
    const events = [1, 2, 3, 4, 5, 6]
      .map((n) => `<bpmn:intermediateCatchEvent id="Event_${n}" />\n    `)
      .join("");
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: replaced(
        AFTER,
        '<bpmn:endEvent id="EndEvent_Abgeschlossen"',
        `${events}<bpmn:endEvent id="EndEvent_Abgeschlossen"`,
      ),
    });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    await within(panel).findByTestId("bpmn-view");
    expect(within(panel).getByTestId("bpmn-view").textContent).toBe(
      "Weitere Elemente im Diagramm haben sich geändert (6): " +
        "Ereignis (entfernt), Ereignis (entfernt), Ereignis (entfernt), Ereignis (entfernt), " +
        "Ereignis (entfernt) und 1 weitere",
    );
  });

  test("a retyped task in English", async () => {
    await open({
      review: bpmnReview({
        files: [{ path: BPMN_FILE, change: "modified" }],
        diff: { added: [], removed: [], changed: [] },
      }),
      before: BEFORE_RETYPED,
      locale: "en",
    });

    const panel = await screen.findByRole("region", { name: "Changes to the flow" });
    await within(panel).findByTestId("bpmn-view");
    expect(within(panel).getByText("1 type changed")).toBeTruthy();
  });

  for (const [locale, region, count] of [
    ["de", "Änderungen im Ablauf", "2 Typen geändert"],
    ["en", "Changes to the flow", "2 types changed"],
  ] as const) {
    test(`two retyped tasks: the plural count, ${locale}`, async () => {
      await open({
        review: bpmnReview({
          files: [{ path: BPMN_FILE, change: "modified" }],
          diff: { added: [], removed: [], changed: [] },
        }),
        before: BEFORE_TWO_RETYPED,
        locale,
      });

      const panel = await screen.findByRole("region", { name: region });
      await within(panel).findByTestId("bpmn-view");
      expect(bpmn.props?.changes?.elements).toEqual({
        Task_Auftragsbestaetigung: ["retyped"],
        Task_Versand: ["retyped"],
      });
      expect(within(panel).getByText(count)).toBeTruthy();
    });
  }

  test("no process diagram changes: no panel", async () => {
    const { queryClient } = await open({ review: proposalReview() });

    await screen.findByRole("region", { name: "Was sich ändert" });
    // The proposal's model is there, still no panel.
    await waitFor(() =>
      expect(queryClient.getQueryData(compiledQuery(proposalReview().head).queryKey)).toBeDefined(),
    );
    expect(screen.queryByRole("region", { name: "Änderungen im Ablauf" })).toBeNull();
    expect(bpmn.props).toBeUndefined();
  });

  test("the earlier diagram cannot be loaded: a message instead of the diagram", async () => {
    await open({ before: 404 });

    const panel = await screen.findByRole("region", { name: "Änderungen im Ablauf" });
    expect((await within(panel).findByRole("alert")).textContent).toBe(
      "Das Diagramm ließ sich nicht laden.",
    );
    expect(within(panel).queryByTestId("bpmn-view")).toBeNull();
  });
});
