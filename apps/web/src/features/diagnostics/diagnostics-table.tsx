import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { SourceLink } from "../editor/source-link";
import { SEVERITY_TEXT } from "../views/ui/panel";
import { ExplanationRow } from "./diagnostic-explanation";
import { FindingAction, type FindingActionContext } from "./finding-action";
import { type DiagnosticLabels, diagnosticMessage } from "./render";

const HEAD = "py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";

/**
 * Diagnostics as rows (`docs/design/README.md`, "Diagnosen"): severity word, the finding (the name of its
 * code, which opens the explanation, above the message) and the element it is about; Experts also see the
 * source location below the element and the code at the end. Targets link to the element page of
 * `currentRef` and sources to their line in its editor.
 */
export function DiagnosticsTable(props: {
  readonly diagnostics: readonly Diagnostic[];
  readonly actionContext?: FindingActionContext | undefined;
  readonly labels: DiagnosticLabels;
  readonly currentRef: string;
  /** Used to link only targets that exist; without a model every target links. */
  readonly model?: CompanyModel;
  /** The button above the message of a row; without it the list explains nothing (Management mode). */
  readonly nameOf?: ((diagnostic: Diagnostic, row: number) => ReactNode) | undefined;
  /** The row whose code is explained, and the explanation when it stands below the row. */
  readonly explained?: { readonly row: number; readonly below?: ReactNode } | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { labels } = props;
  const expert = labels.technical;
  return (
    <div className="@container relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[560px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-4")}>
              {t("review.diagnostics.column.severity")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t(
                props.nameOf === undefined
                  ? "review.diagnostics.column.message"
                  : "review.diagnostics.column.finding",
              )}
            </th>
            <th scope="col" className={cn(HEAD, "px-4")}>
              {t("review.diagnostics.column.element")}
            </th>
            {expert && (
              <th scope="col" className={cn(HEAD, "px-4")}>
                {t("review.diagnostics.column.code")}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {props.diagnostics.map((diagnostic, index) => (
            // Diagnostics are sorted and may repeat; the position is their identity here.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <Fragment key={index}>
              <tr
                className={cn(
                  "border-border border-b last:border-b-0",
                  props.explained?.row === index && "bg-accent-tint",
                )}
                data-code={diagnostic.code}
                data-severity={diagnostic.severity}
              >
                <td
                  className={cn(
                    CELL,
                    "whitespace-nowrap px-4 font-semibold",
                    SEVERITY_TEXT[diagnostic.severity],
                  )}
                >
                  {t(`diagnostics.severity.${diagnostic.severity}`)}
                </td>
                <td className={cn(CELL, "px-2")}>
                  {props.nameOf?.(diagnostic, index)}
                  <div>{diagnosticMessage(locale, diagnostic, labels)}</div>
                  {props.actionContext && (
                    <FindingAction
                      context={props.actionContext}
                      diagnostic={diagnostic}
                      currentRef={props.currentRef}
                    />
                  )}
                </td>
                <td className={cn(CELL, "w-[28%] break-words px-4 [overflow-wrap:anywhere]")}>
                  <Target {...props} diagnostic={diagnostic} />
                  {expert && (
                    <div className="font-mono text-text-3 text-xs leading-5">
                      <Source {...props} diagnostic={diagnostic} />
                    </div>
                  )}
                </td>
                {expert && (
                  <td
                    className={cn(
                      CELL,
                      "whitespace-nowrap px-4 font-mono text-text-muted text-xs leading-5",
                    )}
                  >
                    {diagnostic.code}
                  </td>
                )}
              </tr>
              {props.explained?.row === index && props.explained.below !== undefined && (
                <ExplanationRow columns={expert ? 4 : 3}>{props.explained.below}</ExplanationRow>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The source `file:line` (Expert): a link to that line in the editor of `currentRef`. */
function Source(props: { readonly diagnostic: Diagnostic; readonly currentRef: string }) {
  const source = props.diagnostic.source;
  if (source === undefined) return null;
  return <SourceLink source={source} currentRef={props.currentRef} className="leading-5" wrap />;
}

function Target(props: {
  readonly diagnostic: Diagnostic;
  readonly labels: DiagnosticLabels;
  readonly currentRef: string;
  readonly model?: CompanyModel;
}) {
  const { t } = useTranslation();
  const target = props.diagnostic.target;
  if (target === undefined) {
    return <span className="text-text-muted">{t("review.diagnostics.workspace")}</span>;
  }
  const label = props.labels.element(target);
  const className = props.labels.technical ? "font-mono text-xs leading-5" : undefined;
  const exists = props.model === undefined || props.model.elements[target] !== undefined;
  if (!exists) {
    return <span className={className}>{label}</span>;
  }
  return (
    <Link to="/r/$ref/e/$key" params={{ ref: props.currentRef, key: target }} className={className}>
      {label}
    </Link>
  );
}
