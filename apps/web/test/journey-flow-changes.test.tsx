// The journey's live Flow pane marks a compared drawing: with
// "Änderungen zeigen" on, the BPMN pane gets the ProcessReview markers against the comparison's
// immutable head, the header the review's count chips; read-only refs and an unsupported
// comparison show a neutral note instead, and task selection and badges keep working. BpmnView is
// a stub that records its props: bpmn-js needs SVG layout that jsdom lacks.

import type { CompareResponse } from "@c4visual/api-contract";
import type { BpmnTaskInfoMap, BpmnViewChanges } from "@c4visual/diagram-ui";
import type { ChangedElement, Process, ProcessKey } from "@c4visual/model";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { flowComparison } from "../src/features/process-journey/flow-changes";
import { compiledExample, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, refInfo, renderApp, session } from "./helpers";
import { holds, shown, viewsSettled } from "./settle";

interface ShownProps {
  readonly xml: string;
  readonly changes?: BpmnViewChanges;
  readonly tasks?: BpmnTaskInfoMap;
  readonly highlighted?: readonly string[];
  readonly onTaskSelect?: (id: string) => void;
  readonly details?: unknown;
  readonly refitOnResize?: boolean;
}

const diagrams = vi.hoisted(() => ({ shown: [] as ShownProps[] }));
vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return {
    ...actual,
    BpmnView: (props: ShownProps) => {
      diagrams.shown.push(props);
      return (
        <div data-testid="journey-bpmn">
          <button type="button" onClick={() => props.onTaskSelect?.("Task_Rechnung")}>
            stub-select
          </button>
        </div>
      );
    },
  };
});
beforeEach(() => {
  diagrams.shown = [];
});

const HEAD = "2".repeat(40);
const FROM = "3".repeat(40);
const OTHER = "4".repeat(40);
const PATH = "departments/vertrieb/processes/order-to-cash.bpmn";
const example = await compiledExample();
const original = EXAMPLE_FILES.get(PATH);
if (original === undefined) throw new Error("Missing the example's o2c BPMN");
const changed = original.replace(
  /<\/(\w+:)?process>/,
  (_, prefix = "") =>
    `<${prefix}task id="Task_New" name="Zusätzliche Prüfung"/></${prefix}process>`,
);
if (changed === original) throw new Error("The example process was not changed");
const o2c = example.model.elements["process:o2c"];
if (o2c?.kind !== "process") throw new Error("Missing the example's o2c process");
const O2C: Process = o2c;

function answer(
  options: { unavailable?: boolean; snapshot?: boolean; drawings?: boolean } = {},
): CompareResponse {
  const head = options.snapshot ? "snapshot/before" : "scenario/flow";
  return {
    mode: options.snapshot ? "direct" : "fork",
    base: { ref: "main", commit: FROM },
    head: { ref: head, commit: HEAD },
    mergeBase: FROM,
    from: FROM,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: { added: [], removed: [], changed: [] },
    diagrams:
      options.drawings === false
        ? []
        : [
            {
              process: "process:o2c",
              bpmnFile: PATH,
              file: "modified",
              comparison: options.unavailable ? "unavailable" : "available",
            },
          ],
    changeCount: 1,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: 0,
    names: { "process:o2c": "Order-to-Cash" },
    parents: {},
    steps: {},
  };
}

async function open(
  options: {
    url?: string;
    unavailable?: boolean;
    stale?: boolean;
    snapshot?: boolean;
    locale?: "de" | "en";
  } = {},
) {
  const requests: ApiRequest[] = [];
  const result = await renderApp({
    url: options.url ?? "/r/scenario%2Fflow/process/o2c?changes=true",
    locale: options.locale ?? "de",
    session: session({ role: "viewer" }),
    refs: [
      refInfo("main", "main"),
      refInfo("scenario/flow", "scenario"),
      refInfo("snapshot/before", "snapshot"),
    ],
    workspace: {
      result: example,
      files: new Map(EXAMPLE_FILES).set(PATH, changed),
      commit: options.stale ? OTHER : HEAD,
    },
    routes: (request) => {
      requests.push(request);
      if (request.url.startsWith("/api/v1/compare?")) {
        return json(
          200,
          answer({
            ...(options.unavailable === undefined ? {} : { unavailable: options.unavailable }),
            ...(options.snapshot === undefined ? {} : { snapshot: options.snapshot }),
          }),
        );
      }
      if (request.url === `/api/v1/refs/${FROM}/model`) {
        return json(200, {
          commit: FROM,
          model: example.model,
          stepSequences: example.stepSequences,
          bpmnCoverage: [],
        });
      }
      if (request.url === `/api/v1/refs/${FROM}/files/${encodeURIComponent(PATH)}`)
        return json(200, { commit: FROM, path: PATH, content: original });
      if (request.url === `/api/v1/refs/${HEAD}/files/${encodeURIComponent(PATH)}`)
        return json(200, { commit: HEAD, path: PATH, content: changed });
      return undefined;
    },
  });
  await shown(() => screen.queryByTestId("journey-bpmn"));
  await viewsSettled(result.queryClient);
  return { ...result, requests };
}

/** The Flow pane (its section is named by its title). */
function flowPane(name = "Ablauf"): HTMLElement {
  return screen.getByRole("region", { name });
}

const marked = () => diagrams.shown.findLast((props) => props.changes !== undefined);

