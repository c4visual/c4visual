import type { BpmnTaskFinding, BpmnTaskInfoMap } from "@c4visual/diagram-ui";
import { fireEvent, screen } from "@testing-library/react";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  bpmnStylesheets,
  designTokens,
  gfx,
  hundredPixelTasksXml,
  O2C_TASKS,
  o2cTasks,
  orderToCashXml,
  renderBpmnView,
  resolved,
  token,
} from "./bpmn-test-utils";

// Testing Library cleanup runs from test/setup.ts.
afterEach(() => {
  vi.restoreAllMocks();
});

const NAMES = [
  "Angebot erstellen",
  "Auftrag erfassen",
  "Auftragsbestätigung senden",
  "Kommissionieren",
  "Versand an Spediteur übergeben",
  "Rechnung stellen",
];

describe("BpmnView renders the example order-to-cash", () => {
  test("draws every task, lane and flow of the example", async () => {
    const onImported = vi.fn();
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      onImported,
    });

    expect(onImported).toHaveBeenCalledWith({ warnings: [] });
    for (const id of [
      "Participant_O2C",
      "Lane_Innendienst",
      "Lane_Versand",
      "StartEvent_Anfrage",
      ...O2C_TASKS,
      "EndEvent_Abgeschlossen",
      "Flow_1",
      "Flow_7",
    ]) {
      expect(gfx(container, id)).toBeTruthy();
    }
    expect(gfx(container, "Lane_Versand").classList.contains("c4v-bpmn-lane")).toBe(true);
    // The figure is a stacking context of its own (`isolate`), so an app dialog covers the
    // watermark (z-index 100) and every other bpmn-js layer while it is open.
    expect(
      screen.getByRole("figure", { name: "BPMN-Diagramm" }).classList.contains("isolate"),
    ).toBe(true);
  });

  test("one focusable overlay per task, in diagram order, named after the task", async () => {
    await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(NAMES);
    expect(buttons.map((button) => button.dataset.bpmnId)).toEqual([...O2C_TASKS]);
  });

  test("badges show the systems and the read and written data of each task", async () => {
    await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });

    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description: "ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Auftragsbestätigung senden",
        description: "ERP · Vertrieb; liest: Kundenauftrag",
      }),
    ).toBeTruthy();
    expect(screen.getAllByText("ERP · Vertrieb")).toHaveLength(2);
    expect(screen.getByText("Lieferschein, Kundenauftrag")).toBeTruthy();
    expect(markers()).toHaveLength(1); // the legend entry
  });

  test("the badges are in English with the English UI", async () => {
    await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks }, { locale: "en" });
    expect(
      screen.getByRole("button", {
        name: "Rechnung stellen",
        description: "ERP · FiBu; reads: Lieferschein, Kundenauftrag; writes: Ausgangsrechnung",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("figure", { name: "BPMN diagram" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Legend" })).toBeTruthy();
  });
});

describe("unmapped tasks", () => {
  test("get a marker with text, not colour alone", async () => {
    const { Task_Versand: _, ...withoutVersand } = o2cTasks;
    const tasks = {
      ...withoutVersand,
      Task_Kommissionieren: { systems: [], data: [], mapped: false },
    };
    const { container } = await renderBpmnView({ xml: orderToCashXml, tasks });

    for (const name of ["Kommissionieren", "Versand an Spediteur übergeben"]) {
      expect(screen.getByRole("button", { name, description: "Nicht verknüpft" })).toBeTruthy();
    }
    // Two markers on the tasks plus the legend entry.
    expect(markers()).toHaveLength(3);
    expect(gfx(container, "Task_Versand").classList.contains("c4v-bpmn-unmapped")).toBe(true);
    expect(gfx(container, "Task_Angebot").classList.contains("c4v-bpmn-unmapped")).toBe(false);
  });

  test("with a system: the marker in the top row, the systems in the row below", async () => {
    await renderBpmnView({
      xml: orderToCashXml,
      tasks: {
        ...o2cTasks,
        Task_Kommissionieren: {
          systems: [{ label: "LVS" }],
          data: [
            { label: "Kundenauftrag", access: "read" },
            { label: "Lieferschein", access: "write" },
          ],
          mapped: false,
        },
      },
    });
    // The full system name reaches screen readers whatever the chip shows.
    const button = screen.getByRole("button", {
      name: "Kommissionieren",
      description: "Nicht verknüpft; LVS; liest: Kundenauftrag; schreibt: Lieferschein",
    });
    const rows = badgeRows(button);

    // Two rows at most (about 40px above the task): "not linked" moves into the top row, the
    // systems stay next to the task.
    expect(rows.map((row) => row.dataset.row)).toEqual(["findings", "systems"]);
    const [marker, ...others] = [...(rows[0]?.children ?? [])];
    expect(others).toEqual([]);
    expect(marker?.getAttribute("data-chip")).toBe("unmapped");
    // Alone it is the full info chip, with icon and text; it never shrinks.
    expect(marker?.textContent).toBe("Nicht verknüpft");
    expect(marker?.querySelector('svg[data-severity-icon="info"]')).toBeTruthy();
    expect(classes(marker)).toContain("shrink-0");
    const systems = rows[1]?.querySelector('[data-chip="systems"]');
    expect(systems?.textContent).toBe("LVS");
    expect(classes(systems)).toEqual(
      expect.arrayContaining(["flex", "min-w-0", "max-w-full", "overflow-hidden"]),
    );
    expect(classes(systems?.firstElementChild)).toEqual(
      expect.arrayContaining(["truncate", "bg-accent-tint", "text-accent"]),
    );
    // A mapped task has the systems row alone.
    const mapped = badgeRows(
      screen.getByRole("button", { name: "Versand an Spediteur übergeben" }),
    );
    expect(mapped.map((row) => row.dataset.row)).toEqual(["systems"]);
    expect(mapped[0]?.textContent).toBe("LVS");
  });

  test("with a system and findings: two rows, the marker only an icon next to the finding", async () => {
    await renderBpmnView({
      xml: orderToCashXml,
      tasks: {
        ...o2cTasks,
        Task_Kommissionieren: {
          systems: [{ label: "LVS" }],
          data: [],
          mapped: false,
          findings: [MEDIENBRUCH, MANUAL],
        },
      },
    });
    const button = screen.getByRole("button", {
      name: "Kommissionieren",
      description: "Warnung: Medienbruch; Hinweis: Manuelle Übertragung; Nicht verknüpft; LVS",
    });
    const rows = badgeRows(button);

    // Not three rows (findings, "not linked", systems; about 60px, beyond the Versand lane's
    // 45px above Kommissionieren): the marker shares the findings row.
    expect(rows.map((row) => row.dataset.row)).toEqual(["findings", "systems"]);
    const chips = [...(rows[0]?.children ?? [])] as HTMLElement[];
    expect(chips.map((chip) => chip.dataset.severity ?? chip.dataset.chip)).toEqual([
      "warning",
      "info",
      "unmapped",
    ]);
    // Next to a finding only the info icon, in the info chip colours; it never shrinks, so the
    // findings truncate before it. Its text is in the description (above) and the legend.
    const marker = chips[2];
    expect(marker?.textContent).toBe("");
    expect(marker?.querySelector('svg[data-severity-icon="info"]')).toBeTruthy();
    expect(classes(marker)).toEqual(expect.arrayContaining(["shrink-0", "bg-info-bg"]));
    expect(rows[1]?.textContent).toBe("LVS");
    // Only the legend shows the words.
    expect(markers()).toHaveLength(1);
  });

  test("several systems: each chip keeps at least 4 characters, the rest becomes +n", async () => {
    await renderBpmnView({
      xml: hundredPixelTasksXml,
      tasks: {
        ...o2cTasks,
        // Two systems of very different lengths on a 100px task: both stay.
        Task_Versand: {
          systems: [{ label: "LVS" }, { label: "Speditionsportal" }],
          data: [],
          mapped: true,
        },
        // A label of 5 to 7 characters keeps its whole width: the minimum would only stretch it.
        Task_Angebot: { systems: [{ label: "Excel" }], data: [], mapped: true },
        // Three that cannot keep 4 characters each: the first, then "+2".
        Task_Kommissionieren: {
          systems: [{ label: "ERP · Logistik" }, { label: "Speditionsportal" }, { label: "MES" }],
          data: [],
          mapped: true,
        },
      },
    });

    const two = screen.getByRole("button", {
      name: "Versand an Spediteur übergeben",
      description: "LVS, Speditionsportal",
    });
    const [short, long, ...more] = systemChips(two);
    expect(more).toEqual([]);
    expect(short?.textContent).toBe("LVS");
    expect(long?.textContent).toBe("Speditionsportal");
    // jsdom does no layout, so the classes are the contract: a label of up to 7 characters keeps
    // its width; a longer one truncates, but never below 4 characters and the ellipsis (so not
    // "L…" next to "Speditionsp…").
    expect(classes(short)).toEqual(expect.arrayContaining(["shrink-0", "truncate"]));
    expect(classes(long)).toEqual(
      expect.arrayContaining(["min-w-[calc(4ch+1em+0.75rem)]", "truncate"]),
    );
    expect(classes(long)).not.toContain("min-w-0");

    const [excel] = systemChips(
      screen.getByRole("button", { name: "Angebot erstellen", description: "Excel" }),
    );
    expect(excel?.textContent).toBe("Excel");
    expect(classes(excel)).toContain("shrink-0");
    expect(classes(excel)).not.toContain("min-w-[calc(4ch+1em+0.75rem)]");

    // Every system still reaches screen readers.
    const three = screen.getByRole("button", {
      name: "Kommissionieren",
      description: "ERP · Logistik, Speditionsportal, MES",
    });
    const chips = systemChips(three);
    expect(chips.map((chip) => chip.textContent)).toEqual(["ERP · Logistik", "+2"]);
    // The "+n" chip is neutral (`track` / `text-2`) and never shrinks.
    expect(chips[1]?.dataset.chip).toBe("more");
    expect(classes(chips[1])).toEqual(
      expect.arrayContaining(["shrink-0", "bg-track", "text-text-2"]),
    );
    expect(badgeRows(three).map((row) => row.dataset.row)).toEqual(["systems"]);
  });

  test("without any task data every task is unmapped", async () => {
    await renderBpmnView({ xml: orderToCashXml });
    expect(markers()).toHaveLength(O2C_TASKS.length + 1);
  });

  test("mapping a task later removes its marker without a re-import", async () => {
    const importXML = vi.spyOn(NavigatedViewer.prototype, "importXML");
    const { container, rerender } = await renderBpmnView({ xml: orderToCashXml });
    expect(gfx(container, "Task_Angebot").classList.contains("c4v-bpmn-unmapped")).toBe(true);

    await rerender({ xml: orderToCashXml, tasks: o2cTasks });
    expect(gfx(container, "Task_Angebot").classList.contains("c4v-bpmn-unmapped")).toBe(false);
    expect(screen.queryByRole("button", { description: "Nicht verknüpft" })).toBeNull();
    expect(importXML).toHaveBeenCalledTimes(1);
  });
});

describe("findings", () => {
  test.each([
    {
      severity: "warning",
      word: "Warnung",
      task: "Task_Auftrag",
      name: "Auftrag erfassen",
      label: "Medienbruch",
      rest: "ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
    },
    {
      severity: "info",
      word: "Hinweis",
      task: "Task_Versand",
      name: "Versand an Spediteur übergeben",
      label: "Manuelle Übertragung",
      rest: "LVS; liest: Lieferschein",
    },
    {
      severity: "error",
      word: "Fehler",
      task: "Task_Rechnung",
      name: "Rechnung stellen",
      label: "Schritt fehlt",
      rest: "ERP · FiBu; liest: Lieferschein, Kundenauftrag; schreibt: Ausgangsrechnung",
    },
  ] as const)(
    "$severity: a chip with icon and text and the $severity card colours on the task",
    async ({ severity, word, task, name, label, rest }) => {
      const finding = { severity, label, code: "C4V-PR-003" };
      const { container } = await renderBpmnView({
        xml: orderToCashXml,
        tasks: withFindings({ [task]: [finding] }),
      });

      const [chip, ...others] = findingChips(container);
      expect(others).toEqual([]);
      expect(chip?.textContent).toBe(label);
      expect(chip?.dataset.severity).toBe(severity);
      expect(chip?.dataset.code).toBe("C4V-PR-003");
      expect(chip?.querySelector(`svg[data-severity-icon="${severity}"]`)).toBeTruthy();
      expect(chip?.className).toContain(`bg-${severity}-bg`);
      expect(chip?.className).toContain(`text-${severity}-text`);
      expect(chip?.closest(".c4v-bpmn-slot")?.querySelector("button")?.dataset.bpmnId).toBe(task);
      // The severity word and the label reach screen readers through the task's description.
      expect(screen.getByRole("button", { name, description: `${word}: ${label}; ${rest}` })).toBe(
        chip?.closest(".c4v-bpmn-slot")?.querySelector("button"),
      );
      for (const id of O2C_TASKS) {
        expect(findingMarkers(container, id), id).toEqual(
          id === task ? [`c4v-bpmn-finding-${severity}`] : [],
        );
      }
      expect(legendSeverities()).toEqual([severity]);
      expect(screen.getByRole("list", { name: "Legende" }).textContent).toContain(word);
    },
  );

  test("several findings: chips most severe first, the most severe colours the task", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: withFindings({
        Task_Auftrag: [MANUAL, MEDIENBRUCH, MISSING, { ...MEDIENBRUCH, code: "C4V-PR-005" }],
      }),
    });

    expect(findingChips(container).map((chip) => chip.textContent)).toEqual([
      "Schritt fehlt",
      "Medienbruch",
      "Manuelle Übertragung",
    ]);
    expect(findingMarkers(container, "Task_Auftrag")).toEqual(["c4v-bpmn-finding-error"]);
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description:
          "Fehler: Schritt fehlt; Warnung: Medienbruch; Hinweis: Manuelle Übertragung; " +
          "ERP · Vertrieb; liest: Angebot, Kundenstamm; schreibt: Kundenauftrag",
      }),
    ).toBeTruthy();
    expect(legendSeverities()).toEqual(["error", "warning", "info"]);
  });

  test("findings get their own row above the systems, which stay next to the task", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: withFindings({ Task_Auftrag: [MEDIENBRUCH] }),
    });
    const slot = screen.getByRole("button", { name: "Auftrag erfassen" }).parentElement;
    const rows = [...(slot?.querySelector("[aria-hidden=true]")?.children ?? [])];

    expect(rows.map((row) => (row as HTMLElement).dataset.row)).toEqual(["findings", "systems"]);
    expect(rows[1]?.textContent).toBe("ERP · Vertrieb");
    // Tasks without findings keep their single systems row.
    const plain = screen.getByRole("button", { name: "Angebot erstellen" }).parentElement;
    expect(plain?.querySelectorAll("[data-row]")).toHaveLength(1);
    expect(findingChips(container)).toHaveLength(1);
  });

  test("an unmapped task with a warning keeps its marker and gets the warning colours", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: {
        ...o2cTasks,
        Task_Kommissionieren: {
          systems: [{ label: "LVS" }],
          data: [],
          mapped: false,
          findings: [
            MEDIENBRUCH,
            { severity: "info", label: "Nicht verknüpft", code: "C4V-PR-004" },
          ],
        },
      },
    });
    const task = gfx(container, "Task_Kommissionieren");

    expect(task.classList.contains("c4v-bpmn-unmapped")).toBe(true);
    expect(findingMarkers(container, "Task_Kommissionieren")).toEqual(["c4v-bpmn-finding-warning"]);
    expect(
      screen.getByRole("button", {
        name: "Kommissionieren",
        description: "Warnung: Medienbruch; Nicht verknüpft; LVS",
      }),
    ).toBeTruthy();
    // The "not linked" marker is not repeated as a finding chip; next to the finding it is its
    // icon in the same row.
    expect(findingChips(container).map((chip) => chip.textContent)).toEqual(["Medienbruch"]);
    const marker = container.querySelector<HTMLElement>('.c4v-bpmn-slot [data-chip="unmapped"]');
    expect(marker?.parentElement?.dataset.row).toBe("findings");
    expect(marker?.textContent).toBe("");
  });

  test("findings follow prop changes in place, without a re-import", async () => {
    const importXML = vi.spyOn(NavigatedViewer.prototype, "importXML");
    const { container, rerender } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: withFindings({ Task_Auftrag: [MEDIENBRUCH] }),
    });
    expect(findingMarkers(container, "Task_Auftrag")).toEqual(["c4v-bpmn-finding-warning"]);

    await rerender({ xml: orderToCashXml, tasks: withFindings({ Task_Auftrag: [MISSING] }) });
    expect(findingMarkers(container, "Task_Auftrag")).toEqual(["c4v-bpmn-finding-error"]);
    expect(findingChips(container).map((chip) => chip.textContent)).toEqual(["Schritt fehlt"]);

    await rerender({ xml: orderToCashXml, tasks: o2cTasks });
    expect(findingMarkers(container, "Task_Auftrag")).toEqual([]);
    expect(findingChips(container)).toEqual([]);
    expect(legendSeverities()).toEqual([]);
    expect(importXML).toHaveBeenCalledTimes(1);
  });

  test("severity words are in English with the English UI", async () => {
    await renderBpmnView(
      {
        xml: orderToCashXml,
        tasks: withFindings({
          Task_Auftrag: [{ severity: "warning", label: "Manual handover", code: "C4V-PR-003" }],
        }),
      },
      { locale: "en" },
    );
    expect(
      screen.getByRole("button", {
        name: "Auftrag erfassen",
        description:
          "Warning: Manual handover; ERP · Vertrieb; reads: Angebot, Kundenstamm; writes: Kundenauftrag",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("list", { name: "Legend" }).textContent).toContain("Warning");
  });

  test.each(["light", "dark"] as const)(
    "the stylesheet colours the task by its marker (%s)",
    async (theme) => {
      await withStylesheets(theme, async () => {
        const tasks = withFindings({
          Task_Auftrag: [MEDIENBRUCH],
          Task_Versand: [MANUAL],
          Task_Rechnung: [MISSING],
          Task_Kommissionieren: [MEDIENBRUCH],
        });
        const { container, rerender } = await renderBpmnView({
          xml: orderToCashXml,
          tasks: {
            ...tasks,
            Task_Kommissionieren: { systems: [], data: [], mapped: false, findings: [MEDIENBRUCH] },
          },
        });
        const shape = (id: string) => gfx(container, id).querySelector(".djs-visual > rect");
        // Token variables, so the `.dark` class switches the colours (src/theme/tokens.css).
        const warning = { fill: token("warning-card"), stroke: token("warning-line") };
        expect(fillAndStroke(shape("Task_Auftrag"))).toEqual(warning);
        expect(fillAndStroke(shape("Task_Versand"))).toEqual({
          fill: token("info-card"),
          stroke: token("info-card-border"),
        });
        expect(fillAndStroke(shape("Task_Rechnung"))).toEqual({
          fill: token("error-bg"),
          stroke: token("error-line"),
        });
        expect(fillAndStroke(shape("Task_Angebot"))).toEqual({
          fill: token("surface"),
          stroke: token("text-2"),
        });
        // A warning wins over the info colours of "not linked".
        expect(fillAndStroke(shape("Task_Kommissionieren"))).toEqual(warning);

        // The journey highlight wins over the finding's line; the card keeps its colour.
        await rerender({ xml: orderToCashXml, tasks, highlighted: ["Task_Auftrag"] });
        expect(fillAndStroke(shape("Task_Auftrag"))).toEqual({
          fill: token("warning-card"),
          stroke: token("accent-line"),
        });
      });
    },
  );
});

