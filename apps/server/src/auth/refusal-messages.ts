import {
  ACTION_SCOPE,
  type ChangeAction,
  type RefusalReason,
  type TokenScope,
} from "./permissions.ts";

/** What a refused write is: the noun its English message names. */
export type RefusedSubject = "upload" | "edit" | "proposal" | "change set";

/** The refused request: its action and the ref it reads or writes, when it names one. */
export interface RefusedRequest {
  readonly action: ChangeAction;
  readonly target?: string | undefined;
}

const ARTICLE: Readonly<Record<RefusedSubject, string>> = {
  upload: "an",
  edit: "an",
  proposal: "a",
  "change set": "a",
};

/** The action as a ref's refusal names it: "main takes no commit of an upload". */
const ACTION_NOUN: Readonly<Record<ChangeAction, string>> = {
  read: "read",
  propose: "proposal",
  commit: "commit",
  merge: "merge",
};

const PARTICIPLE: Readonly<Record<ChangeAction, string>> = {
  read: "read",
  propose: "proposed",
  commit: "committed",
  merge: "merged",
};

/**
 * The English developer message of each `authorizeChange` refusal (`RefusalReason`) of a write,
 * for API-token clients that read it; the web app shows its own text, chosen by `details.reason`.
 * One sentence per reason: "Your role may not commit an upload to main", "The edit
 * changes files outside your departments", "The API token lacks the scope commit", "snapshot/v1
 * takes no merge of a proposal", "The proposal names a path outside the workspace", "An upload is
 * not committed here". A proposal's own `propose` (its creation or a commit to it) names no
 * object: "Your role may not propose to main", "proposal/1 takes no proposal". A commit of the
 * Expert editor's change set (`commitChanges`) is a "change set": "Your role may not commit a
 * change set to main".
 */
export function refusalMessage(
  reason: RefusalReason,
  subject: RefusedSubject,
  request: RefusedRequest,
): string {
  const { action, target } = request;
  const article = ARTICLE[subject];
  const bare = subject === "proposal" && action === "propose";
  switch (reason) {
    case "role": {
      const object = bare
        ? ""
        : subject === "proposal"
          ? " the proposal"
          : ` ${article} ${subject}`;
      const onto = target === undefined ? "" : ` ${action === "merge" ? "into" : "to"} ${target}`;
      return `Your role may not ${action}${object}${onto}`;
    }
    case "department":
      return `The ${subject} ${action === "read" ? "reads" : "changes"} files outside your departments`;
    case "token-scope":
      return `The API token lacks the scope ${ACTION_SCOPE[action]}`;
    case "ref":
      return `${target ?? "The ref"} takes no ${ACTION_NOUN[action]}${bare ? "" : ` of ${article} ${subject}`}`;
    case "path":
      return `The ${subject} names a path outside the workspace`;
    case "transport": {
      if (bare) return "Proposals are not sent here";
      const capital = article.charAt(0).toUpperCase() + article.slice(1);
      return `${capital} ${subject} is not ${PARTICIPLE[action]} here`;
    }
  }
}

/** What is done to a scenario whose refusal {@link scenarioRefusalMessage} names. */
export type ScenarioVerb = "create" | "archive" | "refresh";

const SCENARIO_PARTICIPLE: Readonly<Record<ScenarioVerb, string>> = {
  create: "created",
  archive: "archived",
  refresh: "refreshed",
};

/**
 * The English developer message of a scenario write's refusal (a `commit` onto `ref`, no paths), as
 * {@link refusalMessage}: "Your role may not create scenario/soll", "The API token lacks the scope
 * commit", "snapshot/v1 takes no commit", "Scenarios are not refreshed here". A refusal by
 * department or path names no paths, as the request has none.
 */
export function scenarioRefusalMessage(
  reason: RefusalReason,
  verb: ScenarioVerb,
  ref: string,
): string {
  switch (reason) {
    case "role":
      return `Your role may not ${verb} ${ref}`;
    case "department":
      return `You may not ${verb} ${ref} outside your departments`;
    case "token-scope":
      return `The API token lacks the scope ${ACTION_SCOPE.commit}`;
    case "ref":
      return `${ref} takes no commit`;
    case "path":
      return `${ref} is outside the workspace`;
    case "transport":
      return `Scenarios are not ${SCENARIO_PARTICIPLE[verb]} here`;
  }
}

/**
 * The 403 `forbidden` details of a refusal: the reason, and the missing `scope` for
 * `token-scope`, as the access hook names it (ADR-0024).
 */
export function refusalDetails(
  reason: RefusalReason,
  action: ChangeAction,
): { readonly reason: RefusalReason; readonly scope?: TokenScope } {
  return reason === "token-scope" ? { reason, scope: ACTION_SCOPE[action] } : { reason };
}
