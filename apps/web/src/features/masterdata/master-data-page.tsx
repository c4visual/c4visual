/**
 * Stammdaten map (docs/product/views.md §3; Stammdaten design): the object view (who leads which
 * attribute group, where the data flows, the check result) and the Datenhoheitsmatrix, switched
 * with "Object | Matrix". `/r/$ref/masterdata/$id` is one object, `/r/$ref/masterdata/data-ownership`
 * the matrix alone (the older address `/r/$ref/masterdata/matrix`, without data `matrix`, sends
 * there). The matrix comes from the compiled model directly (`deriveMasterDataMatrix`), so
 * the matrix route lays out no map it would not show; the object view shows it under its
 * laid-out data flow, as before. On a compared ref (a scenario, or with `compare`), the object
 * view has "Änderungen zeigen": the change overlay on its data flow; the matrix stays
 * unmarked. Above the matrix, in its header row, a search field and the Filter button narrow it:
 * rows by object or data group, only the systems that lead, the columns by their leading
 * count (the default) or by ID; the filters live in the URL (`matrix-search.ts`), so Back from an
 * object and the switch Objekt | Matrix keep them. Under the header the tabs „Datenhoheit |
 * Bewegungsdaten“; under the map „Felder“, one block per attribute group
 * (`fields-panel.tsx`). The address of a record (transaction data) shows its own page
 * (`record-page.tsx`). The matrix route fills the window: the page never
 * scrolls, the matrix scrolls in the room left, and „Zeilen: Daten | Systeme“ beside the Filter
 * button swaps its axes (the longer list goes down until the user chooses; remembered per user).
 * One entry per object, a chevron expands it into its groups, „Alle aufklappen /
 * Alle zuklappen“ beside the switch, a search that matches a group expands its object; the
 * expanded set is remembered per user (`useMatrixFold`). The export keeps every group.
 */
import { type DataKey, type Diagnostic, elementsOfKind, type MasterData } from "@c4visual/model";
import {
  deriveMasterDataMatrix,
  filterMasterDataMatrix,
  foldableObjects,
  foldMasterDataMatrix,
  itemElement,
  MATRIX_CELL_KINDS,
  type MasterDataMapRequest,
  searchExpandedObjects,
} from "@c4visual/views";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useAudience } from "../../preferences/audience-provider";
import { ElementPanel } from "../element/element-panel";
import { ElementRail, ElementRow } from "../element/element-rail";
import { GraphExportMenu, TableExportMenu } from "../export/export-menu";
import { masterDataRows } from "../export/table-rows";
import { isGhost } from "../landscape/drill-down";
import {
  ChangeOverlayProblem,
  ShowChangesButton,
  useChangeOverlay,
  useRefCompare,
} from "../scenarios/change-overlay";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, findElement, nameOf, usePlainT } from "../views/text";
import { Panel, PanelMessage, Segmented } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { DiagramPanel, StateMessage, useOpenView } from "../views/view-frame";
import { ObjectFields } from "./fields-panel";
import { formerTabSegment, MASTER_DATA_TAB_ROUTES, MasterDataTabs } from "./master-data-tabs";
import { useMatrixRows } from "./matrix-axes";
import { MatrixFilters } from "./matrix-filters";
import {
  type MasterDataMatrixSearch,
  matrixFilterOf,
  matrixSearchOf,
  matrixSearchParams,
} from "./matrix-search";
import {
  DATA_OWNERSHIP_ROWS,
  DataOwnershipRowsSwitch,
  dataOwnershipDefaultRows,
  FoldAllButtons,
  MATRIX_FILL_BODY,
  MATRIX_FILL_PANEL,
  MatrixLegend,
  MatrixTable,
  useMatrixFold,
} from "./matrix-table";
import { RecordPage } from "./record-page";

type Mode = "object" | "matrix";

/**
 * `id` = the object's DSL path (`material`); absent on the matrix route. `changes`: "Änderungen
 * zeigen" is on (`?changes=true`, the object view only). `matrixSearch`: the matrix's filters of
 * the URL; `onMatrixSearchChange` writes them, each param set or `undefined`.
 */
