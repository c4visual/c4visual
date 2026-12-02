// BpmnModelerView: the bpmn-js Modeler with BpmnView's badges (plan key
// diagram-ui-bpmn-modeler-view). Saves follow ADR-0025: ids are kept, saveXML({ format: true })
// with exporter="C4visual", default modules only (and the translate service). Commands run
// through the Modeler's services as the palette, context pad and keyboard would run them; jsdom
// cannot drag.
import {
  BPMN_EXPORTER,
  type BpmnModelerChange,
  type BpmnModelerHandle,
  BpmnModelerView,
  type BpmnModelerViewProps,
} from "@c4visual/diagram-ui";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Modeler from "bpmn-js/lib/Modeler";
import { createRef, useState } from "react";
import { describe, expect, test, vi } from "vitest";
import {
  bpmnModelerStylesheets,
  designTokens,
  gfx,
  O2C_TASKS,
  o2cTasks,
  orderToCashXml,
  renderBpmnModeler,
  resolved,
  TEST_EXPORTER_VERSION,
  token,
} from "./bpmn-test-utils";

/** A diagram element as the Modeler's services hand it out. */
interface Shape {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly businessObject: { readonly id: string; readonly name?: string };
}

/** The Modeler services the tests drive. */
interface Services {
  elementRegistry: {
    get(id: string): Shape | undefined;
    filter(test: (e: Shape) => boolean): Shape[];
  };
  modeling: {
    createShape(shape: { type: string }, position: { x: number; y: number }, parent: Shape): Shape;
    moveElements(elements: Shape[], delta: { x: number; y: number }): void;
    removeElements(elements: Shape[]): void;
    addLane(lane: Shape, location: "top" | "bottom"): Shape;
  };
  commandStack: { undo(): void; redo(): void };
  selection: { get(): Shape[]; select(elements: Shape | Shape[] | null): void };
  bpmnReplace: {
    replaceElement(element: Shape, target: { type: string; eventDefinitionType?: string }): Shape;
  };
  directEditing: { activate(element: Shape): void; complete(): void; isActive(): boolean };
  canvas: {
    scrollToElement(element: Shape): void;
    focus(): void;
    addMarker(element: string, marker: string): void;
    removeMarker(element: string, marker: string): void;
  };
  popupMenu: { close(): void; isOpen(): boolean };
}

function service<K extends keyof Services>(modeler: Modeler, name: K): Services[K] {
  return modeler.get<Services[K]>(name);
}

function shape(modeler: Modeler, id: string): Shape {
  const element = service(modeler, "elementRegistry").get(id);
  if (element === undefined) throw new Error(`no element ${id}`);
  return element;
}

/** Runs a command (or undo) inside `act`, as the view re-renders after it. */
async function command<T>(run: () => T): Promise<T> {
  let result: T | undefined;
  await act(async () => {
    result = run();
  });
  return result as T;
}

const FLOW_NODES = [
  "EndEvent_Abgeschlossen",
  "StartEvent_Anfrage",
  "Task_Angebot",
  "Task_Auftrag",
  "Task_Auftragsbestaetigung",
  "Task_Kommissionieren",
  "Task_Rechnung",
  "Task_Versand",
];
const LANES = ["Lane_Innendienst", "Lane_Versand"];

/** The view with its selection in React state, as a page holds it. */
function Controlled(props: BpmnModelerViewProps) {
  const [selection, setSelection] = useState(props.selection ?? null);
  return (
    <BpmnModelerView
      {...props}
      selection={selection}
      onSelect={(id) => {
        props.onSelect?.(id);
        setSelection(id);
      }}
    />
  );
}

/** The open label editor of diagram-js-direct-editing. */
function labelEditor(container: HTMLElement): HTMLElement {
  const box = container.querySelector<HTMLElement>(".djs-direct-editing-content");
  if (box === null) throw new Error("no label editor");
  return box;
}

// diagram-js-direct-editing reads and writes the editor's `innerText`, a plain property in jsdom.
function labelText(box: HTMLElement): string {
  // biome-ignore lint/performance/useDomNodeTextContent: the label editor uses innerText
  return box.innerText;
}

function typeLabel(box: HTMLElement, text: string): void {
  // biome-ignore lint/performance/useDomNodeTextContent: the label editor uses innerText
  box.innerText = text;
}

/**
 * Applies the app's design tokens and the stylesheets BpmnModelerView imports (Vitest loads no
 * CSS) in the given theme.
 */
async function withStylesheets(theme: "light" | "dark", run: () => Promise<void>): Promise<void> {
  const style = document.createElement("style");
  style.textContent = [designTokens, ...Object.values(bpmnModelerStylesheets)].join("\n");
  document.head.append(style);
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    await run();
  } finally {
    style.remove();
    document.documentElement.classList.remove("dark");
  }
}

function isSelected(container: HTMLElement, id: string): boolean {
  return gfx(container, id).classList.contains("selected");
}

describe("the Modeler loads on demand", () => {
  const sources = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
    eager: true,
    query: "?raw",
    import: "default",
  });
  const STATIC_IMPORT =
    /\b(?:import|export)\s+(?!type\b)[^;]*?from\s*["']bpmn-js\/lib\/Modeler["']/;
  const SIDE_EFFECT_IMPORT = /\bimport\s*["']bpmn-js\/lib\/Modeler["']/;

  test("no source imports it statically; the view imports it dynamically", () => {
    expect(Object.keys(sources)).toContain("../src/bpmn/bpmn-modeler-view.tsx");
    const offenders = Object.entries(sources)
      .filter(([, source]) => STATIC_IMPORT.test(source) || SIDE_EFFECT_IMPORT.test(source))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
    expect(sources["../src/bpmn/bpmn-modeler-view.tsx"]).toContain('import("bpmn-js/lib/Modeler")');
    // The patterns would catch one.
    expect(STATIC_IMPORT.test('import Modeler from "bpmn-js/lib/Modeler";')).toBe(true);
    expect(STATIC_IMPORT.test('import type Modeler from "bpmn-js/lib/Modeler";')).toBe(false);
    expect(SIDE_EFFECT_IMPORT.test('import "bpmn-js/lib/Modeler";')).toBe(true);
  });

  test("default modules only: no extension modules or moddle extensions in the sources", () => {
    // The one additional module of the Modeler and of BpmnView's NavigatedViewer
    // replaces diagram-js's translate service.
    const translate: Readonly<Record<string, string>> = {
      "../src/bpmn/bpmn-modeler-view.tsx": "additionalModules: [modelerTranslateModule(modelerT)]",
      "../src/bpmn/bpmn-view.tsx": "additionalModules: [modelerTranslateModule(viewerT)]",
    };
    for (const [file, module] of Object.entries(translate)) {
      expect(sources[file]?.split(module), file).toHaveLength(2);
    }
    for (const [file, source] of Object.entries(sources)) {
      expect(source.replace(translate[file] ?? "", ""), file).not.toMatch(
        /additionalModules|moddleExtensions|modules\s*:/,
      );
    }
  });
});

