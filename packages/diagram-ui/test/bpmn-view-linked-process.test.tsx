// BpmnView's linked-process marker (`calls`, ADR-0048): `BpmnTaskInfo.linkedProcess` puts a neutral
// chip with an icon and the process's name into the step's top row, whatever the element's BPMN
// type, and the name into the step's description; the legend names the chip while a step has one.
// It is part of the model: unlike the comments, exports draw it (test/bpmn-export.test.tsx).
import type { BpmnTaskInfo } from "@c4visual/diagram-ui";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { o2cTasks, orderToCashXml, renderBpmnView } from "./bpmn-test-utils";

afterEach(() => {
  vi.restoreAllMocks();
});

const linkedProcess = { label: "Ware prüfen" };

function info(id: string): BpmnTaskInfo {
  const entry = o2cTasks[id];
  if (entry === undefined) throw new Error(`no task ${id}`);
  return entry;
}

function chipOf(container: HTMLElement, id: string): HTMLElement | null {
  const button = container.querySelector(`button[data-bpmn-id="${id}"]`);
  return (
    button?.closest(".c4v-bpmn-slot")?.querySelector<HTMLElement>('[data-chip="linkedProcess"]') ??
    null
  );
}

/** An exclusive gateway and an expanded sub-process, beside the example's events and tasks. */
const TYPES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="Definitions_Types" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Types" isExecutable="false">
    <bpmn:intermediateThrowEvent id="Event" name="Ware da" />
    <bpmn:exclusiveGateway id="Gateway" name="In Ordnung?" />
    <bpmn:callActivity id="Call" name="Prüfen lassen" />
    <bpmn:subProcess id="Sub" name="Einlagern"><bpmn:task id="Inner" name="Buchen" /></bpmn:subProcess>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Process_Types">
    <bpmndi:BPMNShape id="Event_di" bpmnElement="Event"><dc:Bounds x="100" y="100" width="36" height="36" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Gateway_di" bpmnElement="Gateway"><dc:Bounds x="200" y="93" width="50" height="50" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Call_di" bpmnElement="Call"><dc:Bounds x="300" y="78" width="100" height="80" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Sub_di" bpmnElement="Sub" isExpanded="true"><dc:Bounds x="450" y="40" width="300" height="180" /></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="Inner_di" bpmnElement="Inner"><dc:Bounds x="500" y="90" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

