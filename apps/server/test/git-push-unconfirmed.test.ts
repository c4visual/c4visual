// Ref updates whose post-receive never called back (ADR-0021: every ref update calls
// recordAudit): the hook is killed after git moved the refs, and the push session records them
// once receive-pack exited. Real pushes: over smart HTTP through the git route, and over git's
// local transport into a session the test closes itself, so it can check what close recorded.
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { FILE_CHANGES_LIMITS } from "@c4visual/api-contract";
import { describe, expect, test, vi } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { proposalPushIntents, proposals } from "../src/db/schema.ts";
import {
  defaultGitHooks,
  hookProgramEnvironment,
  openPushSession,
  type PushProposalService,
} from "../src/git/receive.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { client, runClient } from "./git-client.ts";
import {
  AUTHOR,
  CRM,
  PUSH_TIMEOUT,
  type Pushing,
  pushing,
  remoteLines,
  SYSTEMS,
  useSeededBase,
} from "./git-push-fixtures.ts";
import { useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const seededBase = useSeededBase();

const HOOKS = defaultGitHooks(new URL("../src/git/receive.ts", import.meta.url).href);
/** Hooks whose post-receive kills itself before it calls back (fixtures/killed-post-receive-hook.mjs). */
const KILLED = {
  ...HOOKS,
  script: fileURLToPath(new URL("./fixtures/killed-post-receive-hook.mjs", import.meta.url)),
};
const forSh = (path: string) => path.replaceAll("\\", "/");
const UNCONFIRMED = "git push: post-receive did not confirm the ref update";
const MES = 'system mes "MES" {\n  category mes\n}\n';

/** A push session on `p`'s repository, as the git route opens one, and what it logged and audited. */
async function session(
  p: Pushing,
  options: { readonly proposals?: PushProposalService; readonly hookTimeoutMs?: number } = {},
) {
  const events: AuditEvent[] = [];
  const logs: string[] = [];
  const log = (_object: object, message: string) => void logs.push(message);
  const opened = await openPushSession({
    ...(options.hookTimeoutMs === undefined ? {} : { hookTimeoutMs: options.hookTimeoutMs }),
    workspace: p.repository,
    models: p.server.app.models,
    proposals: options.proposals ?? p.server.app.proposals,
    principal: principalFromAuth(
      { userId: p.userId, role: "expert", departments: [], tokenId: p.tokenId },
      "git",
    ),
    locale: "en",
    publicUrl: "http://localhost:3000",
    limits: FILE_CHANGES_LIMITS,
    recordAudit: async (event) => void events.push(event),
    log: { info: log, warn: log, error: log },
  });
  return { ...opened, events, logs };
}

/**
 * Pushes `source` (`work`'s HEAD) to `target` (main) over git's local transport, receive-pack
 * with `hooks`.
 */
function pushLocal(
  p: Pushing,
  hooks: typeof HOOKS,
  env: Readonly<Record<string, string>>,
  source = "HEAD",
  target = "main",
) {
  // git runs the --receive-pack command through its shell.
  const receivePack = `git -c "core.hooksPath=${forSh(hooks.hooksPath)}" receive-pack`;
  return runClient(
    p.work,
    ["push", `--receive-pack=${receivePack}`, p.repository.gitDir, `${source}:${target}`],
    { LANGUAGE: "en", ...hookProgramEnvironment(hooks), ...env },
  );
}

/** An app write on main (the write path's compare-and-swap commit) on top of `parent`. */
async function appWrite(p: Pushing, parent: string): Promise<string> {
  const written = await p.repository.commit({
    ref: "refs/heads/main",
    expectedParent: parent,
    changes: { upsert: new Map([["catalog/mes.c4v", MES]]) },
    author: AUTHOR,
    message: "App write",
  });
  if (written.status !== "committed") throw new Error(written.status);
  return written.commit;
}

const refUpdate = (p: Pushing, old: string, next: string, paths: readonly string[]) => ({
  type: "ref-update",
  actor: { userId: p.userId, tokenId: p.tokenId, transport: "git" },
  origin: "git",
  ref: "main",
  old,
  new: next,
  paths,
});

describe("a post-receive that never called back", () => {
  test(
    "the hook is killed after the refs moved: the route records main's and the proposal's updates",
    async () => {
      const p = await pushing(startServer, {
        seeded: seededBase,
        server: { deps: { gitPush: { hooks: KILLED } } },
      });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
        const run = await p.push(["main", "HEAD:refs/heads/proposal/crm"]);
        // post-receive runs after git reported the update: the push succeeded.
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)).not.toContain("C4visual accepted the push.");
        expect(await p.repository.resolve("refs/heads/main")).toBe(pushed);
        expect(await p.repository.resolve("refs/heads/proposal/crm")).toBe(pushed);

        // Recorded once receive-pack exited, after the response.
        await vi.waitFor(() => expect(p.events).toHaveLength(2), { timeout: 15_000 });
        expect(p.events).toEqual(
          expect.arrayContaining([
            refUpdate(p, p.main, pushed, ["catalog/systems.c4v"]),
            {
              ...refUpdate(p, p.main, pushed, ["catalog/systems.c4v"]),
              ref: "proposal/crm",
              old: null,
            },
          ]),
        );
        // The proposal is registered as post-receive would have.
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          ref: "proposal/crm",
          status: "open",
          head: pushed,
        });
        expect(p.server.logs.filter((line) => line.includes(UNCONFIRMED))).toHaveLength(2);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "close records each update once: not again after a post-receive that answered",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const first = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const killed = await session(p);
        const run = await pushLocal(p, KILLED, killed.env);
        expect(run.code, run.stderr).toBe(0);
        expect(await p.repository.resolve("refs/heads/main")).toBe(first);
        expect(killed.events).toEqual([]);
        await killed.close();
        expect(killed.events).toEqual([refUpdate(p, p.main, first, ["catalog/systems.c4v"])]);
        expect(killed.logs).toContain(UNCONFIRMED);
        // Idempotent: a second close records nothing.
        await killed.close();
        expect(killed.events).toHaveLength(1);

        // The real hook: post-receive records the update, close adds nothing.
        const second = await p.commit({ "catalog/mes.c4v": MES });
        const answered = await session(p);
        const landed = await pushLocal(p, HOOKS, answered.env);
        expect(landed.code, landed.stderr).toBe(0);
        expect(remoteLines(landed.stderr)[0]).toBe("C4visual accepted the push.");
        expect(answered.events).toEqual([refUpdate(p, first, second, ["catalog/mes.c4v"])]);
        await answered.close();
        expect(answered.events).toHaveLength(1);
        expect(answered.logs).not.toContain(UNCONFIRMED);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an accepted update whose ref is not at the pushed commit when receive-pack exits is not recorded",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const killed = await session(p);
        const run = await pushLocal(p, KILLED, killed.env);
        expect(run.code, run.stderr).toBe(0);
        expect(await p.repository.resolve("refs/heads/main")).toBe(pushed);
        // As if git had not moved main (its compare-and-swap lost): main is at its old commit.
        await client(p.repository.gitDir, ["update-ref", "refs/heads/main", p.main, pushed]);
        await killed.close();
        expect(killed.events).toEqual([]);
        expect(killed.logs).not.toContain(UNCONFIRMED);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
  test(
    "an app write moved the ref on before receive-pack exited: the push's update is recorded",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const killed = await session(p);
        const run = await pushLocal(p, KILLED, killed.env);
        expect(run.code, run.stderr).toBe(0);
        // Between git's ref update and the close, an app write commits on top of the push.
        const written = await appWrite(p, pushed);
        await killed.close();
        expect(killed.events).toEqual([refUpdate(p, p.main, pushed, ["catalog/systems.c4v"])]);
        expect(killed.logs).toContain(UNCONFIRMED);
        expect(await p.repository.resolve("refs/heads/main")).toBe(written);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a push to a commit the repository has is recorded once, never as the app write's update",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase, scenarios: ["scenario/crm"] });
      try {
        // A scenario's commit: the push to main sends no objects (no quarantine).
        const committed = await p.repository.commit({
          ref: "refs/heads/scenario/crm",
          expectedParent: p.main,
          changes: { upsert: new Map([["catalog/systems.c4v", `${SYSTEMS}${CRM}`]]) },
          author: AUTHOR,
          message: "CRM",
        });
        if (committed.status !== "committed") throw new Error(committed.status);
        const existing = committed.commit;
        await client(p.work, ["fetch", "--quiet", p.repository.gitDir, "refs/heads/scenario/crm"]);
        const killed = await session(p);
        const run = await pushLocal(p, KILLED, killed.env, "FETCH_HEAD");
        expect(run.code, run.stderr).toBe(0);
        expect(await p.repository.resolve("refs/heads/main")).toBe(existing);
        const written = await appWrite(p, existing);
        await killed.close();
        expect(killed.events).toEqual([refUpdate(p, p.main, existing, ["catalog/systems.c4v"])]);
        await killed.close();
        expect(killed.events).toHaveLength(1);
        expect(killed.events.some((event) => "new" in event && event.new === written)).toBe(false);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "an update git did not make is not recorded, also when an app write moved the ref on",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const killed = await session(p);
        const run = await pushLocal(p, KILLED, killed.env);
        expect(run.code, run.stderr).toBe(0);
        // As if git's compare-and-swap had lost to an app write on main's old commit.
        await client(p.repository.gitDir, ["update-ref", "refs/heads/main", p.main, pushed]);
        await appWrite(p, p.main);
        await killed.close();
        expect(killed.events).toEqual([]);
        expect(killed.logs).not.toContain(UNCONFIRMED);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

// receive-pack exits while pre-receive still checks (the client went away, or, as here, the hook
// gave up waiting): the session waits for it, and it leaves no push intent and no lock behind.
describe("a pre-receive still running when receive-pack exits", () => {
  const BRANCH = "proposal/crm";
  const ABANDONED = "git push: receive-pack exited during pre-receive; nothing was written";

  /** The server's proposal service for a push, holding `step` until the test lets it go. */
  function holding(p: Pushing, step: "judge" | "prepare") {
    const real = p.server.app.proposals;
    const reached = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const hold = async () => {
      reached.resolve();
      await gate.promise;
    };
    const preparePush = vi.fn<PushProposalService["preparePush"]>(async (actor, plans) => {
      await real.preparePush(actor, plans);
      if (step === "prepare") await hold();
    });
    const discardPush = vi.fn<PushProposalService["discardPush"]>((plan) => real.discardPush(plan));
    const service: PushProposalService = {
      // judgePush reads the branch's proposal first.
      pushedProposal: async (branch) => {
        if (step === "judge") await hold();
        return real.pushedProposal(branch);
      },
      lockPush: (branches, target) => real.lockPush(branches, target),
      preparePush,
      discardPush,
      recordPush: (input) => real.recordPush(input),
    };
    return {
      proposals: service,
      preparePush,
      discardPush,
      reached: reached.promise,
      release: () => gate.resolve(),
    };
  }

  /** Pushes to {@link BRANCH} with a hook that gives up while `step` is held, then closes. */
  async function abandon(p: Pushing, step: "judge" | "prepare") {
    const held = holding(p, step);
    await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
    const opened = await session(p, { proposals: held.proposals, hookTimeoutMs: 1000 });
    const run = await pushLocal(p, HOOKS, opened.env, "HEAD", `refs/heads/${BRANCH}`);
    // The hook got no answer in time: git refused the push and exited.
    expect(run.code).not.toBe(0);
    await held.reached;
    expect(await p.repository.resolve(`refs/heads/${BRANCH}`)).toBeNull();

    let closed = false;
    const closing = opened.close().then(() => {
      closed = true;
    });
    // close waits for the running pre-receive: the proposal lock is still held.
    await delay(300);
    expect(closed).toBe(false);
    held.release();
    await closing;
    expect(opened.logs).toEqual([ABANDONED]);
    expect(opened.events).toEqual([]);
    expect(await p.server.db.select().from(proposalPushIntents)).toEqual([]);
    expect(await p.server.db.select().from(proposals)).toEqual([]);
    // The lock is free again.
    (await p.server.app.proposals.lockPush([BRANCH]))();
    return held;
  }

  test(
    "during the check: no push intent is written",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const held = await abandon(p, "judge");
        expect(held.preparePush).not.toHaveBeenCalled();
        expect(held.discardPush).not.toHaveBeenCalled();
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "while the push intent is written: it is removed again",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const held = await abandon(p, "prepare");
        expect(held.preparePush).toHaveBeenCalledTimes(1);
        expect(held.discardPush).toHaveBeenCalledTimes(1);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

// A push intent whose branch is at neither of its commits and whose pushed commit the repository
// lacks is removed (#363). A push in flight never looks like one: its commit is in quarantine,
// which the server's own workspace does not see, but its branch is at the intent's old commit
// until git moves it, and the branch's lock keeps a second push away.
describe("a push in flight beside a push intent whose pushed commit is missing", () => {
  const BRANCH = "proposal/crm";
  const REMOVED = "a push intent whose pushed commit the repository lacks was removed";

  test(
    "two pushes of the branch: the first removes the old intent, its own stays until it is recorded",
    async () => {
      const p = await pushing(startServer, { seeded: seededBase });
      try {
        const first = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` }, "CRM");
        const second = await p.commit({ "catalog/mes.c4v": MES }, "MES");
        // Left by an install whose repository lost the pushed commit: the branch is gone.
        const lost = "0123456789abcdef0123456789abcdef01234567";
        await p.server.db.insert(proposalPushIntents).values({
          branch: BRANCH,
          actor: p.userId,
          plan: {
            branch: BRANCH,
            old: p.main,
            head: lost,
            kind: "commit",
            number: 9,
            target: "main",
            base: p.main,
            paths: ["catalog/systems.c4v"],
            title: "",
            description: "",
          },
        });
        const intents = async () =>
          (await p.server.db.select().from(proposalPushIntents)).map(({ plan }) => plan.head);
        const removed = () => p.server.logs.filter((line) => line.includes(REMOVED));

        // The first push stops once its intent is written: git has not moved the branch yet.
        const real = p.server.app.proposals;
        const reached = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<void>();
        const holding: PushProposalService = {
          pushedProposal: (branch) => real.pushedProposal(branch),
          lockPush: (branches, target) => real.lockPush(branches, target),
          preparePush: async (actor, plans) => {
            await real.preparePush(actor, plans);
            reached.resolve();
            await gate.promise;
          },
          discardPush: (plan) => real.discardPush(plan),
          recordPush: (input) => real.recordPush(input),
        };
        const one = await session(p, { proposals: holding });
        const running = pushLocal(p, HOOKS, one.env, first, `refs/heads/${BRANCH}`);
        // A push refused before its intent was written fails here, not at the timeout.
        await Promise.race([
          reached.promise,
          running.then((run) => Promise.reject(new Error(run.stderr))),
        ]);
        expect(removed()).toHaveLength(1);
        expect(await intents()).toEqual([first]);
        // In flight: the commit is in quarantine, unseen by the server's workspace, and the
        // branch is where the intent's `old` says (it does not exist).
        expect(await p.repository.resolve(first)).toBeNull();
        expect(await p.repository.resolve(`refs/heads/${BRANCH}`)).toBeNull();

        // A second push of the branch waits for the lock; a reconcile leaves the intent.
        const two = await session(p);
        let finished = false;
        const waiting = pushLocal(p, HOOKS, two.env, second, `refs/heads/${BRANCH}`).then((run) => {
          finished = true;
          return run;
        });
        await p.server.app.proposals.reconcile();
        await delay(300);
        expect(finished).toBe(false);
        expect(await intents()).toEqual([first]);

        gate.resolve();
        const landed = await running;
        expect(landed.code, landed.stderr).toBe(0);
        await one.close();
        expect(await p.server.app.proposals.get(1)).toMatchObject({
          ref: BRANCH,
          status: "open",
          head: first,
        });
        // The second read the refs before the first landed: git refuses its update.
        const late = await waiting;
        expect(late.code).not.toBe(0);
        await two.close();
        expect(await p.repository.resolve(`refs/heads/${BRANCH}`)).toBe(first);
        expect(await intents()).toEqual([]);
        expect(removed()).toHaveLength(1);
        expect(await p.server.db.select().from(proposals)).toHaveLength(1);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});
