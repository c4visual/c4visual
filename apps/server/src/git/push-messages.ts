import { dslPath, renderDiagnostic } from "@c4visual/diagnostic-text";
import { getResources, type Locale, type LocaleResources } from "@c4visual/i18n";
import type { Diagnostic } from "@c4visual/model";
import { proposalReviewUrl } from "../mcp/context.ts";
import type { RecordedPush } from "../proposals/proposal-service.ts";
import type { PushRefusal, PushRule, PushSummary } from "./push-policy.ts";

// What a push prints (git shows a hook's stderr as `remote:` lines), in the language git asked
// for (`Accept-Language`): the `gitPush` section of the `ui` namespace (packages/i18n).

type GitPushTexts = LocaleResources["ui"]["gitPush"];
type RuleKey = keyof GitPushTexts["rule"];

/** The text of each rule (`ui:gitPush.rule.*`); `compile-errors` has its own lines. */
const RULE_TEXT: Readonly<Record<Exclude<PushRule, "compile-errors" | "too-large">, RuleKey>> = {
  tag: "tag",
  "unmanaged-ref": "unmanagedRef",
  delete: "delete",
  "non-fast-forward": "nonFastForward",
  "no-main": "noMain",
  "scenario-not-from-main": "scenarioNotFromMain",
  "proposal-number": "proposalNumber",
  "proposal-closed": "proposalClosed",
  "invalid-target": "invalidTarget",
  "unknown-target": "unknownTarget",
  "target-fixed": "targetFixed",
  "proposal-not-from-target": "proposalNotFromTarget",
  "no-changes": "noChanges",
  "proposal-role": "proposalRole",
  "interview-proposal-role": "interviewProposalRole",
  role: "role",
  "token-scope": "tokenScope",
  forbidden: "forbidden",
  symlink: "symlink",
  submodule: "submodule",
  "unsafe-path": "unsafePath",
  "not-workspace-file": "notWorkspaceFile",
  "document-too-large": "documentTooLarge",
  unreadable: "unreadable",
};

const MEGABYTE = 1024 * 1024;

/**
 * How many introduced errors a refused push lists, over all its refs: the rest is counted in a
 * truncation line (`c4visual validate` in the clone shows every finding).
 */
export const MAX_LISTED_ERRORS = 20;

function interpolate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder,
  );
}

function texts(locale: Locale): GitPushTexts {
  return getResources(locale, "ui").gitPush;
}

/** What the hook prints when it gets no answer, and when `post-receive` gets none. */
export function hookTexts(locale: Locale): { refused: string; unconfirmed: string } {
  const t = texts(locale);
  return { refused: t.noAnswer, unconfirmed: t.notConfirmed };
}

/** The line of a push that could not be checked (an internal failure, logged by the caller). */
export function internalMessage(locale: Locale): string {
  return texts(locale).internal;
}

/** The text of one refusal, without the ref and rule. */
function refusalText(refusal: PushRefusal, locale: Locale, t: GitPushTexts): string {
  const path = refusal.path ?? "";
  if (refusal.rule === "too-large") {
    const limits = refusal.limits ?? { maxBytes: 0, maxFiles: 0 };
    return refusal.limit === "maxFiles"
      ? interpolate(t.rule.tooManyFiles, { maxFiles: limits.maxFiles })
      : interpolate(t.rule.tooManyBytes, {
          maxMb: Math.round((limits.maxBytes / MEGABYTE) * 100) / 100,
        });
  }
  if (refusal.rule === "compile-errors") {
    const count = refusal.introduced?.length ?? 0;
    return interpolate(count === 1 ? t.compileErrors_one : t.compileErrors_other, { count });
  }
  // `authorizeChange`'s `role` on a proposal branch names no proposal: who may push to any.
  const key =
    refusal.rule === "proposal-role" && refusal.number === undefined
      ? "proposalBranchRole"
      : RULE_TEXT[refusal.rule];
  return interpolate(t.rule[key], {
    path,
    reason: refusal.reason ?? "",
    number: refusal.number ?? "",
    target: refusal.target ?? "",
    // As the page of the tokens names it, not as the API does.
    scope: refusal.scope === undefined ? "" : getResources(locale, "ui").scope[refusal.scope],
  });
}

/** One introduced error: its place (`file:line:column`, 1-based; `-` without a source). */
function errorLine(diagnostic: Diagnostic, locale: Locale, t: GitPushTexts): string {
  const start = diagnostic.source?.range.start;
  const location =
    diagnostic.source === undefined || start === undefined
      ? "-"
      : `${diagnostic.source.file}:${start.line + 1}:${start.character + 1}`;
  return interpolate(t.compileError, {
    location,
    code: diagnostic.code,
    message: renderDiagnostic(diagnostic, locale, dslPath),
  });
}

