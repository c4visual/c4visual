// `pnpm demo` (scripts/demo.mjs): its own compose project and ports, the users and their
// roles as local accounts (ADR-0038) without a test identity provider, the arguments, the kept
// secrets and passwords, and what it seeds: the demo company through the product's
// loader, the KeyUsers' proposals with the Expert's Rückfrage and an interview up to its
// submitted proposal, its AI the scripted stand-in of `pnpm e2e --interview-mock`, and what
// `status` prints of a running demo. Starting it needs Docker and a person at a browser; it
// never runs in CI. The seed itself (scripts/demo-seed.mjs) runs against a listening server and a
// scripted provider in apps/server/test/demo-seed.test.ts.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { createStack } from "./compose-stack.mjs";
import {
  accountPassword,
  DEMO,
  demoLanguage,
  demoStack,
  down,
  loginLines,
  newSecrets,
  parseArgs,
  readSecrets,
  refuseInCi,
  SETUP_ADMIN,
  statusLines,
  takeDown,
} from "./demo.mjs";
import {
  accountRequests,
  contentLines,
  DEMO_USERS,
  demoHoldings,
  ENGLISH_PROPOSALS_FILE,
  interviewScript,
  proposalRequests,
  readDemoProposals,
  rueckfrageRequest,
  turnEvents,
  withSetCookies,
} from "./demo-seed.mjs";
import { DEFAULTS as SMOKE } from "./docker-smoke.mjs";
import { DEFAULTS as E2E, INTERVIEW_COMPOSE_FILE, INTERVIEW_TEST_KEY } from "./e2e.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("its own compose project, image and ports: c4visual-demo on 4100, the stand-in AI on 4101", () => {
  expect(DEMO).toEqual({ project: "c4visual-demo", image: "c4visual:demo", port: 4100 });
  // Apart from `pnpm e2e` and `pnpm docker-smoke` (each with the mock IdP's port below its own,
  // `pnpm e2e --interview-mock` with the stand-in AI's above it) ...
  const ports = [DEMO.port, DEMO.port + 1];
  for (const other of [E2E, SMOKE]) {
    expect(DEMO.project).not.toBe(other.project);
    expect(DEMO.image).not.toBe(other.image);
    for (const port of [other.port - 1, other.port, other.port + 1]) {
      expect(ports).not.toContain(port);
    }
  }
  // ... and named where parallel sessions choose their own `--port`.
  const workflow = read("docs/process/workflow.md");
  const paragraph = workflow.slice(workflow.indexOf("- `pnpm e2e` and `pnpm docker-smoke`"));
  const bullet = paragraph.slice(0, paragraph.indexOf("\n- "));
  expect(bullet).toContain(`\`pnpm demo\` (\`${DEMO.project}\`)`);
  expect(bullet).toMatch(new RegExp(`\\b${DEMO.port}\\b`));
  expect(bullet).toMatch(new RegExp(`\\b${DEMO.port + 1}\\b`));
});

