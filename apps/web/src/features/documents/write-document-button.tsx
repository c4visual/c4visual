/**
 * The ways to the writing page (#568): „Dokument schreiben“ with the process, the step or the system filled in, and
 * „Bearbeiten“ on a document's page. Each shows by itself only where the user may write such a document. The page is a
 * chunk of its own, so this file must not import it.
 */
import type { DocumentTarget, ModelDocument, ProcessKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { PenLineIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { HeaderButtonIcon } from "../element/element-rail";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { useDocumentAccess } from "./document-access";
import { processChoices } from "./link-document";

export function WriteDocumentButton(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
  /** A system, module or interface: only of the catalog, never a `local` one. */
  readonly about?: DocumentTarget["target"] | undefined;
  /** A text link inside a card, instead of a button. */
  readonly inline?: boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { access } = useDocumentAccess(props.currentRef);
  const { model } = props.compiled;
  const element = props.about ?? props.process;
  const found = element === undefined ? undefined : findElement(model, element);
  const offered =
    found === undefined
      ? access("catalog") !== undefined ||
        processChoices(model, (department) => access(department) !== undefined, locale).length > 0
      : found.kind === "process"
        ? access(found.department) !== undefined
        : found.provenance.local !== true && access("catalog") !== undefined;
  if (!offered) return null;
  const link = (
    <Link
      to="/r/$ref/instructions/new"
      params={{ ref: props.currentRef }}
      search={{ process: props.process, step: props.step, about: props.about }}
      className={
        props.inline === true ? cn("font-semibold text-[13px]", props.className) : "no-underline"
      }
    >
      {props.inline !== true && <HeaderButtonIcon icon={PenLineIcon} />}
      {t("documents.write.action")}
    </Link>
  );
  return props.inline === true ? (
    link
  ) : (
    <Button asChild className={props.className}>
      {link}
    </Button>
  );
}

export function EditDocumentButton(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
}) {
  const { t } = useTranslation();
  const { access } = useDocumentAccess(props.currentRef);
  if (access(props.document.department ?? "catalog") === undefined) return null;
  return (
    <Button asChild>
      <Link
        to="/r/$ref/e/documents/$key/edit"
        params={{ ref: props.currentRef, key: props.document.key }}
        className="no-underline"
      >
        <HeaderButtonIcon icon={PenLineIcon} />
        {t("documents.write.edit")}
      </Link>
    </Button>
  );
}
