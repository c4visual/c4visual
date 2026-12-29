/**
 * Process journey (docs/product/views.md §2; Journey design): the BPMN pane with system and data
 * badges and findings per task, the selected step's details with its findings (Medienbruch), and
 * the journey pane (systems and interfaces in step order). Selecting a task selects its system in
 * the journey pane, and selecting a system or interface there highlights its tasks. For those who
 * may edit the process, the step details carry "Verknüpfung bearbeiten" (ProcessEntry design): a
 * BPMN task deep-links to the process editor, a step of a process without BPMN turns the details
 * into the step-link form (`StepLinkEdit`); another step over its input asks
 * "Änderungen verwerfen?" (`one-form.tsx`). On a compared ref (a scenario, or with
 * `compare`), "Änderungen zeigen" draws the change overlay on the journey pane and the
 * ProcessReview change marks on the Flow pane (`flow-changes.ts`). Opened
 * from a cell of "Prozesse × Systeme" (`?system=`), the steps on that system are
 * highlighted and the first of them is shown, until a step or an item is chosen. The chosen step
 * is in the address (`?step=`, `useSelectionParam`). A step described in a process of its own
 * carries that process in the diagram, the list and the details (`linked-process.tsx`), and
 * „Genutzt von“ lists the steps this process describes (`UsedBySection`, #489). The header's
 * status chip sets the review status directly (#402, `ReviewStatusChip`); „Statusverlauf“ below
 * lists its changes (`ReviewHistorySection`). The rail beside the Flow pane holds the comments and
 * the instructions of the chosen step (`process-rail.tsx`, #561).
 */

import {
  BpmnView,
  type BpmnViewChanges,
  type BpmnViewHandle,
  PRESENT_FIT_MAX_ZOOM,
} from "@c4visual/diagram-ui";
import { type Diagnostic, isArchivedProcess, type Process, type ProcessKey } from "@c4visual/model";
import {
  drawnItem,
  type ProcessJourneyRequest,
  type ViewGraph,
  type ViewJourney,
  type ViewJourneyStep,
} from "@c4visual/views";
import { Link, useNavigate } from "@tanstack/react-router";
import { EyeIcon, EyeOffIcon, MessageSquareIcon } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { useBpmnPane } from "../../lib/bpmn-pane";
import { refDisplayName } from "../../lib/refs";
import { useSelectionParam } from "../../lib/use-selection-param";
import { cn } from "../../lib/utils";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { AiDraftLink } from "../documents/ai-draft-links";
import { LinkDocumentButton } from "../documents/link-document-dialog";
import { type ProcessDocuments, processDocuments } from "../documents/process-documents";
import {
  type InstructionStep,
  PresentationInstruction,
  ProcessInstructions,
  StepDocumentsMark,
} from "../documents/process-instructions";
import { WriteDocumentButton } from "../documents/write-document-button";
import { OneFormProvider, useOneFormHost } from "../edit/one-form";
import { SectionSentLine } from "../edit/section-edit";
import type { EditSubmitted } from "../edit/submit";
import { type JourneyDrawing, JourneyExportMenu } from "../export/journey-export-menu";
import { StepKnowledge } from "../knowledge/step-knowledge";
import { isGhost } from "../landscape/drill-down";
import { openCommentsOn } from "../process-comments/comments-data";
import { ProcessCommentsPanel } from "../process-comments/comments-panel";
import {
  PresentationComment,
  StepComments,
  useJourneyComments,
  withComments,
} from "../process-comments/journey-comments";
// Only the diagram entry and the proposal author (the access rule lives in journey-access.ts): the
// journey never imports the process editor's modeler (a source test).
import { diagramEntry } from "../process-edit/new-diagram";
import { useProposalAuthor } from "../process-edit/proposal-author";
import type { ProcessChanges } from "../proposals/process-changes";
import {
  ProcessChangeCounts,
  ProcessChangeLines,
  useProcessChanges,
} from "../proposals/process-changes-panel";
import { useMayReport } from "../reader-reports/reports-data";
import { StepReports } from "../reader-reports/step-reports";
import {
  ChangeOverlayProblem,
  ShowChangesButton,
  useChangeOverlay,
  useRefCompare,
} from "../scenarios/change-overlay";
import { TestCasesLink } from "../test-cases/test-cases-link";
import { type Compiled, useCompiled, useWorkspaceFile } from "../views/compiled";
import { PresentationFrame, PresentButton, usePresenting } from "../views/presentation";
import { dslPath, enumLabel, findElement, nameOf, type Translate, usePlainT } from "../views/text";
import { Chip, FINDING_CARD, Label, Panel, PanelMessage, SEVERITY_TEXT } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import {
  DiagramPanel,
  PRESENTATION_BAR_HEIGHT,
  PRESENTATION_BAR_TOP,
  PresentationBar,
  StateMessage,
} from "../views/view-frame";
import { type FlowNoteReason, flowComparison } from "./flow-changes";
import { hasValueStreams, mapSearchOf, processHandOffView } from "./hand-offs";
import { HandOffsSection, placeText } from "./hand-offs-section";
import { journeyEditAccess } from "./journey-access";
import {
  bpmnTasks,
  findingChipLabel,
  linkedProcessName,
  processSummary,
  refLabel,
  shownStepFindings,
  stepById,
  stepsOfItem,
  withDocuments,
} from "./journey-data";
import { type JourneySystem, NO_SYSTEM, stepsOnSystem } from "./journey-search";
import { LinkedProcessCard, LinkedProcessChip } from "./linked-process";
import { ProcessEditMenu } from "./process-edit-menu";
import { CoverageChip } from "./process-list-page";
import { ProcessOwner } from "./process-owner";
import { ProcessRail, RailRow } from "./process-rail";
import { ReviewHistorySection } from "./review-history-section";
import { ReviewStatusChip } from "./review-status-chip";
import { StepLinkEdit } from "./step-link-edit";
import { type StepLinkEntry, stepLinkEntry } from "./step-links";
import { UsedBySection } from "./used-by-section";

