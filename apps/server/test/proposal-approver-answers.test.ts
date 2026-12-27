import { afterEach, describe, expect, test, vi } from "vitest";
import { FAILED_CHECK_RETRY_MS } from "../src/proposals/approval-answers.ts";
import * as decisions from "../src/proposals/document-approval.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";
import { SCAN, useReportWorld } from "./reader-report-world.ts";

// What the lists and the mails are told about who decides while that cannot be worked out (#573). In a file of its own: it mocks.
vi.mock("../src/proposals/document-approval.ts", { spy: true });
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const world = useReportWorld();
afterEach(() => vi.mocked(decisions.documentApprovalAt).mockReset());

describe("a check that fails", () => {
  test("leaves the older answer, else the proposal to the Experts, and nobody waits; clients read „wird geprüft“", async () => {
    let now = Date.now();
    const w = await world({ deps: { now: () => new Date(now) } });
    const { proposals } = w.server.app;
    const judge = vi.mocked(decisions.documentApprovalAt);
    const real = judge.getMockImplementation();
    const failing = () => judge.mockRejectedValue(new Error("queue_timeout"));
    const look = async () => {
      await proposals.openForApproval();
      await proposals.approvalsSettled();
      const [one] = await proposals.openForApproval();
      const decided = await proposals.decided(one === undefined ? [] : [one.row]);
      return { answer: one?.answer, current: one?.current, decided: [...decided.values()] };
    };
    const shown = async () => {
      const { body } = await w.call(w.expert, "GET", "/api/v1/proposals");
      return (body as { proposals: { approval: { by: string } }[] }).proposals[0]?.approval.by;
    };

    failing();
    await w.propose(w.keyuser, { [SCAN]: "# Neu\n" });
    const stopgap = { expertsOnly: "content", failed: true };
    expect(await look()).toEqual({ answer: stopgap, current: true, decided: [stopgap] });
    expect(await shown()).toBe("checking");

    judge.mockReset();
    if (real) judge.mockImplementation(real);
    now += FAILED_CHECK_RETRY_MS;
    const lager = { department: "lager" };
    expect(await look()).toEqual({ answer: lager, current: true, decided: [lager] });
    expect(await shown()).toBe("department");

    failing();
    await w.commit(w.expert, { "catalog/teile.c4v": 'system neu "Neu" { category erp }\n' });
    // Marked for the mails: on the day of an upgrade an older answer must not use the silence up.
    const older = { ...lager, failed: true };
    expect(await look()).toEqual({ answer: lager, current: true, decided: [older] });
    expect(await shown()).toBe("checking");
  });
});
