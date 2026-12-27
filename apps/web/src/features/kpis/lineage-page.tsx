/**
 * The lineage diagram („Herkunft der Zahl(en)“, `/r/$ref/kpis/$key/lineage`; untraced KPIs
 * collapsed): where the numbers of a
 * KPI or a report come from, in four lanes, Quelltabellen → DWH-Tabellen → Kennzahlen → Berichte
 * (`deriveLineage` of `packages/views`, laid out in the view worker). A page of its
 * own under Kennzahlen, opened by „Herkunft als Diagramm“ on the KPI page, the report page and the
 * table page; the breadcrumb „<Bericht oder Kennzahl> › Herkunft“ leads back. The diagram panel as
 * on Datenmodell: „Einfärben nach“ Standard or System with the colour profiles (ADR-0039),
 * „Exportieren“ (SVG, PNG, PDF) and „Präsentieren“ (the focus presentation with „Alles
 * einpassen“) in the header.
 *
 * A click on a KPI opens its own lineage, as a record opens its star on Datenmodell; a click on a
 * table or a report shows its details beside the diagram. The KPIs not yet traced to a source are
 * one grey card: a click on it or its chevron expands them into one card each (`untraced=expanded`),
 * a chevron on those collapses them again, and its open button leads to the coverage report behind
 * the „Bis zur Quelle belegt“ tile, „Herkunft der Kennzahlen“ on „Nicht belegt“, for a report
 * focus also filtered to the report.
 */
import { ColourProfileProvider, READABLE_ZOOM } from "@c4visual/diagram-ui";
import { isElementKey, parseElementKey } from "@c4visual/model";
import {
  itemElement,
  LINEAGE_UNTRACED_ID,
  type LineageRequest,
  lineageGroupId,
  type ViewGraph,
} from "@c4visual/views";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useAudience } from "../../preferences/audience-provider";
import { useColourProfile } from "../../preferences/colour-profile";
import { ElementPanel } from "../element/element-panel";
import { GraphExportMenu } from "../export/export-menu";
import { ColourProfileSelect } from "../landscape/answer-controls";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { PresentationFrame, PresentButton } from "../views/presentation";
import { findElement } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, StateMessage } from "../views/view-frame";
import { type LineageSearch, lineageColoring } from "./lineage-search";

const ROUTE = "/r/$ref/kpis/$key/lineage";

/** The kind of the page's key before the model has loaded: a report key reads „Bericht“. */
function kindOfKey(key: string): "measure" | "report" {
  return parseElementKey(key)?.namespace === "report" ? "report" : "measure";
}

/**
 * The cards a click opens instead of selecting: every KPI but the focus (its own lineage) and the
 * collapsed card of the untraced KPIs (the coverage report, by its open button).
 */
export function lineageTargets(graph: ViewGraph): Set<string> {
  return new Set(
    graph.nodes
      .filter(
        (node) =>
          node.id === LINEAGE_UNTRACED_ID ||
          (node.kind === "measure" && node.id !== graph.lineage?.focus),
      )
      .map((node) => node.id),
  );
}

