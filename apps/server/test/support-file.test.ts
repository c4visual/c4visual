// The support file (ADR-0056): numbers and words of closed lists, whatever a line of the log, a setting or a part of the server says.
import { describe, expect, test, vi } from "vitest";
import { CONFIG_VARIABLES } from "../src/config.ts";
import { Parts, setUpSection } from "../src/support/checks.ts";
import { type Row, supportText } from "../src/support/file.ts";
import { linesOf, SUPPORT_ENTRIES_MAX, SupportLog } from "../src/support/log.ts";
import { Shown } from "../src/support/shown.ts";
import { SupportFile, type SupportFileDeps } from "../src/support/support-file.ts";
import { testConfig, useTestDatabases } from "./helpers.ts";

const AT = Date.UTC(2027, 0, 12, 14, 32);
/** Invented; each of them would say something about a company or a person. */
const FOREIGN = [
  "Musterwerk GmbH",
  "musterwerk",
  "erp.musterwerk.example",
  "anna.muster@musterwerk.example",
  "10.47.11.8",
  "sk-muster-4711",
  "scenario/verkauf-muster",
  "/data/musterwerk/lohn.md",
  "refs/heads/muster",
  "MUSTER",
  "Muster_Error",
  "4711-muster",
  "7.4.1-muster",
  "PostgreSQL 17.5 (musterwerk)",
  "connected\n  owner  Anna Muster",
];
const LEAK = /muster|anna|lohn|4711|47\.11|verkauf/i;

const line = (said: object) => JSON.stringify({ level: 50, time: AT, ...said });
const textOf = (log: SupportLog) => supportText(new Date(AT), [], log);
const read = (...lines: string[]) => {
  const log = new SupportLog();
  for (const one of lines) log.add(one);
  return log;
};
const kinds = (log: SupportLog) =>
  log.found.entries.map(({ level, message, details, times }) =>
    [level, message, ...details, times].join(" | "),
  );

