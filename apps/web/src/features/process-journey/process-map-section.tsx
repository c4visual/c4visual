/**
 * The process map on the Prozesse page (ADR-0043 §9, #232; the approved design „Prozesslandkarte
 * – Feinschliff“): a value stream's stages × the departments with their processes, derived and
 * laid out by `packages/views` in the view worker, drawn by diagram-ui's canvas. Above the
 * department list, which follows the same area.
 *
 * - **Filters** (in the address, `process-map-search.ts`): the value stream (a select in the
 *   map's top-left corner, the approved design „Prozesslandkarte · Matrix“, also with one), the
 *   area chips (a department with its sub-departments), a stage focus by clicking a stage, hints
 *   on or off (not for Management). The chips and the switch stay in the presentation bar while
 *   presenting.
 * - **The toolbar** (#463): row 1 the maturity badge, then right-aligned in one group the display
 *   options (hints, „Einfärben nach“, „Farbprofil“) before the computing status and „Legende“
 *   (`DiagramPanel`'s `toolbarEnd`); row 2 the area chips, the card's whole width
 *   (`toolbarBelow`). A stream without stages uses the same order in the picker's row.
 * - **The grid** fills the card edge to edge (`fitPadding` 0); the canvas's zoom controls stand
 *   bottom right, clear of the band and row names.
 * - **Selection:** a click on a card marks its predecessors, follow-ups and hints and draws
 *   their lines; the details strip below names them with their departments and links the
 *   process page. Enter or a double click opens the process.
 * - **Show or hide:** remembered per browser (`c4v.processMap.open`); without a choice, open from
 *   `PROCESS_MAP_OPEN_FROM` px on (desktop), closed below (tablet portrait, phone).
 * - **„Einfärben nach“** (#402): Standard, Status, Lebenszyklus or Abteilung, remembered per
 *   browser (`c4v.processMap.colorBy`, default Standard), with „Farbprofil“ beside it as on the
 *   landscape (ADR-0039); the canvas, its legend, the presentation and the exports draw the same.
 *   The count line names how many of the map's processes are approved.
 * - **Without a value stream:** a short explanation; Experts and admins also get „Order-to-Cash
 *   als Vorlage übernehmen“ (`StarterStreamAction`, #234), the starter value stream as one
 *   operation on the guided forms' write path.
 * - **Maturity** (#396): the badge at the start of the toolbar opens the stream's maturity
 *   panel below the map (`maturity-panel.tsx`), not in a presentation.
 */

import { ColourProfileProvider } from "@c4visual/diagram-ui";
import {
  type CompanyModel,
  type OrgKey,
  type ProcessKey,
  valueStreamMaturity,
  valueStreamsInOrder,
} from "@c4visual/model";
import {
  PROCESS_MAP_COLOR_BY,
  PROCESS_MAP_MANAGEMENT_ID,
  PROCESS_MAP_SUPPORT_ID,
  type ProcessMapColorBy,
  type ProcessMapRequest,
  type ViewGraph,
  type ViewProcessRelations,
} from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { useColourProfile } from "../../preferences/colour-profile";
import { readPreference, writePreference } from "../../preferences/storage";
import { GraphExportMenu } from "../export/export-menu";
import { ColourProfileSelect } from "../landscape/answer-controls";
import { COMMENTS_REF, processCommentCountsQuery } from "../process-comments/comments-data";
import { FilterSelect } from "../proposals/proposal-list-page";
import type { Compiled } from "../views/compiled";
import { PresentButton } from "../views/presentation";
import { dslPath, nameOf } from "../views/text";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, StateMessage } from "../views/view-frame";
import { MaturityBadge, MaturityPanel } from "./maturity-panel";
import { NextStepsSection } from "./next-steps";
import { type ProcessMapSearch, processMapAreas, processMapKeys } from "./process-map-search";
import { starterStreamModes } from "./starter-stream";
import { StarterStreamAction } from "./starter-stream-dialog";

/**
 * The smallest zoom the map starts with: a little below the diagrams' readable zoom (0.8), so the
 * eight stages of an Order-to-Cash fit a laptop's width whole (12px names at about 8.5px).
 */
export const PROCESS_MAP_MIN_ZOOM = 0.7;