export function LineagePage(props: {
  readonly currentRef: string;
  readonly elementKey: string;
  readonly search: LineageSearch;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const colourProfile = useColourProfile();
  const { currentRef, elementKey, search } = props;
  const { untraced } = search;
  // The URL's choice, which links keep, and the colouring it draws (System when absent).
  const colorParam = search.colorBy;
  const colorBy = lineageColoring(search);
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const found = model === undefined ? undefined : findElement(model, elementKey);
  const element = found?.kind === "measure" || found?.kind === "report" ? found : undefined;
  const kind = element?.kind ?? kindOfKey(elementKey);
  const focus = element?.key;

  const request = useMemo(
    (): LineageRequest | undefined =>
      focus === undefined
        ? undefined
        : {
            type: "lineage",
            focus,
            ...(colorBy === undefined ? {} : { colorBy }),
            ...(untraced === "expanded" ? { expandUntraced: true } : {}),
            audience: viewAudience(audience),
            filters: {},
            ref: currentRef,
          },
    [focus, colorBy, untraced, audience, currentRef],
  );
  const view = useViewGraph(compiled.data, request);
  const graph = view.error === null ? view.data : undefined;
  const shown = view.isPlaceholderData ? undefined : graph;
  const openable = useMemo(
    () => (shown === undefined ? undefined : lineageTargets(shown)),
    [shown],
  );
  const fitFrom = useMemo(() => (graph === undefined ? undefined : startLanes(graph)), [graph]);

  // The details beside the diagram belong to the picture they were chosen in.
  const [selected, setSelected] = useState<{ readonly focus: string; readonly id: string }>();
  const selection = selected !== undefined && selected.focus === elementKey ? selected.id : null;
  const selectedKey =
    graph !== undefined && selection !== null ? itemElement(graph, selection) : undefined;

  const go = (key: string, next: LineageSearch) =>
    void navigate({ to: ROUTE, params: { ref: currentRef, key }, search: next });
  const withColour = (next: LineageSearch = {}): LineageSearch => ({
    ...(colorParam === undefined ? {} : { colorBy: colorParam }),
    ...next,
  });
  const setUntraced = (expanded: boolean) =>
    go(elementKey, withColour(expanded ? { untraced: "expanded" } : {}));
  const openKpi = (key: string) => go(key, withColour());
  const onSelect = (id: string | null) => {
    if (id === LINEAGE_UNTRACED_ID) {
      setUntraced(true);
      return;
    }
    if (id !== null && id !== LINEAGE_UNTRACED_ID && openable?.has(id) === true) {
      openKpi(id);
      return;
    }
    setSelected(id === null ? undefined : { focus: elementKey, id });
  };
  // The chevrons: the collapsed card expands the untraced KPIs, one of their cards collapses them.
  const onToggle = (id: string) => setUntraced(id === LINEAGE_UNTRACED_ID);
  // Enter, a double click or an open button: a KPI its lineage, the collapsed card the coverage
  // report, a table its page, the report its page.
  const onOpen = (id: string) => {
    if (id === LINEAGE_UNTRACED_ID) {
      void navigate({
        to: "/r/$ref/kpis/origin",
        params: { ref: currentRef },
        search: {
          sourced: "no",
          ...(isElementKey(elementKey, "report") ? { report: elementKey } : {}),
        },
      });
      return;
    }
    const node = graph?.nodes.find((candidate) => candidate.id === id);
    if (node === undefined) return;
    if (node.kind === "measure" && node.id !== focus) openKpi(node.element);
    else if (node.kind === "measure" || node.kind === "report") {
      void navigate({ to: "/r/$ref/kpis/$key", params: { ref: currentRef, key: node.element } });
    } else if (node.kind === "table") {
      void navigate({
        to: "/r/$ref/e/data-sources/$key",
        params: { ref: currentRef, key: node.element },
      });
    }
  };

  const title = t(`explore.lineage.title.${kind}`);
  const name = element?.name ?? elementKey;
  const trail = <LineageTrail currentRef={currentRef} elementKey={elementKey} name={name} />;
  return (
    // The user's colour profile for the cards, legends and exports of „Einfärben nach“ (ADR-0039).
    <ColourProfileProvider colours={colourProfile.colours}>
      <PresentationFrame>
        <PageHeader
          eyebrow={t("nav.kpis")}
          trail={trail}
          title={title}
          documentTitle={`${t("explore.lineage.crumb")} · ${name}`}
          subtitle={t(`explore.lineage.subtitle.${kind}`)}
          actions={
            <>
              <GraphExportMenu
                compiled={compiled.data}
                currentRef={currentRef}
                graph={graph}
                title={`${title} · ${name}`}
                fileName={t("explore.lineage.fileName")}
                disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
              />
              <PresentButton />
            </>
          }
        />
        <div className="flex min-w-0 flex-col gap-4">
          <StateMessage
            loading={compiled.isPending}
            error={compiled.error}
            step="model"
            currentRef={currentRef}
          />
          {compiled.data !== undefined && element === undefined ? (
            <div className="rounded-xl border border-border bg-surface">
              <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
            </div>
          ) : (
            compiled.data !== undefined &&
            request !== undefined && (
              // A row, as on Datenmodell: the panel's flex basis is its width, never its height.
              <div className="flex flex-wrap items-start gap-5">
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
                  label={t("explore.lineage.diagram")}
                  selection={selection}
                  onSelect={onSelect}
                  onOpen={onOpen}
                  openable={openable}
                  onToggleGroup={onToggle}
                  hint={t("explore.lineage.hint")}
                  presentation={{ title, trail }}
                  toolbar={
                    <>
                      <LineageColorControl
                        value={colorBy}
                        onChange={(next) =>
                          go(elementKey, {
                            colorBy: next,
                            ...(untraced === undefined ? {} : { untraced }),
                          })
                        }
                      />
                      {colorBy !== undefined && <ColourProfileSelect />}
                    </>
                  }
                  minHeight={320}
                  // Readable cards, the whole width where it fits; „Alles einpassen“ shows all.
                  minFitZoom={READABLE_ZOOM}
                  fitFill="width"
                  fitFrom={fitFrom}
                  side={
                    selectedKey === undefined ? undefined : (
                      <ElementPanel
                        elementKey={selectedKey}
                        model={compiled.data.model}
                        stepSequences={compiled.data.stepSequences}
                        diagnostics={compiled.data.diagnostics}
                        currentRef={currentRef}
                        onClose={() => setSelected(undefined)}
                        sheet
                      />
                    )
                  }
                />
              </div>
            )
          )}
        </div>
      </PresentationFrame>
    </ColourProfileProvider>
  );
}

/**
 * Where a canvas too narrow for the whole drawing starts („Fit“): the left edge of each
 * lane from the left, the canvas taking the first from which the rest fits, never one right of
 * the focus's lane, so the focus and what it is drawn from show and the source tables are a pan
 * to the left.
 */
export function startLanes(graph: ViewGraph): readonly number[] {
  const focus = graph.lineage?.focus;
  const focusLane = graph.nodes.find((node) => node.id === focus)?.parent;
  const lanes: number[] = [];
  for (const stage of ["source", "dwh", "measure", "report"] as const) {
    const id = lineageGroupId(stage);
    const box = graph.groups.find((group) => group.id === id)?.layout;
    if (box !== undefined) lanes.push(box.x);
    if (id === focusLane) break;
  }
  return lanes;
}

/** „Monatsbericht Geschäftsführung › Herkunft“: the report or KPI is a link, Herkunft the page. */
function LineageTrail(props: {
  readonly currentRef: string;
  readonly elementKey: string;
  readonly name: string;
}): ReactNode {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("explore.lineage.breadcrumb")} className="mb-1 text-[13px] text-text-muted">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
        <li className="flex items-center gap-x-1.5">
          <Link
            to="/r/$ref/kpis/$key"
            params={{ ref: props.currentRef, key: props.elementKey }}
            className="text-text-muted no-underline hover:text-text hover:underline"
            data-lineage-focus-link=""
          >
            {props.name}
          </Link>
        </li>
        <li className="flex items-center gap-x-1.5">
          <span aria-hidden="true">›</span>
          <span aria-current="page" className="text-text-2">
            {t("explore.lineage.crumb")}
          </span>
        </li>
      </ol>
    </nav>
  );
}

/**
 * „Einfärben nach“: Standard or System, as the data model diagram's select. Either choice
 * stays in the URL, Standard as `colorBy=standard`.
 */
function LineageColorControl(props: {
  readonly value: "system" | undefined;
  readonly onChange: (value: "system" | "standard") => void;
}) {
  const { t } = useTranslation();
  const label = t("explore.landscape.colorBy");
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-text-3">
      {label}
      <FilterSelect
        label={label}
        value={props.value ?? "standard"}
        options={[
          { value: "standard", label: t("explore.landscape.standard") },
          { value: "system", label: t("views.lineage.colorBy.system") },
        ]}
        parse={(value) => (value === "system" || value === "standard" ? value : undefined)}
        onChange={(value) => {
          if (value !== undefined) props.onChange(value);
        }}
      />
    </span>
  );
}
