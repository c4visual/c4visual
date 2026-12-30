/**
 * „Anleitungen“ beside a process's diagram (#561), in the page's rail and in the presentation bar: the documents of the
 * process and of its steps in order, or only those of the step chosen on the page. The text is read in place, with who
 * stands behind it; „Öffnen“ leads to the document's page. Opening a step's document from the whole list chooses that
 * step, so a comment written next is noted on what was just read.
 */
import type { ModelDocument } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, ExternalLinkIcon, FileTextIcon } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { externalHttpHref } from "../element/external-url";
import { OpenReportsLine } from "../reader-reports/open-reports";
import { useCompiled } from "../views/compiled";
import { enumLabel, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { AiReviseLink } from "./ai-draft-links";
import { ApprovalNote, useApprovalLine } from "./document-approval";
import { DocumentMarkdown } from "./document-markdown";
import { StandingMark, StandingNote, useDocumentStates } from "./document-standing";
import type { DocumentGroup, ListedDocument, ProcessDocuments } from "./process-documents";
import { documentTextQuery } from "./queries";

interface StepName {
  readonly id: string;
  readonly name: string;
}

/** The step chosen on the page, and how the instructions choose one. */
export interface InstructionStep {
  readonly chosen: StepName | undefined;
  /** Another number for each choice, also of the same step again: the instructions follow it. */
  readonly choice: number;
  /** Chooses a step as a click on the diagram does; `then` runs once it is chosen, not when the user stays. */
  readonly choose: (step: string, then: () => void) => void;
}

interface Props {
  readonly currentRef: string;
  readonly documents: ProcessDocuments;
  readonly step: InstructionStep;
}

/** What the user turned to since the last choice of a step. */
interface Reading {
  /** The whole list although a step is chosen. */
  readonly all: boolean;
  /** The documents opened (`true`) or closed (`false`) by hand, by {@link placeOf}. */
  readonly toggled: Readonly<Record<string, boolean>>;
}

const UNTOUCHED: Reading = { all: false, toggled: {} };

/** One document may stand at several steps: each place opens on its own. */
function placeOf(group: DocumentGroup, { document }: ListedDocument): string {
  return JSON.stringify([group.step?.id ?? null, document.key]);
}

/**
 * The list and the texts; it scrolls in itself where its frame has a height. `visible`: a hidden tab loads no text, and
 * goes to its start only once it is seen.
 */
export function ProcessInstructions(
  props: Props & {
    readonly visible?: boolean;
    readonly className?: string;
    /** What else there is for the step the page marks, chosen or not: „Wissen zu ERP“. */
    readonly ofMarked?: { readonly step: StepName; readonly content: ReactNode } | undefined;
    /** Nobody knows yet whether there is: then nothing says that the process has no documents. */
    readonly isAsking?: boolean;
    /** What may be done here, under the list (the rail's „Vorhandenes Dokument verknüpfen“). */
    readonly action?: ReactNode;
  },
) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { documents, step, visible = true } = props;
  const [reading, setReading] = useState(UNTOUCHED);
  // A choice of a step starts over, with the document that made it.
  const [followed, setFollowed] = useState(step.choice);
  const [opening, setOpening] = useState<string>();
  if (followed !== step.choice) {
    setFollowed(step.choice);
    setReading(opening === undefined ? UNTOUCHED : { all: false, toggled: { [opening]: true } });
    setOpening(undefined);
  }
  // Without any document there is nothing to narrow down.
  const chosen = reading.all || documents.count === 0 ? undefined : step.chosen;
  const groups =
    chosen === undefined
      ? documents.groups
      : documents.groups.filter((group) => group.step?.id === chosen.id);
  const { ofMarked } = props;
  // Below the documents of its step, whose name stands there already; else on its own, and first.
  const standsAlone =
    ofMarked !== undefined &&
    ofMarked.step.id !== chosen?.id &&
    !groups.some((group) => group.step?.id === ofMarked.step.id);
  const single = chosen !== undefined && groups[0]?.documents.length === 1;

  const root = useRef<HTMLDivElement>(null);
  const start = `${step.choice} ${reading.all}`;
  const shownStart = useRef(start);
  useLayoutEffect(() => {
    if (!visible || shownStart.current === start) return;
    shownStart.current = start;
    if (root.current !== null) root.current.scrollTop = 0;
  }, [visible, start]);

  const toggle = (group: DocumentGroup, place: string, open: boolean) => {
    if (open && chosen === undefined && group.step?.shown === true) {
      step.choose(group.step.id, () => setOpening(place));
      return;
    }
    setReading((now) => ({ ...now, toggled: { ...now.toggled, [place]: open } }));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: it scrolls, and by keyboard only when it can have the focus
    <div
      ref={root}
      role="group"
      aria-label={t("documents.process.title")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      data-process-instructions={chosen?.id ?? ""}
      className={cn("overflow-y-auto", props.className)}
    >
      {chosen !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-border border-b px-[18px] py-2.5">
          <h3 className="min-w-0 break-words font-semibold text-sm">
            {t("documents.process.step", { step: chosen.name })}
          </h3>
          <Button
            type="button"
            className="min-h-9"
            onClick={() => {
              setReading({ all: true, toggled: {} });
              // The button goes away with this click.
              root.current?.focus({ preventScroll: true });
            }}
          >
            {t("documents.process.all", { count: documents.count })}
          </Button>
        </div>
      )}
      {chosen === undefined && documents.missing && (
        <p className="m-0 border-border border-b px-[18px] py-3 text-sm" data-no-instruction="">
          {t("documents.process.missing")}
        </p>
      )}
      {documents.count === 0 &&
        !documents.missing &&
        ofMarked === undefined &&
        props.isAsking !== true && <PanelMessage>{t("documents.process.none")}</PanelMessage>}
      {standsAlone && (
        <section data-marked-step={ofMarked.step.id} className="border-border border-b">
          <StepHeading>{t("documents.process.step", { step: ofMarked.step.name })}</StepHeading>
          {ofMarked.content}
        </section>
      )}
      {groups.map((group) => (
        <section key={group.step?.id ?? ""} data-document-group={group.step?.id ?? ""}>
          {chosen === undefined && (
            <StepHeading>
              {group.step === undefined
                ? t("documents.process.whole")
                : group.step.gone
                  ? t("documents.process.gone")
                  : t("documents.process.step", { step: group.step.name })}
              {group.step?.gone === true && audience === "expert" && (
                <span className="ml-2 font-mono text-xs">{group.step.id}</span>
              )}
            </StepHeading>
          )}
          {group.documents.map((entry) => {
            const place = placeOf(group, entry);
            return (
              <DocumentCard
                key={entry.document.key}
                currentRef={props.currentRef}
                entry={entry}
                open={reading.toggled[place] ?? single}
                load={visible}
                onToggle={(open) => toggle(group, place, open)}
              />
            );
          })}
          {group.step !== undefined && group.step.id === ofMarked?.step.id && ofMarked.content}
        </section>
      ))}
      {/* A chosen step without a document: its name stands above. */}
      {chosen !== undefined && chosen.id === ofMarked?.step.id && groups.length === 0 && (
        <>{ofMarked.content}</>
      )}
      {props.action}
    </div>
  );
}