describe("BpmnModelerView renders the example order-to-cash", () => {
  test("names the actual focusable SVG and describes the drawing limitation", async () => {
    const { container, rerender, switchLanguage } = await renderBpmnModeler({
      xml: orderToCashXml,
      label: "Order flow",
    });
    const svg = container.querySelector(".djs-container > svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("role")).toBe("group");
    expect(svg?.getAttribute("aria-label")).toBe("Order flow");
    expect(svg?.getAttribute("tabindex")).toBe("0");
    const id = svg?.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id ?? "")?.textContent).toContain("Maus");
    await rerender({ xml: orderToCashXml, label: "Changed name" });
    expect(svg?.getAttribute("aria-label")).toBe("Changed name");
    await switchLanguage("en");
    const replaced = container.querySelector(".djs-container > svg");
    expect(replaced).not.toBe(svg);
    expect(replaced?.getAttribute("aria-label")).toBe("Changed name");
    expect(
      document.getElementById(replaced?.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toContain("pointer");
    const user = userEvent.setup();
    (replaced as SVGSVGElement).focus();
    await user.tab();
    expect(document.activeElement).not.toBe(replaced);
  });

  test("with BpmnView's badges, the palette and the watermark; onChange after the import", async () => {
    const onChange = vi.fn();
    const { container } = await renderBpmnModeler({
      xml: orderToCashXml,
      tasks: o2cTasks,
      onChange,
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      dirty: false,
      flowNodeIds: FLOW_NODES,
      laneIds: LANES,
    } satisfies BpmnModelerChange);
    expect(container.querySelector(".djs-palette")).toBeTruthy();
    expect(container.querySelectorAll(".bjs-powered-by")).toHaveLength(1);
    // The figure is a stacking context of its own (`isolate`): the context pad (z-index 100),
    // the popups and the watermark (1001) stay inside it, under an open app dialog.
    expect(
      screen.getByRole("figure", { name: "BPMN-Diagramm" }).classList.contains("isolate"),
    ).toBe(true);
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description:
          "Aufgabe; ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("list", { name: "Legende" })).toBeTruthy();
  });

  test("every pool, lane, event and task is a focus stop, in diagram order", async () => {
    await renderBpmnModeler({ xml: orderToCashXml, tasks: o2cTasks });
    // The overlays' focus buttons (the palette's entries are buttons too).
    const buttons = [...document.querySelectorAll<HTMLElement>("button[data-bpmn-id]")];
    expect(buttons.map((button) => button.dataset.bpmnId)).toEqual([
      "Participant_O2C",
      "Lane_Innendienst",
      "Lane_Versand",
      "StartEvent_Anfrage",
      ...O2C_TASKS,
      "EndEvent_Abgeschlossen",
    ]);
    expect(buttons[1]?.getAttribute("aria-label")).toBe("Vertriebsinnendienst");
    // Only tasks without a step get the "not linked" marker, never events or lanes.
    expect(screen.queryAllByText("Nicht verknüpft", { selector: "[data-chip]" })).toEqual([]);
  });

  test("focus stops state their kind; unnamed elements are named by their kind", async () => {
    const { modeler } = await renderBpmnModeler(
      { xml: orderToCashXml, tasks: o2cTasks },
      { locale: "en" },
    );
    // The description starts with the kind, so a lane and a task of the same name differ.
    expect(screen.getByRole("button", { name: "Versand", description: "Lane" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Order-to-Cash", description: "Pool" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Kundenanfrage eingegangen", description: "Event" }),
    ).toBeTruthy();

    const gateway = await command(() =>
      service(modeler, "modeling").createShape(
        { type: "bpmn:ExclusiveGateway" },
        { x: 700, y: 330 },
        shape(modeler, "Lane_Versand"),
      ),
    );
    const task = await command(() =>
      service(modeler, "modeling").createShape(
        { type: "bpmn:Task" },
        { x: 900, y: 330 },
        shape(modeler, "Lane_Versand"),
      ),
    );
    const lane = await command(() =>
      service(modeler, "modeling").addLane(shape(modeler, "Lane_Versand"), "bottom"),
    );
    const named = (id: string) =>
      document.querySelector(`button[data-bpmn-id="${id}"]`)?.getAttribute("aria-label");
    expect(named(gateway.id)).toBe("Unnamed gateway");
    expect(named(lane.id)).toBe("Unnamed lane");
    // An unnamed task stays an unnamed step, as in BpmnView.
    expect(named(task.id)).toBe("Unnamed step");
    expect(screen.getByRole("button", { name: "Unnamed lane", description: "Lane" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Unnamed gateway", description: "Gateway" }),
    ).toBeTruthy();
  });
});

describe("selection", () => {
  test("a click selects tasks, events, gateways, lanes and pools", async () => {
    const onSelect = vi.fn();
    const { container, modeler } = await renderBpmnModeler(
      { xml: orderToCashXml, tasks: o2cTasks, onSelect },
      { parent: Controlled },
    );
    const gateway = await command(() =>
      service(modeler, "modeling").createShape(
        { type: "bpmn:ExclusiveGateway" },
        { x: 700, y: 330 },
        shape(modeler, "Lane_Versand"),
      ),
    );
    onSelect.mockClear();

    for (const id of [
      "Task_Auftrag",
      "StartEvent_Anfrage",
      gateway.id,
      "Lane_Versand",
      "Participant_O2C",
    ]) {
      await act(async () => fireEvent.click(gfx(container, id)));
      expect(onSelect).toHaveBeenLastCalledWith(id);
      expect(isSelected(container, id), id).toBe(true);
    }
    expect(onSelect).toHaveBeenCalledTimes(5);

    // A click on the selected element deselects it, as bpmn-js does.
    await act(async () => fireEvent.click(gfx(container, "Participant_O2C")));
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(isSelected(container, "Participant_O2C")).toBe(false);
  });

  test("Enter or Space on a focus stop selects its element", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { container } = await renderBpmnModeler(
      { xml: orderToCashXml, tasks: o2cTasks, onSelect },
      { parent: Controlled },
    );

    for (const [name, id, key] of [
      ["Order-to-Cash", "Participant_O2C", "{Enter}"],
      ["Versand", "Lane_Versand", " "],
      ["Kundenanfrage eingegangen", "StartEvent_Anfrage", "{Enter}"],
      ["Kommissionieren", "Task_Kommissionieren", " "],
    ] as const) {
      await act(async () => screen.getByRole("button", { name }).focus());
      await act(async () => user.keyboard(key));
      expect(onSelect).toHaveBeenLastCalledWith(id);
      expect(isSelected(container, id), id).toBe(true);
    }
    expect(onSelect).toHaveBeenCalledTimes(4);
  });

  test("is controlled: the prop selects, and a selection the parent ignores goes back", async () => {
    const onSelect = vi.fn();
    const { container, rerender } = await renderBpmnModeler({
      xml: orderToCashXml,
      tasks: o2cTasks,
      selection: "Task_Auftrag",
      onSelect,
    });
    expect(isSelected(container, "Task_Auftrag")).toBe(true);
    expect(container.querySelector(".djs-context-pad")).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(gfx(container, "Task_Rechnung")));
    expect(onSelect).toHaveBeenCalledWith("Task_Rechnung");
    expect(isSelected(container, "Task_Rechnung")).toBe(false);
    expect(isSelected(container, "Task_Auftrag")).toBe(true);

    await rerender({ xml: orderToCashXml, tasks: o2cTasks, selection: "Lane_Versand", onSelect });
    expect(isSelected(container, "Lane_Versand")).toBe(true);
    expect(isSelected(container, "Task_Auftrag")).toBe(false);

    await rerender({ xml: orderToCashXml, tasks: o2cTasks, selection: null, onSelect });
    expect(container.querySelectorAll(".djs-element.selected")).toHaveLength(0);
    await rerender({ xml: orderToCashXml, tasks: o2cTasks, selection: "Unknown_Id", onSelect });
    expect(container.querySelectorAll(".djs-element.selected")).toHaveLength(0);
    // Applying the prop is not a user selection.
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("without a selection prop it is uncontrolled: a click keeps the element selected", async () => {
    const onSelect = vi.fn();
    const { container } = await renderBpmnModeler({ xml: orderToCashXml, onSelect });

    await act(async () => fireEvent.click(gfx(container, "Task_Auftrag")));
    expect(onSelect).toHaveBeenLastCalledWith("Task_Auftrag");
    expect(isSelected(container, "Task_Auftrag")).toBe(true);
    expect(container.querySelector(".djs-context-pad")).toBeTruthy();

    await act(async () => fireEvent.click(gfx(container, "Lane_Versand")));
    expect(onSelect).toHaveBeenLastCalledWith("Lane_Versand");
    expect(isSelected(container, "Lane_Versand")).toBe(true);
    expect(isSelected(container, "Task_Auftrag")).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  test("flows and several elements report null and stay selected while the prop is null", async () => {
    const onSelect = vi.fn();
    const { container, modeler } = await renderBpmnModeler(
      { xml: orderToCashXml, onSelect, selection: "Task_Angebot" },
      { parent: Controlled },
    );

    await act(async () => fireEvent.click(gfx(container, "Flow_3")));
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expect(isSelected(container, "Flow_3")).toBe(true);

    await command(() =>
      service(modeler, "selection").select([
        shape(modeler, "Task_Auftrag"),
        shape(modeler, "Task_Rechnung"),
      ]),
    );
    expect(isSelected(container, "Task_Auftrag")).toBe(true);
    expect(isSelected(container, "Task_Rechnung")).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("removing the selected element reports null", async () => {
    const onSelect = vi.fn();
    const { modeler } = await renderBpmnModeler(
      { xml: orderToCashXml, onSelect, selection: "Task_Versand" },
      { parent: Controlled },
    );
    await command(() =>
      service(modeler, "modeling").removeElements([shape(modeler, "Task_Versand")]),
    );
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
});

describe("changes", () => {
  test("onChange after each command; badges follow; undo to the start clears dirty", async () => {
    const onChange = vi.fn();
    const { container, modeler } = await renderBpmnModeler({
      xml: orderToCashXml,
      tasks: o2cTasks,
      onChange,
    });
    const modeling = service(modeler, "modeling");
    const last = (): BpmnModelerChange => onChange.mock.lastCall?.[0];
    onChange.mockClear();

    // A new task: a flow node, a focus stop and the "not linked" marker (no step maps it yet).
    const created = await command(() =>
      modeling.createShape(
        { type: "bpmn:Task" },
        { x: 800, y: 150 },
        shape(modeler, "Lane_Innendienst"),
      ),
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(last()).toEqual({
      dirty: true,
      flowNodeIds: [...FLOW_NODES, created.id].sort(),
      laneIds: LANES,
    });
    const button = container.querySelector<HTMLElement>(`button[data-bpmn-id="${created.id}"]`);
    expect(button?.getAttribute("aria-describedby")).toBeTruthy();
    expect(gfx(container, created.id).classList.contains("c4v-bpmn-unmapped")).toBe(true);

    // A moved task keeps its overlay box, which moves along with it.
    const overlays = (id: string) =>
      container.querySelector<HTMLElement>(`.djs-overlays[data-container-id="${id}"]`);
    const kept = screen.getByRole("button", { name: "Auftrag erfassen" });
    const left = Number.parseFloat(overlays("Task_Auftrag")?.style.left ?? "");
    await command(() => modeling.moveElements([shape(modeler, "Task_Auftrag")], { x: 0, y: 40 }));
    await command(() => modeling.moveElements([shape(modeler, "Task_Auftrag")], { x: 30, y: -40 }));
    expect(Number.parseFloat(overlays("Task_Auftrag")?.style.left ?? "")).toBe(left + 30);
    expect(screen.getByRole("button", { name: "Auftrag erfassen" })).toBe(kept);
    expect(onChange).toHaveBeenCalledTimes(3);

    // A removed task loses its overlay and leaves the flow nodes.
    await command(() => modeling.removeElements([shape(modeler, "Task_Versand")]));
    expect(last().flowNodeIds).not.toContain("Task_Versand");
    expect(container.querySelector('button[data-bpmn-id="Task_Versand"]')).toBeNull();

    // Undo and redo are commands too; undoing everything clears dirty.
    const stack = service(modeler, "commandStack");
    for (let index = 0; index < 4; index += 1) await command(() => stack.undo());
    expect(onChange).toHaveBeenCalledTimes(8);
    expect(last()).toEqual({ dirty: false, flowNodeIds: FLOW_NODES, laneIds: LANES });
    expect(container.querySelector('button[data-bpmn-id="Task_Versand"]')).toBeTruthy();
    expect(container.querySelector(`button[data-bpmn-id="${created.id}"]`)).toBeNull();
    await command(() => stack.redo());
    expect(last().dirty).toBe(true);
  });

  test("elements drawn after the import sit in the Tab order by their position", async () => {
    const user = userEvent.setup();
    const { modeler } = await renderBpmnModeler({ xml: orderToCashXml, tasks: o2cTasks });
    const modeling = service(modeler, "modeling");
    const order = () =>
      [...document.querySelectorAll<HTMLElement>("button[data-bpmn-id]")].map(
        (button) => button.dataset.bpmnId,
      );
    const start = ["Participant_O2C", "Lane_Innendienst", "Lane_Versand", "StartEvent_Anfrage"];

    // Between the first two actual example tasks; diagram-js appends its container.
    const created = await command(() =>
      modeling.createShape(
        { type: "bpmn:Task" },
        { x: 420, y: 315 },
        shape(modeler, "Lane_Versand"),
      ),
    );
    const [angebot, auftrag, ...rest] = O2C_TASKS;
    const diagramOrder = [
      ...start,
      angebot,
      created.id,
      auftrag,
      ...rest,
      "EndEvent_Abgeschlossen",
    ];
    expect(order()).toEqual(diagramOrder);

    // A focused task moved ahead of the others keeps the focus, and Tab goes on in diagram order.
    const focused = screen.getByRole("button", { name: "Rechnung stellen" });
    await act(async () => focused.focus());
    await command(() =>
      modeling.moveElements([shape(modeler, "Task_Rechnung")], {
        x: shape(modeler, "Task_Angebot").x - 30 - shape(modeler, "Task_Rechnung").x,
        y: 0,
      }),
    );
    expect(order()).toEqual([
      ...start,
      "Task_Rechnung",
      ...diagramOrder.slice(start.length).filter((id) => id !== "Task_Rechnung"),
    ]);
    expect(document.activeElement).toBe(focused);
    await act(async () => user.tab({ shift: true }));
    expect(document.activeElement?.getAttribute("data-bpmn-id")).toBe("StartEvent_Anfrage");
    await command(() => service(modeler, "commandStack").undo());
    expect(order()).toEqual(diagramOrder);

    // A shape re-created by undo gets a new container too, and goes back to its place.
    await command(() => modeling.removeElements([shape(modeler, "Task_Auftrag")]));
    expect(order()).not.toContain("Task_Auftrag");
    await command(() => service(modeler, "commandStack").undo());
    expect(order()).toEqual(diagramOrder);
  });

  test("tasks and highlighted update in place, without a re-import", async () => {
    const importXML = vi.spyOn(Modeler.prototype, "importXML");
    const { container, rerender } = await renderBpmnModeler({ xml: orderToCashXml });
    expect(gfx(container, "Task_Angebot").classList.contains("c4v-bpmn-unmapped")).toBe(true);

    await rerender({ xml: orderToCashXml, tasks: o2cTasks, highlighted: ["Task_Rechnung"] });
    expect(gfx(container, "Task_Angebot").classList.contains("c4v-bpmn-unmapped")).toBe(false);
    expect(gfx(container, "Task_Rechnung").classList.contains("c4v-bpmn-highlight")).toBe(true);
    expect(importXML).toHaveBeenCalledTimes(1);
  });

  test("a new xml is imported again and reported clean", async () => {
    const onChange = vi.fn();
    const { modeler, rerender } = await renderBpmnModeler({ xml: orderToCashXml, onChange });
    await command(() =>
      service(modeler, "modeling").removeElements([shape(modeler, "Task_Versand")]),
    );
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true }));

    const renamed = orderToCashXml.replace('name="Rechnung stellen"', 'name="Faktura"');
    await rerender({ xml: renamed, onChange });
    expect(onChange).toHaveBeenLastCalledWith({
      dirty: false,
      flowNodeIds: FLOW_NODES,
      laneIds: LANES,
    });
    expect(screen.getByRole("button", { name: "Faktura" })).toBeTruthy();
  });
});

describe("ids", () => {
  test("the replace menu keeps ids, and the badges stay on the element", async () => {
    const { container, modeler } = await renderBpmnModeler({
      xml: orderToCashXml,
      tasks: o2cTasks,
      selection: "Task_Auftrag",
    });
    // Through the context pad's wrench and the popup menu, as a user replaces a task.
    const wrench = container.querySelector<HTMLElement>('.djs-context-pad [data-action="replace"]');
    expect(wrench).toBeTruthy();
    // bpmn-js 18's context pad positions the menu with diagram-js's deprecated getPad (a warning).
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await act(async () => fireEvent.click(wrench as HTMLElement));
    expect(warn.mock.calls.map(([warning]) => String(warning))).toEqual([
      expect.stringContaining("ContextPad#getPad is deprecated"),
    ]);
    // bpmn-js's default replace menu (ADR-0025): no group headings, and the search field has
    // no placeholder; it takes the menu title as its name. The process editor designs show it so.
    expect(document.querySelector(".djs-popup .entry-header")).toBeNull();
    const search = document.querySelector<HTMLInputElement>(".djs-popup-search input");
    expect(search?.placeholder).toBe("");
    expect(search?.getAttribute("aria-label")).toBe("Ändern in");
    const entry = document.querySelector<HTMLElement>(
      '.djs-popup [data-id="replace-with-service-task"]',
    );
    expect(entry).toBeTruthy();
    await act(async () => fireEvent.click(entry as HTMLElement));

    const task = shape(modeler, "Task_Auftrag");
    expect(task.type).toBe("bpmn:ServiceTask");
    expect(task.businessObject.id).toBe("Task_Auftrag");
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description:
          "Aufgabe; ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();

    // Events and gateways keep theirs too.
    const replace = service(modeler, "bpmnReplace");
    const event = await command(() =>
      replace.replaceElement(shape(modeler, "StartEvent_Anfrage"), {
        type: "bpmn:StartEvent",
        eventDefinitionType: "bpmn:MessageEventDefinition",
      }),
    );
    expect(event.id).toBe("StartEvent_Anfrage");
    const gateway = await command(() =>
      service(modeler, "modeling").createShape(
        { type: "bpmn:ExclusiveGateway" },
        { x: 700, y: 330 },
        shape(modeler, "Lane_Versand"),
      ),
    );
    const parallel = await command(() =>
      replace.replaceElement(gateway, { type: "bpmn:ParallelGateway" }),
    );
    expect(parallel.id).toBe(gateway.id);
    expect(parallel.type).toBe("bpmn:ParallelGateway");
  });

  test("are not editable: label editing changes the name only, and nothing edits an id", async () => {
    const { container, modeler } = await renderBpmnModeler({
      xml: orderToCashXml,
      selection: "Task_Rechnung",
    });
    const directEditing = service(modeler, "directEditing");
    await command(() => directEditing.activate(shape(modeler, "Task_Rechnung")));
    const box = labelEditor(container);
    expect(labelText(box)).toBe("Rechnung stellen");
    // No properties panel or other field: the only editable element is the label editor, the
    // only input the element search (Ctrl+F), which finds elements and edits nothing.
    expect(
      [...container.querySelectorAll("[contenteditable=true]")].map((element) => element.className),
    ).toEqual(["djs-direct-editing-content"]);
    expect(
      [...container.querySelectorAll("input, textarea, select")].map(
        (field) => field.closest(".djs-search-container") !== null,
      ),
    ).toEqual([true]);
    // diagram-js 15.30 answers a missing optional service with undefined, before with null.
    expect(modeler.get("propertiesPanel", false) ?? null).toBeNull();

    typeLabel(box, "Faktura");
    await command(() => directEditing.complete());
    const task = shape(modeler, "Task_Rechnung");
    expect([task.id, task.businessObject.id, task.businessObject.name]).toEqual([
      "Task_Rechnung",
      "Task_Rechnung",
      "Faktura",
    ]);
  });
});

describe("saveXML", () => {
  const NAMESPACES = /\bxmlns(?::[\w.-]+)?="[^"]*"/g;
  const namespaces = (xml: string) => [...new Set(xml.match(NAMESPACES))].sort();

  test("formats, sets the exporter and declares no new namespace", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const imported = orderToCashXml.replace(
      'id="Definitions_OrderToCash"',
      'id="Definitions_OrderToCash" exporter="Camunda Modeler" exporterVersion="5.30.0"',
    );
    const { modeler, rerender } = await renderBpmnModeler({ xml: imported, ref });
    await command(() => service(modeler, "modeling").removeElements([shape(modeler, "Flow_7")]));

    const xml = (await ref.current?.saveXML()) ?? "";
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions ')).toBe(true);
    expect(xml).toMatch(/\n {2}<bpmn:collaboration id="Collaboration_O2C">\n/);
    expect(xml).not.toContain("\r");
    expect(xml).toContain(`exporter="${BPMN_EXPORTER}"`);
    expect(BPMN_EXPORTER).toBe("C4visual");
    // The earlier tool's version is replaced by the running C4visual version.
    expect(xml).not.toContain("5.30.0");
    expect(xml).toContain(`exporter="${BPMN_EXPORTER}" exporterVersion="${TEST_EXPORTER_VERSION}"`);
    expect(namespaces(xml)).toEqual(namespaces(imported));
    expect(xml).not.toContain('id="Flow_7"');
    for (const id of [...FLOW_NODES, ...LANES, "Participant_O2C", "Flow_1"]) {
      expect(xml).toContain(`id="${id}"`);
    }

    await rerender({ xml: imported, ref, exporterVersion: "1.2.3" });
    expect(await ref.current?.saveXML()).toContain(
      `exporter="${BPMN_EXPORTER}" exporterVersion="1.2.3"`,
    );
  });

  test("the Modeler has bpmn-js's default modules and moddle packages only", async () => {
    const { modeler } = await renderBpmnModeler({ xml: orderToCashXml });
    const plain = new Modeler();
    try {
      // `getModules` lists the defaults; the one additional module (the source test above) only
      // replaces the translate service.
      expect(modeler.getModules()).toEqual(plain.getModules());
      const translate = (instance: Modeler) => instance.get<(text: string) => string>("translate");
      expect(translate(modeler)("Delete")).not.toBe(translate(plain)("Delete"));
      const packages = (instance: Modeler) =>
        Object.keys(
          instance.get<{ registry: { packageMap: Record<string, unknown> } }>("moddle").registry
            .packageMap,
        ).sort();
      expect(packages(modeler)).toEqual(packages(plain));
    } finally {
      plain.destroy();
    }
  });

  test("completes an open label edit first", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container, modeler } = await renderBpmnModeler({ xml: orderToCashXml, ref });
    await command(() => service(modeler, "directEditing").activate(shape(modeler, "Task_Versand")));
    typeLabel(labelEditor(container), "Versand");
    let xml = "";
    await act(async () => {
      xml = (await ref.current?.saveXML()) ?? "";
    });
    expect(xml).toContain('<bpmn:userTask id="Task_Versand" name="Versand">');
    expect(service(modeler, "directEditing").isActive()).toBe(false);
  });

  test("keepLabelEdit leaves an open label edit open, its text not yet saved", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container, modeler } = await renderBpmnModeler({ xml: orderToCashXml, ref });
    await command(() => service(modeler, "directEditing").activate(shape(modeler, "Task_Versand")));
    typeLabel(labelEditor(container), "Versand");
    let xml = "";
    await act(async () => {
      xml = (await ref.current?.saveXML({ keepLabelEdit: true })) ?? "";
    });
    expect(xml).toContain(
      '<bpmn:userTask id="Task_Versand" name="Versand an Spediteur übergeben">',
    );
    expect(service(modeler, "directEditing").isActive()).toBe(true);
    expect(labelText(labelEditor(container))).toBe("Versand");
  });

  test("scrollTo scrolls to a known element only", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { modeler } = await renderBpmnModeler({ xml: orderToCashXml, ref });
    const scroll = vi.spyOn(service(modeler, "canvas"), "scrollToElement");

    expect(ref.current?.scrollTo("Task_Rechnung")).toBe(true);
    expect(scroll).toHaveBeenCalledWith(shape(modeler, "Task_Rechnung"));
    expect(ref.current?.scrollTo("Unknown_Id")).toBe(false);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  // The process editor scrolls to its deep link's task in the modeler's first `onChange` (a
  // start at the readable minimum may not show it).
  test("the handle acts on the diagram from the first onChange on", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const scrolled: Array<boolean | undefined> = [];
    await renderBpmnModeler({
      xml: orderToCashXml,
      ref,
      onChange: () =>
        scrolled.push(ref.current?.scrollTo("Task_Rechnung"), ref.current?.scrollTo("Unknown_Id")),
    });
    expect(scrolled).toEqual([true, false]);
  });

  test("focusCanvas moves keyboard focus to the canvas", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container } = await renderBpmnModeler({ xml: orderToCashXml, ref });
    const canvas = container.querySelector(".djs-container > svg");

    let focused: boolean | undefined;
    await act(async () => {
      focused = ref.current?.focusCanvas();
    });
    expect(focused).toBe(true);
    expect(document.activeElement).toBe(canvas);
  });
});

