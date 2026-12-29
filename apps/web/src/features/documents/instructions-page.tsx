/**
 * „Anleitungen“ (`/r/$ref/instructions`, #560): every document by the process it belongs to, found by name, by department
 * or by role; test cases and the guides to systems are lists of their own beside the work instructions. For
 * somebody who does not know C4visual: a click in the sidebar, a click on the instruction.
 */
import type { DocumentSearchHit, DocumentSearchResponse } from "@c4visual/api-contract";
import {
  type DocumentKey,
  elementsOfKind,
  isElementKey,
  type ModelDocument,
  type OrgKey,
  type RoleKey,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { ProcessFromDocumentsButton } from "../interviews/process-from-documents";
import { KnowledgeEverywhere, WordsOnly } from "../knowledge/hits";
import { hasKnowledgeSources } from "../knowledge/knowledge-section-id";
import { useKnowledgeEverywhere, useWakeKnowledgeSearch } from "../knowledge/search-data";
import { FilterSelect } from "../proposals/proposal-list-page";
import { LostReportsPanel } from "../reader-reports/report-cards";
import { type Compiled, useCompiled } from "../views/compiled";
import { enumLabel, findElement, nameOf, usePlainT } from "../views/text";
import { Chip, PanelMessage, Segmented } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { WordImportButton } from "../word-import/word-import-page";
import { AiDraftLink } from "./ai-draft-links";
import { MarkedText, useDocumentPlace, useDocumentSearch } from "./document-search";
import { StandingMark, useDocumentStates } from "./document-standing";
import {
  documentsInState,
  type GroupedDocument,
  INSTRUCTION_LISTS,
  INSTRUCTION_STATES,
  type InstructionGroup,
  type InstructionList,
  type InstructionState,
  instructionChoices,
  instructionCounts,
  instructionGroups,
  searchedDocuments,
} from "./instructions-data";
import {
  type InstructionsChoice,
  type InstructionsSearch,
  rememberChoice,
  rememberedChoice,
} from "./instructions-search";
import { LinkDocumentButton } from "./link-document-dialog";
import { WriteDocumentButton } from "./write-document-button";

/** At most this many documents found in the texts. */
const HITS_SHOWN = 30;
/** Of each layer of „Wissen zu Systemen“: the way on is the search inside a system. */
const KNOWLEDGE_SHOWN = 8;

const stateLabel = (state: InstructionState, list: InstructionList) =>
  state === "taken-over"
    ? "takenOver"
    : state === "changed" && list === "systems"
      ? "changedSystem"
      : state;

interface PageProps {
  readonly currentRef: string;
  readonly search: InstructionsSearch;
  /** What is typed into the search field: never part of the address (`instructions-search.ts`). */
  readonly query: string;
  readonly onSearch: (search: InstructionsSearch, query: string) => void;
}

export function InstructionsPage(props: PageProps) {
  const { t } = useTranslation();
  const compiled = useCompiled(props.currentRef);
  return (
    <>
      <PageHeader
        eyebrow={t("nav.instructions")}
        title={t("documents.list.title")}
        subtitle={t("documents.list.subtitle")}
        actions={
          compiled.data !== undefined && (
            <>
              <WriteDocumentButton currentRef={props.currentRef} compiled={compiled.data} />
              <LinkDocumentButton currentRef={props.currentRef} compiled={compiled.data} />
              <WordImportButton currentRef={props.currentRef} compiled={compiled.data} />
            </>
          )
        }
      />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={props.currentRef}
      />
      {compiled.data !== undefined && <Instructions {...props} compiled={compiled.data} />}
    </>
  );
}

function Instructions({
  compiled,
  currentRef,
  search,
  query: shownQuery,
  onSearch,
}: PageProps & { readonly compiled: Compiled }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { model } = compiled;
  // An address that names a department or a role wins over what this browser remembers.
  const named = search.department !== undefined || search.role !== undefined;
  const [remembered, setRemembered] = useState((): InstructionsChoice => {
    const { department, role } = rememberedChoice();
    return {
      department:
        department !== undefined && findElement(model, department) ? department : undefined,
      role: role !== undefined && findElement(model, role) ? role : undefined,
    };
  });
  const { department, role } = named ? search : remembered;
  const restored = !named && (department !== undefined || role !== undefined);
  // The address then says what the page shows, so copying it shares the same list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the page opens without a choice
  useEffect(() => {
    if (restored) onSearch({ ...search, department, role }, shownQuery);
  }, [restored]);
  const list = search.list ?? "instructions";
  const [query, setQuery] = useState(shownQuery);
  // The field is ahead of the history while somebody types; a value it did not write comes from a link or the back
  // button, and the field follows it.
  const written = useRef<string[]>([]);
  useEffect(() => {
    const index = written.current.indexOf(shownQuery);
    if (index === -1) setQuery(shownQuery);
    written.current = written.current.slice(index + 1);
  }, [shownQuery]);
  const searchId = useId();
  const wake = useWakeKnowledgeSearch();
  const showsKnowledge = useAreas(currentRef).isOn("knowledge") && hasKnowledgeSources(currentRef);

  const counts = useMemo(() => instructionCounts(model), [model]);
  const choices = useMemo(
    () => instructionChoices(compiled, { list, department }),
    [compiled, list, department],
  );
  const texts = useMemo(
    () => elementsOfKind(model, "document").some(({ file }) => file !== undefined),
    [model],
  );
  const {
    states,
    pending: statesPending,
    failed: statesFailed,
  } = useDocumentStates(currentRef, texts);
  const { state } = search;
  const among = useMemo(() => documentsInState(states?.values(), state), [states, state]);
  const groups = useMemo(
    () => instructionGroups(compiled, { list, department, role, query, among }, locale),
    [compiled, list, department, role, query, among, locale],
  );
  const choose = (choice: InstructionsChoice) => {
    rememberChoice(choice);
    setRemembered(choice);
    onSearch({ ...search, department: undefined, role: undefined, ...choice }, query);
  };
  // What is chosen stays an option, also on a list where it has no document.
  const options = <K extends OrgKey | RoleKey>(offered: readonly K[], chosen: K | undefined) => {
    const { compare } = new Intl.Collator(locale);
    const keys = new Set(offered);
    if (chosen !== undefined && findElement(model, chosen)) keys.add(chosen);
    const names = [...keys].map((key) => nameOf(model, key));
    return [...keys]
      .map((value) => {
        const name = nameOf(model, value);
        const element = findElement(model, value);
        // Two departments may each have a role „Leitung“.
        const shared = names.indexOf(name) !== names.lastIndexOf(name);
        return {
          value,
          label:
            shared && element?.kind === "role"
              ? `${name} · ${nameOf(model, element.department)}`
              : name,
        };
      })
      .sort((a, b) => compare(a.label, b.label));
  };
  const shown = new Set<string>(
    groups.flatMap(({ documents }) => documents.map((one) => one.document.key)),
  );
  const documents = useMemo(() => {
    const chosen = searchedDocuments(compiled, { department, role });
    if (among === undefined) return chosen;
    return (chosen ?? elementsOfKind(model, "document").map(({ key }) => key)).filter((key) =>
      among.has(key),
    );
  }, [compiled, model, department, role, among]);
  const found = useDocumentSearch(currentRef, query, {
    // Until the states are there nobody knows which texts to look in.
    any:
      counts.instructions + counts.tests + counts.systems > 0 &&
      (state === undefined || states !== undefined),
    documents,
    // The server leaves these out before it cuts at the limit, so names never crowd out the texts.
    without: shown.size === 0 ? undefined : ([...shown] as DocumentKey[]),
    limit: HITS_SHOWN,
  });
  const everywhere = useKnowledgeEverywhere(currentRef, compiled, query, KNOWLEDGE_SHOWN);
  // After the documents, which stand above it.
  const knowledge = found.pending ? undefined : everywhere.found;
  const hits = (found.found?.hits ?? []).flatMap((hit) => {
    const document = findElement(model, hit.document);
    return document?.kind === "document" && !shown.has(document.key) ? [{ ...hit, document }] : [];
  });
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={searchId} className="sr-only">
          {t("documents.list.search")}
        </label>
        <input
          id={searchId}
          type="search"
          value={query}
          maxLength={200}
          placeholder={t("documents.list.search")}
          onFocus={() => showsKnowledge && wake()}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const next = value.trim() === "" ? "" : value;
            setQuery(value);
            if (next !== shownQuery) written.current.push(next);
            onSearch(search, next);
          }}
          className="min-h-11 w-full max-w-[420px] rounded-lg border border-border-input bg-surface px-3 text-base text-text placeholder:text-text-muted"
        />
        {list !== "systems" && (
          <>
            <FilterSelect<OrgKey>
              label={t("explore.filters.department.label")}
              value={department}
              allLabel={t("explore.filters.department.all")}
              options={options(choices.departments, department)}
              parse={(value) => (isElementKey(value, "org") ? value : undefined)}
              // A role of another department would leave an empty list behind.
              onChange={(next) => choose({ department: next, role: undefined })}
            />
            <FilterSelect<RoleKey>
              label={t("documents.list.role")}
              value={role}
              allLabel={t("documents.list.allRoles")}
              options={options(choices.roles, role)}
              parse={(value) => (isElementKey(value, "role") ? value : undefined)}
              onChange={(next) => choose({ department, role: next })}
            />
          </>
        )}
        {(texts || state !== undefined) && (
          <FilterSelect<InstructionState>
            label={t("documents.standing.filter.label")}
            value={state}
            allLabel={t("documents.standing.filter.all")}
            options={INSTRUCTION_STATES.map((value) => ({
              value,
              label: pt(`documents.standing.filter.${stateLabel(value, list)}`),
            }))}
            parse={(value) => INSTRUCTION_STATES.find((one) => one === value)}
            onChange={(next) => onSearch({ ...search, state: next }, query)}
          />
        )}
        <Segmented<InstructionList>
          label={t("documents.list.show")}
          value={list}
          options={INSTRUCTION_LISTS.map((value) => ({
            value,
            label: `${pt(`documents.list.${value}`)} (${counts[value]})`,
          }))}
          onChange={(next) =>
            onSearch({ ...search, list: next === "instructions" ? undefined : next }, query)
          }
        />
      </div>
      <p role="status" className="m-0 text-[13px] text-text-muted">
        {[
          ...((shown.size === 0 && hits.length > 0) ||
          ((statesPending || statesFailed) && state !== undefined)
            ? []
            : [t("documents.list.count", { count: shown.size })]),
          ...(statesPending && state !== undefined ? [t("documents.standing.filter.pending")] : []),
          ...(statesFailed && state !== undefined ? [t("documents.standing.filter.failed")] : []),
          ...(found.pending ? [t("documents.search.pending")] : []),
          ...(found.failed ? [t("documents.search.failed")] : []),
          ...(hits.length > 0
            ? [
                t(shown.size === 0 ? "documents.search.found" : "documents.search.more", {
                  count: hits.length,
                }),
              ]
            : []),
          ...(knowledge === undefined ? [] : [t("knowledge.search.also")]),
        ].join(" · ")}
      </p>
      {groups.length === 0 &&
      (hits.length > 0 ||
        found.pending ||
        ((statesPending || statesFailed) && state !== undefined)) ? null : groups.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface">
          <PanelMessage>
            {t(counts[list] === 0 ? "documents.list.none" : "documents.list.noMatch")}
          </PanelMessage>
        </div>
      ) : (
        <div className="columns-[340px] gap-4">
          {groups.map((group) => (
            <GroupCard
              key={group.key ?? ""}
              group={group}
              list={list}
              compiled={compiled}
              currentRef={currentRef}
              department={department}
            />
          ))}
        </div>
      )}
      {found.found !== undefined && hits.length > 0 && (
        <DocumentHits
          hits={hits}
          answer={found.found}
          alone={shown.size === 0}
          compiled={compiled}
          currentRef={currentRef}
        />
      )}
      {everywhere.wordsOnly !== undefined && (
        <WordsOnly
          state={found.pending ? { ...everywhere.wordsOnly, why: undefined } : everywhere.wordsOnly}
        />
      )}
      {knowledge !== undefined && (
        <KnowledgeEverywhere
          currentRef={currentRef}
          compiled={compiled}
          found={knowledge}
          text={query.trim()}
        />
      )}
      <LostReportsPanel currentRef={currentRef} />
    </>
  );
}

