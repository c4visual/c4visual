import { describe, expect, test } from "vitest";
import {
  AUDIT_EVENT_TYPES,
  AuditValueStreamReportSchedule,
  ROUTES,
  SetValueStreamReportScheduleRequest,
  VALUE_STREAM_REPORT_RUN_REASONS,
  VALUE_STREAM_REPORT_WEEKDAYS,
  ValueStreamReportSchedule,
  ValueStreamReportSchedulesResponse,
} from "../src/index";

const AT = "2026-12-14T00:00:00.000Z";

describe("value stream report schedules (#398)", () => {
  test("the routes: admins only, from a login session", () => {
    for (const name of ["valueStreamReportSchedules", "setValueStreamReportSchedule"] as const) {
      const route = ROUTES[name];
      expect([route.path, route.role, route.tokenScope]).toEqual([
        "/api/v1/admin/value-stream-report-schedules",
        "admin",
        "none",
      ]);
    }
    expect(ROUTES.setValueStreamReportSchedule.method).toBe("PUT");
  });

  test("a schedule is weekly on an ISO weekday, or off", () => {
    expect(VALUE_STREAM_REPORT_WEEKDAYS).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(
      SetValueStreamReportScheduleRequest.safeParse({ valueStream: "valueStream:o2c", weekday: 1 })
        .success,
    ).toBe(true);
    expect(
      SetValueStreamReportScheduleRequest.safeParse({
        valueStream: "valueStream:o2c",
        weekday: null,
      }).success,
    ).toBe(true);
    for (const weekday of [0, 8, 1.5, "1"]) {
      expect(
        SetValueStreamReportScheduleRequest.safeParse({ valueStream: "valueStream:o2c", weekday })
          .success,
      ).toBe(false);
    }
    expect(
      SetValueStreamReportScheduleRequest.safeParse({
        valueStream: "valueStream:o2c",
        weekday: 1,
        hour: 3,
      }).success,
    ).toBe(false);
  });

  test("the list carries each schedule's last check", () => {
    const schedule = {
      valueStream: "valueStream:o2c",
      weekday: 1,
      updatedAt: AT,
      nextRunAt: AT,
      lastRun: { at: AT, outcome: "skipped", reason: "report_month", report: null },
    };
    expect(ValueStreamReportSchedule.safeParse(schedule).success).toBe(true);
    expect(
      ValueStreamReportSchedule.safeParse({
        ...schedule,
        lastRun: { ...schedule.lastRun, reason: "tired" },
      }).success,
    ).toBe(false);
    expect(
      ValueStreamReportSchedulesResponse.safeParse({
        schedules: [schedule],
        active: true,
        mail: false,
      }).success,
    ).toBe(true);
    expect(VALUE_STREAM_REPORT_RUN_REASONS).toContain("disabled");
    expect(VALUE_STREAM_REPORT_RUN_REASONS).toContain("provider");
  });

  test("the audit event names the value stream and the weekday only", () => {
    expect(AUDIT_EVENT_TYPES).toContain("value-stream-report-schedule");
    expect(
      AuditValueStreamReportSchedule.parse({ valueStream: "valueStream:o2c", weekday: null }),
    ).toEqual({ valueStream: "valueStream:o2c", weekday: null });
  });
});
