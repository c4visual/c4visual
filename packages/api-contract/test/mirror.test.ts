import { describe, expect, test } from "vitest";
import {
  AUDIT_EVENT_TYPES,
  AUDIT_KINDS,
  MIRROR_REQUIRED_VARIABLES,
  MIRROR_VARIABLES,
  MirrorStatusResponse,
  ROUTES,
} from "../src/index";

const COMMIT = "a".repeat(40);

const failing = {
  state: "failing",
  configured: true,
  credentialConfigured: true,
  url: "https://git.example.com/architektur/c4visual.git",
  missing: [],
  lastAttemptAt: "2026-11-12T08:15:00.000Z",
  lastSuccessAt: "2026-11-12T07:00:00.000Z",
  lastError: { message: "fatal: unable to access git.example.com", since: "2026-11-12T08:00:00Z" },
  refs: [{ name: "main", commit: COMMIT }],
};

describe("push mirror status contract (ADR-0031)", () => {
  test("both routes are admins' and session only, and take no URL, token or other input", () => {
    expect(ROUTES.mirrorStatus).toMatchObject({
      method: "GET",
      path: "/api/v1/admin/mirror",
      role: "admin",
      tokenScope: "none",
      status: 200,
      response: MirrorStatusResponse,
      errors: [],
    });
    expect(ROUTES.syncMirror).toMatchObject({
      method: "POST",
      path: "/api/v1/admin/mirror/sync",
      role: "admin",
      tokenScope: "none",
      status: 200,
      response: MirrorStatusResponse,
      errors: ["conflict"],
    });
    expect("request" in ROUTES.mirrorStatus).toBe(false);
    expect("request" in ROUTES.syncMirror).toBe(false);
  });

  test("the status has no field for a token, and parses each state", () => {
    expect(MirrorStatusResponse.parse(failing)).toEqual(failing);
    const off = {
      ...failing,
      state: "off",
      configured: false,
      credentialConfigured: false,
      url: null,
      missing: ["C4V_MIRROR_URL", "C4V_MIRROR_TOKEN"],
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastError: null,
      refs: [],
    };
    expect(MirrorStatusResponse.parse(off)).toEqual(off);
    for (const state of ["ok", "running"]) {
      expect(MirrorStatusResponse.safeParse({ ...failing, state }).success, state).toBe(true);
    }
    // An unknown key (a token someone added) is dropped, never passed on.
    expect(MirrorStatusResponse.parse({ ...failing, token: "secret" })).not.toHaveProperty("token");
    expect(Object.keys(MirrorStatusResponse.shape).sort()).toEqual([
      "configured",
      "credentialConfigured",
      "lastAttemptAt",
      "lastError",
      "lastSuccessAt",
      "missing",
      "refs",
      "state",
      "url",
    ]);
  });

  test("refuses a missing variable outside the required pair, a short commit and an unknown state", () => {
    for (const patch of [
      { missing: ["C4V_MIRROR_USERNAME"] },
      { refs: [{ name: "main", commit: "abc123" }] },
      { state: "paused" },
    ]) {
      expect(MirrorStatusResponse.safeParse({ ...failing, ...patch }).success).toBe(false);
    }
  });

  test("names the variables of the environment; the audit log has mirror-sync and its kind", () => {
    expect(MIRROR_VARIABLES).toEqual({
      url: "C4V_MIRROR_URL",
      token: "C4V_MIRROR_TOKEN",
      tokenFile: "C4V_MIRROR_TOKEN_FILE",
      username: "C4V_MIRROR_USERNAME",
      caFile: "C4V_MIRROR_CA_FILE",
    });
    expect(MIRROR_REQUIRED_VARIABLES).toEqual(["C4V_MIRROR_URL", "C4V_MIRROR_TOKEN"]);
    expect(AUDIT_EVENT_TYPES).toContain("mirror-sync");
    expect(AUDIT_KINDS).toContain("mirror");
  });
});
