import { describe, expect, test } from "vitest";
import {
  daysProblem,
  expiryDate,
  formatDate,
  formatDateTime,
  formatLongDate,
  setupLines,
  tokenState,
} from "../src/features/account/api-tokens";
import { tokenProblem } from "../src/features/account/errors";
import { ApiRequestError } from "../src/lib/api";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 6, 12, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const TOKEN = `c4v_${"x".repeat(43)}`;

describe("token state", () => {
  test("expires soon within 14 days, expired at its expiry", () => {
    expect(tokenState({ expiresAt: iso(NOW + 15 * DAY) }, NOW)).toBe("active");
    expect(tokenState({ expiresAt: iso(NOW + 14 * DAY) }, NOW)).toBe("expiresSoon");
    expect(tokenState({ expiresAt: iso(NOW + 1000) }, NOW)).toBe("expiresSoon");
    expect(tokenState({ expiresAt: iso(NOW) }, NOW)).toBe("expired");
    // Older tokens may have no expiry.
    expect(tokenState({ expiresAt: null }, NOW)).toBe("active");
  });

  test("validity: whole days from 1 to 365", () => {
    expect([1, 90, 365].map(daysProblem)).toEqual([undefined, undefined, undefined]);
    expect([0, -3, Number.NaN].map(daysProblem)).toEqual(["tooFew", "tooFew", "tooFew"]);
    expect(daysProblem(366)).toBe("tooMany");
    expect(daysProblem(1.5)).toBe("whole");
    expect(expiryDate(NOW, 90).toISOString()).toBe(iso(NOW + 90 * DAY));
  });
});

describe("dates", () => {
  // Local times, so the expected text does not depend on the machine's time zone.
  const local = new Date(2026, 10, 5, 14, 20);

  test("German and British English, as the design names them", () => {
    expect(formatDateTime("de", local)).toBe("05.11.2026, 14:20");
    expect(formatDateTime("en", local)).toBe("5 Nov 2026, 14:20");
    expect(formatDate("de", new Date(2027, 1, 3))).toBe("03.02.2027");
    expect(formatDate("en", new Date(2027, 1, 3))).toBe("3 Feb 2027");
  });

  test("the long date of the InterviewAccess design, without a time", () => {
    expect(formatLongDate("de", new Date(2026, 10, 22, 13, 0))).toBe("22. November 2026");
    expect(formatLongDate("en", new Date(2026, 10, 22, 13, 0))).toBe("22 November 2026");
    expect(formatLongDate("de", new Date(2027, 2, 3))).toBe("3. März 2027");
    expect(formatLongDate("en", new Date(2027, 2, 3))).toBe("3 March 2027");
  });
});

describe("setup lines", () => {
  const origin = "https://c4visual.example.com";

  test("MCP for every role; the token goes into a header, never a URL", () => {
    const lines = setupLines({
      origin,
      token: TOKEN,
      scopes: ["read"],
      role: "viewer",
      gitHttp: true,
    });
    expect(lines).toEqual({
      claudeCode: `claude mcp add --transport http c4visual ${origin}/mcp --header "Authorization: Bearer ${TOKEN}"`,
      mcpUrl: `${origin}/mcp`,
      mcpHeader: `Authorization: Bearer ${TOKEN}`,
      git: undefined,
    });
  });

  test("git for experts and admins while the endpoint is on, with lines per scope", () => {
    expect(
      setupLines({ origin, token: TOKEN, scopes: ["read"], role: "expert", gitHttp: true }).git,
    ).toEqual({
      clone: `git clone ${origin}/git/c4visual.git`,
      propose: undefined,
      commit: undefined,
    });
    expect(
      setupLines({
        origin,
        token: TOKEN,
        scopes: ["read", "propose", "commit"],
        role: "admin",
        gitHttp: true,
      }).git,
    ).toEqual({
      clone: `git clone ${origin}/git/c4visual.git`,
      propose: "git push origin HEAD:proposal/<name>",
      commit: ["git push origin main", "git push origin HEAD:scenario/<name>"],
    });
    expect(
      setupLines({ origin, token: TOKEN, scopes: ["read"], role: "keyuser", gitHttp: true }).git,
    ).toBeUndefined();
    expect(
      setupLines({ origin, token: TOKEN, scopes: ["read"], role: "expert", gitHttp: false }).git,
    ).toBeUndefined();
  });
});

describe("token problems", () => {
  const error = (
    code: ConstructorParameters<typeof ApiRequestError>[0],
    status: number,
    details?: unknown,
  ) => new ApiRequestError(code, status, code, details);

  test("a 400 names its field; a scope above the role lists what the role allows", () => {
    expect(
      tokenProblem(
        error("bad_request", 400, {
          issues: [{ path: ["scopes", 1] }],
          allowed: ["propose", "read"],
        }),
        "keyuser",
      ),
    ).toEqual({ kind: "scopes", allowed: ["read", "propose"] });
    expect(
      tokenProblem(
        error("bad_request", 400, { issues: [{ part: "body", path: ["name"] }] }),
        "viewer",
      ),
    ).toEqual({ kind: "name" });
    expect(
      tokenProblem(
        error("bad_request", 400, { issues: [{ part: "body", path: ["expiresInDays"] }] }),
        "viewer",
      ),
    ).toEqual({ kind: "days" });
    expect(
      tokenProblem(
        error("bad_request", 400, { issues: [{ part: "body", path: ["scopes"] }] }),
        "viewer",
      ),
    ).toEqual({ kind: "scopes", allowed: ["read"] });
    expect(tokenProblem(error("bad_request", 400, "nonsense"), "viewer")).toEqual({
      kind: "failed",
    });
  });

  test("403 forbidden with a scope, session_required, and the rest", () => {
    expect(tokenProblem(error("forbidden", 403, { scope: "commit" }), "keyuser")).toEqual({
      kind: "missingScope",
      scope: "commit",
      allowed: ["read", "propose"],
    });
    expect(tokenProblem(error("forbidden", 403), "viewer")).toEqual({ kind: "forbidden" });
    expect(tokenProblem(error("session_required", 403), "viewer")).toEqual({
      kind: "sessionRequired",
    });
    expect(tokenProblem(error("internal_error", 500), "viewer")).toEqual({ kind: "failed" });
    expect(tokenProblem(error("network_error", 0), "viewer")).toEqual({ kind: "failed" });
    expect(tokenProblem(new Error("boom"), "viewer")).toEqual({ kind: "failed" });
  });
});
