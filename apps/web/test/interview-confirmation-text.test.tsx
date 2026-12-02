import type { OperationSummary, ProcessDraftSummary } from "@c4visual/model";
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { interviewLaneNames } from "../src/features/interviews/bpmn-lanes";
import { findingGroups, InterviewDraftFindings } from "../src/features/interviews/draft-findings";
import { interviewPreviewNames } from "../src/features/interviews/draft-names";
import {
  generalOpenPoints,
  InterviewPoints,
  interviewOperationText,
} from "../src/features/interviews/interview-evidence-text";
import { summaryLines } from "../src/features/interviews/summary-lines";
import { createI18n } from "../src/i18n";
import { CHAT_OPEN_POINTS, CHAT_PREVIEW, CHAT_PROCESS_SUMMARIES } from "./interview-chat-fixture";

// The participant's confirmation and draft in words, after the live run of 2026-11-17: no
// placeholder names, no lane or step ids, each open point and each finding listed once.

const NAMES = interviewPreviewNames(CHAT_PREVIEW);
const takeover = (lane: string, performer: string): OperationSummary => ({
  op: "setLanePerformer",
  params: { process: "process:fulfil", lane, performer },
});
/** The fixture's process summaries as stored before lane labels: no `laneNames`. */
const UNLABELLED: ProcessDraftSummary[] = CHAT_PROCESS_SUMMARIES.map(
  ({ laneNames: _dropped, ...summary }) => summary,
);

describe("names from the draft", () => {
  test("the draft's drawings name their lanes, per process", async () => {
    const lanes = await interviewLaneNames(CHAT_PREVIEW.bpmn);
    expect(lanes["process:fulfil"]).toMatchObject({ Clerk: "Clerk", Assistant: "Assistant role" });
  });

  test.each([
    ["de", "Clerk übernimmt die Lane Assistant role in Fulfil order"],
    ["en", "Clerk takes over the lane Assistant role in Fulfil order"],
  ] as const)(
    "a lane takeover names the lane its drawing names when no summary does (%s)",
    async (locale, expected) => {
      const { t } = createI18n(locale);
      const lanes = await interviewLaneNames(CHAT_PREVIEW.bpmn);
      const text = interviewOperationText(
        takeover("Assistant", "role:sales.clerk"),
        NAMES,
        "keyuser",
        t,
        locale,
        UNLABELLED,
        {},
        lanes,
      );
      expect(text).toBe(expected);
    },
  );

  test.each([
    ["de", "Einen Schritt aus Fulfil order entfernen", "Clerk übernimmt eine Lane in Fulfil order"],
    ["en", "Remove a step from Fulfil order", "Clerk takes over a lane in Fulfil order"],
  ] as const)(
    "a removed step and an unnamed lane read without a name, never a placeholder or an id (%s)",
    (locale, removed, lane) => {
      const { t } = createI18n(locale);
      const removeStep: OperationSummary = {
        op: "removeStep",
        params: { process: "process:fulfil", step: "Task_Removed_7" },
      };
      const step = interviewOperationText(removeStep, NAMES, "keyuser", t, locale);
      const unnamed = interviewOperationText(
        takeover("Lane_Unknown_3", "role:sales.clerk"),
        NAMES,
        "keyuser",
        t,
        locale,
      );
      expect(step).toBe(removed);
      expect(unnamed).toBe(lane);
      for (const text of [step, unnamed])
        expect(text).not.toMatch(/Task_Removed_7|Lane_Unknown_3|verfügbaren|available name/);
    },
  );
});

const LANES = await interviewLaneNames(CHAT_PREVIEW.bpmn);