/**
 * `changes`: "Änderungen zeigen" is on (`?changes=true`). `system`: the system whose steps open
 * highlighted (`?system=`, a cell of "Prozesse × Systeme"). `step`: the id of the step it opens at
 * (`?step=`); one the journey does not have is ignored. `onStepChange`: a step was chosen. `rail`: the rail opens at
 * „Anleitungen“, with the reports in view (`?rail=`).
 */
export function ProcessJourneyPage(props: {
  readonly currentRef: string;
  readonly id: string;
  readonly changes?: boolean;
  readonly system?: JourneySystem;
  readonly step?: string;
  readonly rail?: "instructions";
  readonly onStepChange: (step: string | undefined) => void;
}) {
  const { currentRef } = props;
  const { t } = useTranslation();
  const navigate = useNavigate();
  // „Als Nachfolger eintragen“ stays open while an admin switches them off (ADR-0055).
  const hasStreams = useAreasOnArrival(currentRef).isOn("valueStreams");
  const { audience } = useAudience();
  const technical = audience === "expert";
  const [drawing, setDrawing] = useState<JourneyDrawing | undefined>();
  const key = `process:${props.id}` as ProcessKey;
  const compiled = useCompiled(currentRef);
  const element = compiled.data === undefined ? undefined : findElement(compiled.data.model, key);
  const process = element?.kind === "process" ? element : undefined;

  const request = useMemo(
    (): ProcessJourneyRequest => ({
      type: "processJourney",
      focus: key,
      audience: viewAudience(audience),
      filters: {},
      ref: currentRef,
    }),
    [key, audience, currentRef],
  );
  const overlay = useChangeOverlay(
    currentRef,
    compiled.data,
    useRefCompare(),
    props.changes === true,
  );
  const view = useViewGraph(
    compiled.data,
    process === undefined ? undefined : request,
    overlay.changes === undefined ? {} : { changes: overlay.changes },
  );
  // The previous graph stands in while the next is derived (`keepPreviousData`): kept for a new
  // commit, language or overlay of this ref and process, but another process's or another ref's
  // graph is not this journey, so the page shows "Ansicht wird berechnet …" until its own is there.
  const [answeredRef, setAnsweredRef] = useState(currentRef);
  if (view.data !== undefined && !view.isPlaceholderData && answeredRef !== currentRef) {
    setAnsweredRef(currentRef);
  }
  const graph =
    view.data?.journey?.process === key && (!view.isPlaceholderData || answeredRef === currentRef)
      ? view.data
      : undefined;
  const toggle =
    overlay.comparison === undefined ? undefined : (
      <ShowChangesButton
        pressed={overlay.showChanges}
        onToggle={() =>
          void navigate({
            to: "/r/$ref/process/$id",
            params: { ref: currentRef, id: props.id },
            search: (previous) => ({
              ...previous,
              changes: overlay.showChanges ? undefined : true,
            }),
          })
        }
      />
    );

  return (
    // „Präsentieren“ shows the Flow pane's BPMN diagram alone (`Journey`). Another ref or process
    // ends it: Back to a process without a diagram would show a blank page, and the menu's open
    // dialogs would act on the new process while naming the old one (#427).
    <PresentationFrame key={`${currentRef}\n${key}`}>
      <JourneyHeader
        compiled={compiled.data}
        currentRef={currentRef}
        processKey={key}
        technical={technical}
        toggle={toggle}
        exportMenu={
          <JourneyExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            graph={graph}
            process={process}
            drawing={drawing}
            disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
          />
        }
      />
      <ChangeOverlayProblem overlay={overlay} currentRef={currentRef} />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined && process === undefined && (
        <div className="rounded-xl border border-border bg-surface">
          <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
        </div>
      )}
      {compiled.data !== undefined && process !== undefined && (
        <>
          {showsHandOffs(compiled.data.model, key, hasStreams) && (
            <HandOffsSection compiled={compiled.data} currentRef={currentRef} process={key} />
          )}
          <UsedBySection compiled={compiled.data} currentRef={currentRef} process={key} />
          {/* A graph that stands in for another process or ref counts as still computing. */}
          <StateMessage loading={graph === undefined} error={view.error} step="view" />
          {graph?.journey !== undefined && (
            <Journey
              // Another ref or process starts afresh: its step, form and sent line stay behind.
              key={`${currentRef}\n${key}`}
              compiled={compiled.data}
              graph={graph}
              journey={graph.journey}
              process={process}
              currentRef={currentRef}
              overlay={overlay}
              onDrawing={setDrawing}
              onStepChange={props.onStepChange}
              {...(props.system === undefined ? {} : { system: props.system })}
              {...(props.step === undefined ? {} : { step: props.step })}
              {...(props.rail === undefined ? {} : { rail: props.rail })}
            />
          )}
          {process.description && (
            <section>
              <h2 className="mb-2 font-semibold">{t("explore.processes.description")}</h2>
              <p className="max-w-prose whitespace-pre-line break-words text-sm text-text-2">
                {process.description}
              </p>
            </section>
          )}
          <ReviewHistorySection currentRef={currentRef} process={key} />
        </>
      )}
    </PresentationFrame>
  );
}

/** „Prozesse · <Bereich>“: the page header's eyebrow and the presentation bar's breadcrumb. */
function ProcessTrail(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly process: Process | undefined;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Link
        to="/r/$ref/process"
        params={{ ref: props.currentRef }}
        className="text-text-muted no-underline hover:text-text hover:underline"
      >
        {t("nav.processes")}
      </Link>
      {props.process !== undefined &&
        props.compiled !== undefined &&
        ` · ${nameOf(props.compiled.model, props.process.department)}`}
    </>
  );
}

