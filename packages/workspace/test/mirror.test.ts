import { readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkMirrorProxy,
  checkMirrorUrl,
  DEFAULT_MIRROR_USERNAME,
  GitWorkspace,
  MIRROR_REFSPECS,
  mirrorSecrets,
  sanitizeMirrorText,
  WorkspaceError,
} from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { mirrorAuthorization, mirrorEnvironment, mirrorPushArgs } from "../src/git/mirror";
import { KILLS_PROCESS_GROUP } from "../src/git/run-git";
import { type Relay, startRelay } from "./git-http-relay";
import { files, importHistory, joerg, mustCommit, rawGit } from "./helpers";
import { startProxy } from "./http-proxy";

// The push mirror (ADR-0031) against a local bare remote served over https by the test relay,
// with a test CA as the CA file: the refs it carries and prunes, the token as a header only, the
// https-only and no-redirect policy, TLS verification and the timeout. No test opens a `file`,
// `ssh` or plain `http` transport. The outbound proxy is a local `CONNECT` proxy: git
// reaches it over http and tunnels the https push through it.

const TLS_DIR = fileURLToPath(new URL("./fixtures/mirror-tls/", import.meta.url));
const TLS = {
  key: readFileSync(join(TLS_DIR, "server-key.pem"), "utf8"),
  cert: readFileSync(join(TLS_DIR, "server.pem"), "utf8"),
};
const CA_FILE = join(TLS_DIR, "ca.pem");
const TOKEN = "glpat-mirror-test-token-0123456789";
const HEADER = mirrorAuthorization(DEFAULT_MIRROR_USERNAME, TOKEN);
/** The proxy's password, with characters that a URL percent-encodes. */
const PROXY_PASSWORD = "pr0xy@pass:w/rd";
const PROXY_USERINFO = `proxy-user:${encodeURIComponent(PROXY_PASSWORD)}`;
const PROXY_HEADER = `Basic ${Buffer.from(`proxy-user:${PROXY_PASSWORD}`).toString("base64")}`;
/** The proxy variables a server (or Docker's client proxy settings) may have. */
const PROXY_VARIABLES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"];

/** Runs `action` with `variables` set in `process.env`, then restores them. */
async function withEnv<T>(variables: Record<string, string>, action: () => T): Promise<Awaited<T>> {
  const saved = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]));
  Object.assign(process.env, variables);
  try {
    return await action();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** git's configuration in a mirror environment (`GIT_CONFIG_*`). */
function gitConfigOf(env: Record<string, string>): Record<string, string | undefined> {
  return Object.fromEntries(
    Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, index) => [
      env[`GIT_CONFIG_KEY_${index}`],
      env[`GIT_CONFIG_VALUE_${index}`],
    ]),
  );
}

/**
 * The live processes (Linux `/proc`) of git's https transport for `url`: `git remote-https <url>
 * <url>` and the `git-remote-https` it runs. A zombie has an empty command line and is not one.
 */
async function remoteHelpers(url: string): Promise<number[]> {
  const pids: number[] = [];
  for (const entry of await readdir("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const args = await readFile(`/proc/${entry}/cmdline`, "utf8").then(
      (text) => text.split("\0"),
      (): string[] => [],
    );
    if (args.some((arg) => /remote-https$/.test(arg)) && args.includes(url)) {
      pids.push(Number(entry));
    }
  }
  return pids;
}

function errorOf(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return null;
}

/** `refname commit` of every ref below `refs/` (tags peeled), sorted. */
async function refsOf(workspace: GitWorkspace): Promise<Record<string, string>> {
  const out = await rawGit(workspace.gitDir, [
    "for-each-ref",
    "--format=%(refname) %(objectname) %(*objectname)",
  ]);
  const refs: Record<string, string> = {};
  for (const line of out.trim().split("\n").filter(Boolean)) {
    const [ref = "", object = "", peeled = ""] = line.split(" ");
    refs[ref] = peeled || object;
  }
  return refs;
}