describe("a line of the log", () => {
  test("gives its message, code, class, route and place when each stands in a list", () => {
    const err = {
      type: "GitCommandError",
      message: "git update-ref failed (exit 128): fatal: cannot lock ref",
      code: "git-failed",
      exitCode: 128,
      stack:
        "GitCommandError: git failed\n    at run (file:///app/server.mjs:101234:11)\n    at file:///app/server.mjs:9:1",
    };
    const route = "POST /api/v1/refs/:ref/reader-reports";
    const text = textOf(
      read(
        line({ msg: "git failed", err }),
        line({ msg: "git failed", err, time: AT + 60_000 }),
        line({
          level: 40,
          msg: "database not reachable yet, retrying",
          err: { type: "DatabaseError", code: "ENOTFOUND" },
        }),
        line({ level: 30, msg: "incoming request" }),
        line({ msg: "request failed", route, err: { type: "TypeError" }, time: AT - 60_000 }),
      ),
    );
    expect(text).toContain(
      "(kinds 3, lines 4, newest first)\n" +
        "  2027-01-12 14:32 to 2027-01-12 14:33  error  2 x  git failed\n" +
        "      GitCommandError, git-failed, exit 128, server.mjs:101234\n" +
        "  2027-01-12 14:32  warning  1 x  database not reachable yet, retrying\n" +
        "      DatabaseError, ENOTFOUND\n" +
        // Who reports a mistake stands nowhere, and when is not told either (ADR-0052).
        "  2027-01-12  error  1 x  request failed\n" +
        `      TypeError, ${route}\n`,
    );
  });

  test("lets nothing foreign through, whichever field it stands in", () => {
    const whole = {
      ...{ level: 50, time: AT, pid: 7, hostname: "h", msg: "git failed", route: "GET /mcp" },
      ...{ code: "ENOENT", exitCode: 1, ref: "main", userId: "u", detail: "d", error: "e" },
      err: {
        type: "Error",
        name: "Error",
        message: "m",
        code: "ENOENT",
        exitCode: 1,
        stack: "s",
        path: "p",
      },
    };
    const log = new SupportLog();
    for (const foreign of FOREIGN) {
      const values: unknown[] = [
        foreign,
        [foreign],
        { [foreign]: foreign },
        4711e20,
        -4711.4711,
        null,
      ];
      for (const value of values) {
        for (const key of Object.keys(whole)) log.add(JSON.stringify({ ...whole, [key]: value }));
        for (const key of Object.keys(whole.err))
          log.add(JSON.stringify({ ...whole, err: { ...whole.err, [key]: value } }));
      }
      log.add(line({ msg: "git failed", route: `GET /api/v1/refs/${foreign}/waiting` }));
      log.add(
        line({
          msg: `git failed ${foreign}`,
          err: { code: `ENOENT ${foreign}`, type: `Error ${foreign}` },
        }),
      );
      log.add(
        line({
          msg: "git failed",
          err: { stack: `${foreign}\n    at ${foreign} (/${foreign}/server.mjs:12:3)` },
        }),
      );
      log.add(
        line({
          msg: "git failed",
          err: {
            stack: `${foreign}\n    at /${foreign}.mjs:12:3\n    at /app/${foreign}-server.mjs:47:3`,
          },
        }),
      );
      log.add(line({ [foreign]: foreign }));
      log.add(foreign);
      log.add(`${foreign} | ${line({ msg: "git failed" })}`);
    }
    const text = textOf(log);
    expect(text).not.toMatch(LEAK);
    expect(text).toMatch(/^[\n -~]+$/);
    expect(text).toContain("(a message that is not listed)");
    expect(text).toContain("(a code that is not listed)");
    expect(text).toContain("(a route that is not listed)");
    expect(text).toContain("server.mjs:12");
  });

  test("a report of a reader stands behind everything of its day, or its place would tell the time", () => {
    const route = "POST /api/v1/refs/:ref/reader-reports";
    const log = read(
      line({ msg: "git failed", time: AT + 1000 }),
      line({ msg: "request failed", route, time: AT }),
      line({ msg: "mail round failed", time: AT - 1000 }),
      line({ msg: "mirror push failed", time: AT - 24 * 60 * 60_000 }),
    );
    expect(log.found.entries.map(({ message }) => String(message))).toEqual([
      ...["git failed", "mail round failed", "request failed", "mirror push failed"],
    ]);
    expect(log.found.entries[2]).toMatchObject({
      first: Date.UTC(2027, 0, 12),
      last: Date.UTC(2027, 0, 12),
    });
  });

  test("of a report in the middle of an outage the file has the day, not the time (#1038)", () => {
    const err = { type: "DatabaseError", code: "ECONNREFUSED" };
    const failed = (route: string, time: number) =>
      line({ msg: "database unavailable", err, route, time });
    const log = read(
      failed("GET /api/v1/refs/:ref/waiting", AT),
      failed("POST /api/v1/refs/:ref/reader-reports", AT + 60_000),
      failed("GET /api/v1/refs/:ref/waiting", AT + 120_000),
    );
    expect(textOf(log)).toContain(
      "  2027-01-12 14:32 to 2027-01-12 14:34  error  2 x  database unavailable\n" +
        "      DatabaseError, ECONNREFUSED, GET /api/v1/refs/:ref/waiting\n" +
        "  2027-01-12  error  1 x  database unavailable\n" +
        "      DatabaseError, ECONNREFUSED, POST /api/v1/refs/:ref/reader-reports\n",
    );
    expect(textOf(log)).not.toContain("14:33");
  });

  test("a place is one of the stack, not of the message before it", () => {
    const stack = (text: string) => String(Shown.place(text));
    const message = "Error: fatal: path 'kunde-server.mjs:4711234:1'\nserver.mjs:4711:1";
    expect(stack(message)).toBe("undefined");
    expect(stack(`${message}\n    at async check (file:///app/server.mjs:227237:5)`)).toBe(
      "server.mjs:227237",
    );
    expect(
      stack(
        "Error\n    at x (/app/kunde-server.mjs:47:1)\n    at y (/app/compile-worker.mjs:12:1)",
      ),
    ).toBe("compile-worker.mjs:12");
  });

  test("of a line that is too long only the level and the time are looked at", () => {
    const long = "x".repeat(1024 * 1024);
    const begin = `{"level":40,"time":${AT},"pid":7,`;
    const log = read(
      `${begin}"msg":"${long}"}`,
      `{"level":30,"time":${AT},"msg":"${long}"}`,
      long,
      line({ level: 40, msg: "git failed", detail: long.slice(0, 1000 * 1000) }),
    );
    expect(kinds(log)).toEqual([
      "warning | (a message that is not listed) | 1",
      "warning | git failed | 1",
    ]);
    expect(log.found).toMatchObject({ lines: 2, others: 1, entries: [{ last: AT }, { last: AT }] });
  });

  test("a log is read line by line, also one whose line never ends", async () => {
    async function* input() {
      yield "one\ntw";
      yield "o\r\n\n";
      for (let n = 0; n < 40; n++) yield "x".repeat(100_000);
      yield "\nlast";
    }
    const found: string[] = [];
    for await (const one of linesOf(input())) found.push(one);
    expect(found.map((one) => (one.length > 100 ? one.length <= 2 ** 20 + 100_000 : one))).toEqual([
      ...["one", "two\r", "", true, "last"],
    ]);
  });

  test("a line of another program is only counted, and what stands before a line of ours is passed over", () => {
    const log = read(
      "Invalid configuration:",
      "  C4V_PUBLIC_URL: must be a URL",
      "",
      '{"level":"error","msg":"git failed"}',
      `\uFEFFc4visual-1  | ${line({ msg: "git failed" })}\r`,
      '{"level":50,"msg":"git fai',
    );
    expect(kinds(log)).toEqual(["error | git failed | 1"]);
    expect(log.found).toMatchObject({ lines: 1, others: 4 });
    // Without a time of its own a line says so.
    expect(textOf(read(line({ msg: "git failed", time: "gestern" })))).toContain(
      "  unknown  error  1 x",
    );
  });
});