describe("highlight API", () => {
  test("highlights the given ids and follows prop changes in place", async () => {
    const importXML = vi.spyOn(NavigatedViewer.prototype, "importXML");
    const { container, rerender } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      highlighted: ["Task_Auftrag", "Flow_2", "Unknown_Id"],
    });
    const highlighted = (id: string) => gfx(container, id).classList.contains("c4v-bpmn-highlight");

    expect(highlighted("Task_Auftrag")).toBe(true);
    expect(highlighted("Flow_2")).toBe(true);
    expect(highlighted("Task_Angebot")).toBe(false);
    expect(
      screen.getByRole("button", { name: "Auftrag erfassen" }).getAttribute("aria-current"),
    ).toBe("true");

    await rerender({ xml: orderToCashXml, tasks: o2cTasks, highlighted: ["Task_Versand"] });
    expect(highlighted("Task_Auftrag")).toBe(false);
    expect(highlighted("Flow_2")).toBe(false);
    expect(highlighted("Task_Versand")).toBe(true);
    expect(
      screen.getByRole("button", { name: "Auftrag erfassen" }).getAttribute("aria-current"),
    ).toBeNull();

    await rerender({ xml: orderToCashXml, tasks: { ...o2cTasks }, highlighted: [] });
    expect(highlighted("Task_Versand")).toBe(false);
    expect(importXML).toHaveBeenCalledTimes(1);
  });

  test("re-imports when the xml changes and keeps the highlight", async () => {
    const importXML = vi.spyOn(NavigatedViewer.prototype, "importXML");
    const { container, rerender } = await renderBpmnView({
      xml: orderToCashXml,
      highlighted: ["Task_Rechnung"],
    });
    const renamed = orderToCashXml.replace('name="Rechnung stellen"', 'name="Faktura"');

    await rerender({ xml: renamed, highlighted: ["Task_Rechnung"] });
    expect(importXML).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Faktura" })).toBeTruthy();
    expect(gfx(container, "Task_Rechnung").classList.contains("c4v-bpmn-highlight")).toBe(true);
  });

  test("reports hover and click on tasks in the diagram", async () => {
    const onTaskHover = vi.fn();
    const onTaskSelect = vi.fn();
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      onTaskHover,
      onTaskSelect,
    });
    const task = gfx(container, "Task_Kommissionieren");

    fireEvent.mouseOver(task);
    expect(onTaskHover).toHaveBeenLastCalledWith("Task_Kommissionieren");
    fireEvent.click(task);
    expect(onTaskSelect).toHaveBeenCalledWith("Task_Kommissionieren");
    fireEvent.mouseOut(task);
    expect(onTaskHover).toHaveBeenLastCalledWith(null);

    // Lanes, events and flows are not tasks.
    fireEvent.mouseOver(gfx(container, "Lane_Versand"));
    fireEvent.click(gfx(container, "StartEvent_Anfrage"));
    fireEvent.mouseOver(gfx(container, "Flow_3"));
    expect(onTaskHover).toHaveBeenCalledTimes(2);
    expect(onTaskSelect).toHaveBeenCalledTimes(1);
  });

  test("keyboard focus reports hover, activation reports select", async () => {
    const onTaskHover = vi.fn();
    const onTaskSelect = vi.fn();
    await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks, onTaskHover, onTaskSelect });
    const button = screen.getByRole("button", { name: "Angebot erstellen" });

    fireEvent.focus(button);
    expect(onTaskHover).toHaveBeenLastCalledWith("Task_Angebot");
    fireEvent.click(button);
    expect(onTaskSelect).toHaveBeenCalledWith("Task_Angebot");
    fireEvent.blur(button);
    expect(onTaskHover).toHaveBeenLastCalledWith(null);
    expect(onTaskHover).toHaveBeenCalledTimes(2);
  });
});

