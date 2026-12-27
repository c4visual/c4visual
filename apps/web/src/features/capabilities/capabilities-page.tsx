/**
 * Capability heatmap (docs/product/views.md §4; Capabilities design): capability tiles coloured by
 * coverage, by the share of shadow IT, by a property of the capabilities or by a property of their
 * supporting systems (`colorBy` in the URL), in value-chain columns across the page's width.
 * Selecting a tile shows its supporting systems and processes in the element panel. "Was auffällt"
 * under the map lists its gaps, overlaps and the system it depends on most (`insights.ts`);
 * "Präsentieren" shows the page full screen. The property colourings draw Standard's default
 * colours and the user's colour profile, with „Farbprofil“ after „Einfärben nach“ once an admin
 * saved a profile (ADR-0039).
 */

import { ColourProfileProvider, fitRoom } from "@c4visual/diagram-ui";
import {
  type CompanyModel,
  capabilityCoverage,
  elementsOfKind,
  wellKnownProperty,
} from "@c4visual/model";
import {
  type CapabilityHeatmapRequest,
  type HeatmapColorBy,
  itemElement,
  type ViewGraph,
} from "@c4visual/views";
import { useNavigate } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { useWindowSize } from "../../lib/window-size";
import { useAudience } from "../../preferences/audience-provider";
import { useColourProfile } from "../../preferences/colour-profile";
import { diagnosticLabels } from "../diagnostics/render";
import { ElementPanel } from "../element/element-panel";
import { GraphExportMenu } from "../export/export-menu";
import { useImport } from "../import/import-provider";
import { ColourProfileSelect } from "../landscape/answer-controls";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { type FindingCardData, FindingCards } from "../views/finding-cards";
import { PresentationFrame, PresentButton, usePresenting } from "../views/presentation";
import { enumLabel, usePlainT } from "../views/text";
import { Segmented } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, diagramAreaHeight, StateMessage, useOpenView } from "../views/view-frame";
import { type CapabilityInsight, capabilityInsights } from "./insights";

export interface CapabilitiesSearch {
  /** Default `coverage`. */
  readonly colorBy?: HeatmapColorBy;
  /** The property key for `colorBy: "property"` and `"systemProperty"`. */
  readonly property?: string;
}

/**
 * `validateSearch` of the route. Every key is in the result, `undefined` when invalid: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseCapabilitiesSearch(search: Record<string, unknown>): CapabilitiesSearch {
  const colorBy =
    search.colorBy === "coverage" ||
    search.colorBy === "local" ||
    search.colorBy === "property" ||
    search.colorBy === "systemProperty"
      ? search.colorBy
      : undefined;
  const property =
    typeof search.property === "string" &&
    search.property.length > 0 &&
    search.property.length <= 100
      ? search.property
      : undefined;
  if (colorBy === "property" || colorBy === "systemProperty") {
    return property === undefined
      ? { colorBy: undefined, property: undefined }
      : { colorBy, property };
  }
  return { colorBy, property: undefined };
}

/** The property keys any capability sets, in code-unit order: the property colour-by options. */
export function capabilityProperties(model: CompanyModel): string[] {
  return propertyKeys(elementsOfKind(model, "capability"), "capability");
}

/**
 * The property keys any supporting system sets (a system in some capability's
 * `CapabilityCoverage.systems`), in code-unit order: the `systemProperty` colour-by options.
 */
export function supportingSystemProperties(model: CompanyModel): string[] {
  const systems = new Set(capabilityCoverage(model).flatMap((entry) => entry.systems));
  return propertyKeys(
    [...systems].flatMap((key) => model.elements[key] ?? []),
    "system",
  );
}

/**
 * The keys to colour by: every property the elements set, except the well-known ones (spec §5)
 * that hold a date, a number or an owner's name on `kind`. Those have a value per system, not a
 * handful of values a legend could list; the element panel shows them.
 */
