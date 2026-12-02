// BpmnView's `changes` prop (the proposal review, ProcessReview design): neutral chips in the
// top badge row, the `text` outline through the `changed` marker, the change in the task's
// description, the legend entry, and `details` between diagram and legend. Without the prop the
// view looks as before.
import {
  type BpmnTaskFinding,
  type BpmnViewChanges,
  type BpmnViewProps,
  taskOverlays,
} from "@c4visual/diagram-ui";
import { screen, within } from "@testing-library/react";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  bpmnStylesheets,
  designTokens,
  gfx,
  O2C_TASKS,
  o2cTasks,
  orderToCashXml,
  renderBpmnView,
  token,
} from "./bpmn-test-utils";

// Testing Library cleanup runs from test/setup.ts.
afterEach(() => {
  vi.restoreAllMocks();
});

/** Proposal #12 of the design: Bonität prüfen is new (here Task_Angebot), Versand renamed, … */
const CHANGES: BpmnViewChanges = {
  elements: {
    Task_Angebot: ["added"],
    Task_Versand: ["renamed"],
    Task_Rechnung: ["relinked"],
    Task_Kommissionieren: ["moved", "renamed", "moved"],
    // Not in the diagram: ignored.
    Task_Gone: ["added"],
    // An event a step points at gets an overlay with the chip.
    EndEvent_Abgeschlossen: ["renamed"],
  },
  against: "main",
};

const MEDIENBRUCH: BpmnTaskFinding = {
  severity: "warning",
  label: "Medienbruch",
  code: "C4V-PR-003",
};

/** The example's badges of one task. */
function info(id: string) {
  const entry = o2cTasks[id];
  if (entry === undefined) throw new Error(`no task ${id}`);
  return entry;
}

/** The change chips on the diagram's overlays (not the legend's samples), as `id: kinds`. */
function chipsByTask(container: HTMLElement): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const slot of container.querySelectorAll<HTMLElement>(".c4v-bpmn-slot")) {
    const id = slot.querySelector<HTMLElement>("button")?.dataset.bpmnId ?? "";
    const chips = [...slot.querySelectorAll<HTMLElement>("[data-change]")];
    if (chips.length > 0) result[id] = chips.map((chip) => chip.textContent ?? "");
  }
  return result;
}

function changedMarker(container: HTMLElement, id: string): boolean {
  return gfx(container, id).classList.contains("c4v-bpmn-changed");
}

function legend(name = "Legende"): HTMLElement {
  return screen.getByRole("list", { name });
}

describe("BpmnView without changes", () => {
  test("shows no change chips, markers or legend entry", async () => {
    const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });

    expect(container.querySelectorAll("[data-change]")).toHaveLength(0);
    expect(container.querySelectorAll(".c4v-bpmn-changed")).toHaveLength(0);
    expect(legend().querySelector('[data-legend="changes"]')).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description: "CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
    // Overlays without changes carry an empty list.
    expect(
      taskOverlays([{ id: "a", x: 0, y: 0, width: 1, height: 1, task: true }], {})[0]?.changes,
    ).toEqual([]);
  });
});

