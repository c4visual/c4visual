import { beforeEach, vi } from "vitest";
import { ApprovalAnswers } from "../src/proposals/approval-answers.ts";

/**
 * For a file that counts the git processes of requests, or compares a proposal's answers before and after: a list or detail still reads the kept answers of who approves each
 * proposal (ADR-0051), but the missing ones are not worked out. That work runs behind the answer, beside whatever the test
 * counts next; so what is counted is the request's own, whichever machine it runs on.
 */
export function useHeldApprovals(): void {
  beforeEach(() => {
    vi.spyOn(ApprovalAnswers.prototype as unknown as { ask(): void }, "ask").mockImplementation(
      () => {},
    );
    vi.spyOn(ApprovalAnswers.prototype, "refsMoved").mockImplementation(() => {});
  });
}