/**
 * The lines of a refused push: a header, then each refused ref with its rule
 * (`refs/heads/main: … (rule non-fast-forward)`) and, for `compile-errors`, the introduced errors
 * with their place, code and message (rendered by `@c4visual/diagnostic-text`, element keys as
 * DSL paths: Experts read them next to their files). At most {@link MAX_LISTED_ERRORS} errors over
 * all refs; a ref with more gets a truncation line with the count left out. A push refused for
 * errors ends with the hint to run `c4visual validate` in the clone.
 */
export function refusalMessages(refusals: readonly PushRefusal[], locale: Locale): string[] {
  const t = texts(locale);
  const lines = [t.refused];
  let budget = MAX_LISTED_ERRORS;
  let errors = false;
  for (const refusal of refusals) {
    lines.push(
      interpolate(t.refusal, {
        ref: refusal.ref,
        text: refusalText(refusal, locale, t),
        rule: refusal.rule,
      }),
    );
    const introduced = refusal.introduced ?? [];
    if (refusal.rule === "compile-errors") errors = true;
    const listed = introduced.slice(0, budget);
    budget -= listed.length;
    for (const diagnostic of listed) lines.push(errorLine(diagnostic, locale, t));
    const omitted = introduced.length - listed.length;
    if (omitted > 0) {
      lines.push(
        interpolate(omitted === 1 ? t.truncated_one : t.truncated_other, { count: omitted }),
      );
    }
  }
  if (errors) lines.push(t.validateHint);
  return lines;
}

/** A moved ref, for the lines of an accepted push. */
export type PushedRef = PushedBranch | PushedProposalRef;

/** A moved `main` or scenario and what it changes. */
export interface PushedBranch {
  /** Short branch name: `main` or `scenario/<slug>`. */
  readonly branch: string;
  readonly summary: PushSummary;
}

/** A moved proposal branch and the proposal it was recorded on. */
export interface PushedProposalRef {
  /** Short branch name: `proposal/<slug>` or `proposal/<n>`. */
  readonly branch: string;
  /** `null`: the push landed, but recording the proposal failed (logged). */
  readonly proposal: RecordedPush | null;
  /** The paths the proposal changes since its merge base with the target. */
  readonly files: number;
}

/**
 * The page of a branch in the app: `<C4V_PUBLIC_URL>/r/<branch>` (URL-encoded,
 * `scenario%2Ferp-2027`), which opens its landscape.
 */
export function refLink(publicUrl: string, branch: string): string {
  return `${publicUrl.replace(/\/+$/, "")}/r/${encodeURIComponent(branch)}`;
}

/** The line of a recorded proposal push: created, commits added, or the review restarted. */
function proposalLine(ref: PushedProposalRef, proposal: RecordedPush, t: GitPushTexts): string {
  const template =
    proposal.kind === "create"
      ? t.proposalCreated
      : proposal.kind === "commit"
        ? t.proposalCommitted
        : t.proposalRestarted;
  return interpolate(template, {
    ref: ref.branch,
    number: proposal.number,
    target: proposal.target,
    files: ref.files,
  });
}

/**
 * The lines of an accepted push, once git moved its refs: a header, then per ref one summary line
 * and a link. `main` and scenarios: changed files; elements added, changed and removed by the
 * semantic diff; errors resolved; new warnings; the link to the branch in the app. Proposal
 * branches: the proposal's number, what the push did to it (created for its target, updated, or
 * its review restarted by a force push) and the files it changes, then the link to its review
 * page (`proposalReviewUrl`); a proposal the server could not record gets a line that says so.
 * Nothing when no ref moved.
 */
export function acceptedMessages(
  refs: readonly PushedRef[],
  locale: Locale,
  publicUrl: string,
): string[] {
  if (refs.length === 0) return [];
  const t = texts(locale);
  const lines = [t.accepted];
  for (const ref of refs) {
    if ("proposal" in ref) {
      const { proposal } = ref;
      if (proposal === null) {
        lines.push(interpolate(t.proposalNotRecorded, { ref: ref.branch }));
        continue;
      }
      lines.push(
        proposalLine(ref, proposal, t),
        interpolate(t.link, {
          url: proposalReviewUrl(publicUrl, proposal.target, proposal.number),
        }),
      );
      continue;
    }
    const { branch, summary } = ref;
    lines.push(
      interpolate(t.summary, {
        ref: branch,
        files: summary.files,
        added: summary.added,
        changed: summary.changed,
        removed: summary.removed,
        resolved: summary.resolvedErrors,
        warnings: summary.introducedWarnings,
      }),
      interpolate(t.link, { url: refLink(publicUrl, branch) }),
    );
  }
  return lines;
}