describe("mirror options", () => {
  test("only https URLs with a host and without user info, query or control characters", () => {
    const refused: [string, string][] = [
      ["http://git.example.com/acme/arch.git", "url-scheme"],
      ["ssh://git@git.example.com/acme/arch.git", "url-scheme"],
      ["file:///srv/arch.git", "url-scheme"],
      ["ext::sh -c touch% /tmp/x", "url-scheme"],
      ["git.example.com:acme/arch.git", "url-scheme"],
      ["https://user@git.example.com/arch.git", "url-userinfo"],
      ["https://user:secret@git.example.com/arch.git", "url-userinfo"],
      ["https://git.example.com/arch.git?x=1", "url"],
      ["https://git.example.com/arch.git\n", "url"],
      ["not a url", "url"],
    ];
    for (const [url, reason] of refused) {
      const error = errorOf(() => checkMirrorUrl(url));
      expect(error, url).toBeInstanceOf(WorkspaceError);
      expect(error).toMatchObject({ code: "invalid-option", details: { reason } });
      expect((error as Error).message).not.toContain("secret");
    }
    expect(checkMirrorUrl("https://dev.azure.com/acme/arch/_git/arch").host).toBe("dev.azure.com");
  });

  test("the token is no argument; git gets it as a header in GIT_CONFIG_* only", () => {
    const args = mirrorPushArgs("/srv/c4visual.git", "https://git.example.com/a.git", [
      ...MIRROR_REFSPECS,
    ]);
    expect(args).toEqual([
      "--git-dir=/srv/c4visual.git",
      "push",
      "--force",
      "--prune",
      "--no-verify",
      "--quiet",
      "--",
      "https://git.example.com/a.git",
      "refs/heads/main:refs/heads/main",
      "refs/heads/scenario/*:refs/heads/scenario/*",
      "refs/tags/snapshot/*:refs/tags/snapshot/*",
    ]);
    expect(args.join(" ")).not.toContain(TOKEN);

    const saved = { ...process.env };
    try {
      process.env.GIT_TRACE = "1";
      process.env.GIT_CURL_VERBOSE = "1";
      process.env.DATABASE_URL = "postgres://secret@db/c4visual";
      process.env.HTTPS_PROXY = "http://proxy.example.com:3128";
      const env = mirrorEnvironment({ username: "ci-bot", token: TOKEN, caFile: CA_FILE });
      const config = Object.fromEntries(
        Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, index) => [
          env[`GIT_CONFIG_KEY_${index}`],
          env[`GIT_CONFIG_VALUE_${index}`],
        ]),
      );
      expect(config).toEqual({
        ...(process.platform === "win32" ? { "http.sslBackend": "openssl" } : {}),
        "protocol.allow": "never",
        "protocol.https.allow": "always",
        "http.followRedirects": "false",
        "http.sslVerify": "true",
        "credential.helper": "",
        "http.lowSpeedLimit": "1",
        "http.lowSpeedTime": "300",
        "http.extraHeader": `Authorization: Basic ${Buffer.from(`ci-bot:${TOKEN}`).toString("base64")}`,
        "http.sslCAInfo": CA_FILE,
      });
      const names = Object.keys(env).map((name) => name.toUpperCase());
      expect(names).not.toContain("GIT_TRACE");
      expect(names).not.toContain("GIT_CURL_VERBOSE");
      expect(names).not.toContain("DATABASE_URL");
      expect(names).not.toContain("HTTPS_PROXY");
      expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
      expect(env.GIT_CONFIG_GLOBAL).toBe("/dev/null");
      expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    } finally {
      for (const name of ["GIT_TRACE", "GIT_CURL_VERBOSE", "DATABASE_URL", "HTTPS_PROXY"]) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
    for (const [username, token] of [
      ["ci-bot", "two words"],
      ["ci-bot", "line\nbreak"],
      ["ci:bot", TOKEN],
      ["", TOKEN],
    ] as const) {
      expect(errorOf(() => mirrorEnvironment({ username, token }))).toMatchObject({
        code: "invalid-option",
      });
    }
  });

  test("only http proxies with a host, an optional port and user info, no path or query", () => {
    const refused: [string, string][] = [
      ["https://proxy.example.com:3128", "proxy-scheme"],
      ["socks5://proxy.example.com:1080", "proxy-scheme"],
      ["file:///etc/proxy", "proxy-scheme"],
      ["proxy.example.com:3128", "proxy-scheme"],
      ["http://proxy.example.com:3128/path", "proxy"],
      ["http://proxy.example.com:3128?secret=1", "proxy"],
      ["http://proxy.example.com:3128#secret", "proxy"],
      ["http://user:secret@proxy.example.com:3128\n", "proxy"],
      ["http://user:se cret@proxy.example.com:3128", "proxy"],
      ["http://secret@", "proxy"],
      ["not a url", "proxy"],
    ];
    for (const [proxy, reason] of refused) {
      const error = errorOf(() => checkMirrorProxy(proxy));
      expect(error, proxy).toBeInstanceOf(WorkspaceError);
      expect(error).toMatchObject({ code: "invalid-option", details: { reason } });
      expect((error as Error).message).not.toContain("secret");
      expect(
        errorOf(() => mirrorEnvironment({ username: "ci-bot", token: TOKEN, proxy })),
      ).toMatchObject({ code: "invalid-option", details: { reason } });
    }
    for (const proxy of [
      "http://proxy.example.com:3128",
      "http://proxy.example.com/",
      `http://${PROXY_USERINFO}@10.0.0.5:8080`,
      "http://[::1]:3128",
    ]) {
      expect(checkMirrorProxy(proxy).protocol, proxy).toBe("http:");
    }
  });

  test("the proxy reaches git as http.proxy in GIT_CONFIG_* only; HTTPS_PROXY never does", async () => {
    const proxy = `http://${PROXY_USERINFO}@proxy.example.com:3128`;
    const inherited = Object.fromEntries(
      PROXY_VARIABLES.map((name) => [name, "http://inherited.example.com:3128"]),
    );
    const [without, withProxy] = await withEnv(inherited, () => [
      mirrorEnvironment({ username: "ci-bot", token: TOKEN }),
      mirrorEnvironment({ username: "ci-bot", token: TOKEN, proxy }),
    ]);
    // Without the setting the environment stays ADR-0031's: no proxy at all.
    expect(gitConfigOf(without)["http.proxy"]).toBeUndefined();
    expect(Object.keys(gitConfigOf(withProxy)).filter((key) => key !== "http.proxy")).toEqual(
      Object.keys(gitConfigOf(without)),
    );
    expect(gitConfigOf(withProxy)["http.proxy"]).toBe(proxy);
    for (const env of [without, withProxy]) {
      const names = Object.keys(env).map((name) => name.toUpperCase());
      for (const name of PROXY_VARIABLES) expect(names).not.toContain(name.toUpperCase());
      expect(JSON.stringify(env)).not.toContain("inherited.example.com");
    }
    expect(JSON.stringify(without)).not.toContain(PROXY_PASSWORD);
  });

  test("sanitised output: no proxy URL, password or Proxy-Authorization of it", () => {
    const proxy = `http://${PROXY_USERINFO}@proxy.example.com:3128`;
    const text = [
      `fatal: Invalid proxy URL '${proxy}'`,
      `> Proxy-Authorization: ${PROXY_HEADER}`,
      `proxy said: bad password ${PROXY_PASSWORD} (${encodeURIComponent(PROXY_PASSWORD)})`,
      `fatal: ${PROXY_HEADER.slice("Basic ".length)}`,
      "fatal: unable to access 'https://git.example.com/a.git/': CONNECT tunnel failed, response 407",
    ].join("\n");
    const clean = sanitizeMirrorText(text, mirrorSecrets(DEFAULT_MIRROR_USERNAME, TOKEN, proxy));
    expect(clean).not.toContain(encodeURIComponent(PROXY_PASSWORD));
    expect(clean).not.toContain(PROXY_PASSWORD);
    expect(clean).not.toContain(PROXY_HEADER.slice("Basic ".length));
    expect(clean).not.toContain("proxy-user:");
    expect(clean).toContain("CONNECT tunnel failed, response 407");
    // A proxy without a password has nothing to hide but the URL itself.
    expect(mirrorSecrets("u", TOKEN, "http://proxy-user@proxy.example.com:3128")).not.toContain(
      "proxy-user",
    );
  });

  test("sanitised output: URLs cut to their origin, no header, token or base64 of it", () => {
    const basic = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
    const text = [
      "fatal: unable to access 'https://git.example.com/acme/secret-project.git/': 401",
      `> Authorization: Basic ${basic}`,
      `remote: invalid token ${TOKEN} (${Buffer.from(TOKEN).toString("base64")})`,
      `fatal: ${basic}`,
    ].join("\n");
    const clean = sanitizeMirrorText(text, [TOKEN, `x-access-token:${TOKEN}`]);
    expect(clean).toBe(
      [
        "fatal: unable to access 'https://git.example.com': 401",
        "> Authorization: [redacted]",
        "remote: invalid token [redacted] ([redacted])",
        "fatal: [redacted]",
      ].join("\n"),
    );
  });
});

