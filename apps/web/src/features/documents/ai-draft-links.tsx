/**
 * The ways to a draft by the AI (#577): „Mit KI entwerfen“ beside a process, a step or a system, and „Mit KI überarbeiten“ for a
 * document that is there. Each shows only where the user may write that document and the use is switched on
 * (`Session.aiUses`). The page is a chunk of its own, so this file must not import it.
 */
import { refKind } from "@c4visual/api-contract";
import type { DocumentTarget, ModelDocument, OrgKey, ProcessKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { SparklesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { HeaderButtonIcon } from "../element/element-rail";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { useDocumentAccess } from "./document-access";

/** Whether drafts are offered in this version at all: switched on, and on `main` or in a scenario. */
export function useOffersAiDrafts(currentRef: string): boolean {
  const kind = refKind(currentRef);
  const on = useSession().data?.aiUses?.documentDrafts === true;
  return on && (kind === "main" || kind === "scenario");
}

const LINK = "font-semibold text-[13px]";

export function AiDraftLink(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
  readonly about?: DocumentTarget["target"] | undefined;
  /** A text link inside a card, instead of a button. */
  readonly inline?: boolean;
}) {
  const { t } = useTranslation();
  const offers = useOffersAiDrafts(props.currentRef);
  const { access } = useDocumentAccess(props.currentRef);
  const key = props.about ?? props.process;
  const found = key === undefined ? undefined : findElement(props.compiled.model, key);
  const place: OrgKey | "catalog" | undefined =
    found === undefined || found.provenance.local === true
      ? undefined
      : found.kind === "process"
        ? found.department
        : "catalog";
  if (!offers || place === undefined || access(place) === undefined) return null;
  const link = (
    <Link
      to="/r/$ref/instructions/draft"
      params={{ ref: props.currentRef }}
      search={{ process: props.process, step: props.step, about: props.about }}
      className={props.inline === true ? LINK : "no-underline"}
    >
      {props.inline !== true && <HeaderButtonIcon icon={SparklesIcon} />}
      {t("documents.aiDraft.action")}
    </Link>
  );
  return props.inline === true ? link : <Button asChild>{link}</Button>;
}

/** A document kept elsewhere has no text here, so there is nothing to revise. */
export function AiReviseLink(props: {
  readonly currentRef: string;
  readonly document: Pick<ModelDocument, "key" | "name" | "department" | "file">;
  readonly inline?: boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const offers = useOffersAiDrafts(props.currentRef);
  const { access } = useDocumentAccess(props.currentRef);
  const { document } = props;
  if (
    !offers ||
    document.file === undefined ||
    access(document.department ?? "catalog") === undefined
  )
    return null;
  const link = (
    <Link
      to="/r/$ref/instructions/draft"
      params={{ ref: props.currentRef }}
      search={{ document: document.key }}
      className={props.inline === true ? cn(LINK, props.className) : "no-underline"}
    >
      {props.inline !== true && <HeaderButtonIcon icon={SparklesIcon} />}
      {t("documents.aiDraft.revise")}
      {props.inline === true && <span className="sr-only">: {document.name}</span>}
    </Link>
  );
  return props.inline === true ? link : <Button asChild>{link}</Button>;
}
