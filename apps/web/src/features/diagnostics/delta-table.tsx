import type { Diagnostic } from "@c4visual/model";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { SourceLink } from "../editor/source-link";
import { Chip, SEVERITY_TEXT } from "../views/ui/panel";
import { ExplanationRow, useExplanations } from "./diagnostic-explanation";
import { errorsFirst } from "./errors-first";
import { type DiagnosticLabels, diagnosticMessage } from "./render";

// The editor's findings delta ("Diagnosen" of the save dialog), also shown by the proposal review
// page (docs/design/README.md, "Prüfung") and the upload preview (the ProposalKeyUser design: the
// new findings, then the fixed ones, then "und 8 weitere wie bisher in main"): one table, so they
// do not drift apart.

/** Rows of a findings delta that are shown; the caller counts the rest. */
export const MAX_DELTA_ROWS = 50;

/** One row of a findings delta: a finding the change brings in, or one it fixes. */
export interface DeltaRow {
  readonly diagnostic: Diagnostic;
  readonly state: "introduced" | "resolved";
}

/**
 * The rows of a delta: the new findings, errors first (`errorsFirst`), then the fixed ones. The callers cut
 * the list (`MAX_DELTA_ROWS`).
 */
export function deltaRows(delta: {
  readonly introduced: readonly Diagnostic[];
  readonly resolved: readonly Diagnostic[];
}): readonly DeltaRow[] {
  return [
    ...errorsFirst(delta.introduced).map((diagnostic) => ({
      diagnostic,
      state: "introduced" as const,
    })),
    ...delta.resolved.map((diagnostic) => ({ diagnostic, state: "resolved" as const })),
  ];
}

/**
 * The delta as a table: the severity word in its colour, the name of the code above the message (it opens
 * the explanation below the row, #739), the source `file:line` (Expert, when `source`), the code (Expert)
 * and the state chip ("neu", OK chip "behoben"); fixed
 * findings in `text-3`. `labels.before` names the fixed findings, `labels.after` the new ones; the
 * code and source columns follow `labels.after.technical`. The header row is for screen readers.
 * Without `stateText` the state cell stays empty; without `stateText.introduced` only the new
 * findings' cell does (the upload preview: an empty state cell for new findings, "behoben" for
 * fixed ones). `remainder` lines close the table as full-width rows in `text-3`. With
 * `sourceRefs`, a row's `file:line` links to the editor at the ref or commit of its side
 * (`SourceLink`, the accent link of the Proposal design): the "to" side for a new finding, the
 * "from" side for a fixed one; a side without one (the save dialog's working copy, a clean
 * proposal's merge result) keeps plain text.
 */
export function DeltaTable(props: {
  readonly rows: readonly DeltaRow[];
  readonly labels: { readonly before: DiagnosticLabels; readonly after: DiagnosticLabels };
  /**
   * The state chips' texts and the header of their column, already translated. Without
   * `introduced` the new findings get no chip; without `column` the header is "Status".
   */
  readonly stateText?: {
    readonly column?: string;
    readonly introduced?: string;
    readonly resolved: string;
  };
  /** Last rows, already translated ("und 8 weitere wie bisher in main"). */
  readonly remainder?: readonly string[];
  /** Shows the source column in Expert mode. */
  readonly source?: boolean;
  /**
   * The ref or commit each side's sources link to in the editor: `introduced` the
   * "to" side, `resolved` the "from" side. Without one, that side's `file:line` is plain text.
   */
  readonly sourceRefs?: {
    readonly introduced?: string | undefined;
    readonly resolved?: string | undefined;
  };
  /** Classes of the scrolling wrapper (the save dialog draws a border around it). */
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const expert = props.labels.after.technical;
  const source = expert && props.source === true;
  const { stateText } = props;
  const explanations = useExplanations<HTMLDivElement>(
    props.rows.map(({ diagnostic }) => diagnostic),
  );
  const columns = 3 + (expert ? 1 : 0) + (source ? 1 : 0);
  return (
    <div
      ref={explanations.region}
      className={cn("@container relative overflow-x-auto overflow-y-hidden", props.className)}
    >
      <table className="w-full border-collapse text-[13px]">
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("review.diagnostics.column.severity")}</th>
            <th scope="col">{t("review.diagnostics.column.message")}</th>
            {source && <th scope="col">{t("proposals.review.diagnostics.column.source")}</th>}
            {expert && <th scope="col">{t("review.diagnostics.column.code")}</th>}
            <th scope="col">
              {stateText?.column ?? t("proposals.review.diagnostics.column.state")}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row, index) => {
            const { diagnostic, state } = row;
            const resolved = state === "resolved";
            const labels = resolved ? props.labels.before : props.labels.after;
            const { name, explanation } = explanations.of(index, diagnostic);
            return (
              // Findings may repeat; the position is their identity here.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              <Fragment key={index}>
                <tr
                  className={cn(
                    "border-border border-t first:border-t-0",
                    resolved && "text-text-3",
                  )}
                  data-code={diagnostic.code}
                  data-state={state}
                >
                  <td
                    className={cn(
                      "whitespace-nowrap px-3 py-2 align-top font-semibold",
                      !resolved && SEVERITY_TEXT[diagnostic.severity],
                    )}
                  >
                    {t(`diagnostics.severity.${diagnostic.severity}`)}
                  </td>
                  <td className="px-1.5 py-2 align-top">
                    {name}
                    <div>{diagnosticMessage(locale, diagnostic, labels)}</div>
                  </td>
                  {source && (
                    <td className="break-all px-1.5 py-2 align-top font-mono text-text-3 text-xs leading-5">
                      <DeltaSource diagnostic={diagnostic} sourceRef={props.sourceRefs?.[state]} />
                    </td>
                  )}
                  {expert && (
                    <td className="whitespace-nowrap px-1.5 py-2 align-top font-mono text-text-muted text-xs leading-5">
                      {diagnostic.code}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-2 text-right align-top">
                    {resolved && stateText !== undefined && (
                      <Chip tone="ok">{stateText.resolved}</Chip>
                    )}
                    {!resolved && stateText?.introduced !== undefined && (
                      <Chip tone="neutral">{stateText.introduced}</Chip>
                    )}
                  </td>
                </tr>
                {explanation !== undefined && (
                  <ExplanationRow columns={columns}>{explanation}</ExplanationRow>
                )}
              </Fragment>
            );
          })}
          {props.remainder?.map((line) => (
            <tr key={line} className="border-border border-t first:border-t-0" data-remainder="">
              <td colSpan={columns} className="px-3 py-2 text-text-3">
                {line}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A row's `file:line`: a link to the editor at `sourceRef`, else plain text; nothing without one. */
function DeltaSource(props: {
  readonly diagnostic: Diagnostic;
  readonly sourceRef: string | undefined;
}) {
  const { source } = props.diagnostic;
  if (source === undefined) return null;
  if (props.sourceRef !== undefined) {
    return <SourceLink source={source} currentRef={props.sourceRef} className="leading-5" />;
  }
  return `${source.file}:${source.range.start.line + 1}`;
}
