import type {
  ProposalChangeLine,
  ProposalChangeSummary,
  ProposalListItem,
  SessionUser,
  WritableRef,
} from "@c4visual/api-contract";
import type { DiffSummary } from "@c4visual/model";
import { kindKeyword } from "../edit/forms/description";
import { type EditTextOptions, NO_NAMES } from "../edit/labels";
import { summaryText } from "../edit/preview-text";
import { hasOpenChangesRequest } from "./my-proposals";
import { isRedacted } from "./proposal-redact";
import { instructionWarningsText, settingDepartment } from "./setting-text";

// The second line of a proposal row: in the "Prüfung" list under the title (Review design)
// and in "Meine Vorschläge" (KeyUser design), from the list's own fields, so no row reads its
// detail (that read marks it read) or its thread.

/**
 * - `changesRequested`: "Rückfrage von <Name>" at the Rückfrage's time; "Rückfrage der IT" at the
 *   last update when the list names nobody (its Rückfrage was deleted);
 * - `merged`: "übernommen · Stand <target>";
 * - `declined`: "abgelehnt: „<reason>“", or that the reason is redacted;
 * - `withdrawn`: "zurückgezogen von <Name>";
 * - `changes`: what it changes, "Schnittstelle „CRM → ERP“ hinzufügen; Prozess „Order-to-Cash“
 *   ändern";
 * - `none`: nothing to say (no change summary: a change of files that changes no element and
 *   no value scale, or one stored by an older version).
 */
export type ProposalLine =
  | { readonly kind: "changesRequested"; readonly by?: SessionUser; readonly at: string }
  | { readonly kind: "merged"; readonly target: WritableRef }
  | { readonly kind: "declined"; readonly reason: string; readonly redacted: boolean }
  | { readonly kind: "withdrawn"; readonly by: SessionUser }
  | { readonly kind: "changes"; readonly summary: ProposalChangeSummary }
  | { readonly kind: "none" };

type LineFields = Pick<
  ProposalListItem,
  | "status"
  | "reviewState"
  | "updatedAt"
  | "target"
  | "redacted"
  | "changeSummary"
  | "changesRequest"
  | "closedBy"
  | "closeReason"
>;

/** Expert and Management mode: what the proposal changes, whatever its status. */
export function changesLine(proposal: Pick<LineFields, "changeSummary">): ProposalLine {
  return proposal.changeSummary === undefined
    ? { kind: "none" }
    : { kind: "changes", summary: proposal.changeSummary };
}

/**
 * Key-User mode (and "Meine Vorschläge"): an open Rückfrage first, then how a closed proposal
 * ended (merged, declined with its reason, withdrawn by whom), else what it changes. A close the
 * list knows nothing more of (a startup reconcile) reads what it changes.
 */
export function keyUserLine(proposal: LineFields): ProposalLine {
  if (hasOpenChangesRequest(proposal)) {
    const request = proposal.changesRequest;
    return request === undefined
      ? { kind: "changesRequested", at: proposal.updatedAt }
      : { kind: "changesRequested", by: request.by, at: request.at };
  }
  switch (proposal.status) {
    case "merged":
      return { kind: "merged", target: proposal.target };
    case "declined":
      if (proposal.closeReason !== undefined) {
        return {
          kind: "declined",
          reason: proposal.closeReason,
          redacted: isRedacted(proposal, "reason"),
        };
      }
      break;
    case "withdrawn":
      if (proposal.closedBy !== undefined) return { kind: "withdrawn", by: proposal.closedBy };
      break;
    case "open":
      break;
  }
  return changesLine(proposal);
}

/**
 * A line of the model diff in words (`edit.diffSummary.<change>`), worded as the operation
 * summaries are: "Schnittstelle „CRM → ERP“ hinzufügen", "Schritt „Bonität prüfen“ in
 * Order-to-Cash hinzufügen". The names are the line's own (the proposal's side), so it reads the
 * same on every ref; the kind is the `enums:elementKind` label. A value scale that differs
 * reads by its property, in the review's word for it: "Werteskala „criticality“ ändern".
 */
export function diffSummaryText(line: DiffSummary, options: Pick<EditTextOptions, "t">): string {
  if ("property" in line) {
    return options.t(`edit.diffSummary.${line.change}`, { property: line.property });
  }
  if (line.change === "workspaceSettingChanged") {
    if (line.setting === "workInstructionWarnings") {
      const name = settingDepartment(line);
      const values = {
        before: instructionWarningsText(line.before, options.t),
        after: instructionWarningsText(line.after, options.t),
      };
      return name === undefined
        ? options.t("edit.diffSummary.workspaceSettingChanged.workInstructionWarnings", values)
        : options.t("edit.diffSummary.workspaceSettingChanged.workInstructionWarningsOf", {
            name,
            ...values,
          });
    }
    return options.t(`edit.diffSummary.workspaceSettingChanged.${line.setting}`, {
      before: line.before,
      after: line.after,
    });
  }
  const kind = options.t(`elementKind.${kindKeyword(line.kind)}`, {
    ns: "enums",
    defaultValue: line.kind,
  });
  return options.t(`edit.diffSummary.${line.change}`, {
    kind,
    name: line.name,
    step: line.step ?? "",
    from: line.from ?? "",
  });
}

/** One summary of a change line: an operation's (`summaryText`) or a line of the model diff. */
function changeLineText(
  line: ProposalChangeLine,
  options: EditTextOptions,
  interview: boolean,
): string {
  if (!("op" in line)) return diffSummaryText(line, options);
  // Display hints belong to the confirmed architecture at creation, not the chat. Older
  // proposals keep the existing main-model fallback; without a lane hint the line reads without
  // the lane's name ("übernimmt eine Lane", `summaryText`), never its id.
  const { process, processName, performer, performerName, lane, laneName } = line.params;
  const named = (key: unknown, hint: unknown) => {
    if (typeof hint === "string") return hint;
    return interview &&
      typeof key === "string" &&
      (options.model === undefined || !Object.hasOwn(options.model.elements, key))
      ? options.t("interview.evidence.unnamedElement")
      : undefined;
  };
  const processLabel = named(process, processName),
    performerLabel = named(performer, performerName);
  const laneLabel = typeof laneName === "string" ? laneName : undefined;
  const names = {
    ...NO_NAMES,
    names: {
      ...(typeof process === "string" && typeof processLabel === "string"
        ? { [process]: processLabel }
        : {}),
      ...(typeof performer === "string" && typeof performerLabel === "string"
        ? { [performer]: performerLabel }
        : {}),
    },
  };
  return summaryText(line, names, {
    ...options,
    ...(typeof laneLabel === "string"
      ? {
          laneName: (requestedProcess, requestedLane) =>
            requestedProcess === process && requestedLane === lane
              ? laneLabel
              : options.laneName?.(requestedProcess, requestedLane),
        }
      : {}),
  });
}

/**
 * A change summary in words: its summaries (an operation's by `summaryText`, elements by their
 * name on the page's ref; a line of the model diff by `diffSummaryText`) joined by "; ", and "und
 * 3 weitere Änderungen" for the rest.
 */
export function changeSummaryText(
  summary: ProposalChangeSummary,
  options: EditTextOptions,
  context: { readonly interview?: boolean } = {},
): string {
  const text = summary.summaries
    .map((entry) => changeLineText(entry, options, context.interview === true))
    .join("; ");
  const rest = summary.count - summary.summaries.length;
  return rest > 0 ? `${text} ${options.t("edit.preview.moreChanges", { count: rest })}` : text;
}
