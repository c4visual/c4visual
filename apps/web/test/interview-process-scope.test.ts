import { expect, test } from "vitest";
import { parseInviteSearch, processInterviewSearch } from "../src/features/interviews/invite-link";
import { outsideInterviewProcess } from "../src/features/interviews/process-scope";

// The process interview's deep link and the review's mark (ADR-0017, 2026-12-12).

test("the deep link keeps a well-formed department and process and drops anything else", () => {
  expect(
    parseInviteSearch({ inviteDepartment: "org:vertrieb", inviteProcess: "process:o2c" }),
  ).toEqual({ inviteDepartment: "org:vertrieb", inviteProcess: "process:o2c" });
  expect(
    parseInviteSearch({ inviteDepartment: "org:a.b", inviteProcess: "role:x.y", compare: "main" }),
  ).toEqual({ inviteDepartment: undefined, inviteProcess: undefined });
  expect(processInterviewSearch("process:o2c", "org:vertrieb")).toEqual({
    inviteDepartment: "org:vertrieb",
    inviteProcess: "process:o2c",
  });
});

test("an operation is outside the interview's process when it changes or adds another process", () => {
  const on = (process: string) => ({ op: "linkStep" as const, params: { process, step: "a" } });
  expect(outsideInterviewProcess(on("process:o2c"), "process:o2c")).toBe(false);
  expect(outsideInterviewProcess(on("process:p2p"), "process:o2c")).toBe(true);
  expect(
    outsideInterviewProcess(
      { op: "addProcess", params: { department: "org:vertrieb", name: "Neu" } },
      "process:o2c",
    ),
  ).toBe(true);
  expect(
    outsideInterviewProcess(
      { op: "addRole", params: { department: "org:vertrieb", name: "Rolle" } },
      "process:o2c",
    ),
  ).toBe(false);
  // An element-keyed operation on another process is outside it too (#426).
  const describe = (element: string) => ({
    op: "setDescription" as const,
    params: { element, description: "x" },
  });
  expect(outsideInterviewProcess(describe("process:p2p"), "process:o2c")).toBe(true);
  expect(outsideInterviewProcess(describe("process:o2c"), "process:o2c")).toBe(false);
  expect(outsideInterviewProcess(describe("element:erp"), "process:o2c")).toBe(false);
  // A department interview marks nothing.
  expect(outsideInterviewProcess(on("process:p2p"), null)).toBe(false);
});
