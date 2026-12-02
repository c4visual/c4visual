import { ProposalTitle } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { interviewProposalTitle } from "../src/ai/interview-proposal-title.ts";

describe("interview proposal title metadata", () => {
  test("normalizes only the one-line title and falls back to the department ID for a blank name", () => {
    expect(interviewProposalTitle("  Sales\nSupport  ", "sales")).toBe("Interview: Sales Support");
    expect(interviewProposalTitle("\n  ", "sales")).toBe("Interview: sales");
  });
  test("a non-BMP codepoint crossing the UTF-16 cutoff is omitted whole", () => {
    const title = interviewProposalTitle(`${"a".repeat(108)}😀`, "sales");
    expect(title).toBe(`Interview: ${"a".repeat(108)}`);
    expect(title).toHaveLength(119);
    expect(title.isWellFormed()).toBe(true);
    expect(ProposalTitle.parse(title)).toBe(title);
  });
  test("a non-BMP codepoint ending exactly at the cutoff stays whole", () => {
    const title = interviewProposalTitle(`${"a".repeat(107)}😀`, "sales");
    expect(title).toBe(`Interview: ${"a".repeat(107)}😀`);
    expect(title).toHaveLength(120);
    expect(title.isWellFormed()).toBe(true);
  });
  test("the limit counts UTF-16 units, never 120 codepoints", () => {
    const title = interviewProposalTitle("😀".repeat(100), "sales");
    expect(title).toBe(`Interview: ${"😀".repeat(54)}`);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.isWellFormed()).toBe(true);
  });
  test("long ASCII names retain the original 120-unit bound", () => {
    const title = interviewProposalTitle("a".repeat(200), "sales");
    expect(title).toBe(`Interview: ${"a".repeat(109)}`);
    expect(title).toHaveLength(120);
  });
});