describe("the server's own lines", () => {
  test("what goes well is not looked into, and no line makes it throw", () => {
    const log = new SupportLog();
    const parse = vi.spyOn(JSON, "parse");
    log.heard(line({ level: 30, msg: "incoming request" }));
    log.heard('{"level":20,"msg":"');
    expect(parse).not.toHaveBeenCalled();
    parse.mockImplementation(() => {
      throw new RangeError("no memory");
    });
    log.heard(line({ msg: "git failed" }));
    parse.mockRestore();
    for (const odd of [
      "",
      "{",
      '{"level":50',
      "null",
      "{}",
      `{"level":50,"msg":"${"x".repeat(70_000)}"}`,
    ])
      log.heard(odd);
    log.heard(line({ level: 60, msg: "startup failed" }));
    expect(kinds(log)).toEqual([
      "fatal | startup failed | 1",
      "error | (a message that is not listed) | 1",
    ]);
  });

  test("full of errors: the oldest warning goes first, then the oldest error, and never an error for a warning", () => {
    const log = new SupportLog();
    const place = (n: number) => ({ stack: `Error\n    at file:///app/server.mjs:${n}:1` });
    const say = (level: number, n: number) =>
      log.add(line({ level, msg: "git failed", err: place(n), time: AT + n * 60_000 }));
    say(40, 1);
    for (let n = 2; n <= SUPPORT_ENTRIES_MAX; n++) say(50, n);
    const places = () => log.found.entries.map(({ details }) => String(details[1]));
    expect(places()).toHaveLength(SUPPORT_ENTRIES_MAX);
    say(50, 200);
    expect(places()).not.toContain("server.mjs:1");
    say(50, 201);
    expect(places()).not.toContain("server.mjs:2");
    say(40, 202);
    expect(places()).not.toContain("server.mjs:202");
    expect(places().slice(0, 2)).toEqual(["server.mjs:201", "server.mjs:200"]);
    expect(places()).toHaveLength(SUPPORT_ENTRIES_MAX);
    expect(textOf(log)).toContain("(kinds 100, lines 103, lines left out 3, newest first)");
    for (let n = 0; n < 5; n++) say(40, 203);
    say(50, 200);
    expect(log.found).toMatchObject({ lines: 109, leftOut: 8 });
  });

  test("the numbers of months stay numbers", () => {
    expect(String(Shown.count(1e21))).toBe("more than 999999999");
    expect(
      [Number.NaN, Number.POSITIVE_INFINITY, "4711" as never].map((n) => String(Shown.count(n))),
    ).toEqual(["unknown", "unknown", "unknown"]);
  });
});

