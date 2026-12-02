// One severity look: the canvas badges and legend and the BPMN finding chips and legend draw
// the icons and chip colours of src/shared/severity.tsx, and no other source defines its own.
import type { Severity } from "@c4visual/model";
import type { ViewBadge } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { BpmnLegend, findingChipClass, unmappedChipClass } from "../src/bpmn/task-overlay";
import { Badges } from "../src/canvas/badges";
import { SEVERITY_CHIP } from "../src/shared/severity";
import { renderWithI18n } from "./i18n";
import { stripComments } from "./strip-comments";

const SEVERITIES = ["error", "warning", "info"] as const satisfies readonly Severity[];

const SHARED = "../src/shared/severity.tsx";

const scripts = import.meta.glob<string>("../src/**/*.{ts,tsx}", {
  eager: true,
  import: "default",
  query: "?raw",
});

/** The sources whose code contains the text: comments may describe the shapes. */
function filesWith(text: string): string[] {
  return Object.entries(scripts)
    .filter(([, source]) => stripComments(source, "script").includes(text))
    .map(([file]) => file)
    .sort();
}

function badge(severity: Severity): ViewBadge {
  return {
    id: `badge:${severity}`,
    kind: "finding",
    target: "element:erp",
    label: { key: "views.badge.finding", params: { code: "C4V-OT-001", count: 1 } },
    count: 1,
    code: "C4V-OT-001",
    severity,
  };
}

describe("one shared severity module", () => {
  test("only src/shared/severity.tsx draws severity icons and defines the chip colours", () => {
    expect(Object.keys(scripts)).toContain(SHARED);
    for (const text of [
      "data-severity-icon",
      'd="M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z"',
      'd="M8 1.8 15 14H1z"',
      'r="6.5"',
      ...Object.values(SEVERITY_CHIP),
    ]) {
      expect(filesWith(text), text).toEqual([SHARED]);
    }
  });

  test("canvas and BPMN import it", () => {
    const importers = filesWith('from "../shared/severity"');
    expect(importers).toEqual(
      expect.arrayContaining([
        "../src/bpmn/task-overlay.tsx",
        "../src/canvas/badges.tsx",
        "../src/canvas/legend.tsx",
      ]),
    );
  });

  test("every severity has its own shape", () => {
    const { container } = renderWithI18n(<Badges badges={SEVERITIES.map(badge)} />);
    const shapes = SEVERITIES.map(
      (severity) => container.querySelector(`svg[data-severity-icon="${severity}"]`)?.innerHTML,
    );
    expect(shapes.every((shape) => shape !== undefined && shape !== "")).toBe(true);
    expect(new Set(shapes).size).toBe(SEVERITIES.length);
  });

  test("canvas badges and BPMN chips draw the same icon and colours per severity", () => {
    const canvas = renderWithI18n(<Badges badges={SEVERITIES.map(badge)} />).container;
    const bpmn = renderWithI18n(<BpmnLegend severities={SEVERITIES} />).container;
    for (const severity of SEVERITIES) {
      const selector = `[data-severity="${severity}"]`;
      const canvasChip = canvas.querySelector<HTMLElement>(selector);
      const bpmnChip = bpmn.querySelector<HTMLElement>(selector);
      const icon = (chip: HTMLElement | null) =>
        chip?.querySelector(`svg[data-severity-icon="${severity}"]`)?.outerHTML;
      expect(icon(canvasChip), severity).toBeDefined();
      expect(icon(bpmnChip), severity).toBe(icon(canvasChip));
      for (const name of SEVERITY_CHIP[severity].split(" ")) {
        expect(canvasChip?.classList.contains(name), `canvas ${name}`).toBe(true);
        expect(bpmnChip?.classList.contains(name), `bpmn ${name}`).toBe(true);
      }
      expect(findingChipClass[severity].split(" ")).toEqual(
        expect.arrayContaining(SEVERITY_CHIP[severity].split(" ")),
      );
    }
  });

  test('the BPMN "not linked" marker is an info chip with the info icon', () => {
    const bpmn = renderWithI18n(<BpmnLegend severities={["info"]} />).container;
    const icons = [...bpmn.querySelectorAll('svg[data-severity-icon="info"]')].map(
      (icon) => icon.outerHTML,
    );
    // The marker's icon and the info sample's icon.
    expect(icons).toHaveLength(2);
    expect(new Set(icons).size).toBe(1);
    expect(unmappedChipClass.split(" ")).toEqual(
      expect.arrayContaining(SEVERITY_CHIP.info.split(" ")),
    );
  });
});
