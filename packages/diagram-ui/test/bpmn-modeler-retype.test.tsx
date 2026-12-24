// The modeler's own command that gives a task another type in place (`retypeTask`): a step linked
// to a process is drawn as a call activity (ADR-0048), which is a drawing change (ADR-0025).
import {
  type BpmnModelerChange,
  type BpmnModelerHandle,
  BpmnModelerView,
  type BpmnModelerViewProps,
  type BpmnTaskInfoMap,
  type BpmnTaskType,
} from "@c4visual/diagram-ui";
import { act, screen } from "@testing-library/react";
import Modeler from "bpmn-js/lib/Modeler";
import { createRef, useEffect, useState } from "react";
import { describe, expect, test, vi } from "vitest";
import {
  type BpmnModelerTestProps,
  collapsedSubProcessXml,
  gfx,
  renderBpmnModeler,
} from "./bpmn-test-utils";

const bounds = (id: string, [x, y, width, height]: readonly number[]) =>
  `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${width}" height="${height}"/></bpmndi:BPMNShape>`;
const edge = (id: string, ...points: readonly (readonly [number, number])[]) =>
  `<bpmndi:BPMNEdge id="${id}_di" bpmnElement="${id}">${points.map(([x, y]) => `<di:waypoint x="${x}" y="${y}"/>`).join("")}</bpmndi:BPMNEdge>`;

/**
 * `Task_Pruefen` (`tag`, with `attributes` and `content` of its type) in a lane, 300 px wide, with
 * everything a retype has to keep: documentation, vendor data, a data input, a loop, a default
 * flow, an association and a boundary event. An event-based gateway with a receive task follows.
 */
const taskXml = (
  tag: string,
  attributes = "",
  content = "",
) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:v="http://vendor.example/bpmn" id="Definitions" targetNamespace="urn:c4visual:test">
<bpmn:process id="Process" isExecutable="false">
  <bpmn:laneSet id="LaneSet"><bpmn:lane id="Lane" name="Lager"><bpmn:flowNodeRef>Start</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Pruefen</bpmn:flowNodeRef><bpmn:flowNodeRef>Gateway</bpmn:flowNodeRef><bpmn:flowNodeRef>Task_Empfangen</bpmn:flowNodeRef><bpmn:flowNodeRef>Frist</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
  <bpmn:startEvent id="Start"><bpmn:outgoing>Flow_1</bpmn:outgoing></bpmn:startEvent>
  <bpmn:${tag} id="Task_Pruefen" name="Ware prüfen" default="Flow_2" v:nummer="7" ${attributes}>
    <bpmn:documentation id="Doku">Nach Prüfplan</bpmn:documentation>
    <bpmn:extensionElements><v:meta stufe="1"><v:kind>Text</v:kind></v:meta></bpmn:extensionElements>
    <bpmn:incoming>Flow_1</bpmn:incoming><bpmn:outgoing>Flow_2</bpmn:outgoing>
    <bpmn:property id="Property_1" name="__targetRef_placeholder"/>
    <bpmn:dataInputAssociation id="Eingang"><bpmn:sourceRef>Beleg</bpmn:sourceRef><bpmn:targetRef>Property_1</bpmn:targetRef></bpmn:dataInputAssociation>
    <bpmn:multiInstanceLoopCharacteristics id="Schleife"/>${content}
  </bpmn:${tag}>
  <bpmn:dataObjectReference id="Beleg" name="Beleg" dataObjectRef="Beleg_Objekt"/><bpmn:dataObject id="Beleg_Objekt"/>
  <bpmn:boundaryEvent id="Frist" attachedToRef="Task_Pruefen"><bpmn:timerEventDefinition id="Frist_Zeit"/></bpmn:boundaryEvent>
  <bpmn:eventBasedGateway id="Gateway"><bpmn:incoming>Flow_2</bpmn:incoming><bpmn:outgoing>Flow_3</bpmn:outgoing></bpmn:eventBasedGateway>
  <bpmn:receiveTask id="Task_Empfangen" name="Antwort"><bpmn:incoming>Flow_3</bpmn:incoming></bpmn:receiveTask>
  <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Task_Pruefen"/>
  <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Pruefen" targetRef="Gateway"/>
  <bpmn:sequenceFlow id="Flow_3" sourceRef="Gateway" targetRef="Task_Empfangen"/>
  <bpmn:textAnnotation id="Notiz"><bpmn:text>Notiz</bpmn:text></bpmn:textAnnotation>
  <bpmn:association id="Verweis" sourceRef="Task_Pruefen" targetRef="Notiz"/>