function propertyKeys(
  elements: readonly { readonly properties: Record<string, string> }[],
  kind: "capability" | "system",
) {
  const keys = new Set<string>();
  for (const element of elements) {
    for (const key of Object.keys(element.properties)) {
      const type = wellKnownProperty(key, kind)?.type;
      if (type === undefined || type === "value") keys.add(key);
    }
  }
  return [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Counts of the summary bar: leaf capabilities, supported, gaps, overlaps. */
export function coverageCounts(graph: ViewGraph) {
  const parents = new Set(graph.nodes.map((node) => node.parent));
  const leaves = graph.nodes.filter((node) => node.kind === "capability" && !parents.has(node.id));
  const count = (coverage: string) =>
    leaves.filter((node) => node.details.coverage === coverage).length;
  return {
    capabilities: leaves.length,
    supported: count("single") + count("overlap"),
    gaps: count("gap"),
    overlaps: count("overlap"),
  };
}

/**
 * The smallest zoom the map starts with. The map is laid out for the
 * panel it is drawn in (`useMapCanvas`): the column count whose drawing fits it at the largest
 * zoom up to 1, the columns widened to fill its width at that zoom; where no count fits it whole
 * at the readable zoom (packages/views `CAPABILITY_READABLE_ZOOM`), as many columns as fit its
 * width at that zoom, panned down to. The canvas starts with the map's whole width (`fitFill`
 * "width"). Only a map whose single column is wider than the page starts smaller than that; then
 * it starts no smaller than this, from its left edge, and is panned, as the landscape is.
 * "Alles einpassen" shows all of it.
 */
export const CAPABILITY_MIN_ZOOM = 0.75;

/** The canvas's size is rounded down to this step, so a resize lays the map out less often. */
const MAP_SIZE_STEP = 8;

/** What the map is laid out for (`useMapCanvas`). */
interface MapCanvas {
  /** The diagram panel's width inside its 1px border (`canvasHeight`'s width). */
  readonly canvas?: number;
  /** What a fit shows of the panel (`fitRoom`): its width and the height the window leaves it. */
  readonly layout?: { readonly width: number; readonly height: number };
}

/**
 * The canvas the map is laid out for: across, the page's content column
 * (`main#content` without its padding), measured before the first paint and again when it
 * resizes (the window, the menu folding), less the panel's border; down, the most a diagram area
 * gets in the window (`diagramAreaHeight`). Each as a fit shows it (`fitRoom`), rounded down to
 * `MAP_SIZE_STEP`. `undefined` until measured, so the map is laid out once for the page; `{}`
 * where nothing is laid out (jsdom): the default canvas of packages/views.
 */
function useMapCanvas(): MapCanvas | undefined {
  const windowSize = useWindowSize();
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
  const windowHeight = windowSize?.height;
  return useMemo(() => {
    if (width === undefined) return undefined;
    // The panel's 1px border on both sides.
    const canvas = width - 2;
    if (canvas <= 0 || windowHeight === undefined || windowHeight <= 0) return {};
    const step = (size: number) => Math.floor(fitRoom(size) / MAP_SIZE_STEP) * MAP_SIZE_STEP;
    return {
      canvas,
      layout: { width: step(canvas), height: step(diagramAreaHeight(windowHeight)) },
    };
  }, [width, windowHeight]);
}

export function CapabilitiesPage(props: {
  readonly currentRef: string;
  readonly search: CapabilitiesSearch;
}) {
  const { currentRef, search } = props;
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const openView = useOpenView(currentRef);
  const compiled = useCompiled(currentRef);
  const colourProfile = useColourProfile();
  const properties = useMemo(
    () => (compiled.data === undefined ? [] : capabilityProperties(compiled.data.model)),
    [compiled.data],
  );
  const systemProperties = useMemo(
    () => (compiled.data === undefined ? [] : supportingSystemProperties(compiled.data.model)),
    [compiled.data],
  );
  const colorBy = search.colorBy ?? "coverage";
  const property =
    colorBy === "property" || colorBy === "systemProperty" ? search.property : undefined;

  const request = useMemo(
    (): CapabilityHeatmapRequest => ({
      type: "capabilityHeatmap",
      colorBy,
      ...(property === undefined ? {} : { property }),
      audience: viewAudience(audience),
      filters: {},
      ref: currentRef,
    }),
    [colorBy, property, audience, currentRef],
  );
  // Laid out once the panel's size is known: the value-chain columns fill it.
  const mapCanvas = useMapCanvas();
  const view = useViewGraph(
    compiled.data,
    mapCanvas === undefined ? undefined : request,
    mapCanvas?.layout === undefined ? {} : mapCanvas.layout,
  );
  const graph = view.data;
  const [selection, setSelection] = useState<string | null>(null);
  const selectedKey =
    graph !== undefined && selection !== null ? itemElement(graph, selection) : undefined;

  const choice =
    colorBy === "property" || colorBy === "systemProperty"
      ? `${colorBy}:${property ?? ""}`
      : colorBy;
  // The design's own names first, then the well-known properties' labels, else the key.
  const propertyLabel = (key: string) =>
    pt(`explore.capabilities.property.${key}`, {
      defaultValue: enumLabel(pt, "wellKnownProperty", key),
    });
  const options = [
    { value: "coverage", label: t("views.heatmap.colorBy.coverage") },
    { value: "local", label: t("views.heatmap.colorBy.local") },
    ...properties.map((key) => ({ value: `property:${key}`, label: propertyLabel(key) })),
    // A system property is named like the design's "Lebenszyklus"; "(Systeme)" only when a
    // capability property has the same key.
    ...systemProperties.map((key) => ({
      value: `systemProperty:${key}`,
      label: properties.includes(key)
        ? t("explore.capabilities.systemProperty", { property: propertyLabel(key) })
        : propertyLabel(key),
    })),
  ];
  const setChoice = (value: string) => {
    const next: CapabilitiesSearch = value.startsWith("property:")
      ? { colorBy: "property", property: value.slice("property:".length) }
      : value.startsWith("systemProperty:")
        ? { colorBy: "systemProperty", property: value.slice("systemProperty:".length) }
        : value === "local"
          ? { colorBy: "local" }
          : {};
    void navigate({ to: "/r/$ref/capabilities", params: { ref: currentRef }, search: next });
  };

  return (
    // Standard's default colours and the colour profile's for the property colourings.
    <ColourProfileProvider colours={colourProfile.colours}>
      <PresentationFrame>
        <PageHeader
          eyebrow={t("nav.capabilities")}
          title={t("shell.pages.capabilities")}
          subtitle={t("explore.capabilities.subtitle")}
          actions={
            <>
              {options.length > 4 ? (
                <div className="inline-flex items-center gap-2 text-[13px] text-text-3">
                  {t("explore.capabilities.colorBy")}
                  <FilterSelect
                    label={t("explore.capabilities.colorBy")}
                    options={options}
                    value={choice}
                    parse={(value) => value}
                    onChange={(value) => {
                      if (value !== undefined) setChoice(value);
                    }}
                  />
                </div>
              ) : (
                <Segmented
                  label={t("explore.capabilities.colorBy")}
                  options={options}
                  value={choice}
                  onChange={setChoice}
                />
              )}
              {(colorBy === "property" || colorBy === "systemProperty") && <ColourProfileSelect />}
              <GraphExportMenu
                compiled={compiled.data}
                currentRef={currentRef}
                graph={graph}
                title={t("shell.pages.capabilities")}
                fileName={t("export.fileName.capabilities")}
                disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
              />
              <PresentButton />
            </>
          }
        />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {compiled.data !== undefined && (
          <StateMessage loading={view.isPending} error={view.error} step="view" />
        )}
        {compiled.data !== undefined && graph !== undefined && view.error === null && (
          <>
            <CoverageBar graph={graph} />
            <div className="flex flex-wrap items-start gap-5">
              <DiagramPanel
                graph={graph}
                label={t("shell.pages.capabilities")}
                selection={selection}
                onSelect={setSelection}
                onOpen={(id) => {
                  const key = itemElement(graph, id);
                  if (key !== undefined) void openView({ view: "element", key });
                }}
                hint={t("explore.capabilities.hint")}
                presentation={{ title: t("shell.pages.capabilities") }}
                minHeight={420}
                minFitZoom={CAPABILITY_MIN_ZOOM}
                fitFill="width"
                {...(mapCanvas?.canvas === undefined ? {} : { canvasWidth: mapCanvas.canvas })}
              />
              {selectedKey !== undefined && (
                <ElementPanel
                  elementKey={selectedKey}
                  model={compiled.data.model}
                  stepSequences={compiled.data.stepSequences}
                  diagnostics={compiled.data.diagnostics}
                  currentRef={currentRef}
                  onClose={() => setSelection(null)}
                  className="max-w-[360px]"
                />
              )}
            </div>
            <CapabilityFindings model={compiled.data.model} currentRef={currentRef} />
          </>
        )}
      </PresentationFrame>
    </ColourProfileProvider>
  );
}

/** "Was auffällt" (Capabilities design): one card per insight, each a link to its element. */
function CapabilityFindings(props: { readonly model: CompanyModel; readonly currentRef: string }) {
  const { t, i18n } = useTranslation();
  const { audience } = useAudience();
  const { model } = props;
  const { insights, hidden } = useMemo(() => capabilityInsights(model), [model]);
  // A model without a capability map has no gaps to report: say that there is none yet.
  const none = useMemo(() => elementsOfKind(model, "capability").length === 0, [model]);
  const labels = diagnosticLabels(model, audience);
  const name = labels.element;
  const list = (keys: readonly string[]) =>
    new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(keys.map(name));
  const card = (insight: CapabilityInsight, index: number): FindingCardData => {
    switch (insight.kind) {
      case "gap":
        return {
          id: `${index}`,
          tone: "info",
          title: t("explore.capabilities.findings.gap.title", {
            capability: name(insight.capability),
          }),
          meta:
            insight.processes.length === 0
              ? t("explore.capabilities.findings.gap.none")
              : t("explore.capabilities.findings.gap.processes", {
                  processes: list(insight.processes),
                }),
          target: { view: "element", key: insight.capability },
        };
      case "overlap":
        return {
          id: `${index}`,
          tone: "neutral",
          title: t("explore.capabilities.findings.overlap.title", {
            capability: name(insight.capability),
            systems: list(insight.systems),
          }),
          meta: t("explore.capabilities.findings.overlap.meta"),
          target: { view: "element", key: insight.capability },
        };
      case "dependency":
        return {
          id: `${index}`,
          tone: "neutral",
          title: t("explore.capabilities.findings.dependency.title", {
            system: name(insight.system),
            count: insight.count,
            total: insight.total,
          }),
          meta: t("explore.capabilities.findings.dependency.meta"),
          target: { view: "landscape", search: { level: "L2", focus: insight.system } },
        };
    }
  };
  return (
    <FindingCards
      title={t("explore.capabilities.findings.title")}
      cards={insights.map(card)}
      empty={
        none ? (
          <>
            {t("explore.capabilities.findings.noCapabilities")}
            <StarterMapAction />
          </>
        ) : (
          t("explore.capabilities.findings.empty")
        )
      }
      footer={hidden > 0 ? t("explore.capabilities.findings.more", { count: hidden }) : undefined}
      currentRef={props.currentRef}
      variant="capabilities"
    />
  );
}

/**
 * "Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen": a secondary button under the empty
 * capability map's line, for whoever is offered the catalog import here (Experts and admins in
 * Expert mode on `main` or a scenario). It opens "Aus Tabelle übernehmen" on the starter map (five
 * areas, fifteen capabilities, no supporting systems), whose preview offers "Übernehmen" and "Als
 * Vorschlag speichern" as for any import. Not while presenting.
 */
function StarterMapAction() {
  const { t } = useTranslation();
  const { available, local, openStarter } = useImport();
  const presenting = usePresenting();
  if (!available || local || presenting) return null;
  return (
    <span className="mt-3 block">
      <Button onClick={openStarter}>{t("explore.capabilities.starter.action")}</Button>
    </span>
  );
}

/** The counts above the map: capabilities, supported, gaps (info), overlaps. */
function CoverageBar({ graph }: { readonly graph: ViewGraph }) {
  const { t } = useTranslation();
  const counts = coverageCounts(graph);
  const item = (value: number, label: string, info = false) => (
    <span>
      <b className={cn("text-[15px]", info && value > 0 ? "text-info-text" : "text-text")}>
        {value}
      </b>{" "}
      {label}
    </span>
  );
  return (
    <section
      aria-label={t("explore.capabilities.summary")}
      className="flex flex-wrap items-center gap-5 rounded-xl border border-border bg-surface px-[18px] py-3.5 text-[13px] text-text-3"
    >
      {item(
        counts.capabilities,
        t("explore.capabilities.counts.capabilities", { count: counts.capabilities }),
      )}
      {item(
        counts.supported,
        t("explore.capabilities.counts.supported", { count: counts.supported }),
      )}
      {item(counts.gaps, t("explore.capabilities.counts.gaps", { count: counts.gaps }), true)}
      {item(counts.overlaps, t("explore.capabilities.counts.overlaps", { count: counts.overlaps }))}
    </section>
  );
}