/** From this window width on the map starts open (desktop); below it closed. */
export const PROCESS_MAP_OPEN_FROM = 1024;

const OPEN_PREFERENCE = "processMap.open";

/** Whether „Was hilft als Nächstes?“ was left open in this browser (#928). */
const NEXT_STEPS_PREFERENCE = "nextSteps.open";

const COLOR_PREFERENCE = "processMap.colorBy";

/** „Einfärben nach“ as this browser last chose it (#402); Standard without a choice. */
export function initialColorBy(): ProcessMapColorBy {
  const stored = readPreference(COLOR_PREFERENCE);
  return PROCESS_MAP_COLOR_BY.find((value) => value === stored) ?? "standard";
}

/** Whether the map starts open: the browser's choice, else by the window's width. */
export function initiallyOpen(width: number | undefined): boolean {
  const stored = readPreference(OPEN_PREFERENCE);
  if (stored === "true") return true;
  if (stored === "false") return false;
  return (width ?? PROCESS_MAP_OPEN_FROM) >= PROCESS_MAP_OPEN_FROM;
}

/** What the map puts into the page's header (#265): the chosen stream's facts and its buttons. */
export interface ProcessMapHeaderParts {
  readonly subtitle?: string;
  readonly actions?: ReactNode;
}

export function ProcessMapSection(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly search: ProcessMapSearch;
  readonly onSearch: (next: ProcessMapSearch, replace?: boolean) => void;
  /** The page's header, filled with the stream's facts and the map's buttons. */
  readonly header: (parts: ProcessMapHeaderParts) => ReactNode;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const areas = useAreas(props.currentRef);
  const navigate = useNavigate();
  const { compiled, currentRef, search, onSearch } = props;
  const model = compiled.model;
  const streams = useMemo(() => valueStreamsInOrder(model), [model]);
  const first = streams[0]?.valueStream.key;
  // A stream the ref does not have (renamed, removed, or a ref switch from one that has it) falls
  // back to the first: never a map that waits forever without a picker (#422).
  const unknownStream =
    search.stream !== undefined &&
    !streams.some((entry) => entry.valueStream.key === `valueStream:${search.stream}`);
  const keys = processMapKeys(
    unknownStream ? { ...search, stream: undefined, stage: undefined, process: undefined } : search,
    first,
  );
  const stream = streams.find((entry) => entry.valueStream.key === keys.valueStream);
  const management = audience === "management";
  // A report's link (a mail, an AI proposal) opens the map with its panel, whatever the width or
  // the stored choice, without changing that choice (#422).
  const [open, setOpen] = useState(
    () =>
      search.report !== undefined ||
      initiallyOpen(typeof window === "undefined" ? undefined : window.innerWidth),
  );
  const toggle = () => {
    writePreference(OPEN_PREFERENCE, String(!open));
    setOpen(!open);
  };
  // The stream's maturity (#396): pure, from the compiled model and its BPMN step order.
  const maturity = useMemo(
    () =>
      stream === undefined
        ? undefined
        : valueStreamMaturity(model, stream.valueStream.key, compiled),
    [model, stream, compiled],
  );
  const [maturityOpen, setMaturityOpen] = useState(search.report !== undefined);
  const [nextStepsOpen, setNextStepsOpen] = useState(
    () => search.goal !== undefined || readPreference(NEXT_STEPS_PREFERENCE) === "true",
  );
  // It opens the line once: kept in the address, it would open again what somebody has closed.
  useEffect(() => {
    if (search.goal === undefined) return;
    const { goal: _goal, ...rest } = search;
    onSearch(rest, true);
  }, [search, onSearch]);
  const toggleNextSteps = () => {
    writePreference(NEXT_STEPS_PREFERENCE, String(!nextStepsOpen));
    setNextStepsOpen(!nextStepsOpen);
  };
  // Open comments per process on the cards (ADR-0044): KeyUser and Expert modes, on `main`.
  const showsComments =
    areas.isOn("processComments") &&
    !management &&
    currentRef === COMMENTS_REF &&
    session !== undefined &&
    session.role !== null;
  const commentCounts = useQuery({ ...processCommentCountsQuery, enabled: showsComments });
  const [colorBy, setColorBy] = useState<ProcessMapColorBy>(initialColorBy);
  const chooseColorBy = (value: ProcessMapColorBy) => {
    writePreference(COLOR_PREFERENCE, value);
    setColorBy(value);
  };
  const colourProfile = useColourProfile();

  const request = useMemo(
    (): ProcessMapRequest | undefined =>
      stream === undefined || stream.stages.length === 0
        ? undefined
        : {
            type: "processMap",
            valueStream: stream.valueStream.key,
            ...(keys.area === undefined ? {} : { area: keys.area }),
            ...(keys.stage === undefined ? {} : { stage: keys.stage }),
            ...(search.hints === "off" ? { hints: false } : {}),
            ...(colorBy === "standard" ? {} : { colorBy }),
            audience: viewAudience(audience),
            filters: {},
            ref: currentRef,
          },
    [stream, keys.area, keys.stage, search.hints, colorBy, audience, currentRef],
  );
  // Laid out once the card's width is known: a narrower map widens its columns to fill it.
  const cardWidth = useCardWidth();
  const view = useViewGraph(
    compiled,
    open && cardWidth !== undefined ? request : undefined,
    cardWidth?.canvas === undefined ? {} : { width: cardWidth.canvas },
  );
  // No request, no map: a placeholder of another request is never drawn without one (#422).
  const graph = view.error === null && request !== undefined ? view.data : undefined;
  const selection =
    keys.process !== undefined && graph?.nodes.some((node) => node.id === keys.process) === true
      ? keys.process
      : null;

  const title = t("explore.processMap.title");
  const set = (next: Partial<ProcessMapSearch>, replace = false) => {
    const merged: Record<string, string | undefined> = { ...search, ...next };
    onSearch(
      Object.fromEntries(
        Object.entries(merged).filter(([, value]) => value !== undefined),
      ) as ProcessMapSearch,
      replace,
    );
  };
  useEffect(() => {
    if (!unknownStream || streams.length === 0) return;
    const { stream: _stream, stage: _stage, process: _process, ...rest } = search;
    onSearch(rest, true);
  }, [unknownStream, streams.length, search, onSearch]);
  const onSelect = (id: string | null) => {
    if (id?.startsWith("group:stage:") === true) {
      const stage = id.slice(id.lastIndexOf(".") + 1);
      set({ stage: search.stage === stage ? undefined : stage });
      return;
    }
    if (id === null || !id.startsWith("process:")) {
      set({ process: undefined }, true);
      return;
    }
    const processId = id.slice("process:".length);
    set({ process: search.process === processId ? undefined : processId }, true);
  };
  const onOpen = (id: string) => {
    if (!id.startsWith("process:")) return;
    void navigate({ to: "/r/$ref/process/$id", params: { ref: currentRef, id: dslPath(id) } });
  };

  if (streams.length === 0) {
    const starter = starterStreamModes({ role: session?.role, ref: currentRef, audience });
    return (
      <>
        {props.header({})}
        <MapFrame>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-[18px] py-4">
            <p className="m-0 min-w-0 flex-[1_1_420px] text-[14px] text-text-2 [text-wrap:pretty]">
              {/* The text names the button only where it shows. */}
              {t(
                starter !== undefined
                  ? "explore.processMap.emptyExpert"
                  : "explore.processMap.empty",
              )}
            </p>
            {starter !== undefined && (
              <StarterStreamAction
                model={model}
                currentRef={currentRef}
                modes={starter}
                role={session?.role}
              />
            )}
          </div>
        </MapFrame>
      </>
    );
  }

  const areaChips = (
    <MapAreaChips
      model={model}
      areas={stream === undefined ? [] : processMapAreas(model, stream.valueStream.key)}
      area={keys.area}
      onArea={(value) => set({ area: value?.slice("org:".length), process: undefined })}
    />
  );
  // Management never sees hints.
  const hintsSwitch = management ? null : (
    <MapHintsSwitch
      checked={search.hints !== "off"}
      onChange={(value) => set({ hints: value ? undefined : "off" })}
    />
  );
  // From what is drawn to how it is drawn (#463): the hints add edges, the colouring and its
  // profile change the look; „Legende“ (DiagramPanel) explains it at the group's end.
  const displayOptions = (
    <>
      {hintsSwitch}
      <MapColorControl value={colorBy} onChange={chooseColorBy} />
      {colorBy !== "standard" && (
        <span className="whitespace-nowrap">
          <ColourProfileSelect />
        </span>
      )}
    </>
  );
  // While presenting, the floating bar keeps the filters as before: chips, then the options.
  const presentationControls = (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {areaChips}
      {displayOptions}
    </span>
  );
  const badge =
    maturity === undefined ? null : (
      <MaturityBadge
        maturity={maturity}
        open={maturityOpen}
        onToggle={() => setMaturityOpen(!maturityOpen)}
      />
    );
  const panel =
    maturity === undefined || !maturityOpen ? null : (
      <MaturityPanel
        model={model}
        maturity={maturity}
        currentRef={currentRef}
        details={!management}
        technical={audience === "expert"}
        report={search.report}
        onClose={() => setMaturityOpen(false)}
      />
    );
  // Above the map, which can be taller than any screen, and also while that is closed: whoever does not know it finds it (#928).
  // Without a stage there is nothing to say, and the map names that itself.
  const nextSteps =
    stream === undefined || stream.stages.length === 0 ? null : (
      <NextStepsSection
        // What is put aside belongs to one value stream at one ref.
        key={`${currentRef}\n${stream.valueStream.key}`}
        compiled={compiled}
        currentRef={currentRef}
        valueStream={stream.valueStream.key}
        isOpen={nextStepsOpen}
        onToggle={toggleNextSteps}
      />
    );
  const picker = (
    <StreamPicker
      label={t("explore.processMap.stream")}
      streams={streams.map((entry) => ({
        value: entry.valueStream.key.slice("valueStream:".length),
        label: entry.valueStream.name,
      }))}
      stream={stream?.valueStream.key.slice("valueStream:".length)}
      onStream={(value) =>
        // A report belongs to one stream: another stream's never shows under this one (#422).
        set({
          stream: value,
          stage: undefined,
          process: undefined,
          report: undefined,
          area: search.area,
        })
      }
    />
  );
  const counts = graph?.processMap?.counts;
  const approved = approvedOnMap(graph);
  const countLine = [
    stream?.valueStream.name,
    t("explore.processMap.count.stages", { count: stream?.stages.length ?? 0 }),
    ...(counts === undefined
      ? []
      : [
          t("explore.processMap.count.processes", { count: counts.processes }),
          ...(approved > 0 ? [t("explore.processes.approved", { count: approved })] : []),
          t("explore.processMap.count.departments", { count: counts.departments }),
          ...(graph?.processMap?.hints === true && counts.hints > 0
            ? [t("explore.processMap.count.hints", { count: counts.hints })]
            : []),
        ]),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");

  const actions = (
    <>
      {/* As on Landschaft: the view toggle first, then Exportieren, Präsentieren last. */}
      <Button aria-expanded={open} onClick={toggle} data-process-map-toggle="">
        {open ? (
          <ChevronUpIcon aria-hidden="true" className="size-4" />
        ) : (
          <ChevronDownIcon aria-hidden="true" className="size-4" />
        )}
        {t(open ? "explore.processMap.hide" : "explore.processMap.show")}
      </Button>
      {open && request !== undefined && (
        <>
          <GraphExportMenu
            compiled={compiled}
            currentRef={currentRef}
            graph={graph}
            title={`${title} · ${stream?.valueStream.name ?? ""}`}
            fileName={t("explore.processMap.fileName")}
            disabled={view.isPlaceholderData || view.error !== null}
          />
          <PresentButton />
        </>
      )}
    </>
  );
  return (
    // The user's colour profile for the cards, the legend and the exports (ADR-0039).
    <ColourProfileProvider colours={colourProfile.colours}>
      {props.header({ subtitle: countLine, actions })}
      <MapFrame>
        {nextSteps}
        {!open ? (
          <p className="m-0 px-[18px] py-3.5 text-[13px] text-text-3">
            {t("explore.processMap.closed")}
          </p>
        ) : stream !== undefined && stream.stages.length === 0 ? (
          <>
            {/* The same order as the map's toolbar: picker and badge, the display options at
                the right, the area chips on a row of their own. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-border border-t px-[18px] pt-3 pb-2">
              <span className="w-[148px]">{picker}</span>
              {badge}
              <span
                className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2"
                data-toolbar-end=""
              >
                {displayOptions}
              </span>
            </div>
            <div className="flex px-[18px] pb-3" data-toolbar-below="">
              {areaChips}
            </div>
            <p className="m-0 px-[18px] pb-4 text-[14px] text-text-2">
              {t("explore.processMap.noStages", { stream: stream.valueStream.name })}
            </p>
            {panel}
          </>
        ) : (
          <div className="flex flex-col gap-0 border-border border-t">
            <DiagramPanel
              graph={graph}
              state={
                <StateMessage
                  key={JSON.stringify(request)}
                  loading={view.isPending}
                  error={view.error}
                  step="view"
                />
              }
              computing={view.isPlaceholderData ? JSON.stringify(request) : undefined}
              label={title}
              selection={selection}
              onSelect={onSelect}
              onOpen={onOpen}
              hint={t("explore.processMap.hint")}
              processMapCorner={picker}
              {...(showsComments && commentCounts.data !== undefined
                ? { processComments: commentCounts.data.open }
                : {})}
              // The grid fills the card edge to edge; the zoom controls stand bottom right, clear of
              // the band and row names on the left.
              fitPadding={0}
              controlsPosition="bottom-right"
              presentation={{
                title: `${title} · ${stream?.valueStream.name ?? ""}`,
                controls: presentationControls,
              }}
              // Row 1: the badge, then at the right the display options before „Legende“; row 2:
              // the area chips, whose width grows with the departments (#463).
              toolbar={badge}
              toolbarEnd={displayOptions}
              toolbarBelow={areaChips}
              // A map with few rows (a fresh value stream) keeps no tall blank below its bands.
              minHeight={280}
              // The height follows the card's width: a map scaled down to fit leaves no blank.
              {...(cardWidth?.canvas === undefined ? {} : { canvasWidth: cardWidth.canvas })}
              // As tall as the map at its whole width, never capped by the window: the page
              // scrolls past a long map instead of the canvas shrinking it (#265).
              heightFollowsGraph
              // The whole width of a value stream's eight stages on a laptop, the cards still
              // readable; a map wider than the canvas (a phone) starts at its left edge and pans.
              minFitZoom={PROCESS_MAP_MIN_ZOOM}
              fitFill="width"
              fitFrom={[0]}
              className="flex-1 rounded-none border-0"
            />
            {selection !== null && graph !== undefined && (
              <SelectionDetails
                graph={graph}
                model={model}
                process={selection as ProcessKey}
                streamName={stream?.valueStream.name ?? ""}
                currentRef={currentRef}
                expert={audience === "expert"}
                onClose={() => onSelect(null)}
              />
            )}
            {panel}
          </div>
        )}
      </MapFrame>
    </ColourProfileProvider>
  );
}

/**
 * How many processes of the map's rows and „Nicht zugeordnet“ are approved (#402): the count
 * line's „davon 3 abgestimmt“, counted as the line's processes are (no band).
 */
export function approvedOnMap(graph: ViewGraph | undefined): number {
  const statuses = graph?.processMap?.reviewStatuses ?? {};
  return (graph?.nodes ?? []).filter(
    (node) =>
      node.kind === "process" &&
      node.parent !== PROCESS_MAP_MANAGEMENT_ID &&
      node.parent !== PROCESS_MAP_SUPPORT_ID &&
      statuses[node.id] === "approved",
  ).length;
}

/** „Einfärben nach“ of the map (#402): Standard, Status, Lebenszyklus or Abteilung. */
function MapColorControl(props: {
  readonly value: ProcessMapColorBy;
  readonly onChange: (value: ProcessMapColorBy) => void;
}) {
  const { t } = useTranslation();
  const label = t("explore.landscape.colorBy");
  const labels: Readonly<Record<ProcessMapColorBy, string>> = {
    standard: t("explore.landscape.standard"),
    reviewStatus: t("wellKnownProperty.review_status", { ns: "enums" }),
    lifecycle: t("wellKnownProperty.lifecycle", { ns: "enums" }),
    department: t("views.processMap.colour.department"),
  };
  return (
    <span
      className="inline-flex items-center gap-2 whitespace-nowrap text-[13px] text-text-3"
      data-process-map-color=""
    >
      {label}
      <FilterSelect
        label={label}
        value={props.value}
        options={PROCESS_MAP_COLOR_BY.map((value) => ({ value, label: labels[value] }))}
        parse={(value) => PROCESS_MAP_COLOR_BY.find((option) => option === value)}
        onChange={(value) => {
          if (value !== undefined) props.onChange(value);
        }}
      />
    </span>
  );
}

/** The canvas's width is rounded down to this step, so a resize lays the map out less often. */
const CARD_WIDTH_STEP = 8;

/**
 * The width the map's canvas has (#250): the page's content column (`main#content` without its
 * padding), measured before the first paint and again when it resizes, less the card's 1px border
 * on each side, rounded down to `CARD_WIDTH_STEP`. The grid fills it edge to edge (`fitPadding`
 * 0), so it is also what the layout fills. `undefined` until measured; `{}` where nothing is laid
 * out (jsdom): the layout's natural width.
 */
function useCardWidth(): { readonly canvas?: number } | undefined {
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const content = document.getElementById("content");
    const measure = () => {
      if (content === null) return setWidth(0);
      const style = getComputedStyle(content);
      const padding =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      setWidth(Math.max(0, Math.floor(content.clientWidth - padding)));
    };
    measure();
    if (content === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return useMemo(() => {
    if (width === undefined) return undefined;
    const canvas = width - 2;
    if (canvas <= 0) return {};
    return { canvas: Math.floor(canvas / CARD_WIDTH_STEP) * CARD_WIDTH_STEP };
  }, [width]);
}

/**
 * The map's card on the page (#265): no heading row of its own, since the page's header carries
 * the title, the stream's facts and the buttons, as on Landschaft. The card is no region of its
 * own: the diagram panel inside it is the region named „Prozesslandkarte“, and two regions of one
 * name would leave assistive technology guessing.
 */
function MapFrame(props: { readonly children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface" data-process-map="">
      {props.children}
    </div>
  );
}

/**
 * The value stream picker in the map's top-left corner: a select as wide as the corner, the
 * stream's name in semibold (also with one stream, so the map says which it shows).
 */
function StreamPicker(props: {
  readonly label: string;
  readonly streams: readonly { readonly value: string; readonly label: string }[];
  readonly stream: string | undefined;
  readonly onStream: (value: string) => void;
}) {
  return (
    <select
      aria-label={props.label}
      value={props.stream ?? ""}
      onChange={(event) => props.onStream(event.currentTarget.value)}
      className="block h-8 w-full min-w-0 cursor-pointer truncate rounded-lg border border-border-input bg-surface px-2 font-semibold text-[13px] text-text"
      data-process-map-stream=""
    >
      {props.streams.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The area chips: „Bereich“ and one chip per area, on a row of their own (#463). Only the chips
 * wrap, inside their track; „Bereich“ stays at the row's start.
 */
function MapAreaChips(props: {
  readonly model: CompanyModel;
  readonly areas: readonly OrgKey[];
  readonly area: OrgKey | undefined;
  readonly onArea: (value: OrgKey | undefined) => void;
}) {
  const { t } = useTranslation();
  const chips: readonly { readonly value: OrgKey | undefined; readonly label: string }[] = [
    { value: undefined, label: t("explore.processMap.areaAll") },
    ...props.areas.map((key) => ({ value: key, label: nameOf(props.model, key) })),
    // An area from the address that is no chip (a sub-department) still shows as chosen.
    ...(props.area !== undefined && !props.areas.includes(props.area)
      ? [{ value: props.area, label: nameOf(props.model, props.area) }]
      : []),
  ];
  return (
    <div className="flex min-w-0 items-center" data-process-map-filters="">
      <fieldset className="m-0 flex min-w-0 items-center gap-2 border-0 p-0">
        <legend className="float-left mr-2 shrink-0 p-0 text-[13px] text-text-3">
          {t("explore.processMap.area")}
        </legend>
        <span className="inline-flex min-w-0 flex-wrap gap-0.5 rounded-xl bg-track p-[3px]">
          {chips.map((chip) => {
            const active = chip.value === props.area;
            return (
              <button
                key={chip.value ?? "all"}
                type="button"
                aria-pressed={active}
                onClick={() => props.onArea(chip.value)}
                className={cn(
                  "inline-flex min-h-8 cursor-pointer items-center rounded-lg px-3 text-[13px]",
                  active
                    ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                    : "text-text-2 hover:text-text",
                )}
              >
                {chip.label}
              </button>
            );
          })}
        </span>
      </fieldset>
    </div>
  );
}

/** „Hinweise aus Datenflüssen“: the hint edges on or off (not for Management). */
function MapHintsSwitch(props: {
  readonly checked: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-text-2"
      data-process-map-hints=""
    >
      <input
        id={id}
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
        className="size-4 accent-[var(--c4v-accent-fill)]"
      />
      {t("explore.processMap.hints")}
    </label>
  );
}

/** The selected process: where it sits, what comes before and after it, and its hints. */
function SelectionDetails(props: {
  readonly graph: ViewGraph;
  readonly model: CompanyModel;
  readonly process: ProcessKey;
  readonly streamName: string;
  readonly currentRef: string;
  readonly expert: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const map = props.graph.processMap;
  const relation: ViewProcessRelations | undefined = map?.relations.find(
    (entry) => entry.process === props.process,
  );
  if (map === undefined || relation === undefined) return null;
  const name = (key: string) => map.refs[key]?.name ?? nameOf(props.model, key);
  const department = (key: ProcessKey) => {
    const owner = map.departments[key];
    return owner === undefined ? "" : name(owner);
  };
  const column = map.columns[props.process];
  const stage =
    column === undefined ? t("explore.processMap.unplaced") : name(map.stages[column] as string);
  const link = (key: ProcessKey) => (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref: props.currentRef, id: dslPath(key) }}
      className="font-semibold"
    >
      {name(key)}
    </Link>
  );
  const list = (
    heading: string,
    tag: string,
    keys: readonly ProcessKey[],
    none: string,
    marker: "predecessor" | "followUp",
  ) => (
    <div className="flex min-w-0 flex-col gap-1" data-process-relation={marker}>
      <h3 className="m-0 font-semibold text-[13px] text-text-3">
        {heading} <span aria-hidden="true">{tag}</span>
      </h3>
      {keys.length === 0 ? (
        <p className="m-0 text-[13px] text-text-3">{none}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[14px]">
          {keys.map((key) => (
            <li key={key}>
              {link(key)} <span className="text-text-3">· {department(key)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <section
      aria-label={t("explore.processMap.details", { name: name(props.process) })}
      className="flex flex-wrap items-start gap-x-8 gap-y-3 border-border border-t bg-surface-subtle px-[18px] py-3.5"
      data-process-details=""
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="m-0 text-[13px] text-text-3">
          {t("explore.processMap.place", {
            stream: props.streamName,
            stage,
            department: department(props.process),
          })}
        </p>
        <h3 className="m-0 font-semibold text-base">{name(props.process)}</h3>
        {props.expert && (
          <code className="font-mono text-[12px] text-text-muted">{props.process}</code>
        )}
        <span className="flex flex-wrap gap-2">
          <Button asChild>
            <Link
              to="/r/$ref/process/$id"
              params={{ ref: props.currentRef, id: dslPath(props.process) }}
            >
              {t("explore.processMap.open")}
            </Link>
          </Button>
          <Button onClick={props.onClose}>{t("explore.processMap.clear")}</Button>
        </span>
      </div>
      {list(
        t("explore.processMap.predecessors"),
        "←",
        relation.predecessors,
        t("explore.processMap.starts"),
        "predecessor",
      )}
      {list(
        t("explore.processMap.followUps"),
        "→",
        relation.followUps,
        t("explore.processMap.ends"),
        "followUp",
      )}
      {relation.hints.length > 0 && (
        <div className="flex min-w-0 max-w-[420px] flex-col gap-1" data-process-relation="hint">
          <h3 className="m-0 font-semibold text-[13px] text-info-text">
            {t("explore.processMap.hintTitle")}
          </h3>
          {relation.hints.map((hint) => (
            <p key={hint.process} className="m-0 text-[13px] text-text-2">
              {t("explore.processMap.hintText", {
                process: name(hint.process),
                department: department(hint.process),
                data: hint.data.map((key) => name(key)).join(", "),
              })}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