test("the stack: no identity provider, the setup admin, and the scripted stand-in for the AI with its fictional key only", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4visual-demo-test-"));
  try {
    const calls = [];
    const runner = async (command, args) => {
      calls.push([command, ...args]);
      return { stdout: Buffer.alloc(0) };
    };
    const { stack, mock } = demoStack({ ...newSecrets(), adminPasswordHash: "h" }, dir, runner);
    await stack.compose(["config"]);
    const files = calls[0].filter((_, i) => calls[0][i - 1] === "-f");
    expect(files).toEqual(["compose.yaml", INTERVIEW_COMPOSE_FILE]);
    // The stand-in on the port above; the server's key is the stand-in's fictional one (its
    // preload refuses any other).
    expect(mock).toEqual({ url: `http://127.0.0.1:${DEMO.port + 1}`, key: INTERVIEW_TEST_KEY });
    const env = readFileSync(stack.envFile, "utf8");
    // No OIDC, so local accounts are on (`C4V_LOCAL_ACCOUNTS` auto, ADR-0038); the local admin of
    // the environment is `setup`, the account `admin` the demo's head of IT.
    expect(env).not.toMatch(/OIDC/);
    expect(env).not.toMatch(/C4V_LOCAL_ACCOUNTS/);
    expect(env).toContain(`\nC4V_ADMIN_USERNAME=${SETUP_ADMIN}\n`);
    expect(stack.admin.username).toBe(SETUP_ADMIN);
    expect(DEMO_USERS.map((user) => user.username)).not.toContain(SETUP_ADMIN);
    expect(env).toContain(`\nANTHROPIC_API_KEY=${INTERVIEW_TEST_KEY}\n`);
    expect(env).toContain(`\nMOCK_ANTHROPIC_PORT=${DEMO.port + 1}\n`);
    expect(env).toMatch(/\nC4V_E2E_PROVIDER_PRELOAD=data:text\/javascript;base64,/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pnpm demo runs scripts/demo.mjs, and CI never runs it", () => {
  const pkg = JSON.parse(read("package.json"));
  expect(pkg.scripts.demo).toBe("node scripts/demo.mjs");
  expect(read(".github/workflows/ci.yml")).not.toMatch(/pnpm demo|scripts\/demo/);
  expect(() => refuseInCi({ CI: "true" })).toThrow(/does not run in CI/);
  expect(() => refuseInCi({ CI: "1" })).toThrow(/does not run in CI/);
  expect(() => refuseInCi({})).not.toThrow();
  expect(() => refuseInCi({ CI: "false" })).not.toThrow();
});

test("the stand-in AI stays a dev tool the product image does not contain; no test sign-in at all", () => {
  const dockerfile = read("Dockerfile");
  const runtime = dockerfile.slice(dockerfile.indexOf("AS runtime"));
  expect(runtime).not.toMatch(/mock|apps\/server\/test|apps\/web\/e2e|interview-provider/);
  expect(read("compose.yaml")).not.toMatch(/mock|PRELOAD/);
  // Nobody at the demo's browser meets the E2E's mock IdP: the demo neither starts nor calls it.
  const script = read("scripts/demo.mjs") + read("scripts/demo-seed.mjs");
  expect(script).not.toMatch(/compose\.oidc|mock-oidc|OIDC_COMPOSE_FILE|oidcSettings|\/oidc\//);
});

test("up [--no-build], down [--reset], status; nothing else", () => {
  expect(parseArgs(["up"])).toEqual({ command: "up", build: true, reset: false });
  expect(parseArgs(["up", "--no-build"])).toEqual({ command: "up", build: false, reset: false });
  expect(parseArgs(["down"])).toEqual({ command: "down", build: true, reset: false });
  expect(parseArgs(["down", "--reset"])).toEqual({ command: "down", build: true, reset: true });
  expect(parseArgs(["status"])).toMatchObject({ command: "status" });
  expect(parseArgs(["up", "--language", "en", "--no-build"])).toEqual({
    ...{ command: "up", build: false, reset: false, language: "en" },
  });
  for (const rest of [["--language"], ["--language", "fr"], ["--language", "--no-build"]])
    expect(() => parseArgs(["up", ...rest])).toThrow(/takes de or en/);
  expect(() => parseArgs(["down", "--language", "en"])).toThrow(/unknown argument --language/);
  expect(() => parseArgs([])).toThrow(/usage: pnpm demo up/);
  expect(() => parseArgs(["start"])).toThrow(/usage/);
  expect(() => parseArgs(["up", "--reset"])).toThrow(/unknown argument --reset/);
  expect(() => parseArgs(["down", "--no-build"])).toThrow(/unknown argument --no-build/);
  expect(() => parseArgs(["status", "--keep"])).toThrow(/unknown argument --keep/);
});

test("one local account per role, keyusers of Vertrieb and Einkauf, each with a German display name", () => {
  expect(DEMO_USERS.map(({ username, role, department }) => [username, role, department])).toEqual([
    ["admin", "admin", undefined],
    ["expert", "expert", undefined],
    ["vertrieb", "keyuser", "vertrieb"],
    ["einkauf", "keyuser", "einkauf"],
    ["management", "viewer", undefined],
  ]);
  // Each account carries its user's role; a keyuser's names its department, no other does.
  const requests = accountRequests();
  expect(requests.map((request) => request.username)).toEqual(
    DEMO_USERS.map((user) => user.username),
  );
  expect(requests[2]).toEqual({
    username: "vertrieb",
    displayName: "Julia Schneider",
    email: "vertrieb@muster-antriebstechnik.example",
    role: "keyuser",
    department: "vertrieb",
  });
  expect(requests.map(({ role, department }) => [role, department])).toEqual([
    ["admin", undefined],
    ["expert", undefined],
    ["keyuser", "vertrieb"],
    ["keyuser", "einkauf"],
    ["viewer", undefined],
  ]);
  // The keyusers' departments exist in the demo company.
  for (const { department } of DEMO_USERS.filter((user) => user.department !== undefined)) {
    expect(read(`examples/demo-company/departments/${department}/${department}.c4v`)).toMatch(
      new RegExp(`^department ${department} `, "m"),
    );
  }
});

test("the printed logins: the URL, every username with its password, the setup admin's", () => {
  const accounts = Object.fromEntries(
    DEMO_USERS.map((user) => [user.username, `pw-${user.username}`]),
  );
  const lines = loginLines({ baseUrl: "http://127.0.0.1:4100", accounts, adminPassword: "pw-123" });
  expect(lines[0]).toBe("C4visual demo: http://127.0.0.1:4100");
  expect(lines).toContain("Sign in with username and password:");
  expect(lines.join("\n")).toContain("Markus Becker (Key-User Einkauf, role keyuser)");
  const english = loginLines({
    ...{ baseUrl: "http://127.0.0.1:4100", accounts, adminPassword: "pw-123", language: "en" },
  });
  expect(english.join("\n")).toContain("Markus Becker (Key user of Purchasing, role keyuser)");
  for (const user of DEMO_USERS) {
    const line = lines.find((candidate) => candidate.trim().startsWith(`${user.username} `));
    expect(line).toContain(`  pw-${user.username}  `);
    expect(line).toContain(user.name);
  }
  expect(lines).toContain(
    "Setup admin (break-glass, not part of the tour): username setup, password pw-123",
  );
  expect(lines.join("\n")).not.toMatch(/mock|no password/i);
  // The tour in both languages.
  expect(lines.join("\n")).toContain("docs/getting-started/tour.md");
  expect(lines.join("\n")).toContain("docs/de/getting-started/tour.md");
});

test("the kept secrets make the same env file on the next up, so the data survives down", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4visual-demo-test-"));
  try {
    expect(readSecrets(dir)).toBeUndefined();
    const secrets = { ...newSecrets(), adminPasswordHash: "scrypt$abc" };
    const make = () =>
      createStack({
        project: DEMO.project,
        image: DEMO.image,
        port: DEMO.port,
        version: "demo",
        work: dir,
        secrets,
      });
    const first = make();
    const contents = readFileSync(first.envFile, "utf8");
    expect(first.envFile).toBe(path.join(dir, "stack.env"));
    expect(contents).toContain(`\nPOSTGRES_PASSWORD=${secrets.postgresPassword}\n`);
    expect(contents).toContain(`\nC4V_SESSION_SECRET=${secrets.sessionSecret}\n`);
    expect(contents).toContain("\nC4V_ADMIN_PASSWORD_HASH=scrypt$abc\n");
    expect(first.admin.password).toBe(secrets.adminPassword);
    expect(readFileSync(make().envFile, "utf8")).toBe(contents);
    // New secrets are new.
    expect(newSecrets().postgresPassword).not.toBe(secrets.postgresPassword);
    // A password per demo user, of the account password rules (ADR-0038: 12 characters and more).
    expect(Object.keys(secrets.accounts)).toEqual(DEMO_USERS.map((user) => user.username));
    for (const password of Object.values(secrets.accounts)) {
      expect(password).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
    }
    expect(new Set(Object.values(secrets.accounts)).size).toBe(DEMO_USERS.length);
    expect(accountPassword()).not.toBe(accountPassword());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect(existsSync(dir)).toBe(false);
});

test("down keeps the volumes, down --reset removes them", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4visual-demo-test-"));
  try {
    const calls = [];
    const stack = createStack({
      project: DEMO.project,
      image: DEMO.image,
      port: DEMO.port,
      work: dir,
      runner: async (command, args) => {
        calls.push([command, ...args]);
        return { stdout: Buffer.alloc(0) };
      },
    });
    const composeArgs = (call) => call.slice(call.indexOf(stack.envFile) + 1);

    await takeDown(stack, { reset: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(0, 4)).toEqual(["docker", "compose", "-p", DEMO.project]);
    expect(composeArgs(calls[0])).toEqual(["down", "--remove-orphans"]);

    await takeDown(stack, { reset: true });
    expect(calls).toHaveLength(2);
    expect(composeArgs(calls[1])).toEqual(["down", "-v", "--remove-orphans"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("down without kept secrets uses a temporary directory and leaves the state directory as it is", async () => {
  // The state the issue names: secrets.json is gone, the env file of the kept volumes is not.
  const dir = mkdtempSync(path.join(tmpdir(), "c4visual-demo-test-"));
  const log = console.log;
  try {
    const kept = "POSTGRES_PASSWORD=the-volumes-password\n";
    writeFileSync(path.join(dir, "stack.env"), kept);
    const calls = [];
    const runner = async (command, args) => {
      calls.push([command, ...args]);
      return { stdout: Buffer.alloc(0) };
    };
    const envFileOf = (call) => call[call.indexOf("--env-file") + 1];
    console.log = () => {};

    // A stack asked for a temporary directory gets one, and `dispose` removes only that.
    const { stack } = demoStack(newSecrets(), null, runner);
    expect(path.dirname(stack.work)).toBe(path.resolve(tmpdir()));
    expect(existsSync(stack.envFile)).toBe(true);
    stack.dispose();
    expect(existsSync(stack.work)).toBe(false);

    await down({ reset: false }, dir, runner);
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(-2)).toEqual(["down", "--remove-orphans"]);
    // Its throwaway env file was outside the state directory and is gone again ...
    const thrownAway = envFileOf(calls[0]);
    expect(path.dirname(thrownAway)).not.toBe(dir);
    expect(existsSync(path.dirname(thrownAway))).toBe(false);
    // ... and the state directory holds what it held.
    expect(readFileSync(path.join(dir, "stack.env"), "utf8")).toBe(kept);
    expect(readSecrets(dir)).toBeUndefined();

    // With kept secrets the env file is the state directory's, which stays.
    const secrets = { ...newSecrets(), adminPasswordHash: "h" };
    writeFileSync(path.join(dir, "secrets.json"), JSON.stringify(secrets));
    await down({ reset: false }, dir, runner);
    expect(envFileOf(calls[1])).toBe(path.join(dir, "stack.env"));
    expect(readSecrets(dir)).toEqual(secrets);

    // Only --reset removes the state directory, with or without kept secrets.
    await down({ reset: true }, dir, runner);
    expect(calls[2].slice(-3)).toEqual(["down", "-v", "--remove-orphans"]);
    expect(existsSync(dir)).toBe(false);
    await down({ reset: true }, dir, runner);
    expect(existsSync(path.dirname(envFileOf(calls[3])))).toBe(false);
    expect(existsSync(dir)).toBe(false);
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the demo company goes in through the product's loader, not an upload of its own", () => {
  // The route of the loader, as the API contract names it ...
  expect(read("packages/api-contract/src/routes.ts")).toContain('path: "/api/v1/admin/demo"');
  const script = read("scripts/demo.mjs") + read("scripts/demo-seed.mjs");
  expect(script).toContain('"POST", "/api/v1/admin/demo"');
  // ... and no upload, no example folder of its own: the image carries the demo layer.
  expect(script).not.toMatch(/\/uploads|examples/);
});

test("the demo keeps the language of its first up (#1027)", () => {
  expect(demoLanguage(undefined, undefined)).toBe("de");
  expect(demoLanguage(undefined, "en")).toBe("en");
  // A demo from before there was a choice is German.
  expect(demoLanguage({}, undefined)).toBe("de");
  expect(demoLanguage({ language: "en" }, undefined)).toBe("en");
  expect(demoLanguage({ language: "en" }, "en")).toBe("en");
  expect(() => demoLanguage({}, "en")).toThrow(/set up in "de": pnpm demo down --reset/);
});

test("the English proposals and interview are the German ones with other texts", () => {
  const [german, english] = [readDemoProposals(), readDemoProposals(ENGLISH_PROPOSALS_FILE)];
  const read = /^(title|note|name|description|purpose|body|answer|text|statement)$/;
  const texts = [];
  const shape = (value) =>
    JSON.parse(
      JSON.stringify(value, (key, one) => {
        if (typeof one !== "string" || !read.test(key)) return one;
        // The name of a tool is no text.
        if (one === "draft_process") return one;
        texts.push(one);
        return "a text";
      }),
    );
  expect(shape(english)).toEqual(shape(german));
  const [mine, others] = [texts.slice(0, texts.length / 2), texts.slice(texts.length / 2)];
  expect(mine.filter((text) => /[äöüßÄÖÜ„]|\b(der|die|und|den|mit|wir)\b/i.test(text))).toEqual([]);
  expect(mine.filter((text) => others.includes(text))).toEqual([]);
});

test("two KeyUser proposals, of Vertrieb and Einkauf, and the Expert's Rückfrage on the first", () => {
  const demo = readDemoProposals();
  const user = (username) => DEMO_USERS.find((candidate) => candidate.username === username);
  const requests = proposalRequests(demo, "a".repeat(40));
  expect(
    requests.map(({ author }) => [author, user(author)?.role, user(author)?.department]),
  ).toEqual([
    ["vertrieb", "keyuser", "vertrieb"],
    ["einkauf", "keyuser", "einkauf"],
  ]);
  for (const { author, body } of requests) {
    expect(body).toMatchObject({ source: "operations", target: "main", base: "a".repeat(40) });
    expect(body.title.length).toBeLessThanOrEqual(120);
    expect(body.note).not.toBe("");
    // Each operation stays in its author's department (a KeyUser's proposal changes one).
    for (const operation of body.operations) {
      const keys = Object.values(operation)
        .flat()
        .filter((value) => /^(org|role):/.test(value));
      expect(keys.length, JSON.stringify(operation)).toBeGreaterThan(0);
      for (const key of keys) expect(key).toMatch(new RegExp(`^(org:${author}|role:${author}\\.)`));
    }
  }

  const rueckfrage = rueckfrageRequest(demo);
  expect(user(rueckfrage.author)?.role).toBe("expert");
  expect(rueckfrage.proposal).toBe(0);
  expect(rueckfrage.body).toMatchObject({ requestsChanges: true });
  expect(rueckfrage.body.body.trim()).not.toBe("");
  // It refers to the element its proposal adds: the Vertrieb's local tool.
  const [added] = demo.proposals[0].operations;
  expect(rueckfrage.body.elementKey).toBe(`element:vertrieb.${added.id}`);
  expect(added).toMatchObject({ op: "addLocalSystem", department: "org:vertrieb" });
});

test("one interview of the Einkauf KeyUser: every turn an answer, ended by the stand-in's text", () => {
  const { interview } = readDemoProposals();
  const author = DEMO_USERS.find((user) => user.username === interview.author);
  expect(author).toMatchObject({ role: "keyuser", department: "einkauf" });
  expect(interview.department).toBe(`org:${author.department}`);
  expect(interview.turns.length).toBeGreaterThan(1);
  for (const { answer, steps } of interview.turns) {
    expect(answer.trim()).not.toBe("");
    // The stand-in answers each provider request with one step; the turn ends with a text.
    expect(typeof steps.at(-1).text).toBe("string");
    for (const step of steps.slice(0, -1)) expect(step.tool?.name).toBe("draft_process");
  }
  // The script the stand-in takes (at most 32 steps), in the turns' order.
  const { steps } = interviewScript({ interview });
  expect(steps).toEqual(interview.turns.flatMap((turn) => turn.steps));
  expect(steps.length).toBeLessThanOrEqual(32);
});

test("a turn's stream: its events when it completed, an error when it stopped or a tool was refused", () => {
  const frame = (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
  const complete = { type: "complete", outcome: "complete", turnRevision: 2 };
  const text = { type: "text", text: "Danke" };
  expect(turnEvents([text, complete].map(frame).join(""))).toEqual([text, complete]);
  const stopped = { ...complete, outcome: "stopped", reason: "provider_error" };
  expect(() => turnEvents([text, stopped].map(frame).join(""))).toThrow(/provider_error/);
  const refused = { type: "tool", tool: "draft_process", phase: "refused" };
  expect(() => turnEvents([refused, complete].map(frame).join(""))).toThrow(/refused/);
  expect(() => turnEvents("")).toThrow(/did not complete/);
});

test("the cookies of one person: set, replaced, and removed when cleared", () => {
  const first = withSetCookies(new Map(), [
    "c4v_oidc=state.sig; Max-Age=600; Path=/; HttpOnly; SameSite=Lax",
  ]);
  expect([...first]).toEqual([["c4v_oidc", "state.sig"]]);
  const second = withSetCookies(first, [
    "c4v_oidc=; Max-Age=0; Path=/",
    "c4v_session=token.sig; Path=/; HttpOnly",
  ]);
  expect([...second]).toEqual([["c4v_session", "token.sig"]]);
  expect([...first]).toEqual([["c4v_oidc", "state.sig"]]);
  expect([...withSetCookies(second, ["c4v_session=next"])]).toEqual([["c4v_session", "next"]]);
});

test("up prints the refs and the open proposals, with the Rückfrage and the interview", () => {
  const proposals = [
    { number: 3, title: "Interview", createdBy: { id: "u2", displayName: "Markus Becker" } },
    { number: 2, title: "Einkauf", createdBy: { id: "u2", displayName: "Markus Becker" } },
    {
      number: 1,
      title: "Vertrieb",
      createdBy: { id: "u1", displayName: "Julia Schneider" },
      reviewState: "changes_requested",
    },
  ];
  const refs = ["main", "scenario/soll-2027", "snapshot/ist-2026-q3"];
  expect(
    contentLines({ accounts: true, loaded: true, proposed: true, interviewed: 3, refs, proposals }),
  ).toEqual([
    "Loaded the demo company Muster Antriebstechnik.",
    "Added a local account for each demo user.",
    "Added the KeyUsers' proposals and the Expert's Rückfrage.",
    "Added the interview of Markus Becker, sent as proposal #3.",
    "Refs: main, scenario/soll-2027, snapshot/ist-2026-q3",
    "Open proposals: 3",
    "  #3 Interview (Markus Becker)",
    "  #2 Einkauf (Markus Becker)",
    "  #1 Vertrieb (Julia Schneider, Rückfrage)",
  ]);
  expect(contentLines({ loaded: false, proposed: false, refs, proposals: [] })).toEqual([
    "The repository has content already: kept as it is (pnpm demo down --reset starts over).",
    "Refs: main, scenario/soll-2027, snapshot/ist-2026-q3",
    "Open proposals: 0",
  ]);
});

const RUNNING = { c4visual: "running", "mock-anthropic": "running" };
const BASE_URL = "http://127.0.0.1:4100";
const HELD = {
  refs: ["main", "scenario/soll-2027", "snapshot/ist-2026-q3"],
  proposals: [
    { number: 2, title: "Einkauf", createdBy: { id: "u2", displayName: "Markus Becker" } },
    {
      number: 1,
      title: "Vertrieb",
      createdBy: { id: "u1", displayName: "Julia Schneider" },
      reviewState: "changes_requested",
    },
  ],
};

test("status of a running demo prints what it holds as up does, then the logins", () => {
  const secrets = { ...newSecrets(), adminPassword: "pw-123" };
  const logins = loginLines({
    baseUrl: BASE_URL,
    accounts: secrets.accounts,
    adminPassword: "pw-123",
  });
  const lines = statusLines({
    services: RUNNING,
    kept: true,
    secrets,
    holdings: HELD,
    baseUrl: BASE_URL,
  });
  // The same content lines as `up`, without what `up` added just now.
  const held = contentLines({ loaded: false, proposed: false, ...HELD }).slice(1);
  expect(held).toEqual([
    "Refs: main, scenario/soll-2027, snapshot/ist-2026-q3",
    "Open proposals: 2",
    "  #2 Einkauf (Markus Becker)",
    "  #1 Vertrieb (Julia Schneider, Rückfrage)",
  ]);
  expect(lines).toEqual(["c4visual-demo runs.", "", ...held, "", ...logins]);

  // A server that does not answer yet: why, then the logins.
  const error = { error: "POST /api/v1/auth/login answered 503: starting" };
  expect(
    statusLines({ services: RUNNING, kept: true, secrets, holdings: error, baseUrl: BASE_URL }),
  ).toEqual([
    "c4visual-demo runs.",
    "",
    "What it holds is not readable now: POST /api/v1/auth/login answered 503: starting",
    "",
    ...logins,
  ]);
  // Without the kept secrets (no admin password to sign in with): the URL, as before.
  expect(statusLines({ services: RUNNING, kept: true, baseUrl: BASE_URL })).toEqual([
    "c4visual-demo runs.",
    "",
    `C4visual demo: ${BASE_URL}`,
  ]);
  // A demo an earlier pnpm demo set up with its test sign-in (no account passwords): start over.
  const { accounts: _accounts, ...earlier } = secrets;
  expect(
    statusLines({ services: RUNNING, kept: true, secrets: earlier, baseUrl: BASE_URL }),
  ).toEqual([
    "c4visual-demo runs.",
    "",
    "c4visual-demo was set up by an earlier pnpm demo with a test sign-in: pnpm demo down --reset, then pnpm demo up.",
  ]);
});

test("status of a stopped or partial demo prints what it printed before", () => {
  const secrets = newSecrets();
  const partial = { c4visual: "exited", "mock-anthropic": "running" };
  expect(statusLines({ services: partial, kept: true, secrets, baseUrl: BASE_URL })).toEqual([
    "c4visual-demo does not run fully: c4visual exited, mock-anthropic running.",
    "pnpm demo up starts it.",
  ]);
  expect(statusLines({ services: {}, kept: true, secrets, baseUrl: BASE_URL })).toEqual([
    "c4visual-demo is stopped; its data is kept.",
    "pnpm demo up starts it.",
  ]);
  expect(statusLines({ services: {}, kept: false, baseUrl: BASE_URL })).toEqual([
    "c4visual-demo is not set up.",
    "pnpm demo up starts it.",
  ]);
});

test("status reads what the demo holds as the setup admin: the refs without proposal branches, the open proposals", async () => {
  const requests = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push([request.method, request.url, request.headers.cookie ?? null]);
      const json = (status, value, headers = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(JSON.stringify(value));
      };
      if (request.method === "POST" && request.url === "/api/v1/auth/login") {
        const { username, password } = JSON.parse(body);
        if (username !== "setup" || password !== "pw-123") return json(401, { error: "no" });
        return json(200, {}, { "set-cookie": "c4v_session=admin.sig; Path=/; HttpOnly" });
      }
      if (request.headers.cookie !== "c4v_session=admin.sig") return json(401, { error: "no" });
      if (request.url === "/api/v1/refs") {
        const names = [
          "main",
          "proposal/1",
          "proposal/2",
          "scenario/soll-2027",
          "snapshot/ist-2026-q3",
        ];
        return json(200, { refs: names.map((name) => ({ name })) });
      }
      if (request.url === "/api/v1/proposals?status=open") {
        return json(200, { proposals: HELD.proposals, nextCursor: null });
      }
      return json(404, { error: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const admin = { username: "setup", password: "pw-123" };
    expect(await demoHoldings({ baseUrl, admin })).toEqual(HELD);
    // It signs in and only reads.
    expect(requests).toEqual([
      ["POST", "/api/v1/auth/login", null],
      ["GET", "/api/v1/refs", "c4v_session=admin.sig"],
      ["GET", "/api/v1/proposals?status=open", "c4v_session=admin.sig"],
    ]);
    await expect(demoHoldings({ baseUrl, admin: { ...admin, password: "wrong" } })).rejects.toThrow(
      /POST \/api\/v1\/auth\/login answered 401/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the tour and the command lists name pnpm demo", () => {
  expect(read("README.md")).toContain("pnpm demo up");
  expect(read("CLAUDE.md")).toMatch(/^pnpm demo up\|down\|status/m);
  const setup = read("docs/operate/demo.md");
  expect(setup).toContain("pnpm demo up");
  expect(setup).toContain("pnpm demo down");
  // The tour in German and English; the old address points to both.
  const pointer = read("docs/product/try-it.md");
  for (const page of ["de/getting-started/tour.md", "getting-started/tour.md"])
    expect(pointer).toContain(`](../${page})`);
  for (const [page, signIn, demo] of [
    ["docs/de/getting-started/tour.md", "**Benutzername** und **Passwort**", "../operate/demo.md"],
    ["docs/getting-started/tour.md", "**Username** and **Password**", "../operate/demo.md"],
  ]) {
    const guide = read(page);
    // Reader tours link the moved admin setup rather than leading with developer tooling.
    expect(guide).toContain(`](${demo})`);
    for (const user of DEMO_USERS) {
      expect(guide, page).toContain(user.name);
      expect(guide, page).toContain(`\`${user.username}\``);
    }
    // What the first up seeds, and the sign-in on the product's own page with the printed
    // passwords: no test identity provider.
    for (const ref of ["snapshot/ist-2026-q3", "scenario/soll-2027"]) expect(guide).toContain(ref);
    const text = guide.replace(/\s+/g, " ");
    // Each tour goes with the demo company in its own language (#1027).
    const seeded = page.startsWith("docs/de/")
      ? readDemoProposals()
      : readDemoProposals(ENGLISH_PROPOSALS_FILE);
    for (const { title } of seeded.proposals) expect(text, page).toContain(title);
    // The interview: the process it drafted.
    for (const { steps } of seeded.interview.turns) {
      for (const step of steps) {
        if (step.tool) expect(text, page).toContain(step.tool.input.description.name);
      }
    }
    expect(text).toContain(signIn);
    expect(text).toContain("`pnpm demo status`");
    expect(guide).not.toMatch(/mock|test identity|Test-Identity|Registered users/i);
  }
});