function JourneyHeader(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly processKey: ProcessKey;
  readonly technical: boolean;
  /** "Änderungen zeigen", on a compared ref. */
  readonly toggle?: ReactNode;
  readonly exportMenu: ReactNode;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const session = useSession();
  const proposal = useProposalAuthor(session.data, props.currentRef);
  const element =
    props.compiled === undefined ? undefined : findElement(props.compiled.model, props.processKey);
  const process = element?.kind === "process" ? element : undefined;
  const { audience } = useAudience();
  // The entries (ProcessEntry design), for those who may edit the process here (on a proposal ref,
  // a keyuser only on their own, never on an interview proposal: `journeyEditAccess`) and not in
  // Management mode: "BPMN bearbeiten" with BPMN, "Diagramm anlegen" without BPMN and
  // steps (the editor starts from the template), and with DSL steps "Diagramm erzeugen" opens an
  // explicit preview in that same editor.
  const entry = process === undefined ? undefined : diagramEntry(process);
  const areas = useAreas(props.currentRef);
  const editable =
    showsEditEntries(audience) &&
    process !== undefined &&
    props.compiled !== undefined &&
    journeyEditAccess({
      session: session.data,
      ref: props.currentRef,
      process,
      model: props.compiled.model,
      proposal,
    }).writable;
  const summary =
    props.compiled !== undefined && process !== undefined
      ? processSummary(props.compiled.model, props.compiled.diagnostics, props.compiled, process)
      : undefined;
  const eyebrow = (
    <ProcessTrail compiled={props.compiled} currentRef={props.currentRef} process={process} />
  );
  return (
    <PageHeader
      eyebrow={eyebrow}
      documentTitle={process?.name ?? t("shell.pages.processJourney")}
      title={
        <>
          {process?.name ?? t("shell.pages.processJourney")}
          {props.technical && (
            <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
              <span className="sr-only">{" · "}</span>
              {props.processKey}
            </span>
          )}
        </>
      }
      subtitle={
        summary === undefined ? undefined : (
          <>
            <span className="mt-1 flex flex-wrap gap-2">
              {summary.process.category !== undefined && (
                <Chip tone="accent">
                  {enumLabel(pt, "processCategory", summary.process.category)}
                </Chip>
              )}
              {props.compiled !== undefined &&
                isArchivedProcess(props.compiled.model, summary.process) && (
                  <Chip>{t("explore.processes.archived.chip")}</Chip>
                )}
              {props.compiled !== undefined && process !== undefined && (
                <ReviewStatusChip
                  model={props.compiled.model}
                  process={process}
                  currentRef={props.currentRef}
                />
              )}
              <Chip>
                {t(
                  summary.process.bpmnFile === undefined
                    ? "explore.journey.noBpmn"
                    : "explore.journey.bpmn",
                )}
              </Chip>
              {props.compiled !== undefined &&
                process !== undefined &&
                areas.isOn("valueStreams") &&
                (processHandOffView(props.compiled.model, process.key)?.places ?? []).map(
                  (place) => (
                    <Link
                      key={place.valueStream}
                      to="/r/$ref/process"
                      params={{ ref: props.currentRef }}
                      search={mapSearchOf(place, process.key)}
                      className="no-underline"
                      data-process-place=""
                    >
                      <Chip>{placeText(place)}</Chip>
                    </Link>
                  ),
                )}
              {summary.coverage !== undefined && <CoverageChip coverage={summary.coverage} />}
              {summary.medienbrueche > 0 && (
                <Chip tone="warning">
                  {t("explore.journey.medienbrueche", { count: summary.medienbrueche })}
                </Chip>
              )}
            </span>
            {props.compiled !== undefined && (
              <ProcessOwner
                // Another process or ref starts afresh.
                key={`${props.currentRef}\n${summary.process.key}`}
                compiled={props.compiled}
                currentRef={props.currentRef}
                process={summary.process}
              />
            )}
          </>
        )
      }
      actions={
        <>
          {props.exportMenu}
          {props.toggle}
          {editable && (
            <Button asChild>
              <Link
                to="/r/$ref/process/$id/edit"
                params={{ ref: props.currentRef, id: dslPath(props.processKey) }}
                className="font-semibold"
              >
                {t(
                  entry === "create"
                    ? "processEdit.entry.create"
                    : entry === "generator"
                      ? "processEdit.entry.generator"
                      : "processEdit.entry.edit",
                )}
              </Link>
            </Button>
          )}
          {props.compiled !== undefined && (
            <ProcessEditMenu
              compiled={props.compiled}
              currentRef={props.currentRef}
              process={props.processKey}
            />
          )}
        </>
      }
    />
  );
}

/**
 * The step to show first: the first with the most severe finding (an error before a warning before
 * an info, so a target hint, C4V-VS-010, never hides a Medienbruch), else the first.
 */
function initialStep(journey: ViewJourney): number | undefined {
  for (const severity of ["error", "warning", "info"] as const) {
    const found = journey.steps.find((step) => step.severity === severity);
    if (found !== undefined) return found.number;
  }
  return journey.steps[0]?.number;
}

/** "Verknüpfung bearbeiten" in the step details for the session at `ref` (`stepLinkEntry`). */
function useStepLinkEntry(ref: string, process: Process): StepLinkEntry | undefined {
  const session = useSession();
  const proposal = useProposalAuthor(session.data, ref);
  const { audience } = useAudience();
  return stepLinkEntry({
    session: session.data,
    ref,
    audience,
    process,
    proposalAuthor: proposal.author,
    interviewProposal: proposal.interview,
  });
}

/** What the Flow pane shows of the comparison: change marks, a neutral note, or neither. */
interface FlowMarks {
  readonly changes?: BpmnViewChanges;
  readonly details?: ProcessChanges;
  readonly note?: FlowNoteReason;
}

const NO_MARKS: FlowMarks = {};

/**
 * The Flow pane's marks while "Änderungen zeigen" is on: the ProcessReview markers of
 * `flowComparison`, against the comparison's immutable head (`CompareResponse.head.commit`, the
 * commit shown) and `from`; while the ref shown moved on, or the drawings load, none. A drawing
 * that could not be read or parsed shows the `unavailable` note, never invented marks.
 */
