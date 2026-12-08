import { existsSync } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FileChangesLimits } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { type GitServiceConfig, type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import type { Principal } from "../auth/permissions.ts";
import type { ModelService } from "../model/model-service.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import type { RecordAudit } from "../write/audit.ts";
import {
  HOOK_NAMES,
  type HookAnswer,
  type HookCall,
  type HookChannel,
  openHookChannel,
} from "./hook-channel.ts";
import {
  acceptedMessages,
  hookTexts,
  internalMessage,
  type PushedRef,
  refusalMessages,
} from "./push-messages.ts";
import {
  type AcceptedProposalUpdate,
  type AcceptedUpdate,
  judgePush,
  type PushReader,
  parseRefUpdates,
  proposalBranches,
  pushTarget,
  type RefUpdate,
} from "./push-policy.ts";

// Validated pushes (ADR-0024 "Push mechanism"): receive-pack runs with C4visual's hooks from
// outside the repository, and they call back over a per-push socket. `main` and `scenario/*` are
// gated; `proposal/*` branches are registered and recorded through ProposalService (ADR-0023).

/** The hook wrappers' directory (`apps/server/git-hooks`; `/app/git-hooks` in the image). */
export const HOOKS_DIR = "git-hooks";
/** The script the wrappers run with Node (Node built-ins only). */
export const HOOK_SCRIPT_FILE = "git-hook.mjs";
/** Where receive-pack finds C4visual's hooks. */
export interface GitHooks {
  /** The directory for `core.hooksPath`: `pre-receive` and `post-receive` (sh wrappers). */
  readonly hooksPath: string;
  /** `git-hook.mjs`, run by the wrappers with this server's Node. */
  readonly script: string;
}

/**
 * The hooks next to the running module. The script sits beside it: `src/git/git-hook.mjs` in
 * the sources, `git-hook.mjs` beside `server.mjs` in a bundle (vite.config.ts copies it).
 * The wrappers: the first of `<dir>/git-hooks` (the image), `<dir>/../git-hooks` (a bundle in
 * `apps/server/dist`) and `<dir>/../../git-hooks` (the sources) that exists.
 */
export function defaultGitHooks(moduleUrl: string = import.meta.url): GitHooks {
  const here = dirname(fileURLToPath(moduleUrl));
  const candidates = [
    join(here, HOOKS_DIR),
    join(here, "..", HOOKS_DIR),
    join(here, "..", "..", HOOKS_DIR),
  ];
  return {
    hooksPath: candidates.find((dir) => existsSync(dir)) ?? (candidates[0] as string),
    script: join(here, HOOK_SCRIPT_FILE),
  };
}

/** The files of `hooks` that are missing; a push needs none missing (else it is never started). */
export async function missingHookFiles(hooks: GitHooks): Promise<string[]> {
  const files = [...HOOK_NAMES.map((name) => join(hooks.hooksPath, name)), hooks.script];
  const missing: string[] = [];
  for (const file of files) {
    try {
      await access(file);
    } catch {
      missing.push(file);
    }
  }
  return missing;
}

/** Git for Windows runs hooks with its sh, which takes forward slashes. */
const forSh = (path: string) => path.replaceAll("\\", "/");

/**
 * The `-c` options of every receive-pack (ADR-0024): C4visual's hooks from outside the
 * repository (`core.hooksPath` on the command line; the repository holds no hooks and its config
 * names none), every received object checked (`receive.fsckObjects`), the pack size limit
 * (`receive.maxInputSize`, `C4V_GIT_MAX_PUSH_MB`), git's own refusal of deletes behind the
 * hook's, and push options (`receive.advertisePushOptions`: `git push -o target=scenario/<slug>`
 * names a new proposal's target). Non-fast-forwards are left to the hook alone: a force push to a
 * proposal branch restarts its review (ADR-0023), while `main` and scenarios refuse it by the
 * `non-fast-forward` rule (git has no per-ref setting for it).
 */
export function receivePackConfig(hooks: GitHooks, maxInputBytes: number): GitServiceConfig {
  return {
    "core.hooksPath": forSh(hooks.hooksPath),
    "receive.fsckObjects": true,
    "receive.maxInputSize": maxInputBytes,
    "receive.denyDeletes": true,
    "receive.advertisePushOptions": true,
  };
}

/** The variables the hook wrappers run the script with: this server's Node and the script. */
export function hookProgramEnvironment(hooks: GitHooks): Record<string, string> {
  return { C4V_GIT_NODE: forSh(process.execPath), C4V_GIT_HOOK_SCRIPT: forSh(hooks.script) };
}

/** Where the push logs (Fastify's request logger fits). */
export interface PushLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

/** What a push asks of `ProposalService` (ADR-0023 "One writer"). */
export type PushProposalService = Pick<
  ProposalService,
  "pushedProposal" | "lockPush" | "preparePush" | "discardPush" | "recordPush"
>;

export interface PushSessionOptions {
  readonly workspace: GitWorkspace;
  readonly models: ModelService;
  /** The writer of proposals: pushes to `proposal/*` go through it. */
  readonly proposals: PushProposalService;
  /** Who pushes (`principalOf`, transport `git`). */
  readonly principal: Principal;
  /** The language of the push's messages (`Accept-Language` of git's request). */
  readonly locale: Locale;
  /** `C4V_PUBLIC_URL`: the links an accepted push prints. */
  readonly publicUrl: string;
  /** The change-set limits of every channel (`C4V_UPLOAD_*`). */
  readonly limits: FileChangesLimits;
  readonly recordAudit: RecordAudit;
  readonly log: PushLog;
  /** How long a hook waits for the server; default `DEFAULT_HOOK_TIMEOUT_MS`. */
  readonly hookTimeoutMs?: number;
}

/**
 * Opens the hook channel of one push and answers its hooks:
 *
 * - `pre-receive`: takes the proposal lock of the push's `proposal/*` branches and of the
 *   scenario a new one targets (`ProposalService.lockPush`, held until `post-receive` has
 *   answered or, without a `post-receive`, until receive-pack has exited and the session landed
 *   what it did not reach), reads the pushed objects from the quarantine
 *   (`GitWorkspace.quarantined`, which checks that git's directories lie inside `objects/`; the
 *   repository itself when git made none, since the push sent no objects), judges the push with its push options (`judgePush`)
 *   and accepts, or refuses with the rule of every refused ref. Anything it cannot check is
 *   refused (logged).
 * - `post-receive`: once the refs moved, for each one: `main` and scenarios put the tip's compile
 *   into the compile cache; proposal branches are recorded through `ProposalService.recordPush`
 *   (registered with a number, commits added, or the review restarted), which then stores the
 *   proposal's change summary: that compiles the pushed head once, while the push still
 *   holds its lock (the review reads the compile from the cache); a failure is logged and the
 *   push stands. Then the audit port records the ref update (origin and transport `git`, the
 *   token). git reports only the refs it updated, so a ref another write moved first
 *   (compare-and-swap) is not recorded. A failure is logged and does not undo the push. The
 *   answer prints a summary line and a link per moved ref (`acceptedMessages`; a proposal links
 *   its review page).
 * - receive-pack exited (`close`): a `post-receive` that never called back (the hook was
 *   killed, timed out or crashed after git moved the refs) leaves updates unrecorded. Once a
 *   running `post-receive` has finished, every accepted update it did not reach is compared with
 *   the ref now: one at the pushed commit moved, and gets what `post-receive` would have done
 *   (compile cache, proposal record, audit; logged `git push: post-receive did not confirm the ref
 *   update`). So does one an app write moved on before the close: the pushed commit is in
 *   the ref's history now and was not in its old commit's (`pushLanded`). One still at its old
 *   commit did not move (git's compare-and-swap lost, or the push failed) and is not recorded;
 *   neither is one whose pushed commit the ref's history lacks, nor a rewind (the pushed commit
 *   an ancestor of the old one), which cannot be told from a lost update. Without a
 *   `post-receive`, the proposal lock is held until this is done. A `pre-receive` still running
 *   then (the client went away and the route killed git, or the hook gave up after its timeout)
 *   got no answer through, so git moved nothing: `close` waits for it, and it stops at its next
 *   step (after the lock, after `judgePush`, after `preparePush`), writes no push intent or
 *   removes the ones it just wrote (`discardPush`), and accepts nothing. The wait is bounded by
 *   the check itself (the compile pool's own limits); the lock is released when it returned.
 */
export async function openPushSession(options: PushSessionOptions): Promise<HookChannel> {
  const { workspace, models, principal, locale, log, proposals } = options;
  let accepted: readonly AcceptedUpdate[] = [];
  // The refs `post-receive` reached (and the reconcile at close): each is landed once.
  const landed = new Set<string>();
  // The running `post-receive`: close waits for it before it reconciles.
  let landing: Promise<unknown> | null = null;
  // The running `pre-receive`: close waits for it before it reconciles and frees the proposals.
  let judging: Promise<unknown> | null = null;
  let releaseProposals: (() => void) | null = null;
  // receive-pack exited (the client went away and git was killed, or the hook gave up waiting):
  // its `pre-receive` got no answer, so git moved no ref. One still running stops at its next
  // step and leaves nothing behind.
  let closed = false;
  const release = () => {
    releaseProposals?.();
    releaseProposals = null;
  };
  /** The answer of a `pre-receive` nobody waits for any more; the proposals are free again. */
  const abandoned = (): HookAnswer => {
    release();
    log.info({}, "git push: receive-pack exited during pre-receive; nothing was written");
    return { accept: false, messages: [internalMessage(locale)] };
  };

  const preReceive = async (call: HookCall): Promise<HookAnswer> => {
    const updates = parseRefUpdates(call.updates);
    if (updates === null) {
      log.error({ hook: call.hook }, "git push: malformed hook call");
      return { accept: false, messages: [internalMessage(locale)] };
    }
    const branches = proposalBranches(updates);
    if (branches.length > 0) {
      // The scenario a new proposal targets is held too, so it is not archived meanwhile.
      const named = pushTarget(call.pushOptions ?? []);
      releaseProposals = await proposals.lockPush(
        branches,
        "target" in named ? named.target : undefined,
      );
    }
    if (closed) return abandoned();
    // No quarantine: the push sent no objects (a delete, a ref at a commit the repository has).
    const reader: PushReader =
      call.objectDirectory === null
        ? workspace
        : await workspace.quarantined({
            objectDirectory: call.objectDirectory,
            alternates: (call.alternates ?? "").split(delimiter).filter((path) => path !== ""),
          });
    const verdict = await judgePush(updates, {
      reader,
      principal,
      limits: options.limits,
      compileOverlay: (base, changes) => models.compileOverlay(base, changes),
      proposals,
      pushOptions: call.pushOptions ?? [],
    });
    if (!verdict.accepted) {
      release();
      log.info(
        { refusals: verdict.refusals.map(({ ref, rule }) => ({ ref, rule })) },
        "git push refused",
      );
      return { accept: false, messages: refusalMessages(verdict.refusals, locale) };
    }
    // The check may have taken long (the gate compiles): no intent for a push that is gone.
    if (closed) return abandoned();
    const plans = verdict.updates.flatMap((judged) =>
      judged.kind === "proposal" ? [judged.plan] : [],
    );
    await proposals.preparePush(principal.userId, plans);
    if (closed) {
      // receive-pack exited while the intents were written: they are removed again, still under
      // the proposal lock, which close holds until this handler has returned.
      for (const plan of plans) await proposals.discardPush(plan);
      return abandoned();
    }
    accepted = verdict.updates;
    return { accept: true, messages: [] };
  };

  /** Records a moved proposal branch; `null` (logged) if the database could not. */
  const recordProposal = async (judged: AcceptedProposalUpdate): Promise<PushedRef> => {
    try {
      const recorded = await proposals.recordPush({
        principal,
        transport: "git",
        plan: judged.plan,
      });
      return { branch: judged.branch, proposal: recorded, files: judged.plan.paths.length };
    } catch (error) {
      log.error(
        { err: error, ref: judged.branch, commit: judged.update.new },
        "git push: the proposal was not recorded",
      );
      return { branch: judged.branch, proposal: null, files: judged.plan.paths.length };
    }
  };

  /**
   * What a moved ref gets: `main` and scenarios the compile cache, proposal branches their record,
   * every ref its audit event. Failures are logged; the push has landed.
   */
  const land = async (judged: AcceptedUpdate, update: RefUpdate): Promise<PushedRef> => {
    let moved: PushedRef;
    if (judged.kind === "proposal") {
      moved = await recordProposal(judged);
    } else {
      moved = { branch: judged.branch, summary: judged.summary };
      if (judged.compiled !== null && update.new !== null) {
        await models.remember(update.new, judged.compiled).catch((error: unknown) => {
          log.warn({ err: error, commit: update.new }, "git push: compile cache write failed");
        });
      }
    }
    try {
      await options.recordAudit({
        type: "ref-update",
        actor: { userId: principal.userId, tokenId: principal.tokenId, transport: "git" },
        origin: "git",
        ref: judged.branch,
        old: update.old,
        new: update.new,
        paths: judged.paths,
      });
    } catch (error) {
      log.error({ err: error, ref: judged.branch, commit: update.new }, "audit record failed");
    }
    return moved;
  };

  const postReceive = async (call: HookCall): Promise<HookAnswer> => {
    const updates = parseRefUpdates(call.updates) ?? [];
    const moved: PushedRef[] = [];
    try {
      for (const update of updates) {
        const judged = accepted.find(
          (candidate) => candidate.update.ref === update.ref && candidate.update.new === update.new,
        );
        if (judged === undefined) {
          log.error(
            { ref: update.ref },
            "git push: post-receive reports a ref pre-receive did not accept",
          );
          continue;
        }
        if (landed.has(update.ref)) continue;
        landed.add(update.ref);
        moved.push(await land(judged, update));
      }
    } finally {
      // Refs omitted from post-receive still have an intent. Keep their lock until close
      // has compared the ref and completed or discarded that exact decision.
      if (accepted.every(({ update }) => landed.has(update.ref))) release();
    }
    if (updates.length > 0) {
      log.info(
        { refs: updates.map(({ ref, old, new: next }) => ({ ref, old, new: next })) },
        "git push landed",
      );
    }
    return { accept: true, messages: acceptedMessages(moved, locale, options.publicUrl) };
  };

  /**
   * Whether git made `update` although the ref is at `current` now, not at the pushed commit: an
   * app write moved it on before the close. True if the pushed commit is in `current`'s
   * history and was not in the old commit's, so the update added it; a push to a commit the
   * repository had (no objects sent) counts the same. A commit the repository lacks (the push
   * failed, its quarantine was dropped) is not this push's update.
   */
  const pushLanded = async (update: RefUpdate, current: string | null): Promise<boolean> => {
    if (current === null || update.new === null || current === update.old) return false;
    try {
      if (!(await workspace.isAncestor(update.new, current))) return false;
      return update.old === null || !(await workspace.isAncestor(update.new, update.old));
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "not-found") return false;
      throw error;
    }
  };

  /**
   * After receive-pack exited: lands every accepted update `post-receive` did not reach whose ref
   * is at the pushed commit now, or moved on from it by an app write.
   */
  const landUnconfirmed = async () => {
    for (const judged of accepted) {
      const { update } = judged;
      if (landed.has(update.ref)) continue;
      landed.add(update.ref);
      let moved: boolean;
      try {
        const current = await workspace.resolve(update.ref);
        moved = current === update.new || (await pushLanded(update, current));
      } catch (error) {
        log.error({ err: error, ref: judged.branch }, "git push: the ref could not be read");
        continue;
      }
      // Still at the old commit, or elsewhere without the pushed commit: not this push's update.
      if (!moved) {
        if (judged.kind === "proposal") await proposals.discardPush(judged.plan);
        continue;
      }
      log.warn(
        { ref: update.ref, old: update.old, new: update.new },
        "git push: post-receive did not confirm the ref update",
      );
      await land(judged, update);
    }
  };

  const channel = await openHookChannel({
    ...(options.hookTimeoutMs === undefined ? {} : { timeoutMs: options.hookTimeoutMs }),
    texts: hookTexts(locale),
    handle: async (call) => {
      try {
        if (call.hook === "pre-receive") {
          const judged = preReceive(call);
          judging = judged;
          return await judged;
        }
        const running = postReceive(call);
        landing = running;
        return await running;
      } catch (error) {
        // A check that fails after receive-pack exited read a quarantine git has removed.
        if (call.hook === "pre-receive" && closed) return abandoned();
        log.error({ err: error, hook: call.hook }, "git push check failed");
        // pre-receive refuses: nothing moves, so nothing needs the proposals any more.
        if (call.hook === "pre-receive") release();
        // post-receive runs after the refs moved: nothing to refuse any more.
        return call.hook === "pre-receive"
          ? { accept: false, messages: [internalMessage(locale)] }
          : { accept: true, messages: [hookTexts(locale).unconfirmed] };
      }
    },
    onError: (error) => log.warn({ err: error }, "git push: hook channel error"),
  });
  return {
    env: channel.env,
    // receive-pack exited: no hook calls back any more. A pre-receive still running (the client
    // went away, the hook timed out) is waited for: it stops at its next step and removes what
    // it wrote, and the proposal lock stays held until then. What post-receive did not land is
    // landed now; then the proposals are free again.
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        await channel.close();
        await judging?.catch(() => {});
        await landing?.catch(() => {});
        await landUnconfirmed();
      } finally {
        release();
      }
    },
  };
}
