/**
 * „Wissen“ on the page of a system or module (#666): everything there is about it in one place, in the order in which it can be trusted (ADR-0053 §7). The
 * company's own documents about it, those of the steps that run in it, then what others wrote. Each part stands only where it exists. Above them the search.
 */
import type { KnowledgeSource } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type ModelDocument,
  type Module,
  type System,
  systemOf,
} from "@c4visual/model";
import { documentsAbout } from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { refDisplayKind } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { DocumentLinks } from "../documents/document-links";
import { SystemStepDocuments, useSystemStepDocuments } from "../documents/system-step-documents";
import type { Compiled } from "../views/compiled";
import { findElement } from "../views/text";
import { knowledgeSourcesQuery, useKnowledgeRights } from "./knowledge-data";
import { KnowledgeSearch } from "./knowledge-search";
import { KNOWLEDGE_ID } from "./knowledge-section-id";
import { KnowledgeSourcesPanel } from "./knowledge-sources-panel";
import { useLifecycleWord } from "./lifecycle";

const NONE: readonly KnowledgeSource[] = [];

export function KnowledgeSection(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly element: System | Module;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const heading = useId();
  const { currentRef, compiled, element } = props;
  const { model } = compiled;
  const about = useDocumentsAbout(compiled, element);
  const steps = useSystemStepDocuments(model, element.key);
  const { maintains } = useKnowledgeRights(currentRef);
  // What others wrote is an area of its own (ADR-0055); the company's own documents always stand here.
  const showsSources = useAreasOnArrival(currentRef).isOn("knowledge");
  const answer = useQuery({
    ...knowledgeSourcesQuery(currentRef, element.key),
    enabled: showsSources,
  });
  const { refetch } = answer;
  const data = showsSources ? answer.data : undefined;
  const isError = showsSources && answer.isError;
  const isPending = showsSources && answer.isPending;
  const lifecycle = useLifecycleWord(model);
  const documents = useMemo(
    () => [
      ...new Set([
        ...about,
        ...steps.flatMap((step) => step.documents.map(({ document }) => document)),
      ]),
    ],
    [about, steps],
  );
  const system = findElement(model, systemOf(model, element.key));
  const isModule = system !== undefined && system.key !== element.key;
  // Whatever says none is left out: a module then goes with its system.
  const lifecycles = (isModule ? [system, element] : [element]).flatMap((one) => {
    const word = lifecycle(one);
    return word === undefined
      ? []
      : [t("knowledge.section.lifecycle", { name: one.name, lifecycle: word })];
  });
  const hasSources = (data?.sources.length ?? 0) > 0;
  // Whoever may name a source gets the place for it, but not in the mode that only looks.
  const offersSources = maintains && audience !== "management" && (data !== undefined || isError);
  const isShown = about.length > 0 || steps.length > 0 || hasSources || offersSources;
  const title = useArrival(isShown);
  const room = useRef<HTMLDivElement>(null);
  if (!isShown) return null;
  const kind = refDisplayKind(currentRef);
  const isOld = kind === "snapshot" || kind === "commit";
  return (
    // While somebody searches it may be higher than the card (`useKeptRoom`); on paper never.
    <div ref={room} data-knowledge-room="" className="min-w-0 print:min-h-0!">
      <section
        id={KNOWLEDGE_ID}
        aria-labelledby={heading}
        data-knowledge-section=""
        className={cn(
          "min-w-0 scroll-mt-4 rounded-xl border border-border bg-surface",
          // The sources are not printed.
          about.length + steps.length === 0 && "print:hidden",
        )}
      >
        <div className="px-[18px] py-3.5">
          <h2
            ref={title}
            id={heading}
            tabIndex={-1}
            className="m-0 font-semibold text-base outline-none"
          >
            {t("knowledge.section.title")}
          </h2>
          {lifecycles.length > 0 && (
            <p className="m-0 mt-0.5 text-[13px] text-text-3">{lifecycles.join(" · ")}</p>
          )}
          {isOld && hasSources && (
            <p className="m-0 mt-0.5 text-[13px] text-text-3 print:hidden">
              {t("knowledge.section.today")}
            </p>
          )}
        </div>
        <KnowledgeSearch
          currentRef={currentRef}
          compiled={compiled}
          element={element}
          documents={documents}
          room={room}
          sources={data?.sources ?? NONE}
          isLoading={isPending}
          showsSources={showsSources}
          onReload={isError && data === undefined ? () => void refetch() : undefined}
        >
          {about.length > 0 && (
            <AboutDocuments
              documents={about}
              title={
                isModule
                  ? t("knowledge.section.documentsOfModule", {
                      name: element.name,
                      system: system.name,
                    })
                  : t("knowledge.section.documents", { name: element.name })
              }
              currentRef={currentRef}
            />
          )}
          {steps.length > 0 && <SystemStepDocuments groups={steps} currentRef={currentRef} />}
          {(hasSources || offersSources) && (
            <KnowledgeSourcesPanel currentRef={currentRef} model={model} element={element.key} />
          )}
        </KnowledgeSearch>
      </section>
    </div>
  );
}