describe("bpmn.io watermark", () => {
  test("is rendered, links to bpmn.io and is not hidden", async () => {
    const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
    const watermarks = container.querySelectorAll<HTMLAnchorElement>("a.bjs-powered-by");

    expect(watermarks).toHaveLength(1);
    const [watermark] = watermarks;
    expect(watermark?.href).toMatch(/^https?:\/\/bpmn\.io\/?$/);
    expect(watermark?.querySelector("svg")).toBeTruthy();
    for (const element of ancestors(watermark)) {
      expect(element.hidden).toBe(false);
      expect(element.style.display).not.toBe("none");
      expect(element.style.visibility).not.toBe("hidden");
      expect(element.style.opacity).not.toBe("0");
      expect(element.getAttribute("aria-hidden")).not.toBe("true");
    }
  });

  test.each(["light", "dark"] as const)(
    "stays visible with the stylesheets applied (%s)",
    async (theme) => {
      await withStylesheets(theme, async () => {
        const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
        const watermark = container.querySelector<HTMLElement>(".bjs-powered-by") ?? undefined;
        expect(watermark).toBeDefined();
        for (const element of ancestors(watermark)) {
          const computed = getComputedStyle(element);
          expect(computed.display).not.toBe("none");
          expect(computed.visibility).not.toBe("hidden");
          expect(computed.opacity).not.toBe("0");
        }
        // Its own colour is kept; the dark theme only adds a backdrop.
        expect(watermark?.style.color).toBe("rgb(64, 64, 64)");
      });
    },
  );

  test.each(["light", "dark"] as const)(
    "stays visible and above the finding chips (%s)",
    async (theme) => {
      await withStylesheets(theme, async () => {
        const { container } = await renderBpmnView({
          xml: orderToCashXml,
          tasks: withFindings({
            Task_Auftrag: [MEDIENBRUCH],
            Task_Versand: [MANUAL],
            Task_Rechnung: [MISSING],
          }),
        });
        const watermark = container.querySelector<HTMLElement>(".bjs-powered-by") ?? undefined;
        const root = container.querySelector(".bjs-container");
        expect(watermark?.parentElement).toBe(root);
        for (const element of ancestors(watermark)) {
          const computed = getComputedStyle(element);
          expect(computed.display).not.toBe("none");
          expect(computed.visibility).not.toBe("hidden");
          expect(computed.opacity).not.toBe("0");
        }
        // bpmn-js stacks the watermark at z-index 100 in the viewer root. The overlays (chips
        // included) open no stacking context of their own up to that root, so they paint below it.
        expect(watermark?.style.zIndex).toBe("100");
        const chips = findingChips(container);
        expect(chips).toHaveLength(3);
        for (const chip of chips) {
          for (const element of ancestors(chip)) {
            if (element === root) break;
            expect(["", "auto"], element.className).toContain(getComputedStyle(element).zIndex);
            expect(element.className).not.toMatch(/(?:^|\s)-?z-/);
          }
        }
        expect(watermark?.style.color).toBe("rgb(64, 64, 64)");
      });
    },
  );
});

