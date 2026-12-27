import { AuditEntry, ROUTES, SetInstructionWarningsResponse } from "@c4visual/api-contract";
import { type GitRunner, processGitRunner } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { EDIT_COMMIT_ATTEMPTS } from "../src/write/edits.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { getJson, UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// Who is told about missing work instructions (#604, ADR-0050): `setInstructionWarnings` writes
// `workInstructionWarnings` of `c4visual.json` on `main` as one commit and leaves the rest of the
// file as it is; admins only; a lost race is planned again on the new head. The text edit itself is
// the engine's (packages/engine/test/instruction-warnings.test.ts).
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const CONFIG = "c4visual.json";
/** Written by hand: uneven spaces, a member the app does not know, no line break at the end. */
const HEAD = '{\n    "dslVersion" : "0",   "defaultLocale":"de",\n\n    "team": [ 1,2 ]';
const TAIL = "\n}";
const department = (id: string) =>
  `department ${id} "${id}" {\n  process ${id}_prozess "Prozess" {\n    category core\n    stage o2c.auftrag\n  }\n}\n`;
const FILES: Readonly<Record<string, string>> = {
  [CONFIG]: HEAD + TAIL,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n  site werk "Werk 1"\n}\n',
  "catalog/value-streams.c4v": 'valueStream o2c "O2C" {\n  stage auftrag "Auftrag"\n}\n',
  "departments/lager/lager.c4v": department("lager"),
  "departments/vertrieb/vertrieb.c4v": department("vertrieb"),
};
const VERTRIEB = "warning C4V-DOC-006 process:vertrieb_prozess";
const LAGER = "warning C4V-DOC-006 process:lager_prozess";

const seeded = useSeededRepository([{ ref: "main", parent: null, files: FILES }], {
  answerRepeats: true,
});

async function setup(options: { config?: string | null; runner?: GitRunner } = {}) {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy(
    options.runner === undefined ? {} : { runner: options.runner },
  );
  let main = commits[0] as string;
  const { config } = options;
  if (config !== undefined) {
    const change = config === null ? { delete: [CONFIG] } : { files: { [CONFIG]: config } };
    [main] = (await writeCommits(repoPath, [{ ref: "main", parent: main, ...change }])) as [string];
  }
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
  return { server, main, repoPath, cookie, userId };
}

interface Refusal {
  readonly code: string;
  readonly details?: unknown;
}

async function save(server: TestServer, headers: Record<string, string>, payload: object) {
  const { method, path: url } = ROUTES.setInstructionWarnings;
  const answer = await server.app.inject({ method, url, headers, payload });
  return { status: answer.statusCode, body: answer.json() };
}

async function saved(server: TestServer, cookie: string, payload: object) {
  const { status, body } = await save(server, { cookie }, payload);
  expect(status, JSON.stringify(body)).toBe(200);
  return SetInstructionWarningsResponse.parse(body);
}

const configAt = (server: TestServer, commit: string | null) =>
  server.app.models.readFile(commit as string, CONFIG);

async function missing(server: TestServer, cookie: string): Promise<string[]> {
  const url = "/api/v1/refs/main/diagnostics";
  const { body } = await getJson<{
    diagnostics: { code: string; severity: string; target?: string }[];
  }>(server.app, cookie, url);
  return body.diagnostics
    .filter(({ code }) => code === "C4V-DOC-006")
    .map(({ code, severity, target }) => `${severity} ${code} ${target}`)
    .sort();
}

/** The messages of the commits on `main` after `from`, newest first. */
async function commitsAfter(repoPath: string, from: string): Promise<string[]> {
  const { stdout } = await processGitRunner.run("git", repoPath, [
    "log",
    "--format=%B%x00",
    `${from}..main`,
  ]);
  return stdout
    .toString("utf8")
    .split("\0")
    .map((message) => message.trim())
    .filter((message) => message !== "");
}

async function refUpdates(server: TestServer, cookie: string): Promise<AuditEntry[]> {
  const { body } = await getJson<{ events: unknown[] }>(server.app, cookie, "/api/v1/admin/audit");
  return body.events
    .map((event) => AuditEntry.parse(event))
    .filter(({ type }) => type === "ref-update");
}

