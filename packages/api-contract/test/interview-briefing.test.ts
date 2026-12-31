import {
  AuditBriefing,
  AuditEntry,
  BriefingOrgKey,
  CreateInterviewInvitationRequest,
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTES_MAX,
  INTERVIEW_FOCUS_AREAS,
  INTERVIEW_FOCUS_NOTE_MAX,
  INTERVIEW_ORG_NOTES_MAX_BYTES,
  InterviewBriefingResponse,
  InterviewBriefingVersionParams,
  InterviewFocus,
  ROUTES,
  UpdateInterviewBriefingRequest,
  utf8Bytes,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

describe("the interview's project briefing (ADR-0017, 2026-11-16)", () => {
  test("its routes are admin and session only, the interview reads it on the server", () => {
    for (const name of [
      "interviewBriefing",
      "interviewBriefingVersion",
      "updateInterviewBriefing",
      "restoreInterviewBriefing",
      "resetInterviewBriefing",
    ] as const)
      expect(ROUTES[name], name).toMatchObject({ role: "admin", tokenScope: "none" });
    expect(ROUTES.interviewBriefingVersion.errors).toEqual(["not_found"]);
    expect(ROUTES.restoreInterviewBriefing.errors).toEqual(["not_found", "conflict"]);
  });

  test("counts UTF-8 bytes as Node's Buffer.byteLength does", () => {
    const lone = String.fromCharCode(0xd800);
    const low = String.fromCharCode(0xdc00);
    const cases: [string, number][] = [
      ["", 0],
      ["abc", 3],
      ["Stückliste", 11],
      ["€", 3],
      ["😀", 4],
      [`a${lone}b`, 5],
      [low, 3],
      [`x${lone}`, 4],
    ];
    for (const [text, bytes] of cases) expect(utf8Bytes(text), JSON.stringify(text)).toBe(bytes);
  });

  test("the briefing and each note are bounded in UTF-8 bytes, not characters", () => {
    const ok = UpdateInterviewBriefingRequest.safeParse({
      briefing: "a".repeat(INTERVIEW_BRIEFING_MAX_BYTES),
      departmentNotes: [
        { department: "org:einkauf", note: "x".repeat(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES) },
      ],
    });
    expect(ok.success).toBe(true);
    // "ä" is two bytes: half the characters already fill the limit.
    const umlauts = "ä".repeat(INTERVIEW_BRIEFING_MAX_BYTES / 2 + 1);
    expect(utf8Bytes(umlauts)).toBeGreaterThan(INTERVIEW_BRIEFING_MAX_BYTES);
    for (const body of [
      { briefing: umlauts, departmentNotes: [] },
      { briefing: "a".repeat(INTERVIEW_BRIEFING_MAX_BYTES + 1), departmentNotes: [] },
      {
        briefing: "",
        departmentNotes: [
          { department: "org:einkauf", note: "x".repeat(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES + 1) },
        ],
      },
    ])
      expect(UpdateInterviewBriefingRequest.safeParse(body).success).toBe(false);
  });

  test("refuses NUL, empty notes, nested or repeated departments and too many notes", () => {
    const note = (department: string, text = "Lieferantenbewertung") => ({
      department,
      note: text,
    });
    for (const body of [
      { briefing: `a${String.fromCharCode(0)}b`, departmentNotes: [] },
      { briefing: "", departmentNotes: [note("org:einkauf", "   ")] },
      { briefing: "", departmentNotes: [note("org:einkauf.team")] },
      { briefing: "", departmentNotes: [note("einkauf")] },
      { briefing: "", departmentNotes: [note("org:einkauf"), note("org:einkauf")] },
      {
        briefing: "",
        departmentNotes: Array.from({ length: INTERVIEW_DEPARTMENT_NOTES_MAX + 1 }, (_, i) =>
          note(`org:d${i}`),
        ),
      },
      { briefing: "", departmentNotes: [], extra: true },
    ])
      expect(UpdateInterviewBriefingRequest.safeParse(body).success, JSON.stringify(body)).toBe(
        false,
      );
    expect(
      UpdateInterviewBriefingRequest.safeParse({ briefing: "", departmentNotes: [] }).success,
    ).toBe(true);
  });

  test("a note's key is any org key with a plain id: department, site, legal entity, company", () => {
    const body = (department: string) => ({
      briefing: "",
      departmentNotes: [{ department, note: "Hinweis" }],
    });
    for (const key of ["org:produktion", "org:werk_a", "org:mf_gmbh", "org:muster"])
      expect(UpdateInterviewBriefingRequest.safeParse(body(key)).success, key).toBe(true);
    expect(BriefingOrgKey.safeParse("org:werk_a").success).toBe(true);
    for (const key of ["element:erp", "process:order", "role:einkauf.clerk", "org:", "werk_a"])
      expect(UpdateInterviewBriefingRequest.safeParse(body(key)).success, key).toBe(false);
    expect(INTERVIEW_ORG_NOTES_MAX_BYTES).toBe(8_000);
  });

  test("the answer carries the current version and summaries without texts", () => {
    const summary = {
      version: 3,
      at: "2026-11-16T10:00:00.000Z",
      author: { id: "6f1d1c4e-8a52-4f53-9b4e-2f7c2f9c1a10", displayName: "Admin", deleted: false },
      action: "restore",
      restoredFrom: 1,
      briefingBytes: 12,
      noteCount: 1,
    };
    const parsed = InterviewBriefingResponse.parse({
      current: {
        ...summary,
        briefing: "Projektziel",
        departmentNotes: [{ department: "org:einkauf", note: "Excel-Listen" }],
      },
      versions: [summary],
    });
    expect(parsed.versions[0]).not.toHaveProperty("briefing");
    expect(InterviewBriefingResponse.parse({ current: null, versions: [] }).current).toBeNull();
    expect(InterviewBriefingVersionParams.safeParse({ version: "12" }).success).toBe(true);
    for (const version of ["0", "-1", "a", "01"])
      expect(InterviewBriefingVersionParams.safeParse({ version }).success).toBe(false);
  });

  test("its audit event names the action and version, never a text", () => {
    expect(AuditBriefing.parse({ action: "save", version: 2, restoredFrom: null })).toEqual({
      action: "save",
      version: 2,
      restoredFrom: null,
    });
    expect(AuditEntry.shape.briefing.safeParse(undefined).success).toBe(true);
    expect(
      AuditBriefing.safeParse({ action: "edit", version: 2, restoredFrom: null }).success,
    ).toBe(false);
  });
});

describe("the interview's focus (ADR-0017, 2026-11-17)", () => {
  const invite = { userId: "6f1d1c4e-8a52-4f53-9b4e-2f7c2f9c1a10", department: "org:einkauf" };
  test("an invitation may name focus areas in a fixed order and a short note", () => {
    const parsed = CreateInterviewInvitationRequest.parse({
      ...invite,
      focus: {
        areas: ["tools-and-spreadsheets", "process-review"],
        note: "  Angebotskalkulation ",
      },
    });
    expect(parsed.focus).toEqual({
      areas: ["process-review", "tools-and-spreadsheets"],
      note: "Angebotskalkulation",
    });
    // Appended in order: „Kennzahlen und Berichte“, then „Prozesskette und Übergaben“.
    expect(INTERVIEW_FOCUS_AREAS).toHaveLength(8);
    expect(INTERVIEW_FOCUS_AREAS.slice(-2)).toEqual(["kpis-and-reports", "value-stream"]);
    expect(CreateInterviewInvitationRequest.parse(invite).focus).toBeUndefined();
    expect(CreateInterviewInvitationRequest.parse({ ...invite, focus: null }).focus).toBeNull();
  });
  test("refuses unknown or repeated areas, a long note and an empty focus", () => {
    for (const focus of [
      { areas: ["skills"], note: "" },
      { areas: ["systems", "systems"], note: "" },
      { areas: [], note: "x".repeat(INTERVIEW_FOCUS_NOTE_MAX + 1) },
      { areas: [], note: "   " },
      { areas: ["systems"] },
    ])
      expect(
        CreateInterviewInvitationRequest.safeParse({ ...invite, focus }).success,
        JSON.stringify(focus),
      ).toBe(false);
    expect(
      InterviewFocus.safeParse({ areas: [], note: "x".repeat(INTERVIEW_FOCUS_NOTE_MAX) }).success,
    ).toBe(true);
  });
});
