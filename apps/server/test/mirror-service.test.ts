import type {
  GitWorkspace,
  MirroredRef,
  MirrorPushRequest,
  MirrorPushResult,
} from "@c4visual/workspace";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MIRROR_OFF, type MirrorConfig } from "../src/config.ts";
import { isMirroredRef, MirrorService, mirroredAudit } from "../src/mirror/mirror-service.ts";
import type { AuditActor, AuditEvent } from "../src/write/audit.ts";

// MirrorService (ADR-0031) with a scripted push and fake timers: the startup push and the sweep,
// single-flight with one coalesced follow-up, the backoff (30 s doubling up to the sweep, reset by
// a success; a ref update does not shorten it, "Jetzt spiegeln" does), the in-memory status and
// the warning of a failed push, which never carries the token.

const TOKEN = "glpat-service-test-token";
const PROXY_PASSWORD = "proxy@pass-for-service-test";
const CONFIG: MirrorConfig = {
  ...MIRROR_OFF,
  url: "https://git.example.com/acme/architektur.git",
  token: TOKEN,
};
const REFS: MirroredRef[] = [{ name: "main", ref: "refs/heads/main", commit: "a".repeat(40) }];
const workspace = {} as GitWorkspace;

interface Pending {
  readonly request: MirrorPushRequest;
  resolve(result: MirrorPushResult): void;
}

/** A push that waits until the test answers it. */
function scriptedPush() {
  const pending: Pending[] = [];
  const requests: MirrorPushRequest[] = [];
  const push = (_: GitWorkspace, request: MirrorPushRequest) =>
    new Promise<MirrorPushResult>((resolve) => {
      requests.push(request);
      pending.push({ request, resolve });
    });
  const answer = async (result: MirrorPushResult) => {
    const next = pending.shift();
    if (next === undefined) throw new Error("no push is running");
    next.resolve(result);
    // Let the service's continuations run (fake timers leave microtasks alone).
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    push,
    requests,
    get running() {
      return pending.length;
    },
    succeed: () => answer({ status: "pushed", refs: REFS }),
    findNothing: () => answer({ status: "empty" }),
    fail: (message = "fatal: unable to access 'https://git.example.com': 503") =>
      answer({ status: "failed", reason: "exit", exitCode: 128, message }),
  };
}

function logged() {
  const lines: { level: string; object: object; message: string }[] = [];
  const at = (level: string) => (object: object, message: string) =>
    lines.push({ level, object, message });
  return { lines, log: { info: at("info"), warn: at("warn"), debug: at("debug") } };
}

/** Lets the service reach the push (it opens the workspace first). */
const flush = () => vi.advanceTimersByTimeAsync(0);

let clock = 0;
const now = () => new Date(Date.UTC(2026, 10, 12) + clock);