function StepHeading({ children }: { readonly children: ReactNode }) {
  return (
    <h3 className="break-words px-[18px] pt-3.5 pb-1 text-[13px] text-text-muted">{children}</h3>
  );
}

function DocumentCard(props: {
  readonly currentRef: string;
  readonly entry: ListedDocument;
  readonly open: boolean;
  readonly load: boolean;
  readonly onToggle: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const id = useId();
  const { currentRef, open } = props;
  const { document, from } = props.entry;
  const { states } = useDocumentStates(currentRef, props.load && document.file !== undefined);
  const about = [
    ...(document.documentKind === undefined
      ? []
      : [enumLabel(pt, "documentKind", document.documentKind)]),
    ...(from === undefined ? [] : [t("documents.process.from", { process: from.name })]),
  ].join(" · ");
  return (
    <article
      aria-labelledby={`${id}-name`}
      data-listed-document={document.key}
      className="border-border border-b px-[18px] py-2.5 last:border-b-0"
    >
      <div className="flex items-start gap-2">
        <h4 className="m-0 min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? `${id}-text` : undefined}
            onClick={() => props.onToggle(!open)}
            className="flex min-h-9 w-full cursor-pointer items-start gap-1.5 border-0 bg-transparent py-1 pl-0 text-left text-text hover:text-accent"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={cn("mt-0.5 size-4 shrink-0 text-text-muted", open && "rotate-90")}
            />
            <span className="min-w-0">
              <span
                id={`${id}-name`}
                lang={content}
                className="block break-words font-semibold text-sm"
              >
                {document.name}
              </span>
              {about !== "" && (
                <span className="block break-words font-normal text-[13px] text-text-muted">
                  {about}
                </span>
              )}
              {/* The open text says it in full. */}
              {!open && (
                <StandingMark document={document} states={states} className="font-normal" />
              )}
            </span>
          </button>
        </h4>
        {document.url !== undefined && <Chip className="mt-1">{t("documents.page.external")}</Chip>}
        <Link
          to="/r/$ref/e/documents/$key"
          params={{ ref: currentRef, key: document.key }}
          title={document.name}
          className="inline-flex min-h-9 shrink-0 items-center text-[13px]"
        >
          {t("documents.process.open")}
          <span className="sr-only">: {document.name}</span>
        </Link>
      </div>
      {open && (
        <div id={`${id}-text`} className="pt-1.5 pb-2">
          <OpenReportsLine
            currentRef={currentRef}
            matches={({ element }) => element === document.key}
            className="mb-3"
          />
          <DocumentText currentRef={currentRef} document={document} load={props.load} />
          <p className="m-0 mt-2 empty:hidden">
            <AiReviseLink currentRef={currentRef} document={document} inline />
          </p>
        </div>
      )}
    </article>
  );
}

const NO_SCALES = { propertyScales: {} };

/** The text with its approval, or where it is kept instead. */
function DocumentText(props: {
  readonly currentRef: string;
  readonly document: ModelDocument;
  readonly load: boolean;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { currentRef, document } = props;
  const hasText = document.file !== undefined;
  const answer = useQuery({
    ...documentTextQuery(currentRef, document.key),
    enabled: hasText && props.load,
  });
  const compiled = useCompiled(currentRef);
  const line = useApprovalLine(currentRef, answer.data);
  const text = answer.data?.text ?? null;
  const url = document.url === undefined ? undefined : externalHttpHref(document.url);
  return (
    <>
      {hasText && answer.isPending && (
        <p role="status" className="text-sm text-text-muted">
          {t("documents.text.loading")}
        </p>
      )}
      {hasText && answer.data === undefined && (
        <StateMessage loading={false} error={answer.error} step="model" currentRef={currentRef} />
      )}
      {answer.data !== undefined && text !== null && line !== null && (
        <>
          <ApprovalNote
            line={line}
            approval={answer.data.approval}
            catalog={document.department === undefined}
            className="mb-3 pb-3"
          >
            <StandingNote
              currentRef={currentRef}
              document={document}
              model={compiled.data?.model ?? NO_SCALES}
              answer={answer.data}
            />
          </ApprovalNote>
          <div lang={content}>
            <DocumentMarkdown text={text} pictures={answer.data.pictures} headingLevel={5} dense />
          </div>
        </>
      )}
      {(hasText ? answer.data !== undefined && text === null : document.url === undefined) && (
        <p className="text-sm text-text-muted">{t("documents.page.noText")}</p>
      )}
      {document.url !== undefined && (
        <p className="text-sm">
          {t("documents.page.elsewhere")}{" "}
          {url === undefined ? (
            <span className="break-all text-text-muted">{document.url}</span>
          ) : (
            <a href={url} target="_blank" rel="noopener noreferrer" className="break-words">
              {t("documents.page.openExternal")}
              <ExternalLinkIcon aria-hidden="true" className="ml-1 inline size-3.5" />
              <span className="sr-only"> {t("documents.text.newTab")}</span>
            </a>
          )}
        </p>
      )}
    </>
  );
}

/** „Anleitung“ in the presentation bar: the chosen step's instruction beside the diagram, the list without one. */
export function PresentationInstruction(props: Props) {
  const { t } = useTranslation();
  if (props.documents.count === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" className="min-h-9" data-present-instruction="">
          <FileTextIcon aria-hidden="true" className="size-4" />
          {t("documents.process.present")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t("documents.process.title")}
        collisionPadding={12}
        className="flex w-[560px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden"
      >
        <ProcessInstructions {...props} className="min-h-0 flex-1" />
      </PopoverContent>
    </Popover>
  );
}

/** The mark of a step with documents in the step list, as the diagram's chip: an icon and its meaning. */
export function StepDocumentsMark(props: { readonly count: number }) {
  const { t } = useTranslation();
  if (props.count === 0) return null;
  return (
    <span
      className="inline-flex items-center rounded border border-border-control px-1.5 py-0.5 text-text-2"
      data-step-documents={props.count}
    >
      <FileTextIcon aria-hidden="true" className="size-3" />
      <span className="sr-only">{t("bpmn.documents", { count: props.count })}</span>
    </span>
  );
}
