/**
 * The data model diagram on the Datenmodell tab: „Diagramm“, the default of „Diagramm | Busmatrix“.
 * The overview draws the records (Bewegungsdaten) grouped by the area whose process writes them,
 * the Stammdaten around them and arrows labelled with the roles (`deriveDataModel` of
 * `packages/views`, laid out in the view worker). A click on a record opens its star
 * (`?focus=<record>`), centred like a system context: the record with its KPIs in the middle, its
 * Stammdaten around it with their roles; the breadcrumb „Datenmodell › <Datensatz>“ and the
 * browser's Back return to the overview. A click on anything else shows its details beside the
 * diagram, as on the landscape. „Präsentieren“ is the focus presentation with „Alles einpassen“,
 * „Einfärben nach“ colours by the leading system with the user's colour profile (ADR-0039), and
 * „Exportieren“ saves the picture as SVG, PNG or PDF.
 */
import { ColourProfileProvider, READABLE_ZOOM } from "@c4visual/diagram-ui";
import type { DataKey } from "@c4visual/model";
import { type DataModelRequest, itemElement, type ViewGraph } from "@c4visual/views";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useAreas } from "../../lib/areas";
import { useAudience } from "../../preferences/audience-provider";
import { useColourProfile } from "../../preferences/colour-profile";
import { ElementPanel } from "../element/element-panel";
import { GraphExportMenu } from "../export/export-menu";
import { ColourProfileSelect } from "../landscape/answer-controls";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { PresentationFrame, PresentButton } from "../views/presentation";
import { dslPath } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, StateMessage } from "../views/view-frame";
import { DataModelViewSwitch } from "./data-model-links";
import { type DataModelSearch, dataModelColoring, starSearch } from "./data-model-search";
import { MasterDataTabs } from "./master-data-tabs";

const ROUTE = "/r/$ref/masterdata/data-model";

/** The records a click opens as a star: every record card but the star's own centre. */
export function starTargets(graph: ViewGraph, focus: DataKey | undefined): Set<string> {
  return new Set(
    graph.nodes
      .filter((node) => node.kind === "transactionData" && node.id !== focus)
      .map((node) => node.id),
  );
}