describe("the confirmation's lines", () => {
  const { t } = createI18n("de");
  const lanes = LANES;
  const render = (summary: OperationSummary) => ({
    text: interviewOperationText(summary, NAMES, "keyuser", t, "de", [], {}, lanes),
  });

  test("a lane takeover a later one of the same lane replaces is left out", () => {
    const lines = summaryLines(
      [takeover("Clerk", "role:sales.assistant"), takeover("Clerk", "role:sales.clerk")],
      render,
      t,
    );
    expect(lines.map((line) => line.text)).toEqual([
      "Clerk übernimmt die Lane Clerk in Fulfil order",
    ]);
  });

  test("equal lines are shown once; different operations that read the same are counted", () => {
    const remove = (step: string): OperationSummary => ({
      op: "removeStep",
      params: { process: "process:fulfil", step },
    });
    const link: OperationSummary = {
      op: "linkStep",
      params: { process: "process:fulfil", step: "Capture", system: "element:erp" },
    };
    const lines = summaryLines([link, remove("Gone_1"), { ...link }, remove("Gone_2")], render, t);
    expect(lines.map((line) => line.text)).toEqual([
      "Schritt Capture order in Fulfil order mit ERP verknüpfen",
      "Einen Schritt aus Fulfil order entfernen (2×)",
    ]);
  });
});

describe("open points", () => {
  test("a process's own points are not listed again among the general ones", () => {
    const general = { kind: "unsupported", reason: "other", statement: "General" } as const;
    expect(generalOpenPoints([general, ...CHAT_OPEN_POINTS], CHAT_PROCESS_SUMMARIES)).toEqual([
      general,
    ]);
  });

  test("„Offene Punkte“ shows each point once, under its process", () => {
    const i18n = createI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <section aria-label="points">
          <InterviewPoints
            points={[...CHAT_OPEN_POINTS]}
            summaries={CHAT_PROCESS_SUMMARIES}
            names={NAMES}
            audience="keyuser"
          />
        </section>
      </I18nextProvider>,
    );
    const region = screen.getByRole("region", { name: "points" });
    const statement = "A repeated return needs clarification.";
    expect(region.textContent?.split(statement)).toHaveLength(2);
    expect(region.textContent).not.toContain("No open points");
  });
});

describe("findings", () => {
  const finding = (code: `C4V-${string}`) => ({ code, severity: "warning" as const });

  test("„schon vorher vorhanden“ leaves out the findings the draft introduces", () => {
    const groups = findingGroups({
      current: [finding("C4V-PR-003"), finding("C4V-PR-003"), finding("C4V-MD-001")],
      introduced: [finding("C4V-PR-003")],
      resolved: [finding("C4V-SYS-001")],
    });
    expect(groups.introduced).toEqual([finding("C4V-PR-003")]);
    expect(groups.inherited).toEqual([finding("C4V-PR-003"), finding("C4V-MD-001")]);
    expect(groups.resolved).toEqual([finding("C4V-SYS-001")]);
  });

  test.each(["de", "en"] as const)(
    "each finding is listed once, and one line explains the three groups (%s)",
    (locale) => {
      const i18n = createI18n(locale);
      const preview = {
        ...CHAT_PREVIEW,
        findings: {
          current: [finding("C4V-PR-003"), finding("C4V-MD-001")],
          introduced: [finding("C4V-PR-003")],
          resolved: [],
          names: {},
          steps: {},
        },
      };
      const { container } = render(
        <I18nextProvider i18n={i18n}>
          <InterviewDraftFindings preview={preview} />
        </I18nextProvider>,
      );
      const group = (state: string) =>
        container.querySelector(`[data-finding-state="${state}"]`) as HTMLElement;
      expect(within(group("introduced")).getAllByRole("listitem")).toHaveLength(1);
      expect(within(group("inherited")).getAllByRole("listitem")).toHaveLength(1);
      expect(within(group("resolved")).queryAllByRole("listitem")).toHaveLength(0);
      expect(group("introduced").textContent).toContain(
        locale === "de" ? "1 neu durch den Entwurf" : "1 new from the draft",
      );
      expect(group("inherited").textContent).toContain(
        locale === "de" ? "1 schon vorher vorhanden" : "1 already present before",
      );
      expect(container.textContent).toContain(
        locale === "de" ? "„neu“ entsteht durch den Entwurf" : "“new” come from the draft",
      );
    },
  );
});
