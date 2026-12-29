/**
 * Company landscape with drill-down (docs/product/views.md §1; Main design): L0 company with KPIs
 * and the grouping switch (ISA-95 level, department, site), L1 department or site, L2 system
 * context, L3 system parts. Opening an item drills down (`drillDown`); the level is in the URL.
 * Click-through: groups collapse and expand (`collapsed` in the URL; absent, the
 * audience's default: the overview of collapsed groups for Management), every item with a deeper
 * view has the open button, the header is a breadcrumb, and a selection's details open as a
 * sheet beside the diagram panel.
 * On a scenario, or with `compare`, the scenario diff view (Scenario design): "Änderungen
 * zeigen" draws the change overlay of the comparison, the chip's side list lists it. The filter bar
 * narrows the landscape (`filters.ts`), "Auffälligkeiten" lists the findings under L0, and
 * "Präsentieren" shows the page full screen.
 * Answers: "Einfärben nach" colours the cards by a system property (`colorBy`,
 * `property`), a selected interface line opens the interfaces behind it (`EdgeSheet`), and a
 * card's sheet offers "Umfeld zeigen", the card's neighbourhood (`around`, `steps`).
 */
import { ColourProfileProvider, READABLE_ZOOM } from "@c4visual/diagram-ui";
import {
  itemElement,
  type LandscapeRequest,
  type SystemParts,
  type ViewGraph,
} from "@c4visual/views";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { REF_KIND_LABELS, refDisplayKind } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import { useColourProfile } from "../../preferences/colour-profile";
import { diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { ElementPanel } from "../element/element-panel";
import { GraphExportMenu } from "../export/export-menu";
import { ImportButton } from "../import/import-provider";
import {
  ChangeOverlayProblem,
  ShowChangesButton,
  useChangeOverlay,
} from "../scenarios/change-overlay";
import { ComparisonPanel } from "../scenarios/comparison-panel";
import { FORK_CHOICE } from "../scenarios/scenarios";
import { UploadButton } from "../upload/upload-provider";
import { type Compiled, useCompiled } from "../views/compiled";
import { type FindingCardData, FindingCards } from "../views/finding-cards";
import { findingCategory, findingTarget, landscapeFindings } from "../views/findings";
import { PresentationFrame, PresentButton } from "../views/presentation";
import { findElement, nameOf } from "../views/text";
import { Segmented } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, StateMessage, useOpenView } from "../views/view-frame";
import {
  ColourProfileControl,
  LandscapeColorControl,
  landscapeColoring,
  NeighbourhoodControls,
} from "./answer-controls";
import { deeperView, drillDown, isGhost, openableItems } from "./drill-down";
import { EdgeSheet, interfaceEdge } from "./edge-sheet";
import { LandscapeFilterBar } from "./filter-bar";
import { type FilterSearch, filterSearch, viewFilters, withoutFilters } from "./filters";
import { KpiRow } from "./kpi-row";
import {
  collapsedForGrouping,
  collapsedRequest,
  collapsedSearch,
  colorSearch,
  comparisonSearch,
  DEFAULT_GROUPING,
  effectiveLevel,
  type LandscapeSearch,
  toggledCollapsed,
} from "./landscape-search";

type PartsChoice = "context" | SystemParts;