/** The documents found by a word of their text, below those found by a name on the list shown. */
function DocumentHits(props: {
  readonly hits: readonly (Omit<DocumentSearchHit, "document"> & {
    readonly document: ModelDocument;
  })[];
  readonly answer: DocumentSearchResponse;
  /** Nothing was found by a name on the list. */
  readonly alone: boolean;
  readonly compiled: Compiled;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const placeOf = useDocumentPlace();
  const { answer } = props;
  const heading = useId();
  const { states } = useDocumentStates(
    props.currentRef,
    props.hits.some(({ document }) => document.file !== undefined),
  );
  return (
    <section
      aria-labelledby={heading}
      className="rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <h2 id={heading} className="m-0 font-semibold text-base">
        {t(props.alone ? "documents.search.titleAlone" : "documents.search.title")}
      </h2>
      <p className="m-0 text-[13px] text-text-muted">
        {t(answer.everyWord ? "documents.search.help" : "documents.search.someWords")}
      </p>
      <ul className="m-0 mt-3 flex list-none flex-col gap-4 p-0">
        {props.hits.map(({ document, name, passage }) => (
          <li key={document.key} data-document={document.key} className="min-w-0 text-sm">
            <Link
              to="/r/$ref/e/documents/$key"
              params={{ ref: props.currentRef, key: document.key }}
              search={{ scenario: undefined }}
              className="break-words font-semibold"
              lang={content}
            >
              <MarkedText pieces={name} />
            </Link>
            {document.url !== undefined && (
              <Chip className="ml-2">{t("documents.page.external")}</Chip>
            )}
            <span className="block break-words text-[13px] text-text-muted">
              {placeOf(props.compiled, document)}
            </span>
            <StandingMark document={document} states={states} />
            {passage !== null && (
              <p className="m-0 mt-1 max-w-[80ch] break-words text-text-2" lang={content}>
                <MarkedText pieces={passage} />
              </p>
            )}
          </li>
        ))}
      </ul>
      {answer.total > answer.hits.length && (
        <p className="m-0 mt-3 text-[13px] text-text-muted">
          {t("documents.search.best", { count: props.hits.length, total: answer.total })}
        </p>
      )}
    </section>
  );
}

function GroupCard(props: {
  readonly group: InstructionGroup;
  readonly list: InstructionList;
  readonly compiled: Compiled;
  readonly currentRef: string;
  /** The department the page is filtered by. */
  readonly department: OrgKey | undefined;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { group, list, currentRef } = props;
  const none = t(list === "systems" ? "documents.page.allSystems" : "documents.list.noProcess");
  return (
    <section
      aria-label={group.name ?? none}
      className="mb-4 flex break-inside-avoid flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <div className="min-w-0">
        <h2 className="m-0 break-words font-semibold text-base">
          {group.key === undefined ? none : <span lang={content}>{group.name}</span>}
          {group.archived && <Chip className="ml-2">{t("documents.list.archived")}</Chip>}
        </h2>
        {group.department !== undefined && (
          <p className="m-0 text-[13px] text-text-muted">
            {nameOf(props.compiled.model, group.department)}
          </p>
        )}
      </div>
      <DocumentLinks documents={group.documents} currentRef={currentRef} />
      {group.key === undefined && list !== "systems" && (
        <ProcessFromDocumentsButton
          currentRef={currentRef}
          compiled={props.compiled}
          department={props.department}
        />
      )}
      {group.key !== undefined && isElementKey(group.key, "process") && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 empty:hidden">
          <WriteDocumentButton
            currentRef={currentRef}
            compiled={props.compiled}
            process={group.key}
            inline
          />
          <AiDraftLink
            currentRef={currentRef}
            compiled={props.compiled}
            process={group.key}
            inline
          />
          <LinkDocumentButton
            currentRef={currentRef}
            compiled={props.compiled}
            process={group.key}
            inline
          />
        </div>
      )}
    </section>
  );
}

/** Documents as links to their pages, each with the steps it is about. */
export function DocumentLinks(props: {
  readonly documents: readonly GroupedDocument[];
  readonly currentRef: string;
  /** Names the kind too, where instructions and test cases stand together. */
  readonly kinds?: boolean;
  /** Side by side where there is room, read down each column. */
  readonly columns?: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { states } = useDocumentStates(
    props.currentRef,
    props.documents.some(({ document }) => document.file !== undefined),
  );
  return (
    <ul
      className={cn(
        "m-0 list-none p-0",
        props.columns === true ? "columns-[320px] gap-6" : "flex flex-col gap-2.5",
      )}
    >
      {props.documents.map(({ document, steps }) => {
        const facts = [
          ...(props.kinds === true && document.documentKind !== undefined
            ? [enumLabel(pt, "documentKind", document.documentKind)]
            : []),
          ...(steps.length === 0
            ? []
            : [t("documents.list.steps", { count: steps.length, names: steps.join(", ") })]),
        ];
        return (
          <li
            key={document.key}
            data-document={document.key}
            className={cn(
              "min-w-0 text-sm",
              props.columns === true && "break-inside-avoid not-first:mt-2.5",
            )}
          >
            <Link
              to="/r/$ref/e/documents/$key"
              params={{ ref: props.currentRef, key: document.key }}
              search={{ scenario: undefined }}
              className="break-words font-semibold"
              lang={content}
            >
              {document.name}
            </Link>
            {document.url !== undefined && (
              <Chip className="ml-2">{t("documents.page.external")}</Chip>
            )}
            {facts.length > 0 && (
              <span className="block break-words text-[13px] text-text-muted">
                {facts.join(" · ")}
              </span>
            )}
            <StandingMark document={document} states={states} />
          </li>
        );
      })}
    </ul>
  );
}
