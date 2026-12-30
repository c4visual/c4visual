import type { ElementKey } from "@c4visual/model";
import { useNavigate } from "@tanstack/react-router";
import { BookOpenIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CommandGroup, CommandItem, CommandItemHint } from "../../components/ui/command";
import { MarkedText } from "../documents/document-search";
import { chosenValue } from "../element/element-command";
import type { Compiled } from "../views/compiled";
import { tableName } from "./dictionary-data";
import { KNOWLEDGE_ID } from "./knowledge-section-id";
import { OF_DICTIONARY, type Origin, originOfHit, originText } from "./origin";
import { placeText } from "./original";
import { elementName, type KnowledgeFound } from "./search-data";

/** At most this many systems: the way to „Wissen“ of one, with the same words in its field. */
const SYSTEMS = 3;
/** One name brings many tables, and the pages stand below them. */
const TABLES = 2;

/** „Wissen zu Systemen“ in the palette (#666), below the documents: the systems first, then tables in Expert mode, then pages from outside. */
export function KnowledgeCommandGroup(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly found: KnowledgeFound;
  readonly text: string;
  readonly run: (action: () => void) => () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { currentRef, compiled, found, run } = props;
  const systems = found.systems.slice(0, SYSTEMS);
  const tables = found.tables.hits.slice(0, TABLES);
  const icon = <BookOpenIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />;
  const hint = (of: Origin, element: ElementKey, place: string) =>
    [originText(t, of), elementName(compiled, element), place].join(" · ");
  return (
    <CommandGroup heading={t("knowledge.search.everywhere")}>
      {systems.map(({ element }, index) => (
        <CommandItem
          key={element}
          value={chosenValue(index, `knowledge ${element}`)}
          onSelect={run(() => {
            void navigate({
              to: "/r/$ref/e/$key",
              params: { ref: currentRef, key: element },
              hash: KNOWLEDGE_ID,
              state: { knowledgeQuery: props.text },
            });
          })}
        >
          {icon}
          <b>{t("knowledge.search.wayTo", { name: elementName(compiled, element) })}</b>
        </CommandItem>
      ))}
      {tables.map((hit, index) => (
        <CommandItem
          key={`${hit.source} ${hit.table.key}`}
          value={chosenValue(systems.length + index, `${hit.source} ${hit.table.key}`)}
          onSelect={run(() => {
            void navigate({
              to: "/r/$ref/e/knowledge/$source/tables/$table",
              params: { ref: currentRef, source: hit.source, table: hit.table.key },
            });
          })}
        >
          {icon}
          <b className="max-w-[60%] shrink-0 truncate font-mono">{tableName(hit.table)}</b>
          <CommandItemHint>{hint(OF_DICTIONARY, hit.element, hit.sourceName)}</CommandItemHint>
        </CommandItem>
      ))}
      {found.pages.hits.map((hit, index) => (
        <CommandItem
          key={`${hit.source} ${hit.key}`}
          value={chosenValue(systems.length + tables.length + index, `${hit.source} ${hit.key}`)}
          onSelect={run(() => {
            void navigate({
              to: "/r/$ref/e/knowledge/$source/$page",
              params: { ref: currentRef, source: hit.source, page: hit.key },
              search: hit.heading > 0 ? { at: hit.heading } : {},
            });
          })}
        >
          {icon}
          <span className="flex min-w-0 flex-col py-1.5">
            <b className="truncate">{hit.title}</b>
            <span className="truncate text-[13px] text-text-3">
              {/* First, since the line is cut at its end. */}
              {hit.weak && `${t("knowledge.search.loose")} · `}
              {hint(originOfHit(hit), hit.element, placeText(t, hit))}
            </span>
            {hit.passage.length > 0 && (
              <span className="line-clamp-2 text-[13px] text-text-3">
                <MarkedText pieces={hit.passage} />
              </span>
            )}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