function service(config: MirrorConfig = CONFIG) {
  const script = scriptedPush();
  const { lines, log } = logged();
  const mirror = new MirrorService({
    config,
    workspace: async () => workspace,
    log,
    push: script.push,
    now,
    sweepIntervalMs: 600_000,
    backoffMs: 30_000,
  });
  return { mirror, script, lines };
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("MirrorService", () => {
  test("off without URL and token: no push, state off, the missing variable is logged", async () => {
    for (const config of [MIRROR_OFF, { ...CONFIG, token: null }, { ...CONFIG, url: null }]) {
      const { mirror, script, lines } = service(config);
      mirror.start();
      mirror.notifyRefUpdate("main");
      expect(await mirror.syncNow()).toMatchObject({ state: "off" });
      expect(script.requests).toEqual([]);
      expect(mirror.status()).toEqual({
        state: "off",
        configured: { url: config.url !== null, token: config.token !== null },
        url: config.url,
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastError: null,
        refs: [],
      });
      const missing =
        config === MIRROR_OFF ? [] : [config.url === null ? "C4V_MIRROR_URL" : "C4V_MIRROR_TOKEN"];
      expect(lines.map((line) => (line.object as { missing?: string }).missing)).toEqual(missing);
      await mirror.stop();
    }
  });

  test("pushes at startup (running until it ends) and in the sweep", async () => {
    const { mirror, script } = service();
    expect(mirror.status().state).toBe("running");
    mirror.start();
    await flush();
    expect(script.running).toBe(1);
    expect(script.requests[0]).toMatchObject({
      url: CONFIG.url,
      token: TOKEN,
      username: "x-access-token",
      caFile: null,
      proxy: null,
    });
    clock = 1000;
    await script.succeed();
    expect(mirror.status()).toMatchObject({
      state: "ok",
      lastAttemptAt: new Date(Date.UTC(2026, 10, 12)),
      lastSuccessAt: new Date(Date.UTC(2026, 10, 12) + 1000),
      lastError: null,
      refs: REFS,
    });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(script.requests).toHaveLength(2);
    await script.succeed();
    await mirror.stop();
  });

  test("an empty repository is no success and no error: nothing has reached the other server (#1076)", async () => {
    const { mirror, script, lines } = service();
    mirror.start();
    await flush();
    await script.findNothing();
    const nothing = { state: "ok", lastAttemptAt: now(), lastSuccessAt: null, lastError: null };
    expect(mirror.status()).toMatchObject({ ...nothing, refs: [] });
    expect(lines.filter(({ level }) => level === "warn")).toEqual([]);
    // The first push of the first commit is the first success.
    mirror.notifyRefUpdate("main");
    await flush();
    clock = 5000;
    await script.succeed();
    expect(mirror.status()).toMatchObject({ state: "ok", lastSuccessAt: now(), refs: REFS });
    await mirror.stop();
  });

  test("a mirror that has worked keeps its last success, also when there is nothing to push (#1076)", async () => {
    const { mirror, script } = service();
    mirror.start();
    await flush();
    await script.succeed();
    const lastSuccessAt = now();
    clock = 600_000;
    await vi.advanceTimersByTimeAsync(600_000);
    await script.findNothing();
    expect(mirror.status()).toMatchObject({ state: "ok", lastSuccessAt, refs: REFS });
    expect(mirror.status().lastAttemptAt).toEqual(now());
    await mirror.stop();
  });

  test("single-flight: triggers while a push runs coalesce into exactly one follow-up", async () => {
    const { mirror, script } = service();
    mirror.start();
    for (const ref of ["main", "scenario/erp-2027", "snapshot/ist-2026", "main"]) {
      mirror.notifyRefUpdate(ref);
    }
    await flush();
    expect(script.running).toBe(1);
    await script.succeed();
    expect(script.requests).toHaveLength(2);
    expect(script.running).toBe(1);
    await script.succeed();
    expect(script.requests).toHaveLength(2);
    // Other refs never trigger a push.
    for (const ref of ["proposal/7", "refs/archive/scenario/alt", "feature/x"]) {
      mirror.notifyRefUpdate(ref);
    }
    expect(script.requests).toHaveLength(2);
    mirror.notifyRefUpdate("main");
    await flush();
    expect(script.requests).toHaveLength(3);
    await script.succeed();
    await mirror.stop();
  });

  test("backoff: 30 s doubling up to the sweep, a ref update waits too, a success resets it", async () => {
    const { mirror, script, lines } = service();
    mirror.start();
    await flush();
    await script.fail();
    expect(mirror.status()).toMatchObject({ state: "failing" });
    // A ref update during the wait does not push; the retry after 30 s does.
    mirror.notifyRefUpdate("main");
    await vi.advanceTimersByTimeAsync(29_999);
    expect(script.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(script.requests).toHaveLength(2);
    // Then 60, 120, 240, 480 and at most 600 seconds.
    for (const wait of [60_000, 120_000, 240_000, 480_000, 600_000, 600_000]) {
      await script.fail();
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(script.running, `before ${wait}`).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(script.running, `after ${wait}`).toBe(1);
    }
    await script.succeed();
    expect(mirror.status()).toMatchObject({ state: "ok", lastError: null });
    expect(lines.filter((line) => line.message === "mirror push recovered")).toHaveLength(1);
    // Reset: the next failure waits 30 s again.
    mirror.notifyRefUpdate("main");
    await flush();
    await script.fail();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(script.running).toBe(1);
    await script.succeed();
    await mirror.stop();
  });

  test("a failure keeps the error and when the failures began; the warning never has the token", async () => {
    const { mirror, script, lines } = service();
    mirror.start();
    await flush();
    clock = 5000;
    await script.fail("fatal: Authentication failed for 'https://git.example.com'");
    const first = mirror.status();
    expect(first.lastError).toEqual({
      message: "fatal: Authentication failed for 'https://git.example.com'",
      since: new Date(Date.UTC(2026, 10, 12)),
    });
    clock = 40_000;
    await vi.advanceTimersByTimeAsync(30_000);
    await script.fail("fatal: still down");
    expect(mirror.status().lastError).toEqual({
      message: "fatal: still down",
      since: new Date(Date.UTC(2026, 10, 12)),
    });
    expect(mirror.status().lastSuccessAt).toBeNull();
    const warnings = lines.filter((line) => line.message === "mirror push failed");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]?.object).toEqual({
      reason: "exit",
      exitCode: 128,
      error: "fatal: Authentication failed for 'https://git.example.com'",
      failures: 1,
      retryInMs: 30_000,
    });
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    expect(JSON.stringify(mirror.status())).not.toContain(TOKEN);
    await mirror.stop();
  });

  test("an error thrown by the push is a failure whose message is sanitised", async () => {
    const { lines, log } = logged();
    const mirror = new MirrorService({
      config: CONFIG,
      workspace: async () => workspace,
      log,
      push: async () => {
        throw new Error(`git failed: https://x-access-token:${TOKEN}@git.example.com/a.git`);
      },
      now,
    });
    mirror.start();
    await mirror.idle();
    expect(mirror.status().state).toBe("failing");
    expect(mirror.status().lastError?.message).toBe("git failed: https://git.example.com");
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    await mirror.stop();
  });

  test("passes the proxy on to the push; no status, log line or error shows it", async () => {
    const proxy = `http://svc-c4v:${encodeURIComponent(PROXY_PASSWORD)}@proxy.example.com:3128`;
    const { lines, log } = logged();
    const requests: MirrorPushRequest[] = [];
    const mirror = new MirrorService({
      config: { ...CONFIG, proxy },
      workspace: async () => workspace,
      log,
      push: async (_, request) => {
        requests.push(request);
        throw new Error(`git failed: Invalid proxy URL '${proxy}' (${PROXY_PASSWORD})`);
      },
      now,
    });
    mirror.start();
    await mirror.idle();
    expect(requests[0]).toMatchObject({ url: CONFIG.url, proxy });
    expect(mirror.status().state).toBe("failing");
    expect(lines).toContainEqual(
      expect.objectContaining({
        message: "mirror on",
        object: { host: "git.example.com", proxy: true },
      }),
    );
    const text = JSON.stringify([lines, mirror.status()]);
    for (const secret of [PROXY_PASSWORD, encodeURIComponent(PROXY_PASSWORD), "svc-c4v:"]) {
      expect(text).not.toContain(secret);
    }
    await mirror.stop();
  });

  test("Jetzt spiegeln: cancels a backoff wait, and waits for a running push before its own", async () => {
    const { mirror, script } = service();
    mirror.start();
    await flush();
    await script.fail();
    // During the 30 s wait: pushes at once.
    const synced = mirror.syncNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(script.requests).toHaveLength(2);
    await script.succeed();
    expect(await synced).toMatchObject({ state: "ok" });

    // While a push runs: one more push right after it, even when the running one fails.
    mirror.notifyRefUpdate("main");
    await flush();
    expect(script.running).toBe(1);
    let done = false;
    const waiting = mirror.syncNow().then((status) => {
      done = true;
      return status;
    });
    await script.fail();
    expect(done).toBe(false);
    expect(script.running).toBe(1);
    await script.succeed();
    expect(await waiting).toMatchObject({ state: "ok" });
    expect(script.requests).toHaveLength(4);
    await mirror.stop();
  });

  test("stop ends the sweep, the wait and a running push", async () => {
    const { mirror, script } = service();
    mirror.start();
    await flush();
    const stopping = mirror.stop();
    expect(script.requests[0]?.signal?.aborted).toBe(true);
    await script.fail();
    await stopping;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(script.requests).toHaveLength(1);
    mirror.notifyRefUpdate("main");
    expect(script.requests).toHaveLength(1);
  });

  test("mirrored refs are main, scenario/* and snapshot/*", () => {
    expect(["main", "scenario/a", "snapshot/b"].every(isMirroredRef)).toBe(true);
    expect(
      ["proposal/1", "mainline", "refs/archive/scenario/a", "x/main"].some(isMirroredRef),
    ).toBe(false);
  });

  test("the audit port tells the mirror about every ref update first, then records it", async () => {
    const order: string[] = [];
    const recordAudit = mirroredAudit(
      async (event, tx) => void order.push(`audit ${event.type} ${tx === undefined ? "-" : "tx"}`),
      { notifyRefUpdate: (ref) => void order.push(`mirror ${ref}`) },
    );
    const actor: AuditActor = { userId: "u1", tokenId: null, transport: "git" };
    const update = (ref: string, next: string | null): AuditEvent => ({
      type: "ref-update",
      actor,
      origin: ref.startsWith("snapshot/") || next === null ? "ref" : "git",
      ref,
      old: null,
      new: next,
      paths: [],
    });
    await recordAudit(update("main", "a".repeat(40)));
    await recordAudit(update("scenario/alt", null));
    await recordAudit(update("proposal/7", "b".repeat(40)), {} as never);
    await recordAudit({ type: "sessions-end", actor, userId: "u2", count: 0 });
    expect(order).toEqual([
      "mirror main",
      "audit ref-update -",
      "mirror scenario/alt",
      "audit ref-update -",
      "mirror proposal/7",
      "audit ref-update tx",
      "audit sessions-end -",
    ]);
  });
});
