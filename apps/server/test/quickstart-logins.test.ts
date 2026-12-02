import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { LocalAccountsResponse, ROUTES, Session } from "@c4visual/api-contract";
import { describe, expect, onTestFinished, test } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";
import {
  parseQuickStartLogins,
  type QuickStartLogin,
  readQuickStartLogins,
} from "../src/quickstart/logins-list.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { login, type TestServer, type TestServerOptions, useTestServer } from "./helpers.ts";

// The quick start's logins (ADR-0038 amendment of 2026-11-27): the people of `pnpm demo`
// (scripts/demo-seed.mjs) as ready local accounts, which the server creates only as the last step
// of a successful demo load and only when the quick start names their list
// (`C4V_QUICKSTART_LOGINS`, compose.quickstart.yaml). An empty quick start stays empty apart from
// the admin, whatever else gives `main` its first state; an install without the variable never
// creates them.

interface DemoSeed {
  readonly DEMO_USERS: ReadonlyArray<{
    readonly username: string;
    readonly name: string;
    readonly role: string;
    readonly department?: string;
  }>;
}

// A specifier the type checker does not resolve: the script is JavaScript without declarations.
const DEMO_SEED = new URL("../../../scripts/demo-seed.mjs", import.meta.url).href;
const { DEMO_USERS } = (await import(DEMO_SEED)) as DemoSeed;

/** The demo's people but its admin (the quick start's admin is the environment's `admin`). */
const LOGINS: readonly QuickStartLogin[] = DEMO_USERS.filter((user) => user.role !== "admin").map(
  (user, index) => ({
    username: user.username,
    role: user.role as QuickStartLogin["role"],
    department: user.department ?? null,
    displayName: user.name,
    password: `${index}a1b-2c3d-4e5f`,
  }),
);

/** The lines of `logins.tsv` as the quickstart service writes them. */
const LIST = LOGINS.map(
  ({ username, role, department, displayName }) =>
    `${username}\t${role}\t${department ?? "-"}\t${displayName}\t${role}\n`,
).join("");

const PASSWORDS: Readonly<Record<string, string>> = Object.fromEntries(
  LOGINS.map((l) => [l.username, `${l.password}\n`]),
);

/** A temporary folder, removed after the test. */
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "c4v-quickstart-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** The quick start's secrets folder: `logins.tsv` and a `login-<user name>` per login. */
async function secrets(list = LIST, passwords = PASSWORDS): Promise<string> {
  const dir = await tempDir();
  await writeFile(join(dir, "logins.tsv"), list);
  for (const [username, password] of Object.entries(passwords)) {
    await writeFile(join(dir, `login-${username}`), password);
  }
  return join(dir, "logins.tsv");
}

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0" }\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
};

/** A tiny demo layer: one commit onto `main`. */
async function layer(): Promise<string> {
  const dir = await tempDir();
  for (const [path, content] of Object.entries(FILES)) {
    await mkdir(dirname(join(dir, "example", path)), { recursive: true });
    await writeFile(join(dir, "example", path), content);
  }
  const steps = [{ kind: "commit", ref: "main", message: "Demo" }];
  await writeFile(join(dir, "demo.json"), JSON.stringify({ example: "example", steps }));
  return dir;
}