</bpmn:process>
<bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Process">
${bounds("Lane", [0, 0, 1000, 400])}${bounds("Start", [50, 180, 36, 36])}${bounds("Task_Pruefen", [150, 120, 300, 140])}${bounds("Frist", [200, 242, 36, 36])}${bounds("Beleg", [160, 20, 36, 50])}${bounds("Notiz", [400, 20, 100, 30])}${bounds("Gateway", [500, 165, 50, 50])}${bounds("Task_Empfangen", [600, 150, 160, 80])}
${edge("Flow_1", [86, 198], [150, 198])}${edge("Flow_2", [450, 190], [500, 190])}${edge("Flow_3", [550, 190], [600, 190])}${edge("Verweis", [400, 120], [420, 50])}${edge("Eingang", [178, 70], [190, 120])}
</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;

/** Every task type with what only it (or few others) can carry. */
const TASKS: readonly [BpmnTaskType, string, string?, string?][] = [
  ["bpmn:Task", "task"],
  ["bpmn:ManualTask", "manualTask"],
  ["bpmn:UserTask", "userTask", 'implementation="##WebService"'],
  ["bpmn:ServiceTask", "serviceTask", 'implementation="##WebService"'],
  ["bpmn:BusinessRuleTask", "businessRuleTask", 'implementation="##WebService"'],
  ["bpmn:SendTask", "sendTask", 'implementation="##WebService"'],
  ["bpmn:ReceiveTask", "receiveTask", 'instantiate="true"'],
  ["bpmn:ScriptTask", "scriptTask", 'scriptFormat="js"', "<bpmn:script>1 + 1</bpmn:script>"],
];

interface Shape {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly businessObject: { readonly id: string; readonly name?: string };
  readonly incoming: readonly { readonly id: string }[];
  readonly outgoing: readonly { readonly id: string }[];
  readonly attachers?: readonly { readonly id: string }[];
}

function shape(modeler: Modeler, id: string): Shape {
  const element = modeler.get<{ get(id: string): Shape | undefined }>("elementRegistry").get(id);
  if (element === undefined) throw new Error(`no element ${id}`);
  return element;
}

/** What the canvas shows of an element beside its type. */
function drawn(modeler: Modeler, id: string) {
  const { x, y, width, height, businessObject, incoming, outgoing, attachers } = shape(modeler, id);
  return {
    box: [x, y, width, height],
    id: businessObject.id,
    name: businessObject.name,
    flows: [incoming, outgoing, attachers ?? []].map((list) => list.map((item) => item.id)),
  };
}

async function render(props: BpmnModelerTestProps) {
  const ref = createRef<BpmnModelerHandle>();
  const view = await renderBpmnModeler({ ...props, ref });
  const handle = (): BpmnModelerHandle => {
    if (ref.current === null) throw new Error("no handle");
    return ref.current;
  };
  return {
    ...view,
    handle,
    stack: view.modeler.get<{ undo(): void; redo(): void; canUndo(): boolean }>("commandStack"),
    retype: async (id: string, type: BpmnTaskType): Promise<boolean> => {
      let result = false;
      await act(async () => {
        result = handle().retypeTask(id, type);
      });
      return result;
    },
    save: async (): Promise<string> => {
      let xml = "";
      await act(async () => {
        xml = await handle().saveXML();
      });
      return xml;
    },
  };
}