export function DataModelDiagram(props: {
  readonly currentRef: string;
  readonly search: DataModelSearch;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const navigate = useNavigate();
  const colourProfile = useColourProfile();
  const { currentRef, search } = props;
  const { focus } = search;
  // The URL's choice, which links keep, and the colouring it draws (Führendes System when absent).
  const colorParam = search.colorBy;
  const colorBy = dataModelColoring(search);
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const kpis = useAreas(currentRef).isOn("kpis");
  const record = focus === undefined || model === undefined ? undefined : model.elements[focus];

  const request = useMemo(
    (): DataModelRequest => ({
      type: "dataModel",
      ...(focus === undefined ? {} : { focus }),
      ...(colorBy === undefined ? {} : { colorBy }),
      ...(kpis ? {} : { measures: false }),
      audience: viewAudience(audience),
      filters: {},
      ref: currentRef,
    }),
    [focus, colorBy, kpis, audience, currentRef],
  );
  const view = useViewGraph(compiled.data, request);
  const graph = view.error === null ? view.data : undefined;
  const shown = view.isPlaceholderData ? undefined : graph;
  const openable = useMemo(
    () => (shown === undefined ? undefined : starTargets(shown, focus)),
    [shown, focus],
  );

  // The details beside the diagram belong to the picture they were chosen in.
  const [selected, setSelected] = useState<{ readonly focus?: DataKey; readonly id: string }>();
  const selection = selected !== undefined && selected.focus === focus ? selected.id : null;
  const selectedKey =
    graph !== undefined && selection !== null ? itemElement(graph, selection) : undefined;

  const go = (next: DataModelSearch) =>
    void navigate({ to: ROUTE, params: { ref: currentRef }, search: next });
  const openStar = (key: string) => go(starSearch(key as DataKey, colorParam));
  const onSelect = (id: string | null) => {
    if (id !== null && openable?.has(id) === true) {
      openStar(id);
      return;
    }
    setSelected(id === null ? undefined : { ...(focus === undefined ? {} : { focus }), id });
  };
  // Enter or a double click: a record opens its star, a KPI its page, a Stammdaten object its map.
  const onOpen = (id: string) => {
    const node = graph?.nodes.find((candidate) => candidate.id === id);
    if (node === undefined) return;
    if (node.kind === "transactionData") {
      if (node.id !== focus) openStar(node.id);
    } else if (node.kind === "measure") {
      void navigate({ to: "/r/$ref/kpis/$key", params: { ref: currentRef, key: node.element } });
    } else if (node.kind === "masterData") {
      void navigate({
        to: "/r/$ref/masterdata/$id",
        params: { ref: currentRef, id: dslPath(node.element) },
      });
    }
  };

  const title = record?.name ?? t("explore.dataModel.title");
  const trail =
    focus === undefined ? undefined : (
      <DataModelTrail currentRef={currentRef} colorBy={colorParam} name={record?.name ?? focus} />
    );
  return (
    // The user's colour profile for the cards, legends and exports of „Einfärben nach“ (ADR-0039).
    <ColourProfileProvider colours={colourProfile.colours}>
      <PresentationFrame>
        <PageHeader
          eyebrow={t("nav.masterData")}
          trail={trail}
          title={title}
          subtitle={t(
            focus === undefined
              ? "explore.dataModel.diagramSubtitle"
              : kpis
                ? "explore.dataModel.starSubtitle"
                : "explore.dataModel.starSubtitleWithoutKpis",
          )}
          actions={
            <>
              <DataModelViewSwitch currentRef={currentRef} value="diagram" />
              <GraphExportMenu
                compiled={compiled.data}
                currentRef={currentRef}
                graph={graph}
                title={
                  record === undefined
                    ? t("explore.dataModel.title")
                    : `${t("explore.dataModel.title")} · ${record.name}`
                }
                fileName={t("explore.dataModel.diagramFileName")}
                disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
              />
              <PresentButton />
            </>
          }
        />
        <div className="flex min-w-0 flex-col gap-4">
          <MasterDataTabs currentRef={currentRef} active="dataModel" />
          <StateMessage
            loading={compiled.isPending}
            error={compiled.error}
            step="model"
            currentRef={currentRef}
          />
          {compiled.data !== undefined && graph !== undefined && graph.nodes.length === 0 ? (
            <div className="rounded-xl border border-border bg-surface">
              <PanelMessage>{t("explore.dataModel.empty")}</PanelMessage>
            </div>
          ) : (
            compiled.data !== undefined && (
              // A row, as on the landscape: the panel's flex basis is its width, never its height.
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
                  label={t("explore.dataModel.diagram")}
                  selection={selection}
                  onSelect={onSelect}
                  onOpen={onOpen}
                  openable={openable}
                  hint={t(kpis ? "explore.dataModel.hint" : "explore.dataModel.hintWithoutKpis")}
                  presentation={{ title, ...(trail === undefined ? {} : { trail }) }}
                  toolbar={
                    <>
                      <DataModelColorControl
                        value={colorBy}
                        onChange={(next) =>
                          go({ ...(focus === undefined ? {} : { focus }), colorBy: next })
                        }
                      />
                      {colorBy !== undefined && <ColourProfileSelect />}
                    </>
                  }
                  minHeight={focus === undefined ? 520 : 420}
                  // Readable cards from the start, panned; „Alles einpassen“ shows all of it.
                  minFitZoom={READABLE_ZOOM}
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

/** „Datenmodell › Rechnungsposition“: the overview is a link, the star the current page. */
function DataModelTrail(props: {
  readonly currentRef: string;
  readonly colorBy: DataModelSearch["colorBy"];
  readonly name: string;
}): ReactNode {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t("explore.dataModel.breadcrumb")}
      className="mb-1 text-[13px] text-text-muted"
    >
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-1.5 p-0">
        <li className="flex items-center gap-x-1.5">
          <Link
            to={ROUTE}
            params={{ ref: props.currentRef }}
            search={props.colorBy === undefined ? {} : { colorBy: props.colorBy }}
            activeOptions={{ exact: true, includeSearch: true }}
            className="text-text-muted no-underline hover:text-text hover:underline"
            data-overview-link=""
          >
            {t("explore.dataModel.title")}
          </Link>
        </li>
        <li className="flex items-center gap-x-1.5">
          <span aria-hidden="true">›</span>
          <span aria-current="page" className="text-text-2">
            {props.name}
          </span>
        </li>
      </ol>
    </nav>
  );
}

/**
 * „Einfärben nach“: Standard or the leading system, as the landscape's select. Either choice
 * stays in the URL, Standard as `colorBy=standard`.
 */
function DataModelColorControl(props: {
  readonly value: "leadingSystem" | undefined;
  readonly onChange: (value: "leadingSystem" | "standard") => void;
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
          { value: "leadingSystem", label: t("views.dataModel.colorBy.leadingSystem") },
        ]}
        parse={(value) => (value === "leadingSystem" || value === "standard" ? value : undefined)}
        onChange={(value) => {
          if (value !== undefined) props.onChange(value);
        }}
      />
    </span>
  );
}
