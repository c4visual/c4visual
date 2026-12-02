import type { BpmnModelerChange, BpmnViewHandle } from "@c4visual/diagram-ui";
import { act } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { diagramNodes, firstTask } from "../src/bpmn/diagram-nodes";
import type {
  BpmnJsInstance,
  CanvasService,
  ElementRegistryService,
  ViewerElement,
} from "../src/bpmn/viewer-services";
import { collapsedSubProcessXml, renderBpmnModeler, renderBpmnView } from "./bpmn-test-utils";

// Testing Library cleanup runs from test/setup.ts.
afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A task beside an empty collapsed sub-process: bpmn-js gives the empty sub-process a plane of its
 * own too (SubprocessCompatibility), with its invisible root `Sub_Leer_plane`.
 */
const emptySubProcessXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="Definitions_Leer" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Leer" name="Leer" isExecutable="false">
    <bpmn:task id="Task_Vorher" name="Vorher" />
    <bpmn:subProcess id="Sub_Leer" name="Verlinkt" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_Leer">
    <bpmndi:BPMNPlane id="Plane_Leer" bpmnElement="Process_Leer">
      <bpmndi:BPMNShape id="Task_Vorher_di" bpmnElement="Task_Vorher">
        <dc:Bounds x="400" y="300" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Sub_Leer_di" bpmnElement="Sub_Leer" isExpanded="false">
        <dc:Bounds x="560" y="300" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

function services(instance: BpmnJsInstance) {
  return {
    canvas: instance.get<CanvasService>("canvas"),
    registry: instance.get<ElementRegistryService>("elementRegistry"),
  };
}

function element(registry: ElementRegistryService, id: string): ViewerElement {
  const found = registry.get(id);
  if (found === undefined) throw new Error(`no element ${id}`);
  return found;
}

/** The ids of the overlays' focus buttons. */
function focusStops(): (string | undefined)[] {
  return [...document.querySelectorAll<HTMLElement>("button[data-bpmn-id]")].map(
    (button) => button.dataset.bpmnId,
  );
}

describe("a collapsed sub-process's plane root is no diagram node", () => {
  test("the modeler: no focus stop, change id or selection for the root", async () => {
    const changes: BpmnModelerChange[] = [];
    const onSelect = vi.fn();
    const { modeler } = await renderBpmnModeler({
      xml: collapsedSubProcessXml,
      onChange: (change) => changes.push(change),
      onSelect,
    });
    const { canvas, registry } = services(modeler);
    const root = element(registry, "Sub_Pruefen_plane");
    await act(async () => {
      canvas.setRootElement(root);
    });
    expect(focusStops()).not.toContain("Sub_Pruefen_plane");
    expect(focusStops()).toContain("Task_Sichten");
    expect(changes.at(-1)?.flowNodeIds).toEqual(["Sub_Pruefen", "Task_Sichten"]);
    expect(diagramNodes(registry, { lanes: true }).map(({ id }) => id)).not.toContain(
      "Sub_Pruefen_plane",
    );

    // diagram-js's selection keeps a root of the shown plane; the parent never hears of it.
    await act(async () => {
      modeler.get<{ select(element: unknown): void }>("selection").select(root);
    });
    expect(onSelect).not.toHaveBeenCalledWith("Sub_Pruefen_plane");
  });

  test("the viewer: an empty collapsed sub-process's root gets no overlay and no SVG error", async () => {
    const ref = createRef<BpmnViewHandle>();
    const { viewer } = await renderBpmnView({ xml: emptySubProcessXml, ref });
    const { canvas, registry } = services(viewer);
    expect(diagramNodes(registry).map(({ id }) => id)).toEqual(["Task_Vorher", "Sub_Leer"]);

    await act(async () => {
      canvas.setRootElement(element(registry, "Sub_Leer_plane"));
    });
    expect(focusStops()).not.toContain("Sub_Leer_plane");
    expect(firstTask(registry, canvas)).toBeUndefined();
    const handle = ref.current;
    if (handle === null) throw new Error("no handle");
    await expect(
      handle.saveSVG({
        metadata: {
          company: "Muster",
          view: "Leer",
          ref: "main",
          commit: "1234567890abcdef1234567890abcdef12345678",
          date: "2026-12-02",
          asOf: "Stand",
        },
        theme: "light",
      }),
    ).resolves.toBeDefined();
  });
});

describe("firstTask looks only at the plane shown", () => {
  test("a task inside a collapsed sub-process is no start on the main plane", async () => {
    const { viewer } = await renderBpmnView({ xml: collapsedSubProcessXml });
    const { canvas, registry } = services(viewer);
    // The main plane holds only the sub-process, which has tasks of its own: no task.
    expect(firstTask(registry, canvas)).toBeUndefined();
    await act(async () => {
      canvas.setRootElement(element(registry, "Sub_Pruefen_plane"));
    });
    expect(firstTask(registry, canvas)?.id).toBe("Task_Sichten");
  });

  test("an empty collapsed sub-process's root at (0,0) never anchors the start", async () => {
    const { viewer } = await renderBpmnView({ xml: emptySubProcessXml });
    const { canvas, registry } = services(viewer);
    expect(firstTask(registry, canvas)?.id).toBe("Task_Vorher");
  });
});