export function LandscapePage(props: {
  readonly currentRef: string;
  readonly search: LandscapeSearch;
}) {
  const { currentRef, search } = props;
  const { t } = useTranslation();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const openView = useOpenView(currentRef);
  const compiled = useCompiled(currentRef);
  const overlay = useChangeOverlay(
    currentRef,
    compiled.data,
    search.compare,
    search.changes === true,
  );
  const { comparison, query: compare, showChanges, changes } = overlay;
  const level = effectiveLevel(search);
  const grouping = search.grouping ?? DEFAULT_GROUPING;
  const focus = level === "L0" ? undefined : search.focus;
  const { site, department, category, tag, origin, lifecycle, criticality } = search;
  const filters = useMemo(
    () => viewFilters({ site, department, category, tag, origin, lifecycle, criticality }),
    [site, department, category, tag, origin, lifecycle, criticality],
  );

  // A property the select does not offer colours nothing: Standard.
  const model = compiled.data?.model;
  const colourProfile = useColourProfile();
  const { colorBy, property } = search;
  const coloring = useMemo(
    () => (model === undefined ? undefined : landscapeColoring(model, { colorBy, property })),
    [model, colorBy, property],
  );
  const request = useMemo(
    (): LandscapeRequest => ({
      type: "landscape",
      level,
      grouping,
      ...(focus === undefined ? {} : { focus }),
      ...(level === "L3" && search.parts !== undefined ? { parts: search.parts } : {}),
      collapsed: collapsedRequest(search.collapsed),
      ...(search.around === undefined
        ? {}
        : { around: search.around, ...(search.steps === 2 ? { steps: 2 as const } : {}) }),
      ...(coloring ?? {}),
      audience: viewAudience(audience),
      filters,
      ref: currentRef,
    }),
    [
      level,
      grouping,
      focus,
      search.parts,
      search.collapsed,
      search.around,
      search.steps,
      coloring,
      audience,
      filters,
      currentRef,
    ],
  );
  const view = useViewGraph(compiled.data, request, changes === undefined ? {} : { changes });
  const [selection, setSelection] = useState<string | null>(null);
  const graph = view.data;
  const selectedKey =
    graph !== undefined && selection !== null ? itemElement(graph, selection) : undefined;
  // An interface line, a bundle included, opens the interfaces behind it, not one element.
  const selectedEdge = interfaceEdge(graph, selection);

  const setSearch = (next: LandscapeSearch) =>
    navigate({ to: "/r/$ref/landscape", params: { ref: currentRef }, search: next });

  const listOpen = comparison !== undefined && search.changeList === true;
  // The element panel and the side list are exclusive (the designs draw one of them at a time):
  // opening the list clears the selection, selecting an element closes the list.
  useEffect(() => {
    if (listOpen) setSelection(null);
  }, [listOpen]);
  // The L3 parts shown when the URL names none (by audience); opening a system's parts names none.
  const defaultParts: SystemParts = audience === "expert" ? "technical" : "functional";
  // The items with a deeper view get the open button; ghosts lead nowhere.
  const openable = useMemo(
    () =>
      model === undefined || graph === undefined
        ? undefined
        : openableItems(model, graph, { level, focus, parts: defaultParts }),
    [model, graph, level, focus, defaultParts],
  );
  // Closing the sheet gives the keyboard focus back to the card or line it described.
  const diagram = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => {
    const id = selection;
    setSelection(null);
    if (id === null) return;
    for (const item of diagram.current?.querySelectorAll<HTMLElement | SVGElement>(
      ".react-flow__node, .react-flow__edge",
    ) ?? []) {
      if (item.dataset.id === id) item.focus({ preventScroll: true });
    }
  }, [selection]);
  // A ghost's key is only in the base: it opens no element panel and leads nowhere.
  const onSelect = (id: string | null) => {
    const next = id !== null && graph !== undefined && isGhost(graph, id) ? null : id;
    setSelection(next);
    if (next !== null && listOpen) void setSearch({ ...search, changeList: undefined });
  };
  const onOpen = (id: string) => {
    if (compiled.data === undefined || graph === undefined || isGhost(graph, id)) return;
    const target = drillDown(compiled.data.model, graph, id, { level, focus });
    if (target === undefined) return;
    setSelection(null);
    if (target.view === "landscape") {
      void setSearch({
        ...target.search,
        grouping: search.grouping,
        ...collapsedSearch(search),
        ...colorSearch(search),
        ...comparisonSearch(search),
        ...filterSearch(search),
      });
    } else void openView(target);
  };
  const onToggleGroup = (id: string) => {
    if (graph === undefined) return;
    void setSearch({ ...search, collapsed: toggledCollapsed(graph, id) });
  };

  const partsChoice: PartsChoice = level === "L3" ? (search.parts ?? defaultParts) : "context";
  const partsOptions = [
    { value: "context" as const, label: t("explore.landscape.parts.context") },
    { value: "functional" as const, label: t("explore.landscape.parts.functional") },
    ...(audience === "expert"
      ? [{ value: "technical" as const, label: t("explore.landscape.parts.technical") }]
      : []),
  ];

  const levelActions =
    level === "L2" || level === "L3" ? (
      <Segmented
        label={t("explore.landscape.parts.label")}
        options={partsOptions}
        value={partsChoice}
        onChange={(choice) =>
          void setSearch({
            ...search,
            // Another level is another view: the neighbourhood is not carried, as on a drill-down.
            around: undefined,
            steps: undefined,
            level: choice === "context" ? "L2" : "L3",
            ...(choice === "context" ? { parts: undefined } : { parts: choice }),
          })
        }
      />
    ) : (
      <Segmented
        label={t("explore.landscape.grouping.label")}
        options={[
          { value: "isa95", label: t("explore.landscape.grouping.isa95") },
          { value: "department", label: t("explore.landscape.grouping.department") },
          { value: "site", label: t("explore.landscape.grouping.site") },
        ]}
        value={grouping}
        onChange={(value) =>
          void setSearch({
            ...search,
            grouping: value,
            // Collapsed groups survive the switch only where the new grouping draws them.
            collapsed: collapsedForGrouping(search.collapsed, value, (key) =>
              model === undefined ? undefined : findElement(model, key)?.kind,
            ),
          })
        }
      />
    );
  // The primary "Hochladen" of the Expert design's system context; only for KeyUsers and up on a
  // ref that takes uploads (`UploadButton` renders nothing otherwise).
  // "Änderungen zeigen" (Scenario design) sits between the grouping control and the upload; the
  // secondary "Aus Tabelle übernehmen" (Experts and admins in Expert mode) right beside it.
  const actions = (
    <>
      {levelActions}
      {comparison !== undefined && (
        <ShowChangesButton
          pressed={showChanges}
          onToggle={() => void setSearch({ ...search, changes: showChanges ? undefined : true })}
        />
      )}
      <GraphExportMenu
        compiled={compiled.data}
        currentRef={currentRef}
        graph={graph}
        title={`${t("shell.pages.landscape")}${focus === undefined || model === undefined ? "" : ` · ${nameOf(model, focus)}`}`}
        fileName={t("export.fileName.landscape")}
        disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
      />
      <PresentButton />
      <ImportButton />
      <UploadButton />
    </>
  );
  // A filter change keeps the place and the comparison; the filters are replaced as a whole.
  const setFilters = (change: FilterSearch) => {
    void setSearch({ ...withoutFilters(search), ...filterSearch(change) });
  };
  // The sheet's primary button: the selection's deeper view, "Systemkontext" for a system's
  // context, "Öffnen" for every other one; none for an item that only has its element page.
  const panelAction = (id: string) => {
    if (model === undefined || graph === undefined) return undefined;
    const target = deeperView(model, graph, id, { level, focus, parts: defaultParts });
    if (target === undefined) return undefined;
    const context = target.view === "landscape" && target.search.level === "L2";
    return {
      label: t(context ? "explore.element.links.systemContext" : "explore.landscape.open"),
      onClick: () => onOpen(id),
    };
  };
  // "Umfeld zeigen": a card, not a group or a summary, that is not the centre already.
  const neighbourhoodAction = (id: string) => {
    const node = graph?.nodes.find((candidate) => candidate.id === id);
    if (node === undefined || node.summary !== undefined || search.around === node.element) {
      return undefined;
    }
    return {
      label: t("explore.landscape.showNeighbourhood"),
      onClick: () => void setSearch({ ...search, around: node.element }),
    };
  };
  const states = (
    <StateMessage
      loading={compiled.isPending}
      error={compiled.error}
      step="model"
      currentRef={currentRef}
      offerDemo
    />
  );
  const heading = useLandscapeHeading({
    compiled: compiled.data,
    currentRef,
    search,
    defaultParts,
  });
  const comparisonPanel = listOpen && (
    <ComparisonPanel
      currentRef={currentRef}
      comparison={comparison}
      query={compare}
      compiled={compiled.data}
      onPick={(choice) =>
        void setSearch({ ...search, compare: choice === FORK_CHOICE ? undefined : choice })
      }
      onClose={() => void setSearch({ ...search, changeList: undefined })}
    />
  );
  return (
    // The user's colour profile for the cards, legends and exports of „Einfärben nach“ (ADR-0039).
    <ColourProfileProvider colours={colourProfile.colours}>
      <PresentationFrame>
        <LandscapeHeader heading={heading} actions={actions} />
        <ChangeOverlayProblem overlay={overlay} currentRef={currentRef} />
        {level === "L0" && compiled.data !== undefined && (
          <KpiRow compiled={compiled.data} currentRef={currentRef} />
        )}
        {/* One panel and toolbar across pending, failed and completed layout.
          The comparison list stays beside model/loading states too. */}
        <div ref={diagram} className="flex flex-wrap items-start gap-5">
          <div className="min-w-0 flex-[999_1_640px]">
            {states}
            {compiled.data !== undefined && (
              // The details sheet stands beside the panel's frame, below it in a narrow row.
              <div className="flex flex-wrap items-start gap-5">
                <DiagramPanel
                  graph={view.error === null ? graph : undefined}
                  state={
                    <StateMessage
                      key={JSON.stringify(request)}
                      loading={view.isPending}
                      error={view.error}
                      step="view"
                    />
                  }
                  // The view before stays while the next one is computed; the header row says so.
                  computing={view.isPlaceholderData ? JSON.stringify(request) : undefined}
                  label={t("explore.landscape.diagram")}
                  selection={selection}
                  onSelect={onSelect}
                  onOpen={onOpen}
                  openable={openable}
                  onToggleGroup={onToggleGroup}
                  edgesFocusable
                  hint={t("explore.landscape.hint")}
                  presentation={heading}
                  toolbar={
                    <>
                      <LandscapeFilterBar
                        model={compiled.data.model}
                        search={search}
                        onChange={setFilters}
                      />
                      <LandscapeColorControl
                        model={compiled.data.model}
                        search={search}
                        onChange={(next) => void setSearch(next)}
                      />
                      <ColourProfileControl model={compiled.data.model} search={search} />
                      <NeighbourhoodControls
                        search={search}
                        graph={view.isPlaceholderData || view.error !== null ? undefined : graph}
                        onChange={(next) => void setSearch(next)}
                      />
                      <CollapseButtons
                        graph={view.isPlaceholderData || view.error !== null ? undefined : graph}
                        onChange={(collapsed) => void setSearch({ ...search, collapsed })}
                      />
                    </>
                  }
                  minHeight={level === "L0" ? 560 : 420}
                  // The landscape starts with readable cards and is panned; Fit shows all of it.
                  minFitZoom={READABLE_ZOOM}
                  // The details beside the diagram's frame (#449), in the comparison list's place.
                  side={
                    listOpen || selection === null ? undefined : selectedEdge !== undefined ? (
                      <EdgeSheet
                        edge={selectedEdge}
                        model={compiled.data.model}
                        diagnostics={compiled.data.diagnostics}
                        currentRef={currentRef}
                        onClose={closePanel}
                      />
                    ) : (
                      selectedKey !== undefined && (
                        <ElementPanel
                          elementKey={selectedKey}
                          model={compiled.data.model}
                          stepSequences={compiled.data.stepSequences}
                          diagnostics={compiled.data.diagnostics}
                          currentRef={currentRef}
                          onClose={closePanel}
                          sheet
                          action={panelAction(selection)}
                          secondaryAction={neighbourhoodAction(selection)}
                        />
                      )
                    )
                  }
                />
              </div>
            )}
          </div>
          {comparisonPanel}
        </div>
        {level === "L0" && compiled.data !== undefined && (
          <LandscapeFindings compiled={compiled.data} currentRef={currentRef} />
        )}
      </PresentationFrame>
    </ColourProfileProvider>
  );
}

