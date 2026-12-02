import { expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { effectiveSessionDeadline, sessionCleanupDeadline } from "../src/ai/session-deadlines.ts";

const policy = defaultAiSettings().retention;
const first = new Date("2026-11-01T00:00:00Z");
const activity = new Date("2026-11-03T00:00:00Z");
const base = {
  firstStartedAt: first,
  lastParticipantActivityAt: activity,
  expiresAt: new Date("2027-12-01T00:00:00Z"),
};

test("active/paused idle and absolute deadlines use participant activity and never reset first start", () => {
  expect(effectiveSessionDeadline({ ...base, status: "active" }, policy).toISOString()).toBe(
    "2026-11-10T00:00:00.000Z",
  );
  expect(effectiveSessionDeadline({ ...base, status: "paused" }, policy).toISOString()).toBe(
    "2026-12-03T00:00:00.000Z",
  );
  const late = {
    ...base,
    lastParticipantActivityAt: new Date("2027-01-29T00:00:00Z"),
    status: "paused" as const,
  };
  expect(effectiveSessionDeadline(late, policy).toISOString()).toBe("2027-01-30T00:00:00.000Z");
});

test("a stored earlier deadline and lowered live policy are fail-closed; polling cannot extend either", () => {
  const row = { ...base, status: "active" as const, expiresAt: new Date("2026-11-05T00:00:00Z") };
  expect(effectiveSessionDeadline(row, policy)).toEqual(row.expiresAt);
  expect(
    effectiveSessionDeadline(
      { ...base, status: "active" },
      { ...policy, activeInactivityDays: 1 },
    ).toISOString(),
  ).toBe("2026-11-04T00:00:00.000Z");
  expect(effectiveSessionDeadline({ ...base, status: "invited" }, policy)).toEqual(base.expiresAt);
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
