/**
 * Who stands behind a document's text (ADR-0049 §7): the one line every place that shows a text puts above it, on the
 * document's page, on its printed sheet and beside a process's diagram.
 */
import { type DocumentApproval, type DocumentTextResponse, refKind } from "@c4visual/api-contract";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { formatIsoDate } from "../portfolio/portfolio";
import { type Translate, usePlainT } from "../views/text";

type TextAnswer = Pick<DocumentTextResponse, "text" | "approval">;

/** A text a proposal adds or changes, which nobody has let in yet. */
export function isProposed(currentRef: string, answer: TextAnswer | undefined): boolean {
  return (
    refKind(currentRef) === "proposal" &&
    answer !== undefined &&
    answer.text !== null &&
    answer.approval === null
  );
}

/** The line for a text at `currentRef`; `null` until it is there. */
export function useApprovalLine(currentRef: string, answer: TextAnswer | undefined): string | null {
  const t = usePlainT();
  const { locale } = useLocale();
  return answer === undefined
    ? null
    : approvalLine(t, answer.approval, isProposed(currentRef, answer), locale);
}

/** „Freigegeben von …“, „Übernommen von …“, or that nobody has let the text in yet. */
function approvalLine(
  t: Translate,
  approval: DocumentApproval | null,
  proposed: boolean,
  locale: string,
): string {
  if (approval === null)
    return t(proposed ? "documents.approval.proposed" : "documents.approval.none");
  const { person, channel } = approval;
  const date = formatIsoDate(approval.at.slice(0, 10), locale);
  const git = channel === "git" ? ` ${t("documents.approval.git")}` : "";
  if (approval.state === "approved") {
    return person === null
      ? t("documents.approval.approvedUnnamed", { date }) + git
      : t("documents.approval.approved", { person, date }) + git;
  }
  return person === null
    ? t("documents.approval.takenOverUnnamed", { date }) + git
    : t("documents.approval.takenOver", { person, date }) + git;
}

/** The line above a text, and what „Übernommen“ means. `catalog`: a document of IT's catalog. */
export function ApprovalNote(props: {
  readonly line: string;
  readonly approval: DocumentApproval | null;
  readonly catalog: boolean;
  readonly className?: string;
  /** What else is said about the approval (`document-standing.tsx`). */
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("space-y-1 border-border border-b text-[13px]", props.className)}>
      <p className="font-semibold text-sm" data-approval="">
        {props.line}
      </p>
      {props.approval?.state === "taken-over" && (
        <p className="text-text-muted">
          {t(
            props.catalog ? "documents.page.takenOverHelpCatalog" : "documents.page.takenOverHelp",
          )}
        </p>
      )}
      {props.children}
    </div>
  );
}