describe("overlay boxes", () => {
  test("let pointer events through to the diagram, which reports hover and click", async () => {
    await withStylesheets("light", async () => {
      const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
      const boxes = container.querySelectorAll<HTMLElement>(".djs-overlay-c4v-bpmn-task");
      expect(boxes).toHaveLength(O2C_TASKS.length);
      for (const box of boxes) {
        expect(getComputedStyle(box).pointerEvents).toBe("none");
        const slot = box.querySelector<HTMLElement>(".c4v-bpmn-slot");
        expect(slot === null ? "" : getComputedStyle(slot).pointerEvents).toBe("none");
      }
    });
  });

  test("have the size of their task", async () => {
    const { viewer } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
    const registry = viewer.get<{ get(id: string): { width: number; height: number } | undefined }>(
      "elementRegistry",
    );
    for (const id of O2C_TASKS) {
      const shape = registry.get(id);
      if (!shape) throw new Error(`No actual example task ${id}`);
      const slot = document.querySelector<HTMLButtonElement>(
        `button[data-bpmn-id="${id}"]`,
      )?.parentElement;
      expect(slot?.style.width, id).toBe(`${shape.width}px`);
      expect(slot?.style.height, id).toBe(`${shape.height}px`);
    }
  });
});

describe("drill-down into collapsed sub-processes", () => {
  /** Two collapsed sub-processes, one without a name, each with its own plane. */
  const subProcessXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_Sub" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Sub" isExecutable="false">
    <bpmn:subProcess id="Sub_Bonitaet" name="Bonität prüfen">
      <bpmn:task id="Task_Auskunft" name="Auskunft einholen" />
    </bpmn:subProcess>
    <bpmn:subProcess id="Sub_Ohne_Name" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_Sub">
    <bpmndi:BPMNPlane id="Plane_Sub" bpmnElement="Process_Sub">
      <bpmndi:BPMNShape id="Sub_Bonitaet_di" bpmnElement="Sub_Bonitaet" isExpanded="false">
        <dc:Bounds x="100" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Sub_Ohne_Name_di" bpmnElement="Sub_Ohne_Name" isExpanded="false">
        <dc:Bounds x="300" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="Diagram_Bonitaet">
    <bpmndi:BPMNPlane id="Plane_Bonitaet" bpmnElement="Sub_Bonitaet">
      <bpmndi:BPMNShape id="Task_Auskunft_di" bpmnElement="Task_Auskunft">
        <dc:Bounds x="100" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="Diagram_Ohne_Name">
    <bpmndi:BPMNPlane id="Plane_Ohne_Name" bpmnElement="Sub_Ohne_Name" />
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
`;

  /** The drill-down buttons' titles, in diagram order. */
  function drilldownTitles(container: HTMLElement): (string | null)[] {
    return [...container.querySelectorAll(".bjs-drilldown")].map((button) =>
      button.getAttribute("title"),
    );
  }

  test("the button title is in German: '<name> öffnen', the id without a name", async () => {
    const { container } = await renderBpmnView({ xml: subProcessXml });
    expect(drilldownTitles(container)).toEqual(["Bonität prüfen öffnen", "Sub_Ohne_Name öffnen"]);
  });

  test("in English it is bpmn-js's 'Open <name>'", async () => {
    const { container } = await renderBpmnView({ xml: subProcessXml }, { locale: "en" });
    expect(drilldownTitles(container)).toEqual(["Open Bonität prüfen", "Open Sub_Ohne_Name"]);
  });

  test("a language switch retitles the buttons in place, without a new viewer", async () => {
    const destroy = vi.spyOn(NavigatedViewer.prototype, "destroy");
    const rendered = await renderBpmnView({ xml: subProcessXml });
    const buttons = [...rendered.container.querySelectorAll(".bjs-drilldown")];

    await rendered.switchLanguage("en");
    expect(drilldownTitles(rendered.container)).toEqual([
      "Open Bonität prüfen",
      "Open Sub_Ohne_Name",
    ]);
    expect([...rendered.container.querySelectorAll(".bjs-drilldown")]).toEqual(buttons);
    expect(destroy).not.toHaveBeenCalled();

    // A later import words the buttons in the new language too.
    await rendered.rerender({ xml: subProcessXml.replace("Bonität prüfen", "Bonität klären") });
    expect(drilldownTitles(rendered.container)).toEqual([
      "Open Bonität klären",
      "Open Sub_Ohne_Name",
    ]);
  });

  test("the viewer has bpmn-js's default modules; the one additional module translates", async () => {
    const { viewer } = await renderBpmnView({ xml: orderToCashXml });
    const plain = new NavigatedViewer();
    try {
      // `getModules` lists the defaults; the one additional module (the source test in
      // bpmn-modeler-view.test.tsx) only replaces the translate service.
      expect(viewer.getModules()).toEqual(plain.getModules());
      const translate = (instance: NavigatedViewer) =>
        instance.get<(text: string, values?: Record<string, string>) => string>("translate");
      expect(translate(viewer)("Open {element}", { element: "Rechnung" })).toBe("Rechnung öffnen");
      expect(translate(plain)("Open {element}", { element: "Rechnung" })).toBe("Open Rechnung");
    } finally {
      plain.destroy();
    }
  });
});

describe("lifecycle", () => {
  test("survives StrictMode's double effects with one viewer, one watermark", async () => {
    const destroy = vi.spyOn(NavigatedViewer.prototype, "destroy");
    const { container } = await renderBpmnView(
      { xml: orderToCashXml, tasks: o2cTasks, highlighted: ["Task_Auftrag"] },
      { strict: true },
    );

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll(".bjs-container")).toHaveLength(1);
    expect(container.querySelectorAll(".bjs-powered-by")).toHaveLength(1);
    expect(screen.getAllByRole("button")).toHaveLength(O2C_TASKS.length);
    expect(gfx(container, "Task_Auftrag").classList.contains("c4v-bpmn-highlight")).toBe(true);
  });

  test("destroys the viewer on unmount", async () => {
    const destroy = vi.spyOn(NavigatedViewer.prototype, "destroy");
    const { container, unmount } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: o2cTasks,
      highlighted: ["Task_Auftrag"],
    });

    unmount();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe("");
  });

  test("the legend can be turned off", async () => {
    await renderBpmnView({ xml: orderToCashXml, legend: false, label: "Order-to-Cash" });
    expect(screen.getByRole("figure", { name: "Order-to-Cash" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Legende" })).toBeNull();
  });
});

describe("import errors", () => {
  test("show a message instead of the diagram and report the error", async () => {
    const onError = vi.fn();
    await renderBpmnView({ xml: "<bpmn:definitions", onError });

    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    expect(screen.getByRole("alert").textContent).toBe(
      "Das BPMN-Diagramm konnte nicht geladen werden.",
    );
    expect(screen.queryByRole("list", { name: "Legende" })).toBeNull();
  });
});

/** Applies the stylesheets BpmnView imports (Vitest does not load CSS) in the given theme. */
async function withStylesheets(theme: "light" | "dark", run: () => Promise<void>): Promise<void> {
  const style = document.createElement("style");
  style.textContent = [designTokens, ...Object.values(bpmnStylesheets)].join("\n");
  document.head.append(style);
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    await run();
  } finally {
    style.remove();
    document.documentElement.classList.remove("dark");
  }
}

/** The badge rows above a task, top first. */
function badgeRows(button: HTMLElement): HTMLElement[] {
  return [...(button.parentElement?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
}

/** The chips in a task's systems row, with the "+n" chip. */
function systemChips(button: HTMLElement): HTMLElement[] {
  const row = button.parentElement?.querySelector('[data-chip="systems"]');
  return [...(row?.children ?? [])] as HTMLElement[];
}

/** The class names of an element (none for a missing one). */
function classes(element: Element | null | undefined): string[] {
  return [...(element?.classList ?? [])];
}

/** Visible "not linked" chips (the descriptions repeat the text in hidden elements). */
function markers(): HTMLElement[] {
  return screen.queryAllByText("Nicht verknüpft", { selector: "span:not([hidden])" });
}

/** The example's Medienbruch: the Angebot reaches the ERP without an interface (spec §13). */
const MEDIENBRUCH: BpmnTaskFinding = {
  severity: "warning",
  label: "Medienbruch",
  code: "C4V-PR-003",
};
const MANUAL: BpmnTaskFinding = { severity: "info", label: "Manuelle Übertragung" };
const MISSING: BpmnTaskFinding = { severity: "error", label: "Schritt fehlt", code: "C4V-PR-002" };

/** `o2cTasks` with the given findings per BPMN id. */
function withFindings(
  findings: Readonly<Record<string, readonly BpmnTaskFinding[]>>,
): BpmnTaskInfoMap {
  return Object.fromEntries(
    Object.entries(o2cTasks).map(([id, info]) => {
      const extra = findings[id];
      return [id, extra === undefined ? info : { ...info, findings: extra }];
    }),
  );
}

/** Finding chips on the tasks, in reading order (not the legend samples). */
function findingChips(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(".c4v-bpmn-slot [data-severity]")];
}

/** The severity markers bpmn-js has on a task's graphics. */
function findingMarkers(container: HTMLElement, id: string): string[] {
  return [...gfx(container, id).classList].filter((name) => name.startsWith("c4v-bpmn-finding-"));
}

/** Severities with a sample chip in the legend. */
function legendSeverities(): string[] {
  const legend = screen.getByRole("list", { name: /^Legend/ });
  return [...legend.querySelectorAll<HTMLElement>("[data-severity]")].map(
    (chip) => chip.dataset.severity ?? "",
  );
}

/** The fill and stroke a shape gets from its inline style and the stylesheets. */
function fillAndStroke(element: Element | null): { fill: string; stroke: string } {
  if (element === null) throw new Error("no shape");
  return { fill: resolved(element, "fill"), stroke: resolved(element, "stroke") };
}

function ancestors(element: HTMLElement | undefined): HTMLElement[] {
  const result: HTMLElement[] = [];
  for (let current = element; current !== undefined; ) {
    result.push(current);
    const parent = current.parentElement;
    current = parent === null ? undefined : parent;
  }
  return result;
}
