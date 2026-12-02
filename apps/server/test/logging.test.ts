import { DrizzleQueryError } from "drizzle-orm";
import { DatabaseError } from "pg";
import { expect, test } from "vitest";
import { addRoute } from "../src/routes/descriptors.ts";
import { login, SESSION_SECRET, useTestServer } from "./helpers.ts";

const startServer = useTestServer();

const OPERATOR = { username: "breakglass-operator", password: "an operator password" };

function parse(lines: readonly string[]): Array<Record<string, unknown>> {
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

test("logs structured JSON with the user id but no secrets or names", async () => {
  const server = await startServer({ config: { localAdmin: OPERATOR } });
  const cookie = await login(server.app, OPERATOR);
  const token = cookie.slice(cookie.indexOf("=") + 1).split(".")[0] ?? "";
  const session = await server.app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: { cookie },
  });
  const userId = session.json().user.id as string;
  await server.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: OPERATOR.username, password: "a wrong password" },
  });
  await server.app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie } });

  const output = server.logs.join("");
  expect(token.length).toBeGreaterThan(20);
  for (const secret of [OPERATOR.password, "a wrong password", token, SESSION_SECRET]) {
    expect(output).not.toContain(secret);
  }
  expect(output).not.toContain(OPERATOR.username);

  const entries = parse(server.logs);
  expect(entries.find((entry) => entry.msg === "local admin logged in")).toMatchObject({ userId });
  expect(entries.find((entry) => entry.msg === "logged out")).toMatchObject({ userId });
  expect(entries.find((entry) => entry.msg === "local login failed")).toBeDefined();
  // The request log of an authenticated route carries the user id.
  const incoming = entries.find(
    (entry) =>
      entry.msg === "incoming request" &&
      (entry.req as { url?: string } | undefined)?.url === "/api/v1/session",
  );
  const completed = entries.find(
    (entry) => entry.msg === "request completed" && entry.reqId === incoming?.reqId,
  );
  expect(incoming).toBeDefined();
  expect(completed).toMatchObject({ userId });
});

test("the actual app root protects request and background SQL error logs without losing header redaction", async () => {
  const token = "FICTIONAL_ROOT_OIDC_TOKEN";
  const transcript = "FICTIONAL_ROOT_TRANSCRIPT";
  const cause = new DatabaseError(`fictional failure ${token}`, 0, "error");
  cause.code = "23514";
  cause.detail = transcript;
  cause.hint = token;
  const failure = new DrizzleQueryError(
    "insert into fictional_sessions values ($1)",
    [token, transcript],
    cause,
  );
  const server = await startServer({
    routes(app) {
      addRoute(
        app,
        { method: "GET", url: "/fictional-database-log-probe", role: "public", tokenScope: "none" },
        () => {
          throw failure;
        },
      );
    },
  });
  const response = await server.app.inject("/fictional-database-log-probe");
  expect(response.statusCode).toBe(500);
  expect(response.json()).toMatchObject({ code: "internal_error" });
  server.app.log
    .child({ job: "fictional-background" })
    .error({ err: new Error("job wrapper", { cause: failure }) }, "background failed");
  // Header redaction must still protect future serializers that retain headers.
  server.app.log.child({}, { serializers: { req: (value) => value, res: (value) => value } }).warn(
    {
      req: { headers: { authorization: token, cookie: token } },
      res: { headers: { "set-cookie": token } },
    },
    "header probe",
  );
  const entries = parse(server.logs);
  for (const message of ["request failed", "background failed"]) {
    expect(entries.find((entry) => entry.msg === message)?.err).toEqual({
      type: "DatabaseError",
      message: "Database operation failed",
      stack: "[redacted]",
      code: "23514",
    });
  }
  expect(entries.find((entry) => entry.msg === "header probe")).toMatchObject({
    req: { headers: { authorization: "[redacted]", cookie: "[redacted]" } },
    res: { headers: { "set-cookie": "[redacted]" } },
  });
  expect(server.logs.join("\n")).not.toContain(token);
  expect(server.logs.join("\n")).not.toContain(transcript);
});

/** The `remoteAddress` of the request log of a `GET /api/v1/session` from `peer`. */
async function loggedAddress(
  trustProxy: readonly string[],
  requests: ReadonlyArray<{ readonly peer: string; readonly forwardedFor?: string }>,
): Promise<string[]> {
  const server = await startServer({ config: { trustProxy } });
  for (const { peer, forwardedFor } of requests) {
    await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      remoteAddress: peer,
      headers: forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor },
    });
  }
  return parse(server.logs)
    .filter((entry) => entry.msg === "incoming request")
    .map((entry) => (entry.req as { remoteAddress: string }).remoteAddress);
}

test("the request log names the client behind a trusted reverse proxy only (C4V_TRUST_PROXY)", async () => {
  const requests = [
    // Through the proxy: it appends the client it saw, after whatever the client sent.
    { peer: "172.18.0.1", forwardedFor: "203.0.113.7" },
    { peer: "172.18.0.1", forwardedFor: "198.51.100.66, 203.0.113.7" },
    // Two trusted proxies in a row.
    { peer: "172.18.0.1", forwardedFor: "203.0.113.7, 172.18.0.9" },
    // Straight to the server, past the proxy: the header is the client's own claim.
    { peer: "192.0.2.10", forwardedFor: "203.0.113.7" },
    { peer: "172.18.0.1" },
  ];
  // Off (the default): always the connecting peer.
  expect(await loggedAddress([], requests)).toEqual([
    "172.18.0.1",
    "172.18.0.1",
    "172.18.0.1",
    "192.0.2.10",
    "172.18.0.1",
  ]);
  expect(await loggedAddress(["172.16.0.0/12"], requests)).toEqual([
    "203.0.113.7",
    "203.0.113.7",
    "203.0.113.7",
    "192.0.2.10",
    "172.18.0.1",
  ]);
});