function useFlowMarks(
  overlay: ReturnType<typeof useChangeOverlay>,
  compiled: Compiled,
  process: Process,
  currentRef: string,
): FlowMarks {
  const answer = overlay.showChanges ? overlay.query.data : undefined;
  const current = answer !== undefined && answer.head.commit === compiled.commit;
  const flow = useMemo(
    () =>
      current && answer !== undefined
        ? flowComparison(answer, process, compiled.model, currentRef)
        : undefined,
    [current, answer, process, compiled.model, currentRef],
  );
  const entry = flow?.kind === "marks" ? flow.entry : undefined;
  const drawn = useProcessChanges(entry, compiled.commit, answer?.from ?? null);
  const against = overlay.comparison === undefined ? "" : refDisplayName(overlay.comparison.base);
  const elements = drawn.changes?.elements;
  const changes = useMemo(
    (): BpmnViewChanges | undefined => (elements === undefined ? undefined : { elements, against }),
    [elements, against],
  );
  if (flow === undefined || flow.kind === "unchanged") return NO_MARKS;
  if (flow.kind === "note") return { note: flow.reason };
  if (drawn.failed) return { note: "unavailable" };
  if (drawn.changes === undefined || changes === undefined) return NO_MARKS;
  return { changes, details: drawn.changes };
}

/** The Flow pane's neutral note: why it shows no change marks. */
function FlowNote(props: { readonly reason: FlowNoteReason }) {
  const { t } = useTranslation();
  return (
    <p
      role="status"
      data-flow-note={props.reason}
      className="m-0 border-border border-b px-[18px] py-2.5 text-[13px] text-text-3 leading-[19px]"
    >
      {t(`explore.journey.flowChanges.${props.reason}`)}
    </p>
  );
}