describe("flowComparison", () => {
  const scenario = "scenario/flow";
  test("a compared drawing is marked against the comparison's from side, with its moved path", () => {
    const base = answer();
    expect(flowComparison(base, O2C, example.model, scenario)).toEqual({
      kind: "marks",
      entry: { process: "process:o2c", bpmnFile: PATH, file: "modified" },
    });
    const moved = {
      ...base,
      diagrams: [{ ...base.diagrams[0], beforeBpmnFile: "old/o2c.bpmn" }],
    } as CompareResponse;
    expect(flowComparison(moved, O2C, example.model, scenario)).toMatchObject({
      kind: "marks",
      entry: { beforeBpmnFile: "old/o2c.bpmn" },
    });
  });

  test("read-only refs, unsupported comparisons and processes without BPMN get a note", () => {
    for (const ref of ["snapshot/before", "demo/main", FROM]) {
      expect(flowComparison(answer(), O2C, example.model, ref)).toEqual({
        kind: "note",
        reason: "readOnly",
      });
    }
    expect(flowComparison(answer({ unavailable: true }), O2C, example.model, scenario)).toEqual({
      kind: "note",
      reason: "unavailable",
    });
    const { bpmnFile: _, ...withoutBpmn } = O2C;
    expect(flowComparison(answer(), withoutBpmn, example.model, scenario)).toEqual({
      kind: "note",
      reason: "noDiagram",
    });
  });

  test("a link-only change marks the drawing as the review does; no change marks nothing", () => {
    const relinked: ChangedElement = {
      key: "process:o2c" as ProcessKey,
      kind: "process",
      fields: [
        {
          type: "value",
          path: ["steps", "Task_Rechnung", "system"],
          before: "element:erp",
          after: "element:crm",
        },
      ],
    };
    const links = {
      ...answer({ drawings: false }),
      diff: { added: [], removed: [], changed: [relinked] },
    };
    expect(flowComparison(links, O2C, example.model, scenario)).toEqual({
      kind: "marks",
      entry: { process: "process:o2c", bpmnFile: PATH, file: "unchanged", changed: relinked },
    });
    expect(flowComparison(answer({ drawings: false }), O2C, example.model, scenario)).toEqual({
      kind: "unchanged",
    });
  });
});

describe("the live Flow pane", () => {
  test("'Änderungen zeigen' marks the new task with the review's chips; selection and badges stay", async () => {
    const { user } = await open();
    await holds(() => marked()?.changes?.elements.Task_New?.includes("added") === true);
    const props = marked();
    expect(props?.changes?.against).toBe("main");
    expect(props?.xml).toBe(changed);
    expect(Object.keys(props?.tasks ?? {})).toContain("Task_Rechnung");
    expect(Object.values(props?.tasks ?? {}).some((task) => (task.findings?.length ?? 0) > 0)).toBe(
      true,
    );
    expect(within(flowPane()).getByText("1 neu")).toBeDefined();

    await user.click(within(flowPane()).getByRole("button", { name: "stub-select" }));
    const details = await shown(() => screen.queryByRole("region", { name: "Schritt-Details" }));
    await holds(() => details.textContent?.includes("Rechnung") === true);
    // The selected task keeps its highlight beside the marks.
    await holds(() => marked()?.highlighted?.includes("Task_Rechnung") === true);
    expect(marked()?.changes?.elements.Task_New).toEqual(["added"]);

    // The marks leave badges and finding chips as they are: turned off, the pane gets the same.
    await user.click(screen.getByRole("button", { name: "Änderungen zeigen" }));
    await holds(() => diagrams.shown.at(-1)?.changes === undefined);
    expect(diagrams.shown.at(-1)?.tasks).toEqual(props?.tasks);
  });

  test("presented, the diagram keeps its change marks; the list of removed tasks waits for the page", async () => {
    const { user } = await open();
    await holds(() => marked()?.details !== undefined);
    // jsdom has no Fullscreen API: the focus layout inside the window.
    await user.click(within(flowPane()).getByRole("button", { name: "Präsentieren" }));
    await holds(() => diagrams.shown.at(-1)?.refitOnResize === true);
    const presented = diagrams.shown.at(-1);
    expect(presented?.changes?.elements.Task_New).toEqual(["added"]);
    expect(presented?.details).toBeUndefined();
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    await holds(() => diagrams.shown.at(-1)?.refitOnResize === undefined);
    expect(diagrams.shown.at(-1)?.details).toBeDefined();
    expect(diagrams.shown.at(-1)?.changes?.elements.Task_New).toEqual(["added"]);
  });

  test("without the toggle the Flow pane stays unmarked and reads no compared drawing", async () => {
    const { requests } = await open({ url: "/r/scenario%2Fflow/process/o2c" });
    expect(marked()).toBeUndefined();
    expect(within(flowPane()).queryByText("1 neu")).toBeNull();
    expect(requests.some((request) => request.url.startsWith(`/api/v1/refs/${FROM}/files/`))).toBe(
      false,
    );
  });

  test("a head that moved on never marks the shown drawing with an older comparison", async () => {
    const { requests } = await open({ stale: true });
    expect(marked()).toBeUndefined();
    expect(requests.some((request) => request.url.startsWith(`/api/v1/refs/${FROM}/files/`))).toBe(
      false,
    );
  });

  test("an unsupported comparison shows the neutral note instead of marks", async () => {
    await open({ unavailable: true, locale: "en" });
    const note = await shown(() => document.querySelector('[data-flow-note="unavailable"]'));
    expect(note.textContent).toBe(
      "The flow changes could not be compared completely, so the flow shows no change marks. Check the diagnostics.",
    );
    expect(marked()).toBeUndefined();
  });

  test("a read-only ref shows the neutral note instead of marks", async () => {
    await open({
      url: "/r/snapshot%2Fbefore/process/o2c?compare=main&changes=true",
      snapshot: true,
    });
    const note = await shown(() => document.querySelector('[data-flow-note="readOnly"]'));
    expect(note.textContent).toContain("Ein schreibgeschützter Stand zeigt im Ablauf keine");
    expect(marked()).toBeUndefined();
  });
});