/**
 * A link with `#knowledge` leads here. The router scrolls to a section that is there; one that comes later, with the model or the list of sources, comes into
 * sight by itself, unless the person has gone on by then. The heading gets the focus once for each way here.
 */
function useArrival(isShown: boolean) {
  const title = useRef<HTMLHeadingElement>(null);
  const way = useLocation({
    select: ({ hash, state }) => (hash === KNOWLEDGE_ID ? (state.__TSR_key ?? hash) : undefined),
  });
  const arrived = useRef<string>(undefined);
  const wasThere = useRef(false);
  useEffect(() => {
    const isLate = wasThere.current;
    wasThere.current = true;
    if (way === undefined || !isShown || arrived.current === way) return;
    arrived.current = way;
    const { activeElement } = document;
    const isFree = activeElement === null || activeElement === document.body;
    if (!isFree || (isLate && window.scrollY > 0)) return;
    title.current?.closest("section")?.scrollIntoView({ block: "start" });
    title.current?.focus({ preventScroll: true });
  }, [way, isShown]);
  return title;
}

function AboutDocuments(props: {
  readonly documents: readonly ModelDocument[];
  readonly title: string;
  readonly currentRef: string;
}) {
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      data-system-documents=""
      className="min-w-0 border-border border-t px-[18px] py-3.5"
    >
      <h3 id={heading} className="m-0 mb-2.5 font-semibold text-sm">
        {props.title}
      </h3>
      <DocumentLinks
        documents={props.documents.map((document) => ({ document, steps: [] }))}
        currentRef={props.currentRef}
        kinds
        columns
        approval
      />
    </section>
  );
}

function useDocumentsAbout(
  { model, stepSequences }: Compiled,
  element: System | Module | undefined,
): readonly ModelDocument[] {
  return useMemo(
    () =>
      element === undefined
        ? []
        : documentsOf(model, documentsAbout(model, element, stepSequences)),
    [model, element, stepSequences],
  );
}

const documentsOf = (model: CompanyModel, keys: readonly DocumentKey[]): ModelDocument[] =>
  [...new Set(keys)].flatMap((key) => {
    const document = findElement(model, key);
    return document?.kind === "document" ? [document] : [];
  });

/** How many documents „Wissen“ of `element` has: those about it and those of its steps, each once. */
export function useKnowledgeDocuments(
  compiled: Compiled,
  element: System | Module | undefined,
): number {
  const about = useDocumentsAbout(compiled, element);
  const steps = useSystemStepDocuments(compiled.model, element?.key);
  return new Set([
    ...about.map(({ key }) => key),
    ...steps.flatMap(({ documents }) => documents.map(({ document }) => document.key)),
  ]).size;
}