describe("the list of logins", () => {
  test("a line per login: user name, role, department or -, name, role text", () => {
    expect(parseQuickStartLogins(`${LIST}\n`)).toEqual(
      LOGINS.map(({ password: _, ...listed }) => listed),
    );
    expect(LOGINS.map(({ username, role, department }) => [username, role, department])).toEqual([
      ["expert", "expert", null],
      ["vertrieb", "keyuser", "vertrieb"],
      ["einkauf", "keyuser", "einkauf"],
      ["management", "viewer", null],
    ]);
  });

  test.each([
    ["four fields", "expert\texpert\t-\tThomas Wagner\n"],
    ["an unknown role", "boss\tchief\t-\tA B\tChief\n"],
    ["an empty field", "expert\texpert\t\tThomas Wagner\tExpert\n"],
    ["a KeyUser without department", "vertrieb\tkeyuser\t-\tJulia Schneider\tKey-User\n"],
    ["a viewer with a department", "management\tviewer\tvertrieb\tDr. K\tViewer\n"],
    ["a user name outside the rules", "Thomas Wagner\texpert\t-\tThomas Wagner\tExpert\n"],
  ])("refuses a line with %s, naming the line", (_, line) => {
    expect(() => parseQuickStartLogins(`expert\texpert\t-\tThomas\tExpert\n${line}`)).toThrow(
      /^line 2 is not a login/,
    );
  });

  test("refuses a login listed twice", () => {
    expect(() => parseQuickStartLogins(`${LIST}${LIST}`)).toThrow("expert is listed twice");
  });

  test("reads each password beside the list, within the password rules", async () => {
    const file = await secrets();
    expect(readQuickStartLogins(file, "admin")).toEqual(LOGINS);
    expect(() => readQuickStartLogins(join(dirname(file), "missing.tsv"), null)).toThrow(
      "cannot read the list of logins",
    );
    const { expert: _, ...others } = PASSWORDS;
    const withoutExpert = await secrets(LIST, others);
    expect(() => readQuickStartLogins(withoutExpert, null)).toThrow(
      "cannot read the password of expert",
    );
    const short = await secrets(LIST, { ...others, expert: "short\n" });
    expect(() => readQuickStartLogins(short, null)).toThrow(
      "the password of expert breaks a password rule (too_short)",
    );
    // The bootstrap admin signs in first with its user name: no login may take it.
    expect(() => readQuickStartLogins(file, "Expert")).toThrow(
      "expert is the local admin's user name",
    );
  });
});

describe("C4V_QUICKSTART_LOGINS", () => {
  const REQUIRED = {
    DATABASE_URL: "postgres://c4visual:db-password-1234@localhost:5432/c4visual",
    C4V_SESSION_SECRET: "s".repeat(32),
    C4V_ADMIN_USERNAME: "admin",
    C4V_ADMIN_PASSWORD: "correct horse battery staple",
  };
  function issuesOf(env: Record<string, string>): readonly string[] {
    try {
      loadConfig(env);
    } catch (error) {
      if (error instanceof ConfigError) return error.issues;
      throw error;
    }
    throw new Error("expected a ConfigError");
  }

  test("reads the logins and their passwords at startup; unset, there are none", async () => {
    const file = await secrets();
    expect(loadConfig({ ...REQUIRED, C4V_QUICKSTART_LOGINS: file }).quickStartLogins).toEqual(
      LOGINS,
    );
    expect(loadConfig(REQUIRED).quickStartLogins).toBeNull();
  });

  test("refused in a public demo, while local accounts are off, and for a list it cannot use", async () => {
    const file = await secrets();
    expect(issuesOf({ ...REQUIRED, C4V_PUBLIC_DEMO: "true", C4V_QUICKSTART_LOGINS: file })).toEqual(
      [
        "C4V_QUICKSTART_LOGINS: the quick start's logins cannot run in a public demo (C4V_PUBLIC_DEMO=true); unset it",
      ],
    );
    expect(
      issuesOf({ ...REQUIRED, C4V_LOCAL_ACCOUNTS: "false", C4V_QUICKSTART_LOGINS: file }),
    ).toEqual([
      "C4V_QUICKSTART_LOGINS: needs local accounts (C4V_LOCAL_ACCOUNTS on, no OIDC); unset it",
    ]);
    expect(issuesOf({ ...REQUIRED, C4V_QUICKSTART_LOGINS: "logins.tsv" })).toEqual([
      "C4V_QUICKSTART_LOGINS: must be an absolute file path",
    ]);
    // Never the path or a password.
    const missing = join(dirname(file), "missing.tsv");
    expect(issuesOf({ ...REQUIRED, C4V_QUICKSTART_LOGINS: missing })).toEqual([
      "C4V_QUICKSTART_LOGINS: cannot read the list of logins",
    ]);
  });
});