describe("pushMirror against a local https remote", () => {
  let source: GitWorkspace;
  let remote: GitWorkspace;
  let relay: Relay;
  let dir: string;
  let commits: Record<"base" | "next" | "scen" | "prop", string>;
  /** The read-only demo ref's commit (ADR-0035), reachable from `refs/demo/main` only. */
  let demo: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
    source = await GitWorkspace.init(join(dir, "source.git"));
    remote = await GitWorkspace.init(join(dir, "remote.git"));
    commits = await importHistory(
      source,
      {
        base: { branch: "main", parent: null, upsert: { "c4visual.json": "{}\n" } },
        next: { branch: "main", parent: "base", upsert: { "catalog/a.c4v": "a\n" } },
        scen: { branch: "scenario/erp-2027", parent: "base", upsert: { "catalog/b.c4v": "b\n" } },
        prop: { branch: "proposal/7", parent: "next", upsert: { "catalog/c.c4v": "c\n" } },
      },
      { "scenario/alt": "base", "feature/x": "next" },
    );
    await source.createTag({
      name: "refs/tags/snapshot/ist-2026",
      target: commits.base,
      tagger: joerg,
      message: "Snapshot snapshot/ist-2026",
    });
    await rawGit(source.gitDir, ["tag", "v1", commits.next]);
    await source.createRef("refs/archive/proposal/3", commits.base);
    await source.createRef("refs/archive/scenario/alt-2025", commits.base);
    ({ commit: demo } = await source.writeCommit({
      parent: commits.next,
      changes: { upsert: files({ "catalog/demo.c4v": "demo\n" }) },
      author: joerg,
      message: "Demo",
    }));
    await source.createDemoRefs(new Map([["refs/demo/main", demo]]));
    // The remote's own refs: a branch and a tag outside the namespaces; and what the push undoes:
    // a commit someone pushed to the mirror's main directly, and a scenario the app archived.
    const fremd = await mustCommit(remote, "refs/heads/fremd", null, {
      upsert: files({ "README.md": "fremd\n" }),
    });
    const updates = ["refs/heads/main", "refs/heads/scenario/stale", "refs/tags/release-1"];
    await rawGit(
      remote.gitDir,
      ["update-ref", "--stdin"],
      updates.map((ref) => `create ${ref} ${fremd}\n`).join(""),
    );
    relay = await startRelay(remote, { tls: TLS, requireAuthorization: HEADER });
  });

  afterAll(async () => {
    await relay?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test("forces main, scenario/* and snapshot/* with the token as a header, pruned within them", async () => {
    const before = relay.authorizations.length;
    const result = await source.pushMirror({ url: relay.url, token: TOKEN, caFile: CA_FILE });
    expect(result).toEqual({
      status: "pushed",
      refs: [
        { name: "main", ref: "refs/heads/main", commit: commits.next },
        { name: "scenario/alt", ref: "refs/heads/scenario/alt", commit: commits.base },
        { name: "scenario/erp-2027", ref: "refs/heads/scenario/erp-2027", commit: commits.scen },
        { name: "snapshot/ist-2026", ref: "refs/tags/snapshot/ist-2026", commit: commits.base },
      ],
    });
    const refs = await refsOf(remote);
    expect(Object.keys(refs).sort()).toEqual([
      "refs/heads/fremd",
      "refs/heads/main",
      "refs/heads/scenario/alt",
      "refs/heads/scenario/erp-2027",
      "refs/tags/release-1",
      "refs/tags/snapshot/ist-2026",
    ]);
    // Forced over the mirror's own main; the archived scenario/stale is pruned, while fremd and
    // release-1 lie outside the namespaces and stay.
    expect(refs["refs/heads/main"]).toBe(commits.next);
    expect(refs["refs/heads/fremd"]).toBe(refs["refs/tags/release-1"]);
    expect(refs["refs/tags/snapshot/ist-2026"]).toBe(commits.base);
    // ADR-0035: the demo beside real data is never mirrored, neither its ref nor its commit.
    await expect(rawGit(remote.gitDir, ["cat-file", "-e", demo])).rejects.toThrow();
    // The annotated tag object itself arrives, not a lightweight copy.
    expect(
      (await rawGit(remote.gitDir, ["cat-file", "-t", "refs/tags/snapshot/ist-2026"])).trim(),
    ).toBe("tag");
    const sent = relay.authorizations.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((header) => header === HEADER)).toBe(true);
    expect(relay.failures).toEqual([]);
  });

  test("a refused token fails as a result whose message names the host only", async () => {
    const wrong = "glpat-wrong-token-9876543210";
    const result = await source.pushMirror({ url: relay.url, token: wrong, caFile: CA_FILE });
    expect(result).toMatchObject({ status: "failed", reason: "exit" });
    if (result.status !== "failed") return;
    expect(result.exitCode).not.toBe(0);
    expect(result.message).toContain(new URL(relay.url).host);
    expect(result.message).not.toContain("repo.git");
    for (const secret of [wrong, Buffer.from(`x-access-token:${wrong}`).toString("base64")]) {
      expect(result.message).not.toContain(secret);
    }
  });

  test("TLS is verified: a CA file that does not vouch for the remote is refused", async () => {
    const caFile = join(TLS_DIR, "other-ca.pem");
    const result = await source.pushMirror({ url: relay.url, token: TOKEN, caFile });
    expect(result).toMatchObject({ status: "failed", reason: "exit" });
  });

  test("a redirect is not followed, so the header never reaches another host", async () => {
    const other = await startRelay(remote, { tls: TLS });
    const redirecting = await startRelay(remote, {
      tls: TLS,
      redirectTo: new URL(other.url).origin,
    });
    try {
      const result = await source.pushMirror({
        url: redirecting.url,
        token: TOKEN,
        caFile: CA_FILE,
      });
      expect(result).toMatchObject({ status: "failed", reason: "exit" });
      expect(redirecting.authorizations.length).toBeGreaterThan(0);
      expect(other.authorizations).toEqual([]);
    } finally {
      await Promise.all([other.close(), redirecting.close()]);
    }
  });

  test("a push that hangs is killed after the timeout, or when the signal aborts", async () => {
    const hanging = await startRelay(remote, { tls: TLS, hang: true });
    try {
      const timedOut = await source.pushMirror({
        url: hanging.url,
        token: TOKEN,
        caFile: CA_FILE,
        timeoutMs: 300,
      });
      expect(timedOut).toMatchObject({ status: "failed", reason: "timeout" });
      const controller = new AbortController();
      const pushing = source.pushMirror({
        url: hanging.url,
        token: TOKEN,
        caFile: CA_FILE,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(), 100);
      expect(await pushing).toMatchObject({ status: "failed", reason: "aborted" });
    } finally {
      await hanging.close();
    }
  });

  // Git leads a process group of its own and the kill ends the whole group, so neither the
  // deadline nor an abort leaves a `git-remote-https` holding a connection for up to 5 minutes
  // (`http.lowSpeedTime`, still the bound on Windows, where these tests do not run). Each kill
  // comes only once the helper is connected and waits for the remote's answer, so the helper this
  // push started is the one that must go.
  const killsGroupOnLinux = KILLS_PROCESS_GROUP && process.platform === "linux";

  /** Waits until a push to `relay` has a connected helper that sent a request after `requests`. */
  const connected = (relay: Relay, requests: number, timeout: number) =>
    vi.waitFor(
      async () => {
        expect(relay.authorizations.length).toBeGreaterThan(requests);
        expect(await remoteHelpers(relay.url)).not.toEqual([]);
      },
      { timeout, interval: 50 },
    );
  const gone = (relay: Relay) =>
    vi.waitFor(async () => expect(await remoteHelpers(relay.url)).toEqual([]), {
      timeout: 1_000,
      interval: 50,
    });

  test.runIf(killsGroupOnLinux)(
    "on Linux, a push killed at its deadline leaves no git-remote-https behind",
    async () => {
      const hanging = await startRelay(remote, { tls: TLS, hang: true });
      try {
        const requests = hanging.authorizations.length;
        const pushing = source.pushMirror({
          url: hanging.url,
          token: TOKEN,
          caFile: CA_FILE,
          timeoutMs: 1_500,
        });
        // The helper is up before the deadline, so the deadline's kill is the one that ends it.
        await connected(hanging, requests, 1_200);
        expect(await pushing).toMatchObject({ status: "failed", reason: "timeout" });
        await gone(hanging);
      } finally {
        await hanging.close();
      }
    },
  );

  test.runIf(killsGroupOnLinux)(
    "on Linux, a push killed by the signal leaves no git-remote-https behind",
    async () => {
      const hanging = await startRelay(remote, { tls: TLS, hang: true });
      try {
        const requests = hanging.authorizations.length;
        const controller = new AbortController();
        const pushing = source.pushMirror({
          url: hanging.url,
          token: TOKEN,
          caFile: CA_FILE,
          signal: controller.signal,
        });
        await connected(hanging, requests, 2_500);
        controller.abort();
        expect(await pushing).toMatchObject({ status: "failed", reason: "aborted" });
        await gone(hanging);
      } finally {
        await hanging.close();
      }
    },
  );

  test("through an outbound proxy: CONNECT to the remote, the token only inside the tunnel", async () => {
    const proxy = await startProxy({ requireAuthorization: PROXY_HEADER });
    try {
      const before = relay.authorizations.length;
      const via = `http://${PROXY_USERINFO}@${new URL(proxy.url).host}`;
      const result = await source.pushMirror({
        url: relay.url,
        token: TOKEN,
        caFile: CA_FILE,
        proxy: via,
      });
      expect(result).toMatchObject({ status: "pushed" });
      expect(await refsOf(remote)).toMatchObject({ "refs/heads/main": commits.next });
      // Every connection to the remote went through the proxy, which saw its own credentials
      // (after a 407, or at once) and never the token: that travels inside the TLS tunnel.
      const host = new URL(relay.url).host;
      expect(proxy.connects.length).toBeGreaterThan(0);
      expect(proxy.connects.every((target) => target === host)).toBe(true);
      expect(proxy.authorizations).toContain(PROXY_HEADER);
      expect(
        proxy.authorizations.every((header) => header === null || header === PROXY_HEADER),
      ).toBe(true);
      expect(proxy.others).toEqual([]);
      const sent = relay.authorizations.slice(before);
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.every((header) => header === HEADER)).toBe(true);
    } finally {
      await proxy.close();
    }
  });

  test("a proxy that refuses its credentials fails the push; the message hides them", async () => {
    const proxy = await startProxy({ requireAuthorization: PROXY_HEADER });
    try {
      const before = relay.authorizations.length;
      const wrong = "wrong@pass:w/rd";
      const via = `http://proxy-user:${encodeURIComponent(wrong)}@${new URL(proxy.url).host}`;
      const result = await source.pushMirror({
        url: relay.url,
        token: TOKEN,
        caFile: CA_FILE,
        proxy: via,
      });
      expect(result).toMatchObject({ status: "failed", reason: "exit" });
      if (result.status !== "failed") return;
      expect(result.message).toContain("407");
      for (const secret of [wrong, encodeURIComponent(wrong), via]) {
        expect(result.message).not.toContain(secret);
      }
      expect(proxy.connects.length).toBeGreaterThan(0);
      expect(relay.authorizations.length).toBe(before);
    } finally {
      await proxy.close();
    }
  });

  test("without the setting, an inherited HTTPS_PROXY is ignored: the push goes direct", async () => {
    const proxy = await startProxy();
    try {
      const inherited: Record<string, string> = Object.fromEntries(
        PROXY_VARIABLES.filter((name) => name !== "NO_PROXY").map((name) => [name, proxy.url]),
      );
      const result = await withEnv(inherited, () =>
        source.pushMirror({ url: relay.url, token: TOKEN, caFile: CA_FILE }),
      );
      expect(result).toMatchObject({ status: "pushed" });
      expect(proxy.connects).toEqual([]);
      expect(proxy.others).toEqual([]);
    } finally {
      await proxy.close();
    }
  });

  test("refuses a proxy that is no http URL before any process starts", async () => {
    const before = relay.authorizations.length;
    await expect(
      source.pushMirror({
        url: relay.url,
        token: TOKEN,
        caFile: CA_FILE,
        proxy: "https://user:secret@proxy.example.com:3128",
      }),
    ).rejects.toMatchObject({ code: "invalid-option", details: { reason: "proxy-scheme" } });
    expect(relay.authorizations.length).toBe(before);
  });

  test("a repository without main (a new install) pushes nothing, so it prunes nothing", async () => {
    const empty = await GitWorkspace.init(join(dir, "empty.git"));
    const before = relay.authorizations.length;
    expect(await empty.pushMirror({ url: relay.url, token: TOKEN, caFile: CA_FILE })).toEqual({
      status: "empty",
    });
    expect(relay.authorizations.length).toBe(before);
  });

  test("refuses an http URL before any process starts", async () => {
    await expect(
      source.pushMirror({ url: relay.url.replace("https:", "http:"), token: TOKEN }),
    ).rejects.toMatchObject({ code: "invalid-option", details: { reason: "url-scheme" } });
  });
});