/** The saved XML of `Task_Pruefen`, and everything around it. */
function split(xml: string): { readonly task: string; readonly rest: string } {
  const [task] = /<bpmn:(\w+) id="Task_Pruefen"[\s\S]*?<\/bpmn:\1>/.exec(xml) ?? [];
  if (task === undefined) throw new Error("Task_Pruefen is not in the XML");
  return { task, rest: xml.replace(task, "") };
}

const redrawn = {
  ref: createRef<BpmnModelerHandle>(),
  /** What `isLoaded` answered at the mount and after the import. */
  loaded: [] as (boolean | undefined)[],
};

/** Redraws a task once the import is reported, as the process editor does for a waiting link. */
function RedrawAfterImport(props: BpmnModelerViewProps) {
  const { onChange } = props;
  const [due, setDue] = useState(false);
  useEffect(() => {
    redrawn.loaded.push(redrawn.ref.current?.isLoaded());
    if (due) redrawn.ref.current?.retypeTask("Task_Pruefen", "bpmn:CallActivity");
  }, [due]);
  return (
    <BpmnModelerView
      {...props}
      ref={redrawn.ref}
      onChange={(change) => {
        setDue(true);
        onChange?.(change);
      }}
    />
  );
}

describe("retypeTask", () => {
  test.each(TASKS)(
    "draws a %s as a call activity and back, in place",
    async (type, tag, attributes = "", content = "") => {
      const onSelect = vi.fn();
      const { handle, modeler, retype, save, stack } = await render({
        xml: taskXml(tag, attributes, content),
        selection: "Task_Pruefen",
        onSelect,
      });
      const before = await save();
      const look = drawn(modeler, "Task_Pruefen");
      expect(look).toMatchObject({ box: [150, 120, 300, 140], name: "Ware prüfen" });
      expect(handle().elementType("Task_Pruefen")).toBe(type);

      expect(await retype("Task_Pruefen", "bpmn:CallActivity")).toBe(true);
      expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
      expect(drawn(modeler, "Task_Pruefen")).toEqual(look);
      // In the file only the element's tag changes, and what a call activity cannot carry goes.
      const linked = await save();
      expect(split(linked).rest).toBe(split(before).rest);
      expect(split(linked).task).toBe(
        split(before)
          .task.replaceAll(`bpmn:${tag}`, "bpmn:callActivity")
          .replace(attributes === "" ? "" : ` ${attributes}`, "")
          .replace(content === "" ? "" : `\n      ${content}`, ""),
      );

      // Back: byte for byte the first drawing, with what only its type has.
      expect(await retype("Task_Pruefen", type)).toBe(true);
      expect(await save()).toBe(before);
      expect(split(before).task).toContain(attributes);
      expect(split(before).task).toContain(content);
      expect(stack.canUndo()).toBe(true);
      // The selection stays, so the page hears nothing.
      expect(onSelect).not.toHaveBeenCalled();
      expect(
        modeler
          .get<{ get(): Shape[] }>("selection")
          .get()
          .map(({ id }) => id),
      ).toEqual(["Task_Pruefen"]);
    },
  );

  test("is one command: undo gives the old type and a clean drawing, redo the call activity", async () => {
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    const { handle, retype, save, stack } = await render({ xml: taskXml("userTask"), onChange });
    const before = await save();
    onChange.mockClear();

    await retype("Task_Pruefen", "bpmn:CallActivity");
    const linked = await save();
    expect(onChange.mock.calls.map(([change]) => change.dirty)).toEqual([true]);

    await act(async () => stack.undo());
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:UserTask");
    expect(onChange.mock.lastCall?.[0].dirty).toBe(false);
    expect(await save()).toBe(before);

    await act(async () => stack.redo());
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
    expect(onChange.mock.lastCall?.[0].dirty).toBe(true);
    expect(await save()).toBe(linked);
  });

  test("later commands work on the redrawn task, and undo and redo run through all of them", async () => {
    const { modeler, retype, save, stack } = await render({ xml: taskXml("userTask") });
    const modeling = modeler.get<{
      updateProperties(element: Shape, properties: object): void;
      moveElements(elements: Shape[], delta: { x: number; y: number }): void;
      removeElements(elements: Shape[]): void;
    }>("modeling");
    const renameAndMove = async () => {
      const task = shape(modeler, "Task_Pruefen");
      await act(async () => modeling.updateProperties(task, { name: "Neu" }));
      await act(async () => modeling.moveElements([task], { x: 10, y: 0 }));
    };
    // Undoing a move leaves bpmn-js's own traces (the order of the lane's nodes): once without the
    // retype, so `before` has them.
    await renameAndMove();
    await act(async () => stack.undo());
    await act(async () => stack.undo());
    const before = await save();

    await retype("Task_Pruefen", "bpmn:CallActivity");
    await renameAndMove();
    const changed = await save();
    expect(split(changed).task).toContain('<bpmn:callActivity id="Task_Pruefen" name="Neu"');

    for (let count = 0; count < 3; count += 1) await act(async () => stack.undo());
    expect(await save()).toBe(before);
    expect(stack.canUndo()).toBe(false);
    for (let count = 0; count < 3; count += 1) await act(async () => stack.redo());
    expect(await save()).toBe(changed);

    // Removed, nothing in the file names it any more.
    await act(async () => modeling.removeElements([shape(modeler, "Task_Pruefen")]));
    expect(await save()).not.toContain("Task_Pruefen");
  });

  test("the badges stay on the element", async () => {
    const tasks: BpmnTaskInfoMap = {
      Task_Pruefen: {
        systems: [{ label: "LVS" }],
        data: [],
        mapped: true,
        linkedProcess: { label: "Wareneingang" },
      },
    };
    const { container, retype } = await render({ xml: taskXml("userTask"), tasks });
    const button = screen.getByRole("button", { name: "Ware prüfen" });
    const description = () =>
      document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent;
    const described = description();
    expect(described).toContain("LVS");
    expect(described).toContain("Wareneingang");

    await retype("Task_Pruefen", "bpmn:CallActivity");
    expect(screen.getByRole("button", { name: "Ware prüfen" })).toBe(button);
    expect(description()).toBe(described);
    expect(gfx(container, "Task_Pruefen").classList.contains("c4v-bpmn-unmapped")).toBe(false);
  });

  /** Opens the label edit of `id` and types `text` into it. */
  async function editLabel(modeler: Modeler, container: HTMLElement, id: string, text: string) {
    const editing = modeler.get<{
      activate(element: Shape): void;
      isActive(element?: Shape): boolean;
      complete(): void;
      cancel(): void;
    }>("directEditing");
    await act(async () => editing.activate(shape(modeler, id)));
    const box = container.querySelector<HTMLElement>(".djs-direct-editing-content");
    if (box === null) throw new Error("no label editor");
    // biome-ignore lint/performance/useDomNodeTextContent: the label editor uses innerText
    box.innerText = text;
    return { editing, box };
  }

  test.each(["Task_Empfangen", "Task_Pruefen"])(
    "waits for an open label edit (%s), so the user types on",
    async (id) => {
      const onChange = vi.fn<(change: BpmnModelerChange) => void>();
      const { container, handle, modeler, retype, stack } = await render({
        xml: taskXml("userTask"),
        onChange,
      });
      const { editing, box } = await editLabel(modeler, container, id, "Ware an");
      const focused = document.activeElement;
      onChange.mockClear();

      expect(await retype("Task_Pruefen", "bpmn:CallActivity")).toBe(true);
      expect(editing.isActive(shape(modeler, id))).toBe(true);
      expect(container.querySelector(".djs-direct-editing-content")).toBe(box);
      expect(document.activeElement).toBe(focused);
      expect(shape(modeler, "Task_Pruefen").type).toBe("bpmn:UserTask");
      // The page hears of the change at once: the type to come, and a drawing to save.
      expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
      expect(onChange.mock.calls.map(([change]) => change.dirty)).toEqual([true]);

      // biome-ignore lint/performance/useDomNodeTextContent: the label editor uses innerText
      box.innerText = "Ware annehmen";
      await act(async () => editing.complete());
      expect(shape(modeler, id).businessObject.name).toBe("Ware annehmen");
      expect(shape(modeler, "Task_Pruefen").type).toBe("bpmn:CallActivity");
      // The label and the redraw are a command each.
      await act(async () => stack.undo());
      expect(shape(modeler, "Task_Pruefen").type).toBe("bpmn:UserTask");
      expect(shape(modeler, id).businessObject.name).toBe("Ware annehmen");
    },
  );

  test("a cancelled label edit lets the waiting redraw run too", async () => {
    const { container, modeler, retype } = await render({ xml: taskXml("userTask") });
    const { editing } = await editLabel(modeler, container, "Task_Empfangen", "Ware an");
    await retype("Task_Pruefen", "bpmn:CallActivity");
    await act(async () => editing.cancel());
    expect(shape(modeler, "Task_Pruefen").type).toBe("bpmn:CallActivity");
    expect(shape(modeler, "Task_Empfangen").businessObject.name).toBe("Antwort");
  });

  test("taken back while it waits, the redraw never runs and the drawing is unchanged", async () => {
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    const { container, modeler, retype, stack } = await render({
      xml: taskXml("userTask"),
      onChange,
    });
    const { editing } = await editLabel(modeler, container, "Task_Empfangen", "Ware an");
    await retype("Task_Pruefen", "bpmn:CallActivity");
    expect(await retype("Task_Pruefen", "bpmn:UserTask")).toBe(true);
    expect(onChange.mock.lastCall?.[0].dirty).toBe(false);
    expect(await retype("Task_Pruefen", "bpmn:UserTask")).toBe(false);
    await act(async () => editing.cancel());
    expect(stack.canUndo()).toBe(false);
  });

  test("a save has the waiting redraw and the typed name; a live read ends no label edit", async () => {
    const { container, handle, modeler, retype, save } = await render({ xml: taskXml("userTask") });
    const { editing } = await editLabel(modeler, container, "Task_Empfangen", "Ware annehmen");
    await retype("Task_Pruefen", "bpmn:CallActivity");
    await act(async () => {
      expect(await handle().saveXML({ keepLabelEdit: true })).toContain(
        'userTask id="Task_Pruefen"',
      );
    });
    expect(editing.isActive()).toBe(true);
    const saved = await save();
    expect(saved).toContain('callActivity id="Task_Pruefen"');
    expect(saved).toContain('id="Task_Empfangen" name="Ware annehmen"');
  });

  test("a language switch takes the waiting redraw along", async () => {
    const { container, handle, modeler, retype, switchLanguage } = await render({
      xml: taskXml("userTask"),
    });
    await editLabel(modeler, container, "Task_Empfangen", "Ware annehmen");
    await retype("Task_Pruefen", "bpmn:CallActivity");
    const next = await switchLanguage("en");
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
    expect(shape(next, "Task_Empfangen").businessObject.name).toBe("Ware annehmen");
  });

  test("right after an import, a redraw from an effect is a change like any other", async () => {
    redrawn.loaded = [];
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    await renderBpmnModeler({ xml: taskXml("userTask"), onChange }, { parent: RedrawAfterImport });
    expect(redrawn.loaded).toEqual([false, true]);
    expect(onChange.mock.calls.map(([change]) => change.dirty)).toEqual([false, true]);
    expect(redrawn.ref.current?.elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
  });

  test("leaves alone what is no task, has the type already or follows an event-based gateway", async () => {
    const onChange = vi.fn();
    const { handle, retype, save } = await render({ xml: taskXml("callActivity"), onChange });
    const before = await save();
    onChange.mockClear();
    for (const id of [
      "Start",
      "Frist",
      "Gateway",
      "Lane",
      "Beleg",
      "Flow_1",
      "Task_Pruefen",
      "Task_Empfangen",
      "Unknown_Id",
    ]) {
      expect(await retype(id, "bpmn:CallActivity"), id).toBe(false);
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(await save()).toBe(before);
    expect(handle().elementType("Gateway")).toBe("bpmn:EventBasedGateway");
    expect(handle().elementType("Unknown_Id")).toBeUndefined();
  });

  test("never redraws a sub-process, but a task inside a collapsed one", async () => {
    const { handle, retype, save } = await render({ xml: collapsedSubProcessXml });
    expect(await retype("Sub_Pruefen", "bpmn:CallActivity")).toBe(false);
    expect(await retype("Sub_Pruefen_plane", "bpmn:CallActivity")).toBe(false);
    expect(await retype("Task_Sichten", "bpmn:CallActivity")).toBe(true);
    expect(handle().elementType("Sub_Pruefen")).toBe("bpmn:SubProcess");
    expect(await save()).toMatch(
      /<bpmn:subProcess id="Sub_Pruefen"[^>]*>\s*<bpmn:callActivity id="Task_Sichten"/,
    );
  });

  test("the call activity survives a language switch, whose new modeler has the command too", async () => {
    const { handle, retype, switchLanguage } = await render({ xml: taskXml("userTask") });
    await retype("Task_Pruefen", "bpmn:CallActivity");
    await switchLanguage("en");
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
    expect(await retype("Task_Pruefen", "bpmn:Task")).toBe(true);
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:Task");
  });

  test("a redraw right after an import, before the view has rendered it, is reported as a change", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const dirty: boolean[] = [];
    const onChange = (change: BpmnModelerChange) => {
      dirty.push(change.dirty);
      if (dirty.length === 1) {
        queueMicrotask(() => ref.current?.retypeTask("Task_Pruefen", "bpmn:CallActivity"));
      }
    };
    await renderBpmnModeler({ xml: taskXml("userTask"), ref, onChange });
    expect(ref.current?.elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
    expect(dirty).toEqual([false, true]);
  });

  test("a second language switch during the first one's import keeps the unsaved drawing", async () => {
    const onChange = vi.fn<(change: BpmnModelerChange) => void>();
    const onError = vi.fn();
    const { handle, i18n, retype, switchLanguage } = await render({
      xml: taskXml("userTask"),
      onChange,
      onError,
    });
    await retype("Task_Pruefen", "bpmn:CallActivity");
    const imports = vi.mocked(Modeler.prototype.importXML);
    const importXml = imports.getMockImplementation();
    const before = imports.mock.calls.length;
    let second: Promise<unknown> | undefined;
    // The second switch renders while the first one's modeler imports, and destroys it.
    imports.mockImplementationOnce(async function (this: Modeler, xml) {
      second = i18n.changeLanguage("de");
      await vi.waitFor(() => {
        // A destroyed canvas has no container any more.
        const canvas = this.get<{ getContainer(): HTMLElement | undefined }>("canvas");
        if (canvas.getContainer() !== undefined) throw new Error("not destroyed yet");
      });
      if (importXml === undefined) throw new Error("importXML is not spied on");
      return importXml.call(this, xml);
    });
    await switchLanguage("en");
    await act(async () => {
      await second;
      await vi.waitFor(() => expect(handle().isLoaded()).toBe(true));
    });
    expect(imports.mock.calls.length).toBe(before + 2);
    expect(onError).not.toHaveBeenCalled();
    expect(handle().elementType("Task_Pruefen")).toBe("bpmn:CallActivity");
    expect(onChange.mock.lastCall?.[0].dirty).toBe(true);
  });

  test("without a diagram there is no type and nothing to redraw", async () => {
    const { handle } = await render({ xml: "<bpmn:definitions" });
    expect(handle().isLoaded()).toBe(false);
    expect(handle().elementType("Task_Pruefen")).toBeUndefined();
    expect(handle().retypeTask("Task_Pruefen", "bpmn:CallActivity")).toBe(false);
  });
});