describe("BpmnView with changes", () => {
  test("a neutral chip per change kind in the top row, in chip order, each kind once", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: { ...o2cTasks, Task_Rechnung: { ...info("Task_Rechnung"), findings: [MEDIENBRUCH] } },
      changes: CHANGES,
    });

    expect(chipsByTask(container)).toEqual({
      Task_Angebot: ["neu"],
      Task_Kommissionieren: ["umbenannt", "verschoben"],
      Task_Versand: ["umbenannt"],
      Task_Rechnung: ["neu verknüpft"],
      EndEvent_Abgeschlossen: ["umbenannt"],
    });
    for (const chip of container.querySelectorAll<HTMLElement>(".c4v-bpmn-slot [data-change]")) {
      // Neutral, never a severity colour; it never shrinks, so a change is never cut off.
      expect(chip.className).toContain("bg-track");
      expect(chip.className).toContain("text-text-2");
      expect(chip.className).toContain("shrink-0");
      expect(chip.className).not.toMatch(/(error|warning|info)-/);
      // The top row: before the findings, above the systems row.
      expect(chip.parentElement?.dataset.row).toBe("findings");
    }
    // Next to a finding, the change comes first; the systems stay in the row below.
    const slot = container
      .querySelector('[data-bpmn-id="Task_Rechnung"]')
      ?.closest<HTMLElement>(".c4v-bpmn-slot");
    const top = slot?.querySelector<HTMLElement>('[data-row="findings"]');
    expect([...(top?.children ?? [])].map((chip) => chip.textContent)).toEqual([
      "neu verknüpft",
      "Medienbruch",
    ]);
    expect(slot?.querySelector('[data-row="systems"]')?.textContent).toBe("ERP · FiBu");
  });

  test("a new, unlinked task: the change chip and the marker's icon share the top row", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: { ...o2cTasks, Task_Angebot: { ...info("Task_Angebot"), mapped: false } },
      changes: CHANGES,
    });
    const slot = container
      .querySelector('[data-bpmn-id="Task_Angebot"]')
      ?.closest<HTMLElement>(".c4v-bpmn-slot");
    const rows = [...(slot?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];

    // Two rows at most; next to a change chip the marker is only its icon, so neither is cut off
    // (both never shrink). Its words stay in the description and the legend.
    expect(rows.map((row) => row.dataset.row)).toEqual(["findings", "systems"]);
    const [chip, marker, ...others] = [...(rows[0]?.children ?? [])] as HTMLElement[];
    expect(others).toEqual([]);
    expect(chip?.textContent).toBe("neu");
    expect(marker?.dataset.chip).toBe("unmapped");
    expect(marker?.textContent).toBe("");
    expect(marker?.querySelector('svg[data-severity-icon="info"]')).toBeTruthy();
    expect(rows[1]?.textContent).toBe("CRM");
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description:
          "Geändert gegenüber main: neu; Nicht verknüpft; CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
  });

  test("changed elements get the marker, the change in their description, unchanged keep theirs", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      changes: CHANGES,
    });

    for (const id of O2C_TASKS) {
      expect(changedMarker(container, id), id).toBe(
        ["Task_Angebot", "Task_Kommissionieren", "Task_Versand", "Task_Rechnung"].includes(id),
      );
    }
    expect(changedMarker(container, "EndEvent_Abgeschlossen")).toBe(true);
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description: "Geändert gegenüber main: neu; CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Kommissionieren",
        description:
          "Geändert gegenüber main: umbenannt, verschoben; LVS; liest: Kundenauftrag; schreibt: Lieferschein",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description: "ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();
  });

  test("a retyped task: the neutral chip 'Typ geändert', after 'umbenannt'", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      changes: { elements: { Task_Auftrag: ["retyped", "renamed"] }, against: "main" },
    });

    expect(chipsByTask(container)).toEqual({ Task_Auftrag: ["umbenannt", "Typ geändert"] });
    const chip = screen.getByText("Typ geändert", { selector: ".c4v-bpmn-slot [data-change]" });
    expect(chip.dataset.change).toBe("retyped");
    expect(chip.className).toContain("bg-track");
    expect(chip.className).toContain("text-text-2");
    expect(chip.className).not.toMatch(/(error|warning|info)-/);
    expect(changedMarker(container, "Task_Auftrag")).toBe(true);
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description:
          "Geändert gegenüber main: umbenannt, Typ geändert; ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();
  });

  test("the legend starts with the five change chips and what they are compared with", async () => {
    await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks, changes: CHANGES });

    const entry = legend().querySelector<HTMLElement>('[data-legend="changes"]');
    expect(entry).toBe(legend().firstElementChild);
    expect(
      [...(entry?.querySelectorAll("[data-change]") ?? [])].map((chip) => chip.textContent),
    ).toEqual(["neu", "umbenannt", "Typ geändert", "verschoben", "neu verknüpft"]);
    expect(entry?.textContent).toContain("geändert gegenüber main: Chip und dunkler Rand");
  });

  test("English texts", async () => {
    await renderBpmnView(
      { xml: orderToCashXml, tasks: o2cTasks, changes: { ...CHANGES, against: "scenario/soll" } },
      { locale: "en" },
    );

    expect(
      within(legend("Legend")).getByText("changed against scenario/soll: chip and dark border"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Rechnung stellen",
        description:
          "Changed against scenario/soll: relinked; ERP · FiBu; reads: Lieferschein, Kundenauftrag; writes: Ausgangsrechnung",
      }),
    ).toBeTruthy();
    expect(screen.getAllByText("relinked", { selector: "[data-change]" })).toHaveLength(2);
    // The legend's sample of the type change.
    expect(
      within(legend("Legend")).getByText("type changed", { selector: "[data-change]" }),
    ).toBeTruthy();
  });

  test("changes update in place, without a new import", async () => {
    const imports = vi.spyOn(NavigatedViewer.prototype, "importXML");
    const props: BpmnViewProps = { xml: orderToCashXml, tasks: o2cTasks, changes: CHANGES };
    const { container, rerender } = await renderBpmnView(props);
    const count = imports.mock.calls.length;

    await rerender({
      ...props,
      changes: { elements: { Task_Auftrag: ["relinked"] }, against: "main" },
    });
    expect(chipsByTask(container)).toEqual({ Task_Auftrag: ["neu verknüpft"] });
    expect(changedMarker(container, "Task_Auftrag")).toBe(true);
    expect(changedMarker(container, "Task_Angebot")).toBe(false);

    const { changes: _dropped, ...without } = props;
    await rerender(without);
    expect(chipsByTask(container)).toEqual({});
    expect(container.querySelectorAll(".c4v-bpmn-changed")).toHaveLength(0);
    expect(legend().querySelector('[data-legend="changes"]')).toBeNull();
    expect(imports.mock.calls.length).toBe(count);
  });

  test("details sit between the diagram and the legend; the diagram area takes its classes", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      changes: CHANGES,
      details: <p data-testid="details">Entfernt: Auftragsbestätigung senden</p>,
      diagramClassName: "basis-[412px]",
    });

    const figure = screen.getByRole("figure");
    const [diagram, details, caption] = [...figure.children];
    expect(diagram?.className).toContain("basis-[412px]");
    expect(diagram?.contains(container.querySelector(".bjs-container"))).toBe(true);
    expect(details).toBe(screen.getByTestId("details"));
    expect(caption?.tagName).toBe("FIGCAPTION");
  });

  test.each(["light", "dark"] as const)(
    "the outline is `text`; warnings and the highlight win over it (%s)",
    async (theme) => {
      const style = document.createElement("style");
      style.textContent = [designTokens, ...Object.values(bpmnStylesheets)].join("\n");
      document.head.append(style);
      document.documentElement.classList.toggle("dark", theme === "dark");
      try {
        const props: BpmnViewProps = {
          xml: orderToCashXml,
          tasks: {
            ...o2cTasks,
            Task_Auftrag: { ...info("Task_Auftrag"), findings: [MEDIENBRUCH] },
            Task_Versand: { systems: [], data: [], mapped: false },
          },
          changes: {
            elements: {
              Task_Angebot: ["added"],
              Task_Auftrag: ["relinked"],
              Task_Versand: ["renamed"],
            },
            against: "main",
          },
        };
        const { container, rerender } = await renderBpmnView(props);
        const stroke = (id: string) => {
          const shape = gfx(container, id).querySelector(".djs-visual > rect");
          if (shape === null) throw new Error(`no shape ${id}`);
          const computed = getComputedStyle(shape);
          return {
            fill: computed.getPropertyValue("fill"),
            stroke: computed.getPropertyValue("stroke"),
          };
        };
        // A token, so the `.dark` class switches it; the card keeps its fill.
        expect(stroke("Task_Angebot")).toEqual({
          fill: token("surface"),
          stroke: token("text"),
        });
        // Over "not linked": the info card with the change's outline.
        expect(stroke("Task_Versand")).toEqual({
          fill: token("info-card"),
          stroke: token("text"),
        });
        // A warning keeps its line: changes are not findings; the chip marks the change.
        expect(stroke("Task_Auftrag")).toEqual({
          fill: token("warning-card"),
          stroke: token("warning-line"),
        });
        // Unchanged tasks keep their look.
        expect(stroke("Task_Rechnung")).toEqual({
          fill: token("surface"),
          stroke: token("text-2"),
        });

        await rerender({ ...props, highlighted: ["Task_Angebot"] });
        expect(stroke("Task_Angebot").stroke).toBe(token("accent-line"));
      } finally {
        style.remove();
        document.documentElement.classList.remove("dark");
      }
    },
  );
});