export function MasterDataPage(props: {
  readonly currentRef: string;
  readonly id?: string;
  readonly changes?: boolean;
  readonly matrixSearch: MasterDataMatrixSearch;
  readonly onMatrixSearchChange: (next: MasterDataMatrixSearch) => void;
}) {
  const { currentRef } = props;
  const pt = usePlainT();
  const { t } = useTranslation();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const navigate = useNavigate();
  const openView = useOpenView(currentRef);
  const compiled = useCompiled(currentRef);
  const key = props.id === undefined ? undefined : (`data:${props.id}` as DataKey);
  const element =
    compiled.data === undefined || key === undefined
      ? undefined
      : findElement(compiled.data.model, key);
  const object = element?.kind === "masterData" ? element : undefined;
  // A record (Bewegungsdaten) has a page of its own at the same address.
  const record = element?.kind === "transactionData" ? element : undefined;
  const mode: Mode = props.id === undefined ? "matrix" : "object";

  // Only the object view lays out a map: its object's data flow.
  const request = useMemo(
    (): MasterDataMapRequest | undefined =>
      object === undefined
        ? undefined
        : {
            type: "masterDataMap",
            focus: object.key,
            audience: viewAudience(audience),
            filters: {},
            ref: currentRef,
          },
    [object, audience, currentRef],
  );
  const ready = compiled.data !== undefined && (mode === "matrix" || object !== undefined);
  const overlay = useChangeOverlay(
    currentRef,
    compiled.data,
    useRefCompare(),
    mode === "object" && props.changes === true,
  );
  const view = useViewGraph(
    compiled.data,
    request,
    overlay.changes === undefined ? {} : { changes: overlay.changes },
  );
  const matrix = useMemo(
    () =>
      compiled.data === undefined
        ? undefined
        : deriveMasterDataMatrix(compiled.data.model, compiled.data.diagnostics),
    [compiled.data],
  );
  const matrixParams = matrixSearchParams(props.matrixSearch);
  const matrixFilter = useMemo(() => matrixFilterOf(props.matrixSearch), [props.matrixSearch]);
  const setMatrixFilter = (filter: Parameters<typeof matrixSearchOf>[0]) =>
    props.onMatrixSearchChange(matrixSearchOf(filter));
  const shownMatrix = useMemo(
    () => (matrix === undefined ? undefined : filterMasterDataMatrix(matrix, matrixFilter)),
    [matrix, matrixFilter],
  );
  // One entry per object, expanded on demand: the objects with groups, those a
  // search expands (a group matches, its object not) and the user's choice.
  const foldable = useMemo(() => (matrix === undefined ? [] : foldableObjects(matrix)), [matrix]);
  const searchExpanded = useMemo(
    () => (shownMatrix === undefined ? [] : searchExpandedObjects(shownMatrix)),
    [shownMatrix],
  );
  const fold = useMatrixFold(foldable, searchExpanded, matrixFilter.text ?? "");
  const foldedMatrix =
    shownMatrix === undefined ? undefined : foldMasterDataMatrix(shownMatrix, fold.expanded);
  // The longer list goes down unless the user chose: counted on the whole matrix, so
  // a filter never turns it.
  const [matrixRows, setMatrixRows] = useMatrixRows(
    "dataOwnership",
    DATA_OWNERSHIP_ROWS,
    matrix === undefined ? "data" : dataOwnershipDefaultRows(matrix),
  );
  const graph = view.data;
  const flow = object !== undefined && graph !== undefined && view.error === null;
  // The selection belongs to the data flow it was made in: another object or ref shows its own
  // „Befunde“, not the card chosen before (the route keeps this page across both).
  const [selected, setSelected] = useState<{
    readonly ref: string;
    readonly object: DataKey;
    readonly id: string;
  }>();
  const selection =
    selected !== undefined && selected.ref === currentRef && selected.object === object?.key
      ? selected.id
      : null;
  const setSelection = (id: string | null) =>
    setSelected(
      id === null || object === undefined ? undefined : { ref: currentRef, object: object.key, id },
    );
  // A ghost of the change overlay is only in the base: it opens no panel and leads nowhere.
  const selectItem = (id: string | null) => {
    if (view.isPlaceholderData) return;
    setSelection(id !== null && graph !== undefined && isGhost(graph, id) ? null : id);
  };
  const selectedKey =
    graph !== undefined && selection !== null ? itemElement(graph, selection) : undefined;

  const objects =
    compiled.data === undefined ? [] : elementsOfKind(compiled.data.model, "masterData");
  const switchMode = (next: Mode) => {
    if (next === "matrix") {
      void navigate({
        to: MASTER_DATA_TAB_ROUTES.ownership,
        params: { ref: currentRef },
        search: matrixParams,
      });
      return;
    }
    const first = object ?? objects[0];
    if (first !== undefined) {
      void navigate({
        to: "/r/$ref/masterdata/$id",
        params: { ref: currentRef, id: dslPath(first.key) },
        search: matrixParams,
      });
    }
  };

  // The matrix exports what its filters show; the object view, the whole matrix.
  const exportMatrix = mode === "matrix" ? shownMatrix : matrix;
  const exportRows = exportMatrix === undefined ? undefined : masterDataRows(pt, exportMatrix);
  const exportMenu =
    mode === "matrix" ? (
      <TableExportMenu
        compiled={compiled.data}
        currentRef={currentRef}
        title={t("views.matrix.title")}
        fileName={t("export.fileName.masterDataMatrix")}
        rows={exportRows}
        legend={MATRIX_CELL_KINDS.map(
          (kind) =>
            `${t(`views.matrix.cell.${kind}.symbol`)} · ${t(`views.matrix.cell.${kind}.label`)}`,
        )}
        disabled={compiled.error !== null}
      />
    ) : (
      <GraphExportMenu
        compiled={compiled.data}
        currentRef={currentRef}
        title={`${t("nav.masterData")}${object === undefined ? "" : ` · ${object.name}`}`}
        fileName={t("export.fileName.masterData")}
        graph={graph}
        rows={exportRows}
        disabled={view.isPlaceholderData || view.error !== null || compiled.error !== null}
      />
    );
  const objectId = props.id;
  const toggle =
    overlay.comparison !== undefined && objectId !== undefined ? (
      <ShowChangesButton
        pressed={overlay.showChanges}
        onToggle={() =>
          void navigate({
            to: "/r/$ref/masterdata/$id",
            params: { ref: currentRef, id: objectId },
            search: (previous) => ({
              ...previous,
              changes: overlay.showChanges ? undefined : true,
            }),
          })
        }
      />
    ) : undefined;
  // Without Stammdaten there is no object to show: the matrix says so and leaves out the switch.
  const noObjects = mode === "matrix" && compiled.data !== undefined && objects.length === 0;
  const modeSwitch = noObjects ? undefined : (
    <Segmented
      label={t("explore.masterData.mode.label")}
      options={[
        { value: "object" as const, label: t("explore.masterData.mode.object") },
        { value: "matrix" as const, label: t("explore.masterData.mode.matrix") },
      ]}
      value={mode}
      onChange={switchMode}
    />
  );

  // A tab's former address (`matrix`, `transactions`) that names no data here sends to the
  // tab, once: the matrix's filters go along.
  const formerTab = props.id === undefined ? undefined : formerTabSegment(props.id);
  const toTab = formerTab !== undefined && compiled.data !== undefined && element === undefined;
  const sentToTab = useRef(false);
  useEffect(() => {
    if (!toTab || formerTab === undefined || sentToTab.current) return;
    sentToTab.current = true;
    void navigate({
      to: MASTER_DATA_TAB_ROUTES[formerTab],
      params: { ref: currentRef },
      search: formerTab === "ownership" ? matrixParams : {},
      replace: true,
    });
  });

  if (toTab) return null;
  if (record !== undefined && compiled.data !== undefined) {
    return <RecordPage currentRef={currentRef} compiled={compiled.data} record={record} />;
  }

  return (
    <>
      {mode === "matrix" ? (
        <PageHeader
          eyebrow={t("nav.masterData")}
          title={t("shell.pages.masterDataMatrix")}
          subtitle={t("explore.masterData.matrixSubtitle")}
          actions={
            <>
              {modeSwitch}
              {exportMenu}
            </>
          }
        />
      ) : (
        <ObjectHeader
          compiled={compiled.data}
          object={object}
          dataKey={key}
          technical={technical}
          actions={
            <>
              {modeSwitch}
              {toggle}
              {exportMenu}
            </>
          }
        />
      )}
      <MasterDataTabs currentRef={currentRef} active="ownership" />
      <ChangeOverlayProblem overlay={overlay} currentRef={currentRef} />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined && mode === "object" && object === undefined && (
        <div className="rounded-xl border border-border bg-surface">
          <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
        </div>
      )}
      {object !== undefined && (
        <StateMessage loading={view.isPending} error={view.error} step="view" />
      )}
      {compiled.data !== undefined && ready && (
        <>
          {flow && object !== undefined && graph !== undefined && (
            <ElementRow>
              <DiagramPanel
                graph={graph}
                title={t("explore.masterData.flow")}
                hint={t("explore.masterData.flowHint")}
                label={t("explore.masterData.flowLabel", { name: object.name })}
                selection={selection}
                onSelect={selectItem}
                onOpen={(id) => {
                  if (view.isPlaceholderData || isGhost(graph, id)) return;
                  const target = itemElement(graph, id);
                  if (target !== undefined) void openView({ view: "element", key: target });
                }}
                minHeight={360}
              />
              {selectedKey !== undefined ? (
                <ElementPanel
                  elementKey={selectedKey}
                  model={compiled.data.model}
                  stepSequences={compiled.data.stepSequences}
                  diagnostics={compiled.data.diagnostics}
                  currentRef={currentRef}
                  onClose={() => setSelection(null)}
                  className="flex-[1_1_360px]"
                />
              ) : (
                <CheckResult compiled={compiled.data} object={object} currentRef={currentRef} />
              )}
            </ElementRow>
          )}
          {/* „Felder“ under the map; it needs no layout, so it shows at once. */}
          {object !== undefined && (
            <ObjectFields model={compiled.data.model} object={object.key} currentRef={currentRef} />
          )}
          {(mode === "matrix" || flow) && matrix !== undefined && foldedMatrix !== undefined && (
            <Panel
              aria-label={t("views.matrix.title")}
              title={t("views.matrix.title")}
              className={mode === "matrix" ? MATRIX_FILL_PANEL : undefined}
              bodyClassName={mode === "matrix" ? MATRIX_FILL_BODY : undefined}
              lead={
                <>
                  <MatrixFilters filter={matrixFilter} onChange={setMatrixFilter} />
                  <DataOwnershipRowsSwitch value={matrixRows} onChange={setMatrixRows} />
                  <FoldAllButtons fold={fold} foldable={foldable} />
                </>
              }
              actions={
                <span className="flex flex-wrap items-center gap-4 text-[13px] text-text-3">
                  <MatrixLegend />
                </span>
              }
            >
              {matrix.rows.length === 0 ? (
                <PanelMessage>
                  <span role="status">{t("views.matrix.empty")}</span>
                </PanelMessage>
              ) : foldedMatrix.rows.length === 0 ? (
                <PanelMessage
                  action={
                    <Button onClick={() => setMatrixFilter({})}>
                      {t("explore.filters.reset")}
                    </Button>
                  }
                >
                  <span role="status">{t("views.matrix.filter.empty")}</span>
                </PanelMessage>
              ) : (
                <MatrixTable
                  matrix={foldedMatrix}
                  currentRef={currentRef}
                  rows={matrixRows}
                  fill={mode === "matrix"}
                  technical={technical}
                  onToggle={fold.toggle}
                  focus={object?.key}
                  linkSearch={matrixParams}
                />
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}

function ObjectHeader(props: {
  readonly compiled: Compiled | undefined;
  readonly object: MasterData | undefined;
  readonly dataKey: DataKey | undefined;
  readonly technical: boolean;
  readonly actions: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { object } = props;
  const facts: string[] = [];
  if (object !== undefined && props.compiled !== undefined) {
    if (object.description !== undefined) facts.push(object.description.split("\n")[0] ?? "");
    if (object.businessKey !== undefined) {
      facts.push(t("explore.masterData.businessKey", { key: object.businessKey }));
    }
    if (object.owner !== undefined) {
      facts.push(
        t("explore.masterData.owner", { name: nameOf(props.compiled.model, object.owner) }),
      );
    }
  }
  return (
    <PageHeader
      eyebrow={t("nav.masterData")}
      documentTitle={object?.name ?? t("shell.pages.masterData")}
      title={
        <>
          {object?.name ?? t("shell.pages.masterData")}
          {props.technical && props.dataKey !== undefined && (
            <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
              {props.dataKey}
            </span>
          )}
        </>
      }
      subtitle={facts.length > 0 ? facts.join(" · ") : undefined}
      actions={props.actions}
    />
  );
}

/**
 * The findings about an object: on the object, on its attribute groups and its fields, and on the
 * interfaces that carry its data (a manual interface, C4V-IF-002, as on the Stammdaten design).
 */
export function objectFindings(compiled: Compiled, object: MasterData): Diagnostic[] {
  const own = (key: string) => {
    if (key === object.key) return true;
    const element = findElement(compiled.model, key);
    return (
      (element?.kind === "attributeGroup" || element?.kind === "field") &&
      element.parent === object.key
    );
  };
  return compiled.diagnostics.filter((diagnostic) => {
    if (diagnostic.target === undefined) return false;
    if (own(diagnostic.target)) return true;
    const target = findElement(compiled.model, diagnostic.target);
    return target?.kind === "interface" && target.carries.some(own);
  });
}

/**
 * The rail beside the map: „Befunde“, the counts per severity and the findings about
 * the object and its groups; in Expert mode „Quelle“, the object's source, linked to that line in
 * the editor, and „Im Editor öffnen“. Exported for its test, which renders it without the data
 * flow's layout.
 */
export function CheckResult(props: {
  readonly compiled: Compiled;
  readonly object: MasterData;
  readonly currentRef: string;
}) {
  const { compiled, object } = props;
  const findings = useMemo(() => objectFindings(compiled, object), [compiled, object]);
  return (
    <ElementRail
      findings={findings}
      model={compiled.model}
      source={object.provenance}
      currentRef={props.currentRef}
    />
  );
}