/** The landscape's heading: its title, the subtitle and, below L0, the breadcrumb. */
interface LandscapeHeading {
  readonly title: string;
  readonly subtitle?: string;
  readonly trail?: React.ReactNode;
}

/**
 * The page header's heading, also the presentation bar's title and breadcrumb (the focus mode's
 * bar names the view as its header does).
 */
function useLandscapeHeading(props: {
  readonly compiled: Compiled | undefined;
  readonly currentRef: string;
  readonly search: LandscapeSearch;
  /** The L3 parts shown when the URL names none (by audience). */
  readonly defaultParts: SystemParts;
}): LandscapeHeading {
  const { t, i18n } = useTranslation();
  const refs = useRefs();
  const level = effectiveLevel(props.search);
  const model = props.compiled?.model;
  const focus =
    level === "L0" || model === undefined || props.search.focus === undefined
      ? undefined
      : findElement(model, props.search.focus);

  if (level === "L0" || focus === undefined) {
    const parts: string[] = [];
    if (model !== undefined) {
      const company = Object.values(model.elements).find((element) => element?.kind === "company");
      if (company !== undefined) parts.push(company.name);
      const count = (kind: string) =>
        Object.values(model.elements).filter((element) => element?.kind === kind).length;
      parts.push(t("explore.landscape.departments", { count: count("department") }));
      parts.push(t("explore.landscape.sites", { count: count("site") }));
      const info = refs.data?.refs.find((ref) => ref.name === props.currentRef);
      const kind = refDisplayKind(props.currentRef);
      if (info !== undefined && kind !== undefined && kind !== "commit") {
        const date = new Intl.DateTimeFormat(i18n.language === "en" ? "en-GB" : "de-DE", {
          dateStyle: "long",
        }).format(new Date(info.committedAt));
        parts.push(t("explore.landscape.asOf", { kind: t(REF_KIND_LABELS[kind]), date }));
      }
    }
    return {
      title: t("shell.pages.landscape"),
      ...(parts.length > 0 ? { subtitle: parts.join(" · ") } : {}),
    };
  }

  // The breadcrumb: Landschaft › Vertrieb (L1), Landschaft › ERP (L2), Landschaft ›
  // ERP › Module or Technik (L3). Every step is a link; the comparison, the filters, the
  // grouping and the collapsed groups go along.
  const kept = {
    ...(props.search.grouping === undefined ? {} : { grouping: props.search.grouping }),
    ...collapsedSearch(props.search),
    ...colorSearch(props.search),
    ...comparisonSearch(props.search),
    ...filterSearch(props.search),
  };
  const technical = (props.search.parts ?? props.defaultParts) === "technical";
  const steps: { readonly label: string; readonly search: LandscapeSearch }[] = [
    { label: t("nav.landscape"), search: kept },
    {
      label: focus.name,
      search: { ...kept, level: level === "L1" ? "L1" : "L2", focus: focus.key },
    },
    ...(level === "L3"
      ? [
          {
            label: t(
              technical
                ? "explore.landscape.breadcrumb.technical"
                : "explore.landscape.breadcrumb.functional",
            ),
            search: { ...props.search },
          },
        ]
      : []),
  ];
  return {
    title: focus.name,
    ...(focus.description === undefined ? {} : { subtitle: focus.description }),
    trail: (
      <nav
        aria-label={t("explore.landscape.breadcrumb.label")}
        className="mb-1 text-[13px] text-text-muted"
      >
        <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
          {steps.map((step, index) => (
            <li key={step.label} className="flex items-center gap-x-1.5">
              {index > 0 && <span aria-hidden="true">›</span>}
              <Link
                to="/r/$ref/landscape"
                params={{ ref: props.currentRef }}
                search={step.search}
                // Only the step whose URL is this page's is current (the router would also
                // mark every step whose params the page's URL contains).
                activeOptions={{ exact: true }}
                aria-current={index === steps.length - 1 ? "page" : undefined}
                className={
                  index === steps.length - 1
                    ? "text-text-2 no-underline hover:underline"
                    : "text-text-muted no-underline hover:text-text hover:underline"
                }
              >
                {step.label}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
    ),
  };
}

function LandscapeHeader(props: {
  readonly heading: LandscapeHeading;
  readonly actions: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <PageHeader
      eyebrow={t("nav.landscape")}
      trail={props.heading.trail}
      title={props.heading.title}
      subtitle={props.heading.subtitle}
      actions={props.actions}
    />
  );
}

const TEXT_BUTTON =
  "cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover disabled:cursor-default disabled:text-text-muted disabled:no-underline";

/**
 * "Alle aufklappen" / "Alle zuklappen" beside the filters: text buttons, shown while the
 * view has a group that can collapse; each is disabled when it would change nothing.
 */
function CollapseButtons(props: {
  /** Before the first layout, both global choices work without waiting for group counts. */
  readonly graph?: ViewGraph;
  readonly onChange: (collapsed: "all" | "none") => void;
}) {
  const { t } = useTranslation();
  const groups = props.graph?.groups.filter((group) => group.collapsible === true);
  if (groups?.length === 0) return null;
  const collapsed = groups?.filter((group) => group.collapsed !== undefined).length;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-3">
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={collapsed === 0}
        onClick={() => props.onChange("none")}
      >
        {t("explore.landscape.expandAll")}
      </button>
      <button
        type="button"
        className={TEXT_BUTTON}
        disabled={groups !== undefined && collapsed === groups.length}
        onClick={() => props.onChange("all")}
      >
        {t("explore.landscape.collapseAll")}
      </button>
    </span>
  );
}

const TEXT_LINK = "text-[13px] text-accent underline hover:text-accent-hover";

/**
 * "Auffälligkeiten" (Main design): the header counts every finding of the ref by severity; the
 * cards are those of `landscapeFindings`, each a link to its view; "Alle Diagnosen" opens the list.
 */
function LandscapeFindings(props: { readonly compiled: Compiled; readonly currentRef: string }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const { model, diagnostics } = props.compiled;
  const labels = diagnosticLabels(model, audience);
  const capabilities = useAreas(props.currentRef).isOn("capabilities");
  const { cards, hidden } = useMemo(
    () => landscapeFindings(diagnostics, { capabilities }),
    [diagnostics, capabilities],
  );
  const counts = (["error", "warning", "info"] as const)
    .map((severity) => ({
      severity,
      count: diagnostics.filter((item) => item.severity === severity).length,
    }))
    .filter((entry) => entry.count > 0)
    .map((entry) => t(`review.diagnostics.count.${entry.severity}`, { count: entry.count }));
  const data = cards.map(
    (diagnostic, index): FindingCardData => ({
      id: `${index}`,
      tone: diagnostic.severity,
      label: t(`explore.findings.category.${findingCategory(diagnostic.code)}`),
      title:
        diagnostic.target === undefined
          ? t("review.diagnostics.workspace")
          : labels.element(diagnostic.target),
      technical: labels.technical && diagnostic.target !== undefined,
      meta: diagnosticMessage(locale, diagnostic, labels),
      target: findingTarget(model, diagnostic, {
        audience: viewAudience(audience),
        ref: props.currentRef,
      }),
    }),
  );
  return (
    <FindingCards
      title={t("explore.findings.title")}
      summary={counts.length > 0 ? counts.join(", ") : undefined}
      action={
        diagnostics.length > 0 ? (
          <Link to="/r/$ref/diagnostics" params={{ ref: props.currentRef }} className={TEXT_LINK}>
            {t("explore.findings.all")}
          </Link>
        ) : undefined
      }
      cards={data}
      empty={t(diagnostics.length === 0 ? "explore.findings.none" : "explore.findings.noCards")}
      footer={hidden > 0 ? t("explore.findings.more", { count: hidden }) : undefined}
      currentRef={props.currentRef}
    />
  );
}