describe("BpmnView with linked processes", () => {
  test("an icon and the name in the top row, in the description and the legend", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: { ...o2cTasks, Task_Angebot: { ...info("Task_Angebot"), linkedProcess } },
    });
    const chip = chipOf(container, "Task_Angebot");
    expect(chip?.textContent).toBe("Ware prüfen");
    // Not colour alone, no finding, and part of an export.
    expect(chip?.querySelector("svg")).not.toBeNull();
    expect(chip?.className).not.toMatch(/(error|warning|info)-/);
    expect(chip?.hasAttribute("data-export-skip")).toBe(false);
    expect(chip?.parentElement?.dataset.row).toBe("findings");
    expect(container.querySelectorAll('.c4v-bpmn-slot [data-chip="linkedProcess"]')).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description:
          "beschrieben im Prozess „Ware prüfen“; CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
    const entry = screen
      .getByRole("list", { name: "Legende" })
      .querySelector('[data-legend="linkedProcess"]');
    expect(entry?.textContent).toBe("verknüpfter Prozess");
    expect(entry?.hasAttribute("data-export-skip")).toBe(false);
  });

  test("without a linked process: no chip and no legend entry", async () => {
    const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
    expect(container.querySelectorAll('[data-chip="linkedProcess"]')).toHaveLength(0);
    expect(container.querySelector('[data-legend="linkedProcess"]')).toBeNull();
  });

  test("only the icon beside a finding or a change; the name stays beside comments", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: {
        ...o2cTasks,
        Task_Angebot: {
          ...info("Task_Angebot"),
          linkedProcess,
          findings: [{ severity: "warning", label: "Medienbruch" }],
        },
        Task_Auftrag: { ...info("Task_Auftrag"), linkedProcess, comments: 2 },
        Task_Versand: { ...info("Task_Versand"), linkedProcess },
      },
      changes: { against: "main", elements: { Task_Versand: ["relinked"] } },
    });
    expect(chipOf(container, "Task_Angebot")?.textContent).toBe("");
    expect(chipOf(container, "Task_Angebot")?.querySelector("svg")).not.toBeNull();
    expect(chipOf(container, "Task_Versand")?.textContent).toBe("");
    expect(chipOf(container, "Task_Auftrag")?.textContent).toBe("Ware prüfen");
    // The icon never shrinks below its size; a name gives way instead.
    expect(chipOf(container, "Task_Angebot")?.classList).toContain("shrink-0");
    expect(chipOf(container, "Task_Versand")?.classList).toContain("shrink-0");
    expect(chipOf(container, "Task_Auftrag")?.classList).toContain("min-w-0");
    // The description names it in every case.
    for (const name of ["Angebot erstellen", "Auftrag erfassen", "Versand"]) {
      const button = screen.getByRole("button", { name: new RegExp(name) });
      const description = document.getElementById(button.getAttribute("aria-describedby") ?? "");
      expect(description?.textContent, name).toContain("beschrieben im Prozess „Ware prüfen“");
    }
  });

  test("the icon stands before change chips and findings, which wrap or are cut off instead", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: {
        ...o2cTasks,
        Task_Versand: { ...info("Task_Versand"), linkedProcess, comments: 1 },
        StartEvent_Anfrage: {
          systems: [],
          data: [],
          mapped: true,
          linkedProcess,
          findings: [{ severity: "warning", label: "Medienbruch" }],
        },
      },
      changes: { against: "main", elements: { Task_Versand: ["renamed", "relinked"] } },
    });
    const row = (id: string) =>
      [...(chipOf(container, id)?.parentElement?.children ?? [])].map(
        (chip) => (chip as HTMLElement).dataset.chip ?? chip.textContent,
      );
    expect(row("Task_Versand")).toEqual([
      "comments",
      "linkedProcess",
      "umbenannt",
      "neu verknüpft",
    ]);
    expect(row("StartEvent_Anfrage")).toEqual(["linkedProcess", "Medienbruch"]);
    // Change chips never shrink and two are wider than a task: that row wraps, no other does.
    const wraps = (id: string) =>
      chipOf(container, id)?.parentElement?.classList.contains("flex-wrap");
    expect(wraps("Task_Versand")).toBe(true);
    expect(wraps("StartEvent_Anfrage")).toBe(false);
    expect(chipOf(container, "StartEvent_Anfrage")?.classList).toContain("shrink-0");
  });

  test("events, gateways, call activities and sub-processes carry it too", async () => {
    const step = { systems: [], data: [], mapped: true, linkedProcess };
    const { container } = await renderBpmnView(
      { xml: TYPES_XML, tasks: { Event: step, Gateway: step, Call: step, Sub: step } },
      { locale: "en" },
    );
    // An event or a gateway is too narrow for the name: the icon, and the name in the description.
    expect(chipOf(container, "Event")?.textContent).toBe("");
    expect(chipOf(container, "Gateway")?.textContent).toBe("");
    expect(chipOf(container, "Call")?.textContent).toBe("Ware prüfen");
    expect(chipOf(container, "Sub")?.textContent).toBe("Ware prüfen");
    for (const name of ["Ware da", "In Ordnung?", "Prüfen lassen", "Einlagern"]) {
      expect(
        screen.getByRole("button", { name, description: "described in the process “Ware prüfen”" }),
      ).toBeTruthy();
    }
    expect(container.querySelector('[data-legend="linkedProcess"]')?.textContent).toBe(
      "linked process",
    );
  });
});