describe("the demo load creates the quick start's logins", () => {
  const startServer = useTestServer({ warm: true, compiles: true });
  const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });
  const withMain = useSeededRepository([{ ref: "main", parent: null, files: FILES }], {
    answerRepeats: true,
    followRefs: true,
  });

  async function serverOn(
    repository: () => SeededRepository,
    options: TestServerOptions & { readonly events?: AuditEvent[] } = {},
  ): Promise<TestServer> {
    const { repoPath, workspace } = await repository().copy();
    const { events, ...rest } = options;
    return startServer({
      ...rest,
      config: { demoDir: await layer(), ...rest.config, repoPath },
      deps: {
        ...rest.deps,
        workspace,
        ...(events ? { recordAudit: async (event: AuditEvent) => void events.push(event) } : {}),
      },
    });
  }

  async function accounts(server: TestServer, cookie: string) {
    const response = await server.app.inject({
      method: "GET",
      url: ROUTES.listLocalAccounts.path,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    return LocalAccountsResponse.parse(response.json()).accounts;
  }

  /** The session of a sign-in with `password`, or the refusal's status and code. */
  async function signIn(server: TestServer, username: string, password: string) {
    const response = await server.app.inject({
      method: "POST",
      url: ROUTES.login.path,
      payload: { username, password },
    });
    if (response.statusCode !== 200) return [response.statusCode, response.json().code];
    const session = Session.parse(response.json());
    return { role: session.role, departments: session.departments };
  }

  const password = (username: string) => LOGINS.find((l) => l.username === username)?.password;

  function loadDemo(server: TestServer, cookie: string) {
    return server.app.inject({ method: "POST", url: ROUTES.loadDemo.path, headers: { cookie } });
  }

  test("none before the load; after it each signs in with its password and role, audited", async () => {
    const events: AuditEvent[] = [];
    const server = await serverOn(empty, { config: { quickStartLogins: LOGINS }, events });
    const cookie = await login(server.app);
    // The quick start's first start: only the admin.
    expect(await accounts(server, cookie)).toEqual([]);
    expect(await signIn(server, "expert", password("expert") ?? "")).toEqual([
      401,
      "invalid_credentials",
    ]);

    expect((await loadDemo(server, cookie)).statusCode).toBe(201);
    const listed = await accounts(server, cookie);
    expect(
      listed.map(({ username, displayName, roles, mustChangePassword, disabled, lastLoginAt }) => ({
        username,
        displayName,
        roles,
        mustChangePassword,
        disabled,
        lastLoginAt,
      })),
    ).toEqual(
      [...LOGINS]
        .sort((a, b) => a.username.localeCompare(b.username))
        .map((l) => ({
          username: l.username,
          displayName: l.displayName,
          roles: [{ role: l.role, department: l.department }],
          // Ready to use: no one-time password to replace; never signed in, so deletable.
          mustChangePassword: false,
          disabled: false,
          lastLoginAt: null,
        })),
    );
    expect(await signIn(server, "expert", password("expert") ?? "")).toEqual({
      role: "expert",
      departments: [],
    });
    expect(await signIn(server, "vertrieb", password("vertrieb") ?? "")).toEqual({
      role: "keyuser",
      departments: ["org:vertrieb"],
    });
    expect(await signIn(server, "einkauf", password("einkauf") ?? "")).toEqual({
      role: "keyuser",
      departments: ["org:einkauf"],
    });
    expect(await signIn(server, "management", password("management") ?? "")).toEqual({
      role: "viewer",
      departments: [],
    });

    // Audited as an admin's "Konto anlegen", by the admin who loaded the demo.
    const commit = events.find((event) => event.type === "ref-update");
    const actor = commit && "actor" in commit ? commit.actor : undefined;
    expect(actor).toMatchObject({ tokenId: null, transport: "rest" });
    const created = events.filter(
      (event) => event.type === "local-account" || event.type === "role-assignment-create",
    );
    expect(created).toHaveLength(2 * LOGINS.length);
    for (const l of LOGINS) {
      const account = listed.find((a) => a.username === l.username);
      expect(created).toContainEqual({
        type: "local-account",
        actor,
        action: "create",
        userId: account?.id,
        username: l.username,
      });
      expect(created).toContainEqual(
        expect.objectContaining({
          type: "role-assignment-create",
          actor,
          userId: account?.id,
          role: l.role,
          department: l.department,
        }),
      );
    }
    // No log line carries a password.
    const log = server.logs.join("");
    expect(log).toContain("quick start login created");
    for (const l of LOGINS) expect(log).not.toContain(l.password);
  });

  test("a restart and a second load create nothing; a reset, disabled or deleted login stays so", async () => {
    const first = await serverOn(empty, { config: { quickStartLogins: LOGINS } });
    let cookie = await login(first.app);
    expect((await loadDemo(first, cookie)).statusCode).toBe(201);
    const id = async (username: string) =>
      (await accounts(first, cookie)).find((a) => a.username === username)?.id ?? "";
    // The admin resets Julia's password, disables Markus and deletes Thomas, who never signed in.
    for (const [route, username] of [
      [ROUTES.resetLocalAccountPassword, "vertrieb"],
      [ROUTES.disableLocalAccount, "einkauf"],
      [ROUTES.deleteLocalAccount, "expert"],
    ] as const) {
      const response = await first.app.inject({
        method: route.method,
        url: route.path.replace(":id", await id(username)),
        headers: { cookie },
      });
      expect(response.statusCode, route.path).toBeLessThan(300);
    }
    const before = await accounts(first, cookie);
    expect(before.map((a) => a.username)).toEqual(["einkauf", "management", "vertrieb"]);

    // A restart on the same database and repository: the start creates none.
    await first.app.close();
    const second = await startServer({
      database: first,
      config: { quickStartLogins: LOGINS, repoPath: first.repoPath },
    });
    cookie = await login(second.app);
    expect(await accounts(second, cookie)).toEqual(before);
    // A second load is refused (`main` holds the demo company): nothing is created again.
    expect((await loadDemo(second, cookie)).statusCode).toBe(409);
    expect(await accounts(second, cookie)).toEqual(before);
    for (const username of ["expert", "vertrieb", "einkauf"]) {
      expect(await signIn(second, username, password(username) ?? ""), username).toEqual([
        401,
        "invalid_credentials",
      ]);
    }
  });

  test("an account of a listed user name stays as it is", async () => {
    const server = await serverOn(empty, { config: { quickStartLogins: LOGINS } });
    const cookie = await login(server.app);
    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createLocalAccount.path,
      headers: { cookie },
      payload: { username: "expert", displayName: "Eva Expertin", role: "viewer" },
    });
    expect(created.statusCode).toBe(201);
    expect((await loadDemo(server, cookie)).statusCode).toBe(201);
    const expert = (await accounts(server, cookie)).find((a) => a.username === "expert");
    expect(expert).toMatchObject({
      displayName: "Eva Expertin",
      roles: [{ role: "viewer", department: null }],
      mustChangePassword: true,
    });
    expect(await signIn(server, "expert", password("expert") ?? "")).toEqual([
      401,
      "invalid_credentials",
    ]);
    expect(await signIn(server, "management", password("management") ?? "")).toMatchObject({
      role: "viewer",
    });
  });

  test("none while main holds another first state: the load is refused", async () => {
    // „Eigenes Unternehmen anlegen“, an import, an upload or an editor save gave `main` its first
    // commit: the demo company never loads there, so its people never come.
    const server = await serverOn(withMain, { config: { quickStartLogins: LOGINS } });
    const cookie = await login(server.app);
    expect((await loadDemo(server, cookie)).statusCode).toBe(409);
    expect(await accounts(server, cookie)).toEqual([]);
  });

  test("an install without the list: the demo load creates no account", async () => {
    // compose.yaml, the image's own command and `pnpm demo` set no C4V_QUICKSTART_LOGINS.
    const server = await serverOn(empty);
    const cookie = await login(server.app);
    expect((await loadDemo(server, cookie)).statusCode).toBe(201);
    expect(await accounts(server, cookie)).toEqual([]);
  });
});
