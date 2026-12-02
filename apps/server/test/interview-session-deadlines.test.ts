import { expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import {
  effectiveStartedDeadline,
  sessionCleanupDeadline,
  startedSessionDeadline,
} from "../src/ai/session-deadlines.ts";

const policy = defaultAiSettings().retention;
const first = new Date("2026-11-01T00:00:00Z");
const activity = new Date("2026-11-03T00:00:00Z");
const base = {
  firstStartedAt: first,
  lastParticipantActivityAt: activity,
  expiresAt: new Date("2027-12-01T00:00:00Z"),
  deadlineKind: "idle" as const,
};

test("active/paused idle and absolute deadlines use participant activity and never reset first start", () => {
  expect(startedSessionDeadline(first, activity, false, policy)).toEqual({
    expiresAt: new Date("2026-11-10T00:00:00.000Z"),
    deadlineKind: "idle",
  });
  expect(startedSessionDeadline(first, activity, true, policy)).toEqual({
    expiresAt: new Date("2026-12-03T00:00:00.000Z"),
    deadlineKind: "idle",
  });
  expect(startedSessionDeadline(first, new Date("2027-01-29T00:00:00Z"), true, policy)).toEqual({
    expiresAt: new Date("2027-01-30T00:00:00.000Z"),
    deadlineKind: "absolute",
  });
});

test("the live deadline takes its retention from the status: paused keeps the paused window", () => {
  expect(effectiveStartedDeadline({ ...base, status: "active" }, policy)).toEqual({
    expiresAt: new Date("2026-11-10T00:00:00.000Z"),
    deadlineKind: "idle",
  });
  expect(effectiveStartedDeadline({ ...base, status: "confirmed" }, policy)).toEqual({
    expiresAt: new Date("2026-11-10T00:00:00.000Z"),
    deadlineKind: "idle",
  });
  expect(effectiveStartedDeadline({ ...base, status: "paused" }, policy)).toEqual({
    expiresAt: new Date("2026-12-03T00:00:00.000Z"),
    deadlineKind: "idle",
  });
});

test("a stored earlier deadline keeps its kind and lowered live policy is fail-closed; polling cannot extend either", () => {
  const stored = new Date("2026-11-05T00:00:00Z");
  for (const status of ["active", "paused"] as const)
    expect(
      effectiveStartedDeadline(
        { ...base, status, expiresAt: stored, deadlineKind: "absolute" },
        policy,
      ),
    ).toEqual({ expiresAt: stored, deadlineKind: "absolute" });
  expect(
    effectiveStartedDeadline({ ...base, status: "active" }, { ...policy, activeInactivityDays: 1 }),
  ).toEqual({ expiresAt: new Date("2026-11-04T00:00:00.000Z"), deadlineKind: "idle" });
  expect(
    effectiveStartedDeadline({ ...base, status: "active", firstStartedAt: null }, policy),
  ).toEqual({ expiresAt: new Date(0), deadlineKind: "absolute" });
});

test("terminal cleanup counts from the actual logical end, while submitted data waits for real proposal closure", () => {
  const endedAt = new Date("2026-11-05T00:00:00Z");
  for (const status of ["cancelled", "expired", "abandoned"] as const) {
    expect(
      sessionCleanupDeadline(
        { status, terminalAt: endedAt, proposalClosedAt: null },
        policy,
      )?.toISOString(),
    ).toBe("2026-12-05T00:00:00.000Z");
  }
  expect(
    sessionCleanupDeadline(
      { status: "submitted", terminalAt: endedAt, proposalClosedAt: null },
      policy,
    ),
  ).toBeNull();
  expect(
    sessionCleanupDeadline(
      {
        status: "submitted",
        terminalAt: endedAt,
        proposalClosedAt: new Date("2026-12-01T00:00:00Z"),
      },
      policy,
    )?.toISOString(),
  ).toBe("2027-03-01T00:00:00.000Z");
  expect(
    sessionCleanupDeadline({ status: "active", terminalAt: null, proposalClosedAt: null }, policy),
  ).toBeNull();
});