test("whoever looked at no log does not say that it had nothing", () => {
  expect(supportText(new Date(AT), [], null)).toMatch(/WARNINGS AND ERRORS\n {2}not known here\n$/);
});

test("a text from elsewhere does not compile", () => {
  const elsewhere: string = "Musterwerk";
  // @ts-expect-error only a word of the list
  expect(String(Shown.word(elsewhere))).toBe("unknown");
  // @ts-expect-error there is no way to make one
  expect(() => new Shown(elsewhere)).not.toThrow();
  // @ts-expect-error a row takes nothing but what `Shown` has let through
  const says: Row["says"] = [[elsewhere]];
  expect(says).toBeDefined();
});

describe("what is set up", () => {
  test("names the variables of the server that are set, and only counts the others", () => {
    const env = Object.fromEntries(
      FOREIGN.map((foreign, index) => [`C4V_MUSTER_${index}`, foreign]),
    );
    const config = testConfig({ publicUrl: "https://erp.musterwerk.example" });
    const given = {
      ...env,
      C4V_PUBLIC_URL: "https://erp.musterwerk.example",
      C4V_OIDC_ISSUER: " ",
      MUSTER: "x",
    };
    const text = supportText(new Date(AT), [setUpSection(given, config)], new SupportLog());
    expect(text).toMatch(/https address +yes\n/);
    expect(text).toMatch(/variables set +C4V_PUBLIC_URL\n/);
    expect(text).toMatch(new RegExp(`unknown C4V_ names +${FOREIGN.length}\\n`));
    expect(text).not.toMatch(LEAK);
  });

  test("settings the server refuses are named, when they are its own", () => {
    const section = setUpSection({}, null, [
      "C4V_PUBLIC_URL",
      "C4V_PUBLIC_URL",
      "Musterwerk",
      "environment",
    ]);
    const text = supportText(new Date(AT), [section], new SupportLog());
    expect(text).toMatch(
      /settings +refused\n +refused variables +C4V_PUBLIC_URL\n +variables set +none\n/,
    );
    expect(text).not.toMatch(LEAK);
    expect(CONFIG_VARIABLES).toEqual(
      expect.arrayContaining(["C4V_PUBLIC_URL", "DATABASE_URL", "ANTHROPIC_API_KEY"]),
    );
  });
});