function Journey(props: {
  readonly compiled: Compiled;
  readonly graph: ViewGraph;
  readonly journey: ViewJourney;
  readonly process: Process;
  readonly currentRef: string;
  /** The comparison of "Änderungen zeigen", for the Flow pane's marks. */
  readonly overlay: ReturnType<typeof useChangeOverlay>;
  /** The steps on this system open highlighted (`?system=`). */
  readonly system?: JourneySystem;
  /** The step it opens at (`?step=`), and what a choice of a step reports. */
  readonly step?: string;
  /** The rail opens at this tab, whatever the browser remembers. */
  readonly rail?: "instructions";
  readonly onStepChange: (step: string | undefined) => void;
  readonly onDrawing: (drawing: JourneyDrawing | undefined) => void;
}) {
  const { compiled, graph, journey, currentRef, onDrawing } = props;
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  // `Journey` is keyed by ref and process: a new commit of the same drawing keeps the last text
  // while it loads, so a presented diagram, its bar and the status chip's line stay (#427).
  const xml = useWorkspaceFile(compiled.commit, journey.bpmnFile, { keepPrevious: true });
  // The Flow pane follows the drawing's lanes (`useBpmnPane`): 400 px at least, as it was.
  const pane = useBpmnPane(xml.data, { min: FLOW_PANE_MIN, chrome: FLOW_PANE_CHROME });
  const { locale } = useLocale();
  const [showSystemNames, setShowSystemNames] = useState(true);
  const systemNames = (
    <SystemNamesToggle
      pressed={showSystemNames}
      onToggle={() => setShowSystemNames((value) => !value)}
    />
  );
  // „Präsentieren“ (`PresentationFrame`): the BPMN diagram alone on the screen, fitted below the
  // floating bar, which drives its zoom through the view's handle.
  const presenting = usePresenting();
  const [barHeight, setBarHeight] = useState(PRESENTATION_BAR_HEIGHT);
  const flowHandle = useRef<BpmnViewHandle | null>(null);
  const [exportHandle, setExportHandle] = useState<BpmnViewHandle | null>(null);
  const publishHandle = useCallback((handle: BpmnViewHandle | null) => {
    flowHandle.current = handle;
    setExportHandle(handle);
  }, []);
  useEffect(() => {
    onDrawing(
      exportHandle === null ? undefined : { compiled, graph, locale, handle: exportHandle },
    );
    return () => onDrawing(undefined);
  }, [compiled, graph, locale, exportHandle, onDrawing]);
  const session = useSession();
  const entry = useStepLinkEntry(currentRef, props.process);
  // Comments on the process and its steps (ADR-0044), on `main` only.
  const comments = useJourneyComments(currentRef, props.process.key);
  // The documents of the process and its steps (ADR-0049), on every ref.
  const documents = useMemo(
    () => processDocuments(compiled, props.process),
    [compiled, props.process],
  );
  const marks = useFlowMarks(props.overlay, compiled, props.process, currentRef);
  const markLabels = useMemo(
    () => diagnosticLabels(compiled.model, audience, props.overlay.query.data),
    [compiled.model, audience, props.overlay.query.data],
  );

  // The chosen step's id, mirrored to the address; an id the journey does not have chooses none.
  const [chosenId, setChosenId] = useState(props.step);
  const chosenStep = chosenId === undefined ? undefined : stepById(journey, chosenId)?.number;
  // A task that is only drawn has no details below, but it may have a document (ADR-0049 §2).
  const drawnTasks = compiled.stepSequences[props.process.key]?.tasks;
  const drawnTask =
    chosenId === undefined ? undefined : drawnStep(journey, documents, drawnTasks, chosenId);
  // Counts the choices, for the instructions: the same step chosen again starts them over.
  const [choice, setChoice] = useState(0);
  // The step whose form is open, and the last submit's status line (step id, what it wrote).
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [sent, setSent] = useState<
    { readonly step: string; readonly submitted: EditSubmitted } | undefined
  >(undefined);
  // Focus goes back to "Verknüpfung bearbeiten" when the form closes.
  const [returnFocus, setReturnFocus] = useState(false);
  // The step-link form with input asks "Änderungen verwerfen?" before another step shows.
  const { oneForm, dialog } = useOneFormHost();
  const [canvasItem, setCanvasItem] = useState<string | null>(null);
  const [hoveredTask, setHoveredTask] = useState<string | null>(null);
  // The steps a matrix cell stands for, until a step or an item of the pane is chosen.
  const systemSteps = useMemo(
    () => (props.system === undefined ? NO_STEPS : stepsOnSystem(journey, props.system)),
    [journey, props.system],
  );
  const chosenAny = chosenStep !== undefined || drawnTask !== undefined;
  const preset = !chosenAny && canvasItem === null ? systemSteps : NO_STEPS;
  const stepNumber =
    drawnTask === undefined ? (chosenStep ?? systemSteps[0] ?? initialStep(journey)) : undefined;
  const step = journey.steps.find((candidate) => candidate.number === stepNumber);
  const writeStep = useSelectionParam({
    param: props.step,
    onChange: props.onStepChange,
    onOutside: (id) =>
      oneForm.claim(STEP_CHOICE, () => {
        setChosenId(id);
        setChoice((count) => count + 1);
        setEditing(undefined);
        setCanvasItem(null);
      }),
  });
  const chooseId = (id: string) => {
    setChosenId(id);
    writeStep(id);
  };
  const choose = (number: number) => {
    const id = journey.steps.find((candidate) => candidate.number === number)?.id;
    if (id !== undefined) chooseId(id);
  };
  // Another step closes the form, silently or after "Verwerfen"; the step shown keeps it open.
  const showStep = (number: number, then?: () => void) => {
    if (number === stepNumber) {
      // Choosing the step shown ends the matrix cell's highlight of the other steps, and makes it
      // the chosen one, the target of the presentation's „Kommentar“ (#425).
      if (chosenStep === undefined) choose(number);
      setChoice((count) => count + 1);
      then?.();
      return;
    }
    oneForm.claim(STEP_CHOICE, () => {
      choose(number);
      setChoice((count) => count + 1);
      setEditing(undefined);
      then?.();
    });
  };
  const setStep = (number: number) => showStep(number);
  const stepLinkForm = useMemo(
    () => ({
      id: STEP_LINK_FORM,
      label: t("edit.forms.stepLinks.label"),
      close: () => setEditing(undefined),
    }),
    [t],
  );

  const tasks = useMemo(
    () =>
      withDocuments(
        withComments(bpmnTasks(journey, compiled, pt, technical), comments.perStep),
        documents.perStep,
      ),
    [journey, compiled, pt, technical, comments.perStep, documents.perStep],
  );
  const hovered = hoveredTask === null ? undefined : stepById(journey, hoveredTask);
  // A matrix cell selects its system in the journey pane (a system with modules: its own card).
  const presetNode =
    preset.length === 0 || props.system === undefined || props.system === NO_SYSTEM
      ? null
      : drawnItem(graph, props.system);
  const selection = hovered?.node ?? canvasItem ?? presetNode ?? step?.node ?? null;
  const highlightedSteps = useMemo(
    () =>
      canvasItem !== null
        ? stepsOfItem(graph, canvasItem)
        : preset.length > 0
          ? preset
          : step
            ? [step.number]
            : [],
    [canvasItem, graph, preset, step],
  );
  const drawnId = canvasItem === null ? drawnTask?.id : undefined;
  const highlighted = useMemo(
    () =>
      drawnId === undefined
        ? journey.steps.filter((s) => highlightedSteps.includes(s.number)).map((s) => s.id)
        : [drawnId],
    [journey, highlightedSteps, drawnId],
  );

  const selectTask = (id: string, then?: () => void) => {
    const show = () => {
      setCanvasItem(null);
      then?.();
    };
    const found = stepById(journey, id);
    if (found !== undefined) {
      showStep(found.number, show);
    } else if (drawnStep(journey, documents, drawnTasks, id) !== undefined) {
      oneForm.claim(STEP_CHOICE, () => {
        chooseId(id);
        setChoice((count) => count + 1);
        setEditing(undefined);
        show();
      });
    }
  };
  // A ghost of the change overlay is only in the base: it selects nothing.
  const selectItem = (chosen: string | null) => {
    const id = chosen !== null && isGhost(graph, chosen) ? null : chosen;
    const first = id === null ? undefined : stepsOfItem(graph, id)[0];
    if (first === undefined) setCanvasItem(id);
    else showStep(first, () => setCanvasItem(id));
  };

  // The step clicked on the diagram or in the list: the target of the rail's comment (#450) and
  // of the presentation bar's, and the step whose instructions both show (#561).
  const chosen =
    drawnTask ??
    (chosenStep === undefined || step === undefined
      ? undefined
      : { id: step.id, name: step.name ?? step.id });
  const instructionStep: InstructionStep = { chosen, choice, choose: selectTask };
  const reporting = useMayReport(currentRef);
  // The rail opened or collapsed changes the Flow panel's width: the diagram is fitted to it, as
  // „Alles einpassen“, two frames on, once the view has taken its new size (#450).
  const refitFlow = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => flowHandle.current?.fit()));
  };
  const flow = (
    <Panel
      aria-label={t("explore.journey.flow")}
      title={t("explore.journey.flow")}
      hint={t(
        journey.bpmnFile === undefined
          ? "explore.journey.flowHintSteps"
          : "explore.journey.flowHint",
      )}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {marks.details !== undefined && <ProcessChangeCounts changes={marks.details} />}
          {journey.bpmnFile !== undefined && systemNames}
          {/* Only a BPMN diagram is presented, not the step list of a process without one. */}
          {journey.bpmnFile !== undefined && xml.data !== undefined && <PresentButton />}
        </div>
      }
    >
      {marks.note !== undefined && <FlowNote reason={marks.note} />}
      {journey.bpmnFile === undefined ? (
        <StepList
          journey={journey}
          selected={stepNumber}
          highlighted={highlightedSteps}
          onSelect={setStep}
          technical={technical}
          comments={comments.perStep}
          documents={documents.perStep}
        />
      ) : xml.data !== undefined ? (
        // Marked, the diagram keeps its height and the removed tasks and the legend's change line
        // grow the pane; unmarked the pane follows the drawing (at least 400px). Presented, the
        // pane covers the screen with the diagram alone (no legend, no list of removed tasks)
        // under the floating bar; the same view stays mounted, so nothing is imported again.
        <div
          ref={pane.ref}
          data-focus-mode={presenting ? "true" : undefined}
          className={presenting ? "visible fixed inset-0 z-40 flex flex-col bg-surface" : "p-2"}
          {...(marks.changes === undefined && !presenting
            ? { style: { height: pane.height } }
            : {})}
        >
          {presenting && (
            <PresentationBar
              title={nameOf(compiled.model, journey.process)}
              trail={
                <p className="text-[13px] text-text-muted">
                  <ProcessTrail
                    compiled={compiled}
                    currentRef={currentRef}
                    process={props.process}
                  />
                </p>
              }
              controls={
                // The status chip as in the header (#402): a review session sets it while
                // presenting, by the same rules (`ReviewStatusChip`).
                <>
                  {systemNames}
                  {comments.mayWrite && (
                    <PresentationComment
                      process={props.process.key}
                      {...(chosen === undefined ? {} : { step: chosen })}
                    />
                  )}
                  <PresentationInstruction
                    currentRef={currentRef}
                    documents={documents}
                    step={instructionStep}
                  />
                  <ReviewStatusChip
                    model={compiled.model}
                    process={props.process}
                    currentRef={currentRef}
                  />
                </>
              }
              zoom={flowHandle}
              onHeight={setBarHeight}
            />
          )}
          <BpmnView
            ref={publishHandle}
            xml={xml.data}
            tasks={tasks}
            showSystemNames={showSystemNames}
            {...(presenting
              ? {
                  // The whole diagram below the bar, zoomed in up to the presentations' maximum,
                  // fitted again when the window or the full screen changes size.
                  legend: false,
                  fitTop: PRESENTATION_BAR_TOP + barHeight,
                  fitMaxZoom: PRESENT_FIT_MAX_ZOOM,
                  refitOnResize: true,
                  wheel: "zoom" as const,
                  className: "flex-1",
                }
              : { controls: true, minFitZoom: 0.8 })}
            {...(marks.changes === undefined || marks.details === undefined
              ? {}
              : {
                  changes: marks.changes,
                  ...(presenting
                    ? {}
                    : {
                        details: <ProcessChangeLines changes={marks.details} labels={markLabels} />,
                        diagramClassName: FLOW_DIAGRAM_HEIGHT,
                      }),
                })}
            highlighted={highlighted}
            scrollToHighlighted
            onTaskHover={setHoveredTask}
            onTaskSelect={(id) => selectTask(id)}
            label={t("explore.journey.bpmnLabel", {
              name: nameOf(compiled.model, journey.process),
            })}
          />
        </div>
      ) : (
        <StateMessage
          loading={xml.isPending}
          error={xml.error}
          step="model"
          currentRef={currentRef}
        />
      )}
    </Panel>
  );

  return (
    <OneFormProvider value={oneForm}>
      {/* „Kommentare“ and „Anleitungen“ as a rail beside the Flow panel, below it in a narrow window
          (#450, #561). Without comments (another ref) only where there is something to read or to report (#572). */}
      <RailRow
        flow={flow}
        rail={
          comments.shown || documents.count > 0 || documents.missing || reporting ? (
            <ProcessRail
              {...(props.rail === undefined ? {} : { openAt: props.rail })}
              {...(comments.shown
                ? {
                    comments: {
                      open: comments.comments?.filter(({ state }) => state === "open").length,
                      panel: (
                        <ProcessCommentsPanel
                          process={props.process.key}
                          comments={comments.comments}
                          failed={comments.failed}
                          mayWrite={comments.mayWrite}
                          {...(chosen === undefined ? {} : { step: chosen })}
                          stepName={(id) => {
                            const found = stepById(journey, id);
                            return found === undefined
                              ? drawnStep(journey, documents, drawnTasks, id)?.name
                              : (found.name ?? found.id);
                          }}
                          onSelectStep={(id) => selectTask(id)}
                        />
                      ),
                    },
                  }
                : {})}
              instructions={{
                count: documents.count,
                panel: (visible) => (
                  <ProcessInstructions
                    currentRef={currentRef}
                    documents={documents}
                    step={instructionStep}
                    visible={visible}
                    className="min-h-0 flex-1"
                    action={
                      <>
                        <StepKnowledge
                          currentRef={currentRef}
                          compiled={props.compiled}
                          system={
                            props.process.steps.find(({ id }) => id === instructionStep.chosen?.id)
                              ?.system
                          }
                          visible={visible}
                        />
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-[18px] py-3 empty:hidden">
                          <WriteDocumentButton
                            currentRef={currentRef}
                            compiled={props.compiled}
                            process={props.process.key}
                            step={instructionStep.chosen?.id}
                            inline
                          />
                          <AiDraftLink
                            currentRef={currentRef}
                            compiled={props.compiled}
                            process={props.process.key}
                            step={instructionStep.chosen?.id}
                            inline
                          />
                          <TestCasesLink
                            currentRef={currentRef}
                            compiled={props.compiled}
                            process={props.process.key}
                          />
                          <LinkDocumentButton
                            key={instructionStep.chosen?.id ?? ""}
                            currentRef={currentRef}
                            compiled={props.compiled}
                            process={props.process.key}
                            step={instructionStep.chosen?.id}
                            inline
                          />
                        </div>
                        <StepReports
                          currentRef={currentRef}
                          compiled={props.compiled}
                          process={props.process}
                          documents={documents}
                          step={instructionStep.chosen}
                          reveal={props.rail === "instructions"}
                        />
                      </>
                    }
                  />
                ),
              }}
              onToggle={refitFlow}
            />
          ) : undefined
        }
      />
      {step !== undefined &&
        (entry?.kind === "form" && editing === step.id ? (
          <StepLinkEdit
            key={step.id}
            compiled={compiled}
            process={props.process}
            step={step}
            currentRef={currentRef}
            modes={entry.modes}
            role={session.data?.role}
            onCancel={() => {
              setEditing(undefined);
              setReturnFocus(true);
            }}
            onSubmitted={(submitted) => {
              setSent({ step: step.id, submitted });
              setEditing(undefined);
              setReturnFocus(false);
            }}
            openForm={stepLinkForm}
          />
        ) : (
          <StepDetails
            step={step}
            journey={journey}
            compiled={compiled}
            currentRef={currentRef}
            technical={technical}
            t={pt}
            edit={
              entry === undefined ? undefined : (
                <StepLinkButton
                  entry={entry}
                  step={step}
                  journey={journey}
                  currentRef={currentRef}
                  focus={returnFocus}
                  onEdit={() => {
                    setSent(undefined);
                    setReturnFocus(false);
                    setEditing(step.id);
                  }}
                />
              )
            }
            comments={
              comments.shown ? (
                <StepComments
                  key={step.id}
                  process={props.process.key}
                  step={step.id}
                  stepName={step.name ?? step.id}
                  open={openCommentsOn(comments.perStep, step.id)}
                  mayWrite={comments.mayWrite}
                />
              ) : undefined
            }
            sent={
              sent?.step === step.id ? (
                <SectionSentLine
                  submitted={sent.submitted}
                  currentRef={currentRef}
                  note={t("edit.forms.stepLinks.sentHint", { ref: currentRef })}
                />
              ) : undefined
            }
          />
        ))}
      <DiagramPanel
        graph={graph}
        presentable={false}
        title={t("explore.journey.path")}
        hint={t("explore.journey.pathHint")}
        label={t("explore.journey.path")}
        selection={selection}
        onSelect={selectItem}
        className="flex-none"
        minHeight={240}
      />
      {dialog}
    </OneFormProvider>
  );
}

