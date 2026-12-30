import { elementsOfKind } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { useCommandState } from "cmdk";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { VIEWS } from "../../components/shell/navigation";
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandItemHint,
} from "../../components/ui/command";
import { useContentLocale } from "../../i18n/use-locale";
import { chosenValue, usePaletteElementKeys } from "../element/element-command";
import { KnowledgeCommandGroup } from "../knowledge/knowledge-command";
import { useKnowledgeEverywhere } from "../knowledge/search-data";
import { useCompiled } from "../views/compiled";
import { findElement } from "../views/text";
import { ApprovalMark } from "./approval-mark";
import { MarkedText, useDocumentPlace, useDocumentSearch } from "./document-search";
import { StandingMark, useDocumentStates } from "./document-standing";

/** At most this many in the palette; „Anleitungen“ shows more. */
const HITS_SHOWN = 6;
/** Of each layer of „Wissen zu Systemen“ below them. */
const KNOWLEDGE_SHOWN = 4;
const QUESTION_WORDS = 3;

const Icon = (() => {
  const view = VIEWS.find(({ id }) => id === "instructions");
  if (view === undefined) throw new Error("no navigation entry instructions");
  return view.icon;
})();

/**
 * The palette's last group „In Anleitungen“ (#566): documents the server found by a word of their text, with the
 * passage. They arrive after everything found in the browser and stand below it, so they never move an entry
 * or take the highlight, and „Wissen zu Systemen“ (#666) below them; a document „Elemente“ lists by its name is not listed again. Until they are there,
 * a palette without any other match says that it still searches instead of „Keine Treffer“.
 */
export function DocumentCommandGroup(props: {
  readonly currentRef: string;
  readonly run: (action: () => void) => () => void;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const navigate = useNavigate();
  const placeOf = useDocumentPlace();
  const { currentRef } = props;
  const search = useCommandState((state) => state.search);
  const compiled = useCompiled(currentRef).data;
  const listed = usePaletteElementKeys(currentRef, search);
  const any = useMemo(
    () => compiled !== undefined && elementsOfKind(compiled.model, "document").length > 0,
    [compiled],
  );
  // Twice as many, so that enough remain beside those „Elemente“ lists.
  const { pending, found } = useDocumentSearch(currentRef, search, { any, limit: 2 * HITS_SHOWN });
  const hits =
    compiled === undefined
      ? []
      : (found?.hits ?? [])
          .flatMap((hit) => {
            const document = findElement(compiled.model, hit.document);
            return document?.kind === "document" && !listed.has(document.key)
              ? [{ ...hit, document, place: placeOf(compiled, document) }]
              : [];
          })
          .slice(0, HITS_SHOWN);
  const knowledge = useKnowledgeEverywhere(
    currentRef,
    compiled,
    search,
    KNOWLEDGE_SHOWN,
    // Most people type a name here, to go there. A question gets what comes near, too.
    QUESTION_WORDS,
  );
  const { states } = useDocumentStates(
    currentRef,
    hits.some(({ document }) => document.file !== undefined),
  );
  return (
    <>
      <CommandEmpty>
        {t(pending || knowledge.pending ? "documents.search.pending" : "shell.palette.empty")}
      </CommandEmpty>
      {hits.length > 0 && (
        <CommandGroup heading={t("documents.search.palette")}>
          {hits.map(({ document, name, passage, place }, index) => (
            <CommandItem
              key={document.key}
              value={chosenValue(index, document.key)}
              onSelect={props.run(() => {
                void navigate({
                  to: "/r/$ref/e/documents/$key",
                  params: { ref: currentRef, key: document.key },
                  search: { scenario: undefined },
                });
              })}
            >
              <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              <span className="flex min-w-0 flex-col py-1.5">
                <span className="flex min-w-0 items-baseline gap-3">
                  <b className="max-w-[70%] shrink-0 truncate" lang={content}>
                    <MarkedText pieces={name} />
                  </b>
                  <CommandItemHint>{place}</CommandItemHint>
                </span>
                <ApprovalMark currentRef={currentRef} document={document} states={states} />
                <StandingMark document={document} states={states} />
                {passage !== null && (
                  <span className="line-clamp-2 text-[13px] text-text-3" lang={content}>
                    <MarkedText pieces={passage} />
                  </span>
                )}
              </span>
            </CommandItem>
          ))}
          {found !== undefined && found.total > HITS_SHOWN && (
            <CommandItem
              value={chosenValue(hits.length, "documents:all")}
              onSelect={props.run(() => {
                void navigate({
                  to: "/r/$ref/instructions",
                  params: { ref: currentRef },
                  state: { instructionsQuery: search },
                });
              })}
            >
              <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              {t("documents.search.all")}
            </CommandItem>
          )}
        </CommandGroup>
      )}
      {/* Not before the documents: they stand above it, and nothing that is there may move. */}
      {compiled !== undefined && !pending && knowledge.found !== undefined && (
        <KnowledgeCommandGroup
          currentRef={currentRef}
          compiled={compiled}
          found={knowledge.found}
          text={search.trim()}
          run={props.run}
        />
      )}
    </>
  );
}
