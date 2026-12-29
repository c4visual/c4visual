import type { Module, System } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { LINK_LOOK } from "../documents/document-look";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { knowledgeSourcesQuery } from "./knowledge-data";
import { useKnowledgeDocuments } from "./knowledge-section";
import { hasKnowledgeSources, KNOWLEDGE_ID } from "./knowledge-section-id";

/** „Wissen zu ERP“ below the documents of a step (#666): the way to everything there is about the system or module it runs in. Nothing where there is nothing. */
export function StepKnowledge(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  /** The system or module of the step. */
  readonly system: string | undefined;
  /** A hidden tab asks for nothing. */
  readonly visible: boolean;
}) {
  const element =
    props.system === undefined ? undefined : findElement(props.compiled.model, props.system);
  if (element?.kind !== "system" && element?.kind !== "module") return null;
  return <Way {...props} element={element} />;
}

function Way(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
  readonly visible: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, compiled, element } = props;
  const documents = useKnowledgeDocuments(compiled, element);
  const showsSources = useAreas(currentRef).isOn("knowledge") && hasKnowledgeSources(currentRef);
  const { data } = useQuery({
    ...knowledgeSourcesQuery(currentRef, element.key),
    enabled: props.visible && showsSources,
  });
  const sources = showsSources ? (data?.sources.length ?? 0) : 0;
  if (documents + sources === 0) return null;
  const number = new Intl.NumberFormat(locale);
  const counts = [
    ...(documents === 0
      ? []
      : [t("knowledge.step.documents", { count: documents, number: number.format(documents) })]),
    ...(sources === 0
      ? []
      : [t("knowledge.step.sources", { count: sources, number: number.format(sources) })]),
  ];
  return (
    <p className="m-0 border-border border-t px-[18px] py-3 text-[13px]" data-step-knowledge="">
      <Link
        to="/r/$ref/e/$key"
        params={{ ref: currentRef, key: element.key }}
        hash={KNOWLEDGE_ID}
        className={LINK_LOOK}
      >
        {t("knowledge.step.link", { name: element.name })}
      </Link>{" "}
      <span className="text-text-muted">{counts.join(", ")}</span>
    </p>
  );
}