const NO_STEPS: readonly number[] = [];

/**
 * A task that the drawing has and the journey does not, since no `step` declares it: a step all the same (ADR-0049 §2), to read its document or
 * to say that it lacks one (ADR-0052). `tasks`: their drawn names.
 */
function drawnStep(
  journey: ViewJourney,
  documents: ProcessDocuments,
  tasks: Readonly<Record<string, string>> | undefined,
  id: string,
): { readonly id: string; readonly name: string } | undefined {
  if (stepById(journey, id) !== undefined) return undefined;
  const found = documents.groups.find(({ step }) => step?.id === id)?.step;
  if (found?.shown === true) return { id, name: found.name };
  return tasks !== undefined && Object.hasOwn(tasks, id)
    ? { id, name: tasks[id] || id }
    : undefined;
}

/** „Systemnamen anzeigen“: the Flow pane's toggle, also in the presentation bar. */
function SystemNamesToggle(props: { readonly pressed: boolean; readonly onToggle: () => void }) {
  const { t } = useTranslation();
  const Icon = props.pressed ? EyeIcon : EyeOffIcon;
  return (
    <Button
      type="button"
      aria-pressed={props.pressed}
      className="min-h-9 aria-pressed:bg-accent-tint aria-pressed:text-accent"
      onClick={props.onToggle}
    >
      <Icon aria-hidden="true" className="size-4" />
      {t("explore.journey.showSystemNames")}
    </Button>
  );
}

