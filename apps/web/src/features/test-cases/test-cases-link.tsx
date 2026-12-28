/**
 * „Testfälle entwerfen“ (#578) beside a process: only where the person may write that department's documents and the use is
 * switched on. The page is a chunk of its own, so this file must not import it.
 */
import type { ProcessKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { useOffersAiDrafts } from "../documents/ai-draft-links";
import { useDocumentAccess } from "../documents/document-access";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";

export function TestCasesLink(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: ProcessKey;
  /** In a list of processes: which one the link is for, for a screen reader. */
  readonly named?: boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const offers = useOffersAiDrafts(props.currentRef);
  const { access } = useDocumentAccess(props.currentRef);
  const process = findElement(props.compiled.model, props.process);
  if (!offers || process?.kind !== "process" || access(process.department) === undefined)
    return null;
  return (
    <Link
      to="/r/$ref/instructions/test-cases"
      params={{ ref: props.currentRef }}
      search={{ process: process.key }}
      className={cn("font-semibold text-[13px]", props.className)}
    >
      {t("testCases.page.action")}
      {props.named === true && <span className="sr-only">: {process.name}</span>}
    </Link>
  );
}
