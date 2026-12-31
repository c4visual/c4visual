// Who gets the support file over REST (ADR-0056), and that the server hears its own warnings and errors for it.
import { ROUTES as API, SupportFileResponse } from "@c4visual/api-contract";
import { GitCommandError } from "@c4visual/workspace";
import { expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });
const { method, path: url } = API.makeSupportFile;

async function admin(server: TestServer) {
  const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
  const make = async () => {
    const response = await server.app.inject({ method, url, headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    return SupportFileResponse.parse(response.json()).text;
  };
  return { cookie, userId, make };
}

test("only an admin with a login session gets it: no token, no other role, nobody else", async () => {
  const server = await startServer();
  const { cookie, userId, make } = await admin(server);
  expect(await make()).toContain("C4visual support file");
  const { token } = await createApiToken(server.db, {
    ...{ userId, name: "all", expiresInDays: 1, scopes: ["read", "propose", "commit"] },
  });
  const ask = async (headers: Record<string, string>) => {
    const response = await server.app.inject({ method, url, headers });
    return [response.statusCode, response.json().code, response.body.includes("support")];
  };
  expect(await ask({})).toEqual([401, "unauthenticated", false]);
  const authorization = `Bearer ${token}`;
  expect(await ask({ authorization })).toEqual([403, "session_required", false]);
  expect(await ask({ authorization, cookie })).toEqual([403, "session_required", false]);
  for (const role of ["expert", "keyuser", "viewer"] as const) {
    const grant = role === "keyuser" ? { role, department: "einkauf" } : { role };
    const other = await sessionFor(server, [grant]);
    expect(await ask({ cookie: other.cookie }), role).toEqual([403, "forbidden", false]);
  }
  // Another site cannot ask in the admin's name.
  expect(await ask({ cookie, origin: "https://elsewhere.example" })).toEqual([
    403,
    "forbidden",
    false,
  ]);
});

test("the server log says who put it together; the audit log, the database and the next file say nothing of it", async () => {
  const server = await startServer();
  const { userId, make } = await admin(server);
  await make();
  const said = server.logs
    .map((line) => JSON.parse(line))
    .filter(({ msg }) => /support file/.test(msg));
  expect(said).toEqual([
    expect.objectContaining({ level: 30, userId, msg: "support file put together" }),
  ]);
  expect(await server.db.select().from(auditEvents)).toEqual([]);
  expect(await make()).toMatch(
    /WARNINGS AND ERRORS since .*\(kinds 1, lines 1, newest first\)\n.*web app not built.*\n$/,
  );
});

test("the file names the level of the log, without which nobody would know why warnings are missing", async () => {
  const server = await startServer({ config: { logLevel: "error" } });
  const { make } = await admin(server);
  server.app.log.warn("local login throttled");
  server.app.log.child({ of: "a request" }).fatal("startup failed");
  const text = await make();
  expect(text).toMatch(/the log has +warnings no, errors yes\n/);
  expect(text).toMatch(/\(kinds 1, lines 1, newest first\)\n.*fatal {2}1 x {2}startup failed\n$/);
});

test("a code that a route does not declare names an address in its text: the file has the code and the pattern of the route", async () => {
  const server = await startServer({ config: { undeclaredErrors: "log" } });
  const { cookie, make } = await admin(server);
  const problem = new ApiProblem("rate_limited", "Verkauf");
  vi.spyOn(server.app.waiting, "list").mockRejectedValue(problem);
  const url = "/api/v1/refs/scenario%2Fverkauf/waiting?for=experts";
  await server.app.inject({ method: "GET", url, headers: { cookie } });
  const text = await make();
  expect(text).toMatch(
    /warning {2}1 x {2}\(a message that is not listed\)\n {6}rate_limited, GET \/api\/v1\/refs\/:ref\/waiting\n/,
  );
  expect(text).not.toMatch(/verkauf/i);
});

test("has the server's own warnings and errors: ours in full, of a failed request the pattern of its route", async () => {
  const server = await startServer();
  const { cookie, make } = await admin(server);
  const { app } = server;
  const git = new GitCommandError(
    ["update-ref", "refs/heads/scenario/verkauf"],
    128,
    "fatal: verkauf",
  );
  app.log.error({ err: git, ref: "scenario/verkauf" }, "git failed");
  app.log.warn({ clientAddress: "10.47.11.8" }, "local login throttled");
  vi.spyOn(app.waiting, "list").mockRejectedValue(new TypeError("verkauf is not a function"));
  vi.spyOn(app.readerReports, "create").mockRejectedValue(new Error("verkauf"));
  const list = {
    method: "GET",
    url: "/api/v1/refs/scenario%2Fverkauf/waiting?for=experts",
  } as const;
  for (let n = 0; n < 2; n++)
    expect((await app.inject({ ...list, headers: { cookie } })).statusCode).toBe(500);
  const report = {
    kind: "wrong",
    text: "x",
    element: "process:lager.verkauf",
    commit: "a".repeat(40),
  };
  const reportUrl = "/api/v1/refs/main/reader-reports";
  const sent = await app.inject({
    method: "POST",
    url: reportUrl,
    headers: { cookie },
    payload: report,
  });
  expect(sent.statusCode, sent.body).toBe(500);
  const text = await make();
  expect(text).toMatch(/error {2}1 x {2}git failed\n {6}GitCommandError, git-failed, exit 128\n/);
  expect(text).toMatch(/warning {2}1 x {2}local login throttled\n/);
  expect(text).toMatch(
    /\d\d:\d\d {2}error {2}2 x {2}request failed\n {6}TypeError, GET \/api\/v1\/refs\/:ref\/waiting\n/,
  );
  expect(text).toMatch(
    /\n {2}\d{4}-\d\d-\d\d {2}error {2}1 x {2}request failed\n {6}Error, POST \/api\/v1\/refs\/:ref\/reader-reports\n/,
  );
  expect(text).not.toMatch(/verkauf|10\.47/);
});