describe("keyboard", () => {
  test("shortcuts act only with canvas focus", async () => {
    const onChange = vi.fn();
    const { container, modeler } = await renderBpmnModeler({
      xml: orderToCashXml,
      tasks: o2cTasks,
      selection: "Task_Versand",
      onChange,
    });
    onChange.mockClear();
    const overlayButton = screen.getByRole("button", { name: "Versand an Spediteur übergeben" });

    for (const target of [document.body, overlayButton]) {
      await act(async () => {
        fireEvent.keyDown(target, { key: "Delete" });
        fireEvent.keyDown(target, { key: "e" });
        fireEvent.keyDown(target, { key: "z", ctrlKey: true });
      });
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(service(modeler, "directEditing").isActive()).toBe(false);
    expect(container.querySelector('[data-element-id="Task_Versand"]')).toBeTruthy();

    const canvas = container.querySelector<SVGSVGElement>(".djs-container > svg");
    expect(canvas?.getAttribute("tabindex")).toBe("0");
    await act(async () => fireEvent.keyDown(canvas as SVGSVGElement, { key: "Delete" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ dirty: true });
    expect(container.querySelector('[data-element-id="Task_Versand"]')).toBeNull();
  });

  test("Enter on the selected element's focus stop moves focus to the canvas for its shortcuts", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSelect = vi.fn();
    const { container } = await renderBpmnModeler(
      { xml: orderToCashXml, tasks: o2cTasks, onChange, onSelect },
      { parent: Controlled },
    );
    onChange.mockClear();
    const button = screen.getByRole("button", { name: "Versand an Spediteur übergeben" });
    const canvas = container.querySelector<SVGSVGElement>(".djs-container > svg");

    // The first Enter selects the task and keeps focus on its focus stop.
    await act(async () => button.focus());
    await act(async () => user.keyboard("{Enter}"));
    expect(onSelect).toHaveBeenLastCalledWith("Task_Versand");
    expect(document.activeElement).toBe(button);

    // The second moves focus to the canvas, where Delete removes the selected task.
    await act(async () => user.keyboard("{Enter}"));
    expect(document.activeElement).toBe(canvas);
    expect(isSelected(container, "Task_Versand")).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
    await act(async () => user.keyboard("{Delete}"));
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ dirty: true });
    expect(container.querySelector('[data-element-id="Task_Versand"]')).toBeNull();
  });

  test("Ctrl+K stays the command palette's: it reaches the page unhandled", async () => {
    const onChange = vi.fn();
    const { container } = await renderBpmnModeler({
      xml: orderToCashXml,
      selection: "Task_Versand",
      onChange,
    });
    onChange.mockClear();
    const seen: KeyboardEvent[] = [];
    const listener = (event: KeyboardEvent) => seen.push(event);
    document.addEventListener("keydown", listener);
    try {
      const canvas = container.querySelector(".djs-container > svg") as SVGSVGElement;
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        await act(async () => fireEvent.keyDown(canvas, { key: "k", ...modifier }));
      }
    } finally {
      document.removeEventListener("keydown", listener);
    }
    expect(seen).toHaveLength(2);
    expect(seen.map((event) => event.defaultPrevented)).toEqual([false, false]);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("bpmn.io watermark", () => {
  test.each(["light", "dark"] as const)(
    "stays visible and uncovered with the stylesheets, palette, context pad, popup menu and tooltip (%s)",
    async (theme) => {
      await withStylesheets(theme, async () => {
        const { container } = await renderBpmnModeler({
          xml: orderToCashXml,
          tasks: { ...o2cTasks, Task_Rechnung: { systems: [], data: [], mapped: false } },
          selection: "Task_Rechnung",
        });
        const watermark = container.querySelector<HTMLAnchorElement>("a.bjs-powered-by");
        const root = container.querySelector(".bjs-container");
        expect(watermark?.parentElement).toBe(root);
        expect(watermark?.href).toMatch(/^https?:\/\/bpmn\.io\/?$/);
        for (
          let element: HTMLElement | null = watermark;
          element !== null;
          element = element.parentElement
        ) {
          const computed = getComputedStyle(element);
          expect(computed.display).not.toBe("none");
          expect(computed.visibility).not.toBe("hidden");
          expect(computed.opacity).not.toBe("0");
          expect(element.getAttribute("aria-hidden")).not.toBe("true");
        }
        expect(watermark?.style.zIndex).toBe("100");
        expect(watermark?.style.color).toBe("rgb(64, 64, 64)");

        // The palette sits at the top left, the watermark at the bottom right.
        const palette = container.querySelector<HTMLElement>(".djs-palette");
        expect(palette).toBeTruthy();
        const placed = getComputedStyle(palette as HTMLElement);
        expect([placed.left, placed.top]).toEqual(["20px", "20px"]);
        expect(watermark?.style.bottom).toBe("15px");
        expect(watermark?.style.right).toBe("15px");

        // The context pad (z-index 100) comes before the watermark in its stacking context, so
        // the watermark paints above it; the overlays open no stacking context of their own.
        const pad = container.querySelector<HTMLElement>(".djs-context-pad");
        expect(pad).toBeTruthy();
        expect(Number(getComputedStyle(pad as HTMLElement).zIndex)).toBeLessThanOrEqual(100);
        expect(
          (pad as HTMLElement).compareDocumentPosition(watermark as HTMLElement) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
        // The modeler theme makes palette and pad opaque `surface` cards; they stay below it,
        // and in dark mode the watermark keeps its light backdrop.
        expect(pad?.classList.contains("open")).toBe(true);
        expect(resolved(pad as HTMLElement, "background-color")).toBe(token("surface"));
        expect(resolved(palette as HTMLElement, "--palette-background-color")).toBe(
          token("surface"),
        );
        expect(resolved(watermark as HTMLElement, "background-color")).toBe(
          theme === "dark" ? token("text-2") : "rgba(0, 0, 0, 0)",
        );
        const chip = container.querySelector<HTMLElement>('.c4v-bpmn-slot [data-chip="unmapped"]');
        expect(chip).toBeTruthy();
        for (let element = chip; element !== null && element !== root; ) {
          expect(["", "auto"], element.className).toContain(getComputedStyle(element).zIndex);
          element = element.parentElement;
        }

        // The palette tooltip (after diagram-js's 300 ms delay) and the context pad's "Ändern in"
        // are fixed layers that can open over the corner: the watermark stacks above both, in
        // the same stacking context.
        fireEvent.mouseOver(element('.djs-palette [data-action="space-tool"]'));
        await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        await act(async () => fireEvent.click(element('.djs-context-pad [data-action="replace"]')));
        const above = Number(getComputedStyle(watermark as HTMLElement).zIndex);
        expect(above).toBe(1001);
        for (const layer of [element(".djs-popup"), element(".djs-hover-tooltip")]) {
          expect(Number(getComputedStyle(layer).zIndex), layer.className).toBeLessThan(above);
          expect(stackingContext(layer), layer.className).toBe(
            stackingContext(watermark as HTMLElement),
          );
        }
      });
    },
  );
});

/** The nearest ancestor that opens a stacking context (the root element if none does). */
function stackingContext(element: HTMLElement): HTMLElement {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const computed = getComputedStyle(parent);
    const zIndex = computed.zIndex;
    if (
      (computed.position !== "static" && zIndex !== "" && zIndex !== "auto") ||
      (computed.transform !== "" && computed.transform !== "none") ||
      (computed.opacity !== "" && computed.opacity !== "1") ||
      computed.isolation === "isolate"
    ) {
      return parent;
    }
  }
  return document.documentElement;
}

describe("selection look", () => {
  test.each(["light", "dark"] as const)(
    "selected elements get the 2px accent line, no bpmn-js outline (%s)",
    async (theme) => {
      await withStylesheets(theme, async () => {
        const { container, modeler, rerender } = await renderBpmnModeler({
          xml: orderToCashXml,
          tasks: {
            ...o2cTasks,
            Task_Auftrag: {
              ...o2cTasks.Task_Auftrag,
              systems: [],
              data: [],
              mapped: true,
              findings: [{ severity: "warning", label: "Medienbruch" }],
            },
          },
          selection: "Task_Auftrag",
        });
        const visual = (id: string) =>
          gfx(container, id).querySelector(".djs-visual > :first-child") as Element;
        const line = (id: string) => {
          const computed = getComputedStyle(visual(id));
          return [computed.getPropertyValue("stroke"), computed.getPropertyValue("stroke-width")];
        };
        const accent = [token("accent-line"), "2px"];

        // The selection wins over the finding's line; the card keeps the warning fill.
        expect(line("Task_Auftrag")).toEqual(accent);
        expect(getComputedStyle(visual("Task_Auftrag")).getPropertyValue("fill")).toBe(
          token("warning-card"),
        );
        expect(line("Task_Angebot")[0]).toBe(token("text-2"));
        const outline = gfx(container, "Task_Auftrag").querySelector(".djs-outline");
        expect(outline === null ? "hidden" : getComputedStyle(outline).visibility).toBe("hidden");

        // Events, lanes and flows too, also several at once (lasso, shift-click).
        await rerender({ xml: orderToCashXml, selection: "Lane_Versand" });
        expect(line("Lane_Versand")).toEqual(accent);
        // A multi-selection reports null; with a null prop it stays (controlled).
        await rerender({ xml: orderToCashXml, selection: null });
        await command(() =>
          service(modeler, "selection").select([
            shape(modeler, "StartEvent_Anfrage"),
            shape(modeler, "Flow_2"),
          ]),
        );
        expect(line("StartEvent_Anfrage")).toEqual(accent);
        const flow = getComputedStyle(
          gfx(container, "Flow_2").querySelector(".djs-visual > path") as Element,
        );
        expect([flow.getPropertyValue("stroke"), flow.getPropertyValue("stroke-width")]).toEqual(
          accent,
        );
        expect(line("Lane_Versand")[1]).not.toBe("2px");
      });
    },
  );
});

function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
}

describe("modeler theme (process editor designs)", () => {
  test("palette, tooltip, context pad, menus, direct editing, lasso and markers take the tokens; dark switches live", async () => {
    await withStylesheets("light", async () => {
      const { container, modeler } = await renderBpmnModeler({
        xml: orderToCashXml,
        tasks: o2cTasks,
        selection: "Task_Auftrag",
      });
      // The palette tooltip (after diagram-js's 300 ms delay) and the context pad's "Ändern in".
      fireEvent.mouseOver(element('.djs-palette [data-action="space-tool"]'));
      await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await act(async () => fireEvent.click(element('.djs-context-pad [data-action="replace"]')));
      const lasso = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      lasso.setAttribute("class", "djs-lasso-overlay");
      element(".djs-container svg").append(lasso);
      await command(() => service(modeler, "canvas").addMarker("Lane_Versand", "drop-not-ok"));

      const palette = element(".djs-palette");
      const nodes = [palette, element(".djs-context-pad"), element(".djs-popup")];
      const looks = { light: "", dark: "" };
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        const surface = token("surface");
        const accentLine = token("accent-line");

        expect(resolved(palette, "--palette-background-color")).toBe(surface);
        expect(resolved(palette, "--palette-border-color")).toBe(token("border-control"));
        expect(resolved(palette, "--palette-entry-color")).toBe(token("text-2"));
        expect(resolved(palette, "--palette-entry-hover-color")).toBe(token("accent"));

        const tooltip = element(".djs-hover-tooltip");
        expect(tooltip.textContent).toContain("S");
        expect(resolved(tooltip, "--hover-tooltip-background-color")).toBe(surface);
        expect(resolved(tooltip, "--hover-tooltip-color")).toBe(token("text"));
        expect(resolved(element(".djs-palette-tooltip-shortcut"), "font-family")).toBe(
          token("font-mono"),
        );

        const pad = element(".djs-context-pad.open");
        expect(resolved(pad, "background-color")).toBe(surface);
        expect(resolved(pad, "--context-pad-entry-hover-background-color")).toBe(
          token("accent-tint"),
        );

        const popup = element(".djs-popup");
        expect(resolved(popup, "--popup-background-color")).toBe(surface);
        expect(resolved(popup, "--popup-entry-selected-background-color")).toBe(
          token("accent-tint"),
        );
        expect(resolved(element(".djs-popup-search input"), "background-color")).toBe(
          token("surface-subtle"),
        );
        expect(resolved(popup, "color")).toBe(token("text"));

        expect(resolved(lasso, "fill")).toBe(token("accent-tint"));
        expect(resolved(lasso, "stroke")).toBe(accentLine);
        expect(resolved(lasso, "stroke-width")).toBe("1px");
        expect(resolved(lasso, "stroke-dasharray")).toBe("none");

        // Not allowed: `track`, never red, also over the lane's own fill.
        const lane = gfx(container, "Lane_Versand").querySelector(".djs-visual > :first-child");
        expect(resolved(lane as Element, "fill")).toBe(token("track"));

        looks[theme] = [surface, accentLine].join(" ");
      }
      // The same DOM in both themes: the class switches the look, nothing is rendered again.
      expect(looks.dark).not.toBe(looks.light);
      for (const node of nodes) expect(container.contains(node)).toBe(true);

      // Direct editing: a surface field with the 2px accent outline over bpmn-js's inline box.
      await command(() => service(modeler, "popupMenu").close());
      await command(() =>
        service(modeler, "directEditing").activate(shape(modeler, "Task_Rechnung")),
      );
      const field = element(".djs-direct-editing-parent");
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.classList.toggle("dark", theme === "dark");
        expect(resolved(field, "background-color")).toBe(token("surface"));
        expect(resolved(field, "outline")).toBe(`2px solid ${token("accent-line")}`);
        expect(resolved(field, "color")).toBe(token("text"));
      }
      await command(() => service(modeler, "directEditing").complete());
    });
  });
});