describe("the parts of the server", () => {
  const databases = useTestDatabases();
  const since = new Date(AT);
  const foreign = FOREIGN[0] as never;
  const failed = { message: "550 anna.muster@musterwerk.example unknown", since };

  async function file(over: Partial<SupportFileDeps> = {}) {
    const { db } = await databases();
    const status = {
      configured: { url: true, token: true },
      url: "https://git.musterwerk.example/x.git",
    };
    return new SupportFile({
      ...{ db, env: {}, log: new SupportLog(), now: () => new Date(AT) },
      config: testConfig({ repoPath: "/data/musterwerk" }),
      compilePool: () => undefined,
      presence: {
        state: async () => ({
          ...{ state: "connected", quiet: false, awaited: false },
          contact: { version: foreign, at: since },
        }),
      },
      jobs: { list: async () => ({ jobs: [], selfTest: null }) },
      meaning: { state: "on" },
      mail: {
        status: async () => ({
          ...{
            state: "failing",
            configured: { url: true, from: true },
            missing: [],
            host: "mail.musterwerk.example:587",
          },
          ...{
            from: "Anna Muster <a@musterwerk.example>",
            publicUrl: "https://erp.musterwerk.example",
            queued: 3,
          },
          ...{ lastSuccessAt: null, lastError: failed },
        }),
      },
      mirror: {
        status: () => ({
          ...{ state: "failing", ...status, lastAttemptAt: since, lastSuccessAt: since },
          ...{
            lastError: failed,
            refs: [{ name: "scenario/verkauf-muster", commit: "a".repeat(40) }],
          },
        }),
      } as never,
      aiStatus: { lastFailure: () => ({ reason: "timeout", at: since.toISOString() }) },
      ...over,
    });
  }

  test("say their state and since when, never an address, a name or a text of an error", async () => {
    const { name, text } = await (await file()).make();
    expect(name).toBe("c4visual-support-2027-01-12.txt");
    expect(text).toMatch(
      /knowledge container +connected, version unknown, last 2027-01-12 14:32\n/,
    );
    expect(text).toMatch(/email +failing, since 2027-01-12 14:32, waiting 3\n/);
    expect(text).toMatch(
      /mirror +failing, since 2027-01-12 14:32, last success 2027-01-12 14:32\n/,
    );
    expect(text).toMatch(/AI assistant +\w[\w ]*, last failure 2027-01-12 14:32 timeout\n/);
    expect(text).toMatch(
      /DATABASE\n +answers +yes, after \d+ ms\n +version +PostgreSQL \d+\.\d+\n +migrations +(\d+) of \1\n/,
    );
    // The repository is not there: that is what the file says, not where it was looked for.
    expect(text).toMatch(/can be read +failed, ENOENT\n +can be written +failed, ENOENT\n/);
    expect(text).not.toMatch(LEAK);
  });

  test("a state nobody knows is unknown, and a part that throws costs the others nothing", async () => {
    const thrown = Object.assign(new Error("Anna Muster"), {
      code: "MUSTER",
      name: "Muster_Error",
    });
    const made = await file({
      presence: {
        state: async () => ({ state: foreign, quiet: false, awaited: false, contact: null }),
      },
      mail: { status: () => Promise.reject(thrown) },
    });
    const { text } = await made.make();
    expect(text).toMatch(/knowledge container +unknown\n/);
    expect(text).toMatch(/email +failed, \(a code that is not listed\)\n/);
    expect(text).toMatch(/mirror +failing/);
    expect(text).not.toMatch(LEAK);
  });

  test("a mirror that has failed for days is failing, also while it tries again", async () => {
    const lastError = { message: "x", since: new Date(AT - 3 * 24 * 60 * 60_000) };
    const status = () => ({ state: "running", lastError, lastSuccessAt: null }) as never;
    const { text } = await (await file({ mirror: { status } })).make();
    expect(text).toMatch(/mirror +failing, since 2027-01-09 14:32\n/);
    const first = () => ({ state: "running", lastError: null, lastSuccessAt: null }) as never;
    expect((await (await file({ mirror: { status: first } })).make()).text).toMatch(
      /mirror +running\n/,
    );
  });

  test("a mirror with nothing to push yet says so, and only one that has pushed is ok (#1076)", async () => {
    const at = async (lastSuccessAt: Date | null) => {
      const status = () => ({ state: "ok", lastError: null, lastSuccessAt }) as never;
      return (await (await file({ mirror: { status } })).make()).text;
    };
    expect(await at(null)).toMatch(/mirror +nothing to push yet\n/);
    expect(await at(new Date(AT))).toMatch(/mirror +ok, last success 2027-01-12 14:32\n/);
  });

  test("two admins at once share the checks, the next one gets new ones", async () => {
    const list = vi.fn(async () => ({ jobs: [], selfTest: null }));
    const made = await file({ jobs: { list } });
    const [one, two] = await Promise.all([made.make(), made.make()]);
    expect(one).toBe(two);
    expect(list).toHaveBeenCalledTimes(1);
    await made.make();
    expect(list).toHaveBeenCalledTimes(2);
  });
});

test("a part that answers too late says no more, and is asked again only once it has ended", async () => {
  const parts = new Parts();
  const said = async (work: () => Promise<never>) =>
    (await parts.rowsOf("reading jobs", work, 5)).map(({ says }) => String(says));
  let end = (_: Error) => {};
  const hangs = vi.fn(() => new Promise<never>((_, reject) => (end = reject)));
  for (let click = 0; click < 3; click++) expect(await said(hangs)).toEqual(["no answer in time"]);
  // Another part has its own question.
  expect(String((await parts.rowsOf("email", async () => []))[0])).toBe("undefined");
  expect(hangs).toHaveBeenCalledTimes(1);
  end(Object.assign(new Error("x"), { code: "ECONNRESET" }));
  await new Promise((resolve) => setTimeout(resolve));
  expect(await said(() => Promise.reject(new TypeError("x")))).toEqual(["failed,TypeError"]);
  expect(hangs).toHaveBeenCalledTimes(1);
});