/** The marked Flow diagram's height: the unmarked 400px pane less its padding and legend. */
const FLOW_DIAGRAM_HEIGHT = "basis-[352px]";

/** The Flow pane's least height (its height before it followed the drawing), in px. */
const FLOW_PANE_MIN = 400;

/** The Flow pane's padding (`p-2`) and the BPMN legend row below the drawing, in px. */
const FLOW_PANE_CHROME = 48;

/** The journey's open forms (`one-form.tsx`): the step-link form, and choosing a step. */
const STEP_LINK_FORM = "stepLink";
const STEP_CHOICE = "step";

/**
 * The steps in order, for processes without BPMN (docs/product/views.md: auto-generated list).
 * The highlighted steps (those of the system or interface chosen in the journey pane, or of a
 * matrix cell) take the 2px accent border of the selected one, as the BPMN pane marks them.
 */
function StepList(props: {
  readonly journey: ViewJourney;
  readonly selected: number | undefined;
  readonly highlighted: readonly number[];
  readonly onSelect: (step: number) => void;
  readonly technical: boolean;
  /** Open comments per step id (ADR-0044). */
  readonly comments: Readonly<Record<string, number>>;
  /** Documents per step id (ADR-0049). */
  readonly documents: ReadonlyMap<string, number>;
}) {
  const { t } = useTranslation();
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-4">
      {props.journey.steps.map((step) => (
        <li key={step.number}>
          <button
            type="button"
            aria-pressed={step.number === props.selected}
            aria-current={props.highlighted.includes(step.number) ? "true" : undefined}
            onClick={() => props.onSelect(step.number)}
            className={cn(
              "flex w-full cursor-pointer items-center gap-3 rounded-lg border bg-surface px-3 py-2.5 text-left text-sm",
              step.number === props.selected || props.highlighted.includes(step.number)
                ? "border-2 border-accent"
                : step.severity === "warning" || step.severity === "error"
                  ? "border-[1.5px] border-warning-line"
                  : "border-border-control",
            )}
          >
            <span className="font-semibold text-text-muted">{step.number}</span>
            <span className="min-w-0 flex-1">
              <b>{step.name ?? step.id}</b>
              {step.element !== undefined && (
                <span className="text-text-3 text-xs">
                  {" · "}
                  {refLabel(props.journey.refs, step.element, props.technical)}
                </span>
              )}
            </span>
            {step.calls !== undefined && (
              <LinkedProcessChip name={linkedProcessName(props.journey.refs, step.calls)} />
            )}
            <StepDocumentsMark count={props.documents.get(step.id) ?? 0} />
            {(props.comments[step.id] ?? 0) > 0 && (
              <span
                className="inline-flex items-center gap-1 rounded border border-border-control px-1.5 text-text-2 text-xs"
                data-step-comment-count={props.comments[step.id]}
              >
                <MessageSquareIcon aria-hidden="true" className="size-3" />
                <span aria-hidden="true">{props.comments[step.id]}</span>
                <span className="sr-only">
                  {t("bpmn.comments", { count: props.comments[step.id] ?? 0 })}
                </span>
              </span>
            )}
            {step.severity !== undefined && (
              <span className="sr-only">{t(`diagnostics.severity.${step.severity}`)}</span>
            )}
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * "Verknüpfung bearbeiten" (ProcessEntry design): for a BPMN task a link to the process editor with
 * the task selected (`?task=`), for a step of a process without BPMN the button that opens the
 * step-link form. `focus`: it takes the focus when it appears (the form closed).
 */
function StepLinkButton(props: {
  readonly entry: StepLinkEntry;
  readonly step: ViewJourneyStep;
  readonly journey: ViewJourney;
  readonly currentRef: string;
  readonly focus: boolean;
  readonly onEdit: () => void;
}) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const { focus } = props;
  useEffect(() => {
    if (focus) button.current?.focus();
  }, [focus]);
  if (props.entry.kind === "editor") {
    return (
      <Button asChild className="min-h-9">
        <Link
          to="/r/$ref/process/$id/edit"
          params={{ ref: props.currentRef, id: dslPath(props.journey.process) }}
          search={{ task: props.step.id }}
          className="no-underline"
        >
          {t("edit.forms.stepLinks.edit")}
        </Link>
      </Button>
    );
  }
  return (
    <Button ref={button} className="min-h-9" onClick={props.onEdit}>
      {t("edit.forms.stepLinks.edit")}
    </Button>
  );
}

/**
 * "Schritt n": system, role, reads, writes, via, the process that describes it; the step's findings as cards beside it. `edit` is
 * "Verknüpfung bearbeiten" beside the heading, `sent` the status line of the last submit.
 */
function StepDetails(props: {
  readonly step: ViewJourneyStep;
  readonly journey: ViewJourney;
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
  readonly edit?: ReactNode;
  readonly sent?: ReactNode;
  /** The step's comments (ADR-0044): its open count and „Kommentar zum Schritt“. */
  readonly comments?: ReactNode;
}) {
  const { step, journey, technical, t } = props;
  const { locale } = useLocale();
  const { audience } = useAudience();
  const labels = diagnosticLabels(props.compiled.model, audience);
  const label = (key: string) => refLabel(journey.refs, key, technical);
  const list = (keys: readonly string[]) => (keys.length === 0 ? "–" : keys.map(label).join(", "));
  const findings: Diagnostic[] = shownStepFindings(
    props.compiled.model,
    props.compiled.diagnostics,
    journey.process,
    step,
  );
  const called = journey.called?.find((entry) => entry.process === step.calls);
  const heading = (
    <>
      <Label>{t("explore.journey.step.number", { number: step.number })}</Label>
      <h2 className="font-semibold text-lg">
        {step.name ?? step.id}
        {technical && (
          <span className="ml-2 font-mono font-normal text-text-muted text-xs">{step.id}</span>
        )}
      </h2>
    </>
  );
  let system: ReactNode = "–";
  if (step.element !== undefined) {
    // The guides to a system are on its page, one click from the step (#560).
    system =
      findElement(props.compiled.model, step.element) === undefined ? (
        label(step.element)
      ) : (
        <Link to="/r/$ref/e/$key" params={{ ref: props.currentRef, key: step.element }}>
          {label(step.element)}
        </Link>
      );
  }
  const rows: [string, ReactNode, boolean][] = [
    [t("explore.journey.step.system"), system, true],
    [
      t("explore.journey.step.role"),
      step.performer === undefined ? "–" : label(step.performer),
      false,
    ],
    [t("explore.journey.step.reads"), list(step.reads), false],
    [t("explore.journey.step.writes"), list(step.writes), false],
    [t("explore.journey.step.via"), list(step.via), false],
  ];
  return (
    <section
      aria-label={t("explore.journey.step.label")}
      className="flex flex-wrap items-start gap-x-8 gap-y-4 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-3">
        {props.edit === undefined ? (
          heading
        ) : (
          <div className="flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-[1_1_160px] flex-col gap-3">{heading}</div>
            {props.edit}
          </div>
        )}
        {props.sent}
        <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
          {rows.map(([name, value, strong]) => (
            <div key={name} className="contents">
              <dt className="text-text-muted">{name}</dt>
              <dd className={cn("m-0", strong && "font-semibold")}>{value}</dd>
            </div>
          ))}
        </dl>
        {called !== undefined && (
          <LinkedProcessCard called={called} refs={journey.refs} currentRef={props.currentRef} />
        )}
        {props.comments}
      </div>
      {/* Another step: no explanation stays open. */}
      <StepFindings key={step.id} findings={findings} labels={labels} technical={technical} t={t} />
    </section>
  );
}

/** The findings of a step as cards, each with its explanation. */
function StepFindings(props: {
  readonly findings: readonly Diagnostic[];
  readonly labels: ReturnType<typeof diagnosticLabels>;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { findings, labels, technical, t } = props;
  const { locale } = useLocale();
  const explanations = useExplanations<HTMLDivElement>(findings);
  return (
    <div ref={explanations.region} className="flex min-w-0 flex-[1_1_360px] flex-col gap-3">
      {findings.map((diagnostic, index) => {
        const { name, explanation } = explanations.of(index, diagnostic);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; the order is stable
          <Fragment key={index}>
            <div
              data-code={diagnostic.code}
              className={cn(
                "rounded-lg border p-3 text-[13px] leading-[19px]",
                FINDING_CARD[diagnostic.severity],
              )}
            >
              <b className={SEVERITY_TEXT[diagnostic.severity]}>
                {findingChipLabel(t, diagnostic)}
              </b>
              {technical && (
                <span className="ml-2 font-mono text-text-muted text-xs">{diagnostic.code}</span>
              )}
              <br />
              {name}
              {diagnosticMessage(locale, diagnostic, labels)}
            </div>
            {explanation}
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * Whether the process page shows „Vorher / Nachher“: once the workspace has a value stream (and shows it), or
 * the process has a predecessor or a follow-up without one.
 */
function showsHandOffs(model: Compiled["model"], key: ProcessKey, hasStreams: boolean): boolean {
  if (hasStreams && hasValueStreams(model)) return true;
  const view = processHandOffView(model, key);
  return view !== undefined && (view.predecessors.length > 0 || view.followUps.length > 0);
}