describe("lifecycle", () => {
  test("survives StrictMode's double effects with one modeler and one watermark", async () => {
    const destroy = vi.spyOn(Modeler.prototype, "destroy");
    const { container } = await renderBpmnModeler(
      { xml: orderToCashXml, tasks: o2cTasks, selection: "Task_Auftrag" },
      { strict: true },
    );
    expect(destroy).not.toHaveBeenCalled();
    expect(container.querySelectorAll(".bjs-container")).toHaveLength(1);
    expect(container.querySelectorAll(".bjs-powered-by")).toHaveLength(1);
    expect(isSelected(container, "Task_Auftrag")).toBe(true);
  });

  test("destroys the modeler on unmount", async () => {
    const destroy = vi.spyOn(Modeler.prototype, "destroy");
    const { container, unmount } = await renderBpmnModeler({ xml: orderToCashXml });
    unmount();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe("");
  });

  test("an import error shows a message and reports it; saveXML rejects", async () => {
    const onError = vi.fn();
    const onChange = vi.fn();
    const ref = createRef<BpmnModelerHandle>();
    await renderBpmnModeler({ xml: "<bpmn:definitions", onError, onChange, ref });

    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "Das BPMN-Diagramm konnte nicht geladen werden.",
    );
    await expect(ref.current?.saveXML()).rejects.toThrow();
  });
});
