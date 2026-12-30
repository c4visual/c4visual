import type { ElementKey, Module, System } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { LINK_LOOK } from "../documents/document-look";
import { ProcessInstructions } from "../documents/process-instructions";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { knowledgeSourcesQuery } from "./knowledge-data";
import { useKnowledgeDocuments } from "./knowledge-section";
import { hasKnowledgeSources, KNOWLEDGE_ID } from "./knowledge-section-id";

/**
 * „Anleitungen“ of a process with „Wissen zu ERP“ (#666): the way to everything there is about the system or module of the step the page marks, from the
 * start on and not only after a click (#806). It stands with the documents of that step, or first, below its name. Nothing where there is nothing.
 */
export function InstructionsWithKnowledge({
  compiled,
  marked,
  system,
  ...props
}: Omit<ComponentProps<typeof ProcessInstructions>, "ofMarked" | "isAsking"> & {
  readonly compiled: Compiled;
  /** The step the page marks, chosen or not. */
  readonly marked: { readonly id: string; readonly name: string } | undefined;
  /** Its system or module. */
  readonly system: string | undefined;
  /** A hidden tab asks for nothing. */
  readonly visible: boolean;
}) {
  const { currentRef, visible } = props;
  const found = system === undefined ? undefined : findElement(compiled.model, system);
  const element = found?.kind === "system" || found?.kind === "module" ? found : undefined;
  const documents = useKnowledgeDocuments(compiled, element);
  const showsSources = useAreas(currentRef).isOn("knowledge") && hasKnowledgeSources(currentRef);
  const { data, isPending } = useQuery({
    ...knowledgeSourcesQuery(currentRef, element?.key ?? NO_ELEMENT),
    enabled: element !== undefined && visible && showsSources,
  });
  const asks = element !== undefined && showsSources;
  const sources = asks ? (data?.sources.length ?? 0) : 0;
  return (
    <ProcessInstructions
      {...props}
      isAsking={asks && isPending}
      ofMarked={
        marked !== undefined && element !== undefined && documents + sources > 0
          ? {
              step: marked,
              content: (
                <Way
                  currentRef={currentRef}
                  element={element}
                  documents={documents}
                  sources={sources}
                />
              ),
            }
          : undefined
      }
    />
  );
}

/** Never asked for. */
const NO_ELEMENT: ElementKey = "element:";

function Way(props: {
  readonly currentRef: string;
  readonly element: System | Module;
  readonly documents: number;
  readonly sources: number;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, element, documents, sources } = props;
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
    <p className="m-0 px-[18px] py-2.5 text-[13px]" data-step-knowledge="">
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
