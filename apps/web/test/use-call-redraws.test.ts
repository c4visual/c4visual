// The redraws of linked tasks in the process editor (use-call-redraws.ts), on a modeler that
// answers its handle's calls: at once on a loaded diagram, after the import on one still loading,
// never on another version of the diagram, and as things stood when the link was picked. The rule is
// call-activity.test's, the page around it step-linking.test's.
import type { BpmnModelerHandle, BpmnTaskType } from "@c4visual/diagram-ui";
import type { ProcessKey } from "@c4visual/model";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, test } from "vitest";
import type { LoadedStep } from "../src/features/process-edit/call-activity";
import { type PendingRedraws, useCallRedraws } from "../src/features/process-edit/use-call-redraws";

const P2P: ProcessKey = "process:p2p";
const O2C: ProcessKey = "process:o2c";
const PLAIN: LoadedStep = { type: "bpmn:UserTask", calls: undefined };

function redraws(initial: { readonly loaded: boolean; readonly xml?: string | undefined }) {
  const surface = {
    loaded: initial.loaded,
    types: new Map<string, string>([
      ["A", "bpmn:UserTask"],
      ["B", "bpmn:SendTask"],
    ]),
    drawn: [] as string[],
    /** Every state the page kept, in order. */
    states: [] as PendingRedraws[],
  };
  const handle = {
    isLoaded: () => surface.loaded,
    elementType: (id: string) => (surface.loaded ? surface.types.get(id) : undefined),
    retypeTask: (id: string, type: BpmnTaskType) => {
      surface.types.set(id, type);
      surface.drawn.push(`${id} ${type}`);
      return true;
    },
  } as BpmnModelerHandle;
  const modeler = { current: handle };
  type Props = { readonly xml: string | undefined; readonly step: LoadedStep };
  const hook = renderHook(
    ({ xml, step }: Props) => {
      const [state, setState] = useState<PendingRedraws>("none");
      const [onRedraws] = useState(() => (next: PendingRedraws) => {
        surface.states.push(next);
        setState(next);
      });
      const calls = useCallRedraws({
        modeler,
        xml,
        loadedStep: () => step,
        redraws: state,
        onRedraws,
      });
      return { ...calls, state };
    },
    { initialProps: { xml: "xml" in initial ? initial.xml : "one", step: PLAIN } as Props },
  );
  return { surface, ...hook };
}

describe("on a loaded diagram", () => {
  test("a link draws at once, clearing it gives the type back, and nothing waits", () => {
    const { surface, result } = redraws({ loaded: true });
    act(() => result.current.redraw("A", P2P, false));
    act(() => result.current.redraw("A", O2C, true));
    act(() => result.current.redraw("A", null, true));
    expect(surface.drawn).toEqual(["A bpmn:CallActivity", "A bpmn:UserTask"]);
    expect(surface.states).toEqual([]);
  });

  test("a link picked before a render is drawn as the step was at the pick", () => {
    const { surface, result, rerender } = redraws({ loaded: true });
    surface.types.set("A", "bpmn:CallActivity");
    const picked = result.current.redraw;
    rerender({ xml: "one", step: { type: "bpmn:SendTask", calls: undefined } });
    act(() => picked("A", null, true));
    expect(surface.drawn).toEqual(["A bpmn:UserTask"]);
  });
});

describe("while the diagram loads", () => {
  test("the changes wait, one per task from its first to its last, and are drawn after the report", () => {
    const { surface, result } = redraws({ loaded: false });
    act(() => result.current.redraw("A", P2P, false));
    act(() => result.current.redraw("B", P2P, false));
    act(() => result.current.redraw("B", null, true));
    expect(result.current.state).toBe("waiting");
    // A report without a diagram (still loading) draws nothing.
    act(() => result.current.reported());
    expect(result.current.state).toBe("waiting");
    surface.loaded = true;
    act(() => {
      result.current.reported();
      expect(surface.drawn).toEqual([]);
    });
    expect(surface.drawn).toEqual(["A bpmn:CallActivity"]);
    expect(result.current.state).toBe("none");
    expect(surface.states).toEqual(["waiting", "waiting", "waiting", "due", "none"]);
  });

  test("another version of the diagram keeps its own drawing", () => {
    const { surface, result, rerender } = redraws({ loaded: false });
    act(() => result.current.redraw("A", P2P, false));
    rerender({ xml: "two", step: PLAIN });
    surface.loaded = true;
    act(() => result.current.reported());
    expect(surface.drawn).toEqual([]);
    expect(result.current.state).toBe("none");
  });

  test("a failed import drops them and lets later ones go, until the next report", () => {
    const { surface, result } = redraws({ loaded: false });
    act(() => result.current.redraw("A", P2P, false));
    act(() => result.current.failed());
    expect(result.current.state).toBe("none");
    act(() => result.current.redraw("B", P2P, false));
    expect(result.current.state).toBe("none");
    surface.loaded = true;
    act(() => result.current.reported());
    expect(surface.drawn).toEqual([]);
    surface.loaded = false;
    act(() => result.current.redraw("B", P2P, false));
    expect(result.current.state).toBe("waiting");
  });

  test("without a diagram to draw on nothing waits; an unmounted editor leaves nothing waiting", () => {
    const none = redraws({ loaded: false, xml: undefined });
    act(() => none.result.current.redraw("A", P2P, false));
    expect(none.surface.states).toEqual([]);
    const { surface, result, unmount } = redraws({ loaded: false });
    act(() => result.current.redraw("A", P2P, false));
    unmount();
    expect(surface.states).toEqual(["waiting", "none"]);
  });
});
