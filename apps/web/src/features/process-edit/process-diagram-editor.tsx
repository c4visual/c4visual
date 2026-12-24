/**
 * The process editor's working surface: the Diagramm panel (the modeler, the read-only viewer, or
 * the task list of a `.bpmn` without a drawing) and the Verknüpfung panel beside it. The page
 * (`process-edit-page.tsx`) keeps the loaded diagram, the links and the save, and mounts this again
 * to load the diagram anew.
 *
 * The panel links the selected task to its system and data (`StepLinkForm`): each change applies
 * `linkStep` to the working copy, and the badges, the coverage chip and the panel show that
 * working copy. A selected lane or pool sets who works there (`setLanePerformer`), a task its own
 * role (web-step-linking-lanes-expert). ‹ › select the unlinked tasks of the drawing as it is
 * (`processCoverage` over the drawing, so a task drawn in this session counts at once). The
 * drawing goes to the working copy as well (web-process-editor-live-findings), so the badges, the
 * chip and the save bar's live findings follow both; a link whose element the drawing deleted shows
 * as a link the save removes. A link to a process draws its task as a call activity
 * (`useCallRedraws`).
 */

import { processCoverage } from "@c4visual/bpmn";
import {
  type BpmnModelerChange,
  type BpmnModelerHandle,
  BpmnView,
  READABLE_ZOOM,
  SeverityIcon,
} from "@c4visual/diagram-ui";
import type { LandscapeKey, Process } from "@c4visual/model";
import type { ViewJourney } from "@c4visual/views";
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useBpmnPane } from "../../lib/bpmn-pane";
import { useSelectionParam } from "../../lib/use-selection-param";
import { cn } from "../../lib/utils";
import { APP_VERSION } from "../../lib/version";
import { useAudience } from "../../preferences/audience-provider";
import type { LocalToolKind } from "../edit/forms/local-tool";
import { bpmnTasks } from "../process-journey/journey-data";
import type { Compiled } from "../views/compiled";
import { dslPath, nameOf, usePlainT } from "../views/text";
import { Chip, Label, Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { hasDiagramInterchange } from "./diagram-interchange";
import { type Drawing, useDrawing } from "./drawing";
import { laneTasks } from "./lane-roles";
import { linkOptions, stepLinkValue } from "./link-options";
import { LaneLinks, ProcessLinks, TaskLinks } from "./link-panel";
import type { LinkWorkingCopy } from "./link-working-copy";
import type { LoadedDiagram } from "./loaded-diagram";
import { newToolBatch, newToolId } from "./new-tool";
import { NewToolDialog } from "./new-tool-dialog";
import { inLoadedOrder, nextStepLinkValue } from "./step-link-form";
import { type PendingRedraws, useCallRedraws } from "./use-call-redraws";

// The modeler and its code load when the editor first shows it, never on another page.
const ProcessModeler = lazy(async () => ({
  default: (await import("./process-modeler")).ProcessModeler,
}));

/** The diagram pane's least height (its height before it followed the drawing), in px. */
const DIAGRAM_PANE_MIN = 480;

/** The diagram pane's padding (`p-2`) and the BPMN legend row below the drawing, in px. */
const DIAGRAM_PANE_CHROME = 48;

export function ProcessDiagramEditor(props: {
  /** The working copy's compile, else the loaded commit's: what the badges and the panel show. */
  readonly compiled: Compiled;
  readonly process: Process;
  /** The process as the loaded commit has it: the Expert source lines point into its files. */
  readonly loadedProcess: Process;
  readonly currentRef: string;
  readonly journey: ViewJourney | undefined;
  readonly diagram: LoadedDiagram | undefined;
  readonly fileState: { readonly loading: boolean; readonly error: unknown };
  readonly writable: boolean;
  readonly links: LinkWorkingCopy;
  readonly initialTask: string | undefined;
  /** Every selection the user makes, for `?task=`. */
  readonly onTaskChange: (task: string | null) => void;
  /**
   * The session is lost (`useHeldSession`): the selection stays out of the URL until it is back.
   * Every navigation runs the `/r/$ref` guard, which asks for the session again; without one it
   * opens the sign-in past every blocker, and another user's answer would refill the session query.
   */
  readonly holdTask: boolean;
  /** The modeler's handle, kept by the page for the save. */
  readonly modelerRef: RefObject<BpmnModelerHandle | null>;
  readonly onChange: (change: BpmnModelerChange) => void;
  /** The drawing as parsed, after every change (the save bar's counts). */
  readonly onDrawing: (drawing: Drawing | undefined) => void;
  /** Kept by the page, whose save waits for them. */
  readonly redraws: PendingRedraws;
  readonly onRedraws: (redraws: PendingRedraws) => void;
}) {
  const { compiled, process, journey, diagram, links } = props;
  // The diagram pane follows the drawing's lanes (`useBpmnPane`): 480 px at least, as it was,
  // and ends above the window's fold, where the wheel and the palette work on the diagram.
  const pane = useBpmnPane(diagram?.xml, {
    min: DIAGRAM_PANE_MIN,
    chrome: DIAGRAM_PANE_CHROME,
    fold: true,
  });
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const modeler = useRef<BpmnModelerHandle>(null);
  // The page saves through the same modeler.
  useImperativeHandle(
    props.modelerRef,
    (): BpmnModelerHandle => ({
      saveXML: async (options) => {
        if (modeler.current === null) throw new Error("no diagram is loaded");
        return modeler.current.saveXML(options);
      },
      scrollTo: (id) => modeler.current?.scrollTo(id) ?? false,
      focusCanvas: () => modeler.current?.focusCanvas() ?? false,
      zoom: (step) => modeler.current?.zoom(step) ?? false,
      fit: () => modeler.current?.fit() ?? false,
      zoomLevel: () => modeler.current?.zoomLevel(),
      isLoaded: () => modeler.current?.isLoaded() ?? false,
      elementType: (id) => modeler.current?.elementType(id),
      retypeTask: (id, type) => modeler.current?.retypeTask(id, type) ?? false,
    }),
    [],
  );
  // The modeler's zoom for the Diagramm panel's controls; unknown until it reports one.
  const [zoom, setZoom] = useState<number>();
  const system = useRef<HTMLButtonElement>(null);
  const [selection, setSelectionState] = useState<string | null>(props.initialTask ?? null);
  const loaded = useRef(false);
  // `?task=` follows the selection. Another deep link while the page is open selects and scrolls
  // again; an address without a task keeps the selection. While the session is lost
  // (`holdTask`) nothing is written: the last selection goes there once it is back.
  const { onTaskChange } = props;
  const writeTask = useSelectionParam({
    param: props.initialTask,
    onChange: useCallback((task) => onTaskChange(task ?? null), [onTaskChange]),
    onOutside: (task) => {
      if (task === undefined) return;
      setSelectionState(task);
      if (loaded.current) modeler.current?.scrollTo(task);
    },
    hold: props.holdTask,
  });
  const setSelection = useCallback(
    (next: string | null) => {
      setSelectionState(next);
      writeTask(next ?? undefined);
    },
    [writeTask],
  );
  // Raised by every modeler change that leaves the drawing changed; 0 while it is as loaded.
  const [revision, setRevision] = useState(0);
  const drawingDirty = useRef(false);
  // The modeler kept its import source over a move of the loaded commit: its drawing is not the
  // loaded one, also with everything undone, so it is read like a changed one.
  const offBase = diagram?.base !== undefined;
  const offBaseRef = useRef(offBase);
  offBaseRef.current = offBase;
  useEffect(() => {
    if (offBase) setRevision((current) => current + 1);
  }, [offBase]);
  // A live read leaves an open label edit open: else the read 200 ms after appending a task ends
  // its label edit while the user still types the name.
  const readDrawing = useCallback(
    async (): Promise<string | undefined> => modeler.current?.saveXML({ keepLabelEdit: true }),
    [],
  );
  const drawing = useDrawing(diagram?.xml, revision, readDrawing, diagram?.base);
  // The working copy's `.bpmn` follows the drawing, so its compile (badges, coverage, findings)
  // does too; the parsed drawing tells the links the save removes. A modeler change not read yet
  // (`revision` ahead of the drawing's) holds the live check back.
  const { drawing: sendDrawing } = links;
  const drawingPending = revision !== (drawing?.revision ?? 0);
  useEffect(() => {
    sendDrawing({
      xml: drawing?.xml,
      document: drawing?.document,
      base: drawing?.base,
      pending: drawingPending,
    });
  }, [sendDrawing, drawing, drawingPending]);
  // The page counts the unsaved changes from the parsed drawing (the save bar).
  const { onDrawing } = props;
  useEffect(() => onDrawing(drawing), [drawing, onDrawing]);

  const tasks = useMemo(
    () => (journey === undefined ? undefined : bpmnTasks(journey, compiled, pt, technical)),
    [journey, compiled, pt, technical],
  );
  const drawable = diagram !== undefined && hasDiagramInterchange(diagram.xml);
  const callRedraws = useCallRedraws({
    modeler,
    xml: drawable ? diagram.xml : undefined,
    loadedStep: (id) => ({
      type: drawing?.loaded?.flowNodes.find((node) => node.id === id)?.type,
      calls: props.loadedProcess.steps.find((other) => other.id === id)?.calls,
    }),
    redraws: props.redraws,
    onRedraws: props.onRedraws,
  });
  const { reported } = callRedraws;
  const { onChange } = props;
  const change = useCallback(
    (next: BpmnModelerChange) => {
      // The first answer after an import: the diagram is there, so the deep link can scroll.
      if (!loaded.current) {
        loaded.current = true;
        if (selection !== null) modeler.current?.scrollTo(selection);
      }
      reported();
      drawingDirty.current = next.dirty;
      setRevision((current) => (next.dirty || offBaseRef.current ? current + 1 : 0));
      onChange(next);
    },
    [onChange, reported, selection],
  );
  const highlighted = useMemo(() => (selection === null ? [] : [selection]), [selection]);

  // "Neues Werkzeug…": the task the dialog is open for, and the tools still applying (their
  // names, until the working copy's compile has them).
  const [newToolTask, setNewToolTask] = useState<string | null>(null);
  const [newTools, setNewTools] = useState<Readonly<Record<string, string>>>({});
  // Applied (the compile names them now), refused or dropped: none is applying any more.
  useEffect(() => {
    if (!links.applying) setNewTools((tools) => (Object.keys(tools).length === 0 ? tools : {}));
  }, [links.applying]);
  const options = useMemo(() => {
    const options = linkOptions(compiled.model, locale);
    const applying = Object.entries(newTools)
      .filter(([key]) => !options.systems.some((option) => option.key === key))
      .map(([key, name]) => ({
        key: key as LandscapeKey,
        label: name,
        path: dslPath(key),
        local: true as const,
      }));
    return applying.length === 0
      ? options
      : { ...options, systems: [...options.systems, ...applying] };
  }, [compiled.model, locale, newTools]);
  // The `.bpmn` a link change plans and compiles against: the drawing, when it changed.
  const bpmnForLinks = useCallback(
    async () => (drawingDirty.current || offBaseRef.current ? readDrawing() : undefined),
    [readDrawing],
  );

  // The unlinked-task navigation: select, scroll into view, then focus the System field. It
  // walks the drawing as it is, so a task drawn in this session is not forgotten; before the
  // drawing is read, the compile's coverage.
  const coverage =
    drawing === undefined
      ? compiled.bpmnCoverage.find((entry) => entry.process === process.key)
      : processCoverage(process, drawing.document);
  const focusSystem = useRef(false);
  useEffect(() => {
    if (!focusSystem.current) return;
    focusSystem.current = false;
    system.current?.focus();
  });
  const navigate = (direction: 1 | -1) => {
    const id = unlinkedNeighbour(
      coverage?.unmapped ?? [],
      drawing?.tasks ?? [],
      selection,
      direction,
    );
    if (id === undefined) return;
    focusSystem.current = true;
    setSelection(id);
    modeler.current?.scrollTo(id);
  };

  let canvas: ReactNode;
  if (diagram === undefined) {
    canvas = (
      <StateMessage
        loading={props.fileState.loading}
        error={props.fileState.error}
        step="model"
        currentRef={props.currentRef}
      />
    );
  } else if (!drawable) {
    canvas = (
      <>
        <PanelMessage>{t("processEdit.diagram.noDrawing")}</PanelMessage>
        <TaskList
          drawing={drawing}
          process={process}
          selection={selection}
          technical={technical}
          onSelect={setSelection}
        />
      </>
    );
  } else if (props.writable) {
    canvas = (
      <Suspense
        fallback={
          <PanelMessage>
            <span role="status">{t("processEdit.diagram.loading")}</span>
          </PanelMessage>
        }
      >
        <ProcessModeler
          ref={modeler}
          xml={diagram.xml}
          {...(tasks === undefined ? {} : { tasks })}
          selection={selection}
          onSelect={setSelection}
          onChange={change}
          onError={callRedraws.failed}
          onZoomChange={setZoom}
          label={t("processEdit.diagram.editLabel", { name: process.name })}
          exporterVersion={APP_VERSION}
          minFitZoom={READABLE_ZOOM}
        />
      </Suspense>
    );
  } else {
    canvas = (
      <BpmnView
        xml={diagram.xml}
        {...(tasks === undefined ? {} : { tasks })}
        highlighted={highlighted}
        onTaskSelect={setSelection}
        label={t("processEdit.diagram.label", { name: process.name })}
      />
    );
  }

  const step =
    selection === null ? undefined : process.steps.find((candidate) => candidate.id === selection);
  const node = selection === null ? undefined : drawing?.nodes.get(selection);
  const lane = selection === null ? undefined : drawing?.lanes.get(selection);
  const unlinked = coverage === undefined ? 0 : coverage.unmapped.length;
  const taskName = (id: string) =>
    drawing?.task(id)?.name ??
    process.steps.find((other) => other.id === id)?.name ??
    (technical ? id : t("processEdit.link.unnamed"));
  // A new tool of the process's department, linked to the task in the same apply (ADR-0003: it
  // raises C4V-LOC-001 and enters the shadow-IT review), of the dialog's Art.
  const createTool = (task: string, name: string, kind: LocalToolKind) => {
    setNewToolTask(null);
    const value =
      links.pending[task] ?? stepLinkValue(process.steps.find((other) => other.id === task));
    const batch = newToolBatch(
      { op: "linkStep", process: process.key, step: task },
      process.department,
      name,
      newToolId(name, compiled.model, process.department),
      kind,
    );
    setNewTools((tools) => ({ ...tools, [batch.link.system]: name }));
    links.applyNewTool(
      batch,
      nextStepLinkValue(value, { system: batch.link.system }),
      bpmnForLinks,
    );
  };
  let body: ReactNode;
  if (selection !== null && (step !== undefined || node?.task === true)) {
    const value = links.pending[selection] ?? stepLinkValue(step);
    body = (
      <TaskLinks
        key={selection}
        id={selection}
        task={drawing?.task(selection)}
        laneChain={drawing?.laneChain(selection) ?? []}
        compiled={compiled}
        process={process}
        writable={props.writable}
        technical={technical}
        options={options}
        value={value}
        onChange={(picked) => {
          const fields = inLoadedOrder(
            picked,
            stepLinkValue(props.loadedProcess.steps.find((other) => other.id === selection)),
          );
          const next = nextStepLinkValue(value, fields);
          const { calls } = fields;
          links.apply(
            { op: "linkStep", process: process.key, step: selection, ...fields },
            next,
            bpmnForLinks,
            calls === undefined
              ? undefined
              : () => callRedraws.redraw(selection, calls, value.calls !== undefined),
          );
        }}
        refusal={links.refusals.get(selection)}
        systemRef={system}
        {...(props.writable ? { onNewTool: () => setNewToolTask(selection) } : {})}
        source={props.loadedProcess.steps.find((other) => other.id === selection)?.provenance}
        currentRef={props.currentRef}
      />
    );
  } else if (selection !== null && lane !== undefined && drawing !== undefined) {
    const pending = links.pendingLanes[selection];
    const performer =
      pending === undefined
        ? process.lanes.find((other) => other.id === selection)?.performer
        : (pending ?? undefined);
    body = (
      <LaneLinks
        key={selection}
        lane={lane}
        compiled={compiled}
        writable={props.writable}
        technical={technical}
        options={options}
        value={performer}
        onChange={(next) =>
          links.applyLane(
            { op: "setLanePerformer", process: process.key, lane: selection, performer: next },
            bpmnForLinks,
          )
        }
        tasks={laneTasks(drawing, process, selection).length}
        refusal={links.refusals.get(selection)}
        source={props.loadedProcess.lanes.find((other) => other.id === selection)?.provenance}
        currentRef={props.currentRef}
      />
    );
  } else {
    body = (
      <ProcessLinks
        process={process}
        coverage={coverage}
        writable={props.writable}
        refusal={links.refusals.get(process.key)}
        technical={technical}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Panel
        aria-label={t("processEdit.diagram.title")}
        title={t("processEdit.diagram.title")}
        lead={
          coverage === undefined || coverage.total === 0 ? undefined : (
            <>
              <CoverageChip total={coverage.total} mapped={coverage.mapped.length} />
              {props.writable && unlinked > 0 && (
                <>
                  <Button
                    size="icon"
                    className="size-9"
                    aria-label={t("processEdit.diagram.previousUnlinked")}
                    onClick={() => navigate(-1)}
                  >
                    <ChevronLeftIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                  <Button
                    size="icon"
                    className="size-9"
                    aria-label={t("processEdit.diagram.nextUnlinked")}
                    onClick={() => navigate(1)}
                  >
                    <ChevronRightIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                </>
              )}
            </>
          )
        }
        actions={
          props.writable && drawable ? (
            <ZoomControls
              zoom={zoom}
              onZoom={(step) => modeler.current?.zoom(step)}
              onFit={() => modeler.current?.fit()}
            />
          ) : undefined
        }
        className="flex-[999_1_600px]"
      >
        <div
          ref={pane.ref}
          className="p-2"
          {...(drawable || diagram === undefined ? { style: { height: pane.height } } : {})}
        >
          {canvas}
        </div>
      </Panel>
      <aside
        aria-label={t("processEdit.link.title")}
        className="min-w-0 max-w-[360px] flex-[1_1_360px] rounded-xl border border-border bg-surface"
      >
        <div className="border-border border-b px-4 py-3">
          <h2 className="font-semibold text-base">{t("processEdit.link.title")}</h2>
        </div>
        <div className="flex flex-col gap-3.5 p-4">
          {body}
          <span role="status" className="sr-only">
            {links.applying ? t("processEdit.link.applying") : ""}
          </span>
        </div>
      </aside>
      <NewToolDialog
        open={newToolTask !== null}
        department={nameOf(compiled.model, process.department)}
        task={newToolTask === null ? "" : taskName(newToolTask)}
        onCreate={(name, kind) => newToolTask !== null && createTool(newToolTask, name, kind)}
        onClose={() => setNewToolTask(null)}
        onReturnFocus={() => system.current?.focus()}
      />
    </div>
  );
}

/**
 * The previous or next unlinked task from `selection` (wrapping around), in the drawing's step
 * order (`order`); tasks the order lacks follow it in `unmapped`'s order.
 */
export function unlinkedNeighbour(
  unmapped: readonly string[],
  order: readonly string[],
  selection: string | null,
  direction: 1 | -1,
): string | undefined {
  if (unmapped.length === 0) return undefined;
  const position = new Map(order.map((id, index) => [id, index]));
  const rank = (id: string) => position.get(id) ?? order.length + Math.max(0, unmapped.indexOf(id));
  const sorted = [...unmapped].sort((a, b) => rank(a) - rank(b));
  const first = direction === 1 ? sorted[0] : sorted.at(-1);
  if (selection === null) return first;
  const here = rank(selection);
  const next =
    direction === 1
      ? sorted.find((id) => rank(id) > here)
      : [...sorted].reverse().find((id) => rank(id) < here);
  return next ?? first;
}

/**
 * A `.bpmn` without a drawing lists its tasks instead of the canvas (ADR-0025: its links are
 * edited without the canvas, and its `.bpmn` is never written); each selects its task. Below them
 * "Lanes und Pools" lists its pools and lanes (`Drawing.lanes`) in the same rows, with the kind as
 * a neutral chip; each opens the lane panel, which sets who works there (`setLanePerformer`).
 */
function TaskList(props: {
  readonly drawing: Drawing | undefined;
  readonly process: Process;
  readonly selection: string | null;
  readonly technical: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { drawing } = props;
  if (drawing === undefined) return null;
  const lanes = [...drawing.lanes.values()];
  if (drawing.tasks.length === 0 && lanes.length === 0) return null;
  const row = (
    id: string,
    name: string | undefined,
    chip: (selected: boolean) => ReactNode,
    unnamed = t("processEdit.link.unnamed"),
  ) => {
    const selected = props.selection === id;
    return (
      <li key={id}>
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => props.onSelect(id)}
          className={cn(
            "flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] text-text hover:bg-surface-subtle",
            selected && "bg-accent-tint hover:bg-accent-tint",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {name ?? (props.technical ? id : unnamed)}
            {props.technical && name !== undefined && (
              <span className="ml-2 font-mono text-text-muted text-xs">{id}</span>
            )}
          </span>
          {chip(selected)}
        </button>
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-1 px-2 pb-2">
      {drawing.tasks.length > 0 && (
        <>
          <Label className="px-2 pt-1 pb-0.5">{t("processEdit.diagram.tasks")}</Label>
          <ul
            aria-label={t("processEdit.diagram.tasks")}
            className="m-0 flex list-none flex-col p-0"
          >
            {drawing.tasks.map((id) => {
              const linked = props.process.steps.some((step) => step.id === id);
              return row(id, drawing.task(id)?.name, (selected) => (
                // The selected row's `accent-tint` is the info chip's own fill: there the info
                // chip sits on `surface`, in its info text colour.
                <Chip
                  tone={linked ? "ok" : "info"}
                  className={cn("py-0.5", selected && !linked && "bg-surface")}
                >
                  {t(linked ? "processEdit.link.linked" : "processEdit.link.unlinked")}
                </Chip>
              ));
            })}
          </ul>
        </>
      )}
      {lanes.length > 0 && (
        <>
          <Label className="px-2 pt-1 pb-0.5">{t("processEdit.diagram.lanes")}</Label>
          <ul
            aria-label={t("processEdit.diagram.lanes")}
            className="m-0 flex list-none flex-col p-0"
          >
            {lanes.map((lane) =>
              row(
                lane.id,
                lane.name,
                () => (
                  <Chip className="py-0.5">
                    {t(lane.pool ? "processEdit.lane.pool" : "processEdit.lane.lane")}
                  </Chip>
                ),
                t(lane.pool ? "bpmn.unnamedKind.pool" : "bpmn.unnamedKind.lane"),
              ),
            )}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * The Diagramm panel's zoom controls (ProcessEdit designs): "Verkleinern", the zoom in
 * percent, "Vergrößern" and "Einpassen", through the modeler's handle. Off until the modeler
 * reports its zoom (its diagram is loaded).
 */
function ZoomControls(props: {
  readonly zoom: number | undefined;
  readonly onZoom: (step: 1 | -1) => void;
  readonly onFit: () => void;
}) {
  const { t } = useTranslation();
  const off = props.zoom === undefined;
  return (
    <div className="inline-flex items-center gap-1.5">
      <Button
        size="icon"
        className="size-9"
        aria-label={t("processEdit.diagram.zoomOut")}
        title={t("processEdit.diagram.zoomOut")}
        disabled={off}
        onClick={() => props.onZoom(-1)}
      >
        <MinusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </Button>
      <span className="min-w-11 whitespace-nowrap text-center text-[13px] text-text-3">
        {props.zoom === undefined
          ? ""
          : t("processEdit.diagram.zoomLevel", { percent: Math.round(props.zoom * 100) })}
      </span>
      <Button
        size="icon"
        className="size-9"
        aria-label={t("processEdit.diagram.zoomIn")}
        title={t("processEdit.diagram.zoomIn")}
        disabled={off}
        onClick={() => props.onZoom(1)}
      >
        <PlusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </Button>
      <Button className="min-h-9 gap-1.5 px-2.5" disabled={off} onClick={props.onFit}>
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
        </svg>
        {t("processEdit.diagram.fit")}
      </Button>
    </div>
  );
}

/**
 * The Diagramm panel's coverage chip (ProcessEdit designs): OK when every BPMN task is linked to a
 * step, else info with the 12px info-circle icon (`SeverityIcon`, 6px gap) and the count of
 * unlinked tasks. It reads the working copy's compile.
 */
function CoverageChip(props: { readonly total: number; readonly mapped: number }) {
  const { t } = useTranslation();
  const unlinked = props.total - props.mapped;
  return unlinked === 0 ? (
    <Chip tone="ok">
      {t("processEdit.diagram.coverageAll", { total: props.total, mapped: props.mapped })}
    </Chip>
  ) : (
    <Chip tone="info" className="inline-flex items-center gap-1.5">
      <SeverityIcon severity="info" />
      {t("processEdit.diagram.coverageMissing", { count: unlinked })}
    </Chip>
  );
}
