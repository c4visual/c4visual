// BpmnView's open-comment markers (ADR-0044): `BpmnTaskInfo.comments` puts a neutral chip with a
// speech bubble and the count into the step's top row and the count into its description; the
// legend names the chip while a step has one. Comments are app data: an export never draws them
// (`data-export-skip`).
import { taskOverlays } from "@c4visual/diagram-ui";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { o2cTasks, orderToCashXml, renderBpmnView } from "./bpmn-test-utils";

afterEach(() => {
  vi.restoreAllMocks();
});

function info(id: string) {
  const entry = o2cTasks[id];
  if (entry === undefined) throw new Error(`no task ${id}`);
  return entry;
}

describe("BpmnView with open comments", () => {
  test("a comment chip with the count, first in the top row, in the description and the legend", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: { ...o2cTasks, Task_Angebot: { ...info("Task_Angebot"), comments: 2 } },
    });
    const chips = [
      ...container.querySelectorAll<HTMLElement>('.c4v-bpmn-slot [data-chip="comments"]'),
    ];
    expect(chips.map((chip) => chip.textContent)).toEqual(["2"]);
    const [chip] = chips;
    expect(chip?.parentElement?.dataset.row).toBe("findings");
    expect(chip?.hasAttribute("data-export-skip")).toBe(true);
    expect(chip?.className).not.toMatch(/(error|warning|info)-/);
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description: "2 offene Kommentare; CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
    const legend = screen.getByRole("list", { name: "Legende" });
    expect(legend.querySelector('[data-legend="comments"]')?.textContent).toBe("offene Kommentare");
  });

  test("without comments: no chip and no legend entry; counts below one show none", async () => {
    const { container } = await renderBpmnView({ xml: orderToCashXml, tasks: o2cTasks });
    expect(container.querySelectorAll('[data-chip="comments"]')).toHaveLength(0);
    expect(
      screen.getByRole("list", { name: "Legende" }).querySelector('[data-legend="comments"]'),
    ).toBeNull();
    const node = { id: "a", x: 0, y: 0, width: 1, height: 1, task: true };
    const empty = { systems: [], data: [], mapped: true };
    expect(taskOverlays([node], { a: { ...empty, comments: -1 } })[0]?.comments).toBe(0);
    expect(taskOverlays([node], { a: { ...empty, comments: 3 } })[0]?.comments).toBe(3);
  });
});

describe("BpmnView with documents of the steps (ADR-0049, #561)", () => {
  test("a mark of its own beside the comments, in the description and the legend, never in an export", async () => {
    const { container } = await renderBpmnView({
      xml: orderToCashXml,
      tasks: { ...o2cTasks, Task_Angebot: { ...info("Task_Angebot"), comments: 2, documents: 1 } },
    });
    const chip = container.querySelector<HTMLElement>('.c4v-bpmn-slot [data-chip="documents"]');
    const comments = container.querySelector<HTMLElement>('.c4v-bpmn-slot [data-chip="comments"]');
    expect(container.querySelectorAll('.c4v-bpmn-slot [data-chip="documents"]')).toHaveLength(1);
    expect(comments?.nextElementSibling).toBe(chip);
    // Without a number and with another icon: no second count beside the comments'.
    expect(chip?.textContent).toBe("");
    expect(chip?.querySelector("svg")?.innerHTML).not.toBe(
      comments?.querySelector("svg")?.innerHTML,
    );
    expect(chip?.hasAttribute("data-export-skip")).toBe(true);
    expect(chip?.className).not.toMatch(/(error|warning|info)-/);
    expect(
      screen.getByRole("button", {
        name: "Angebot erstellen",
        description: "2 offene Kommentare; 1 Anleitung; CRM; liest: Kundenstamm; schreibt: Angebot",
      }),
    ).toBeTruthy();
    const entry = screen
      .getByRole("list", { name: "Legende" })
      .querySelector<HTMLElement>('[data-legend="documents"]');
    expect(entry?.textContent).toBe("Anleitung vorhanden");
    expect(entry?.hasAttribute("data-export-skip")).toBe(true);
  });

  test("a drawn task that only has a document stays unlinked", () => {
    const node = { id: "a", x: 0, y: 0, width: 1, height: 1, task: true };
    const [overlay] = taskOverlays([node], { a: { systems: [], data: [], documents: 1 } });
    expect(overlay).toMatchObject({ documents: 1, unmapped: true });
  });
});