/** Runs `before` right before each compare-and-swap of `main`. */
function racing(before: () => Promise<void>): GitRunner {
  return {
    run: async (binary, gitDir, args, options) => {
      const transaction = options?.input?.toString() ?? "";
      if (
        args[0] === "update-ref" &&
        (args[1] === "refs/heads/main" || transaction.startsWith("update refs/heads/main "))
      )
        await before();
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: (binary, gitDir, args, options) => processGitRunner.start(binary, gitDir, args, options),
  };
}

describe("setInstructionWarnings", () => {
  test("all choices of one save are one commit and one audit event, the rest of the file stays, and the findings follow", async () => {
    const { server, main, repoPath, cookie, userId } = await setup();
    expect(await missing(server, cookie)).toEqual([]);

    const first = await saved(server, cookie, {
      company: "always",
      departments: [{ department: "org:lager", choice: "never" }],
    });
    expect(first.parent).toBe(main);
    expect(await server.app.models.resolve("main")).toBe(first.commit);
    expect(await configAt(server, first.commit)).toBe(
      `${HEAD},\n    "workInstructionWarnings": {\n        "company": "always",\n        "departments": {\n            "lager": "never"\n        }\n    }${TAIL}`,
    );
    expect(await missing(server, cookie)).toEqual([VERTRIEB]);
    expect(await commitsAfter(repoPath, main)).toEqual([
      "Work instruction warnings\n\nthe company: automatic -> always\nlager: as the company -> never\n\nC4visual-Origin: form",
    ]);
    const events = await refUpdates(server, cookie);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      ref: "main",
      origin: "form",
      transport: "rest",
      old: main,
      new: first.commit,
      paths: [CONFIG],
      actor: { id: userId },
    });

    // "As the company" takes the department's choice away again.
    const second = await saved(server, cookie, {
      departments: [{ department: "org:lager", choice: null }],
    });
    expect(second.parent).toBe(first.commit);
    expect(await missing(server, cookie)).toEqual([LAGER, VERTRIEB]);
    expect(await commitsAfter(repoPath, first.commit as string)).toEqual([
      "Work instruction warnings of lager: never -> as the company\n\nC4visual-Origin: form",
    ]);
  });

  test("choices the file holds already write nothing", async () => {
    const { server, main, cookie } = await setup();
    const answer = await saved(server, cookie, {
      company: "automatic",
      departments: [{ department: "org:lager", choice: null }],
    });
    expect(answer).toEqual({ commit: null, parent: main });
    expect(await server.app.models.resolve("main")).toBe(main);
    expect(await refUpdates(server, cookie)).toEqual([]);
  });

  test("another admin's save in between is kept: the lost race is planned again", async () => {
    let race: (() => Promise<void>) | undefined;
    const runner = racing(async () => {
      const other = race;
      race = undefined;
      await other?.();
    });
    const { server, main, repoPath, cookie } = await setup({ runner });
    let between: string | null = null;
    race = async () => {
      const other = await sessionFor(server, [{ role: "admin" }]);
      const choice = { department: "org:lager", choice: "never" };
      between = (await saved(server, other.cookie, { departments: [choice] })).commit;
    };
    const answer = await saved(server, cookie, {
      departments: [{ department: "org:vertrieb", choice: "always" }],
    });
    expect(between).not.toBeNull();
    expect(answer.parent).toBe(between);
    const text = (await configAt(server, answer.commit)) as string;
    expect(JSON.parse(text).workInstructionWarnings).toEqual({
      departments: { lager: "never", vertrieb: "always" },
    });
    expect(await commitsAfter(repoPath, main)).toHaveLength(2);
    expect(await refUpdates(server, cookie)).toHaveLength(2);
  });

  test("a main that keeps moving is ref_changed after the last attempt", async () => {
    let head = "";
    let moves = 0;
    const runner = racing(async () => {
      moves += 1;
      const files = {
        "catalog/value-streams.c4v": `${FILES["catalog/value-streams.c4v"]}// ${moves}\n`,
      };
      [head] = (await writeCommits(repo, [{ ref: "main", parent: head, files }])) as [string];
    });
    const { server, main, repoPath: repo, cookie } = await setup({ runner });
    head = main;
    const { status, body } = await save(server, { cookie }, { company: "never" });
    expect([status, body.code]).toEqual([409, "ref_changed"]);
    expect(body.details.actual).toBe(head);
    expect(moves).toBe(EDIT_COMMIT_ATTEMPTS);
    expect(await server.app.models.resolve("main")).toBe(head);
  });

  test("only what is a department on main has a choice, also when nothing would change", async () => {
    const { server, main, cookie } = await setup();
    for (const department of ["org:einkauf", "org:muster", "org:werk"])
      for (const choice of ["never", null]) {
        const { status, body } = await save(
          server,
          { cookie },
          { company: "never", departments: [{ department, choice }] },
        );
        expect([status, body.code], department).toEqual([404, "element_not_found"]);
      }
    expect(await server.app.models.resolve("main")).toBe(main);
  });

  test.each([
    ["no file", null],
    ["no JSON", '{ "dslVersion": "0", }'],
    ["comments", '{\n  // Notiz\n  "dslVersion": "0"\n}\n'],
    ["no object", '["0"]'],
    ["an unknown dslVersion", '{ "dslVersion": "9" }\n'],
  ])("a c4visual.json the app cannot read is never written: %s", async (_name, config) => {
    const { server, main, cookie } = await setup({ config });
    const { status, body } = await save(
      server,
      { cookie },
      { departments: [{ department: "org:lager", choice: "never" }] },
    );
    expect([status, body.code, body.details]).toEqual([
      409,
      "conflict",
      { reason: "settings_unreadable" },
    ]);
    expect(await server.app.models.resolve("main")).toBe(main);
  });

  test("without a main there is nothing to set", async () => {
    const { server, repoPath, cookie } = await setup();
    await processGitRunner.run("git", repoPath, ["update-ref", "-d", "refs/heads/main"]);
    const { status, body } = await save(server, { cookie }, { company: "never" });
    expect([status, body.code]).toEqual([404, "ref_not_found"]);
  });

  test("only an admin's session: other roles, an admin's token and nobody are refused", async () => {
    const { server, main, cookie, userId } = await setup();
    const change = { company: "never" };
    const refusal = async (headers: Record<string, string>) => {
      const { status, body } = await save(server, headers, change);
      return `${status} ${(body as Refusal).code}`;
    };
    for (const grant of [
      { role: "expert" },
      { role: "keyuser", department: "vertrieb" },
      { role: "viewer" },
    ] as const) {
      const session = await sessionFor(server, [grant]);
      expect(await refusal({ cookie: session.cookie }), grant.role).toBe("403 forbidden");
    }
    const { token } = await createApiToken(server.db, {
      userId,
      name: "admin",
      expiresInDays: 30,
      scopes: ["read", "propose", "commit"],
    });
    expect(await refusal({ authorization: `Bearer ${token}` })).toBe("403 session_required");
    expect(await refusal({})).toBe("401 unauthenticated");
    expect(await server.app.models.resolve("main")).toBe(main);
    // The same change by the admin's session is written.
    expect((await saved(server, cookie, change)).commit).not.toBeNull();
  });
});
