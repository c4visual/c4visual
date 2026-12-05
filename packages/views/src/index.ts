/** View graphs and deterministic ELK layouts derived from the company model. */

export { AUDIENCE_PRESETS, type AudiencePreset } from "./audience";
export {
  type TileLine,
  type TileLineKind,
  type TileText,
  tileText,
} from "./capabilities/tile-text";
export { dataModelColorValues, NO_PROCESS_GROUP } from "./data-model/derive-data-model";
export { deriveView } from "./derive-view";
export {
  type ElementFacts,
  elementDetails,
  elementFacts,
  type Fact,
  type FactName,
  type FactValue,
  freeDetails,
} from "./element-facts";
export { systemPartsOf } from "./elements";
export { VIEW_ERROR_CODES, type ViewErrorCode, ViewRequestError } from "./errors";
export {
  landscapeColorProperties,
  landscapeColorValues,
} from "./landscape/property-coloring";
export { propertyFacetParts } from "./landscape/property-text";
export { contextArrangement } from "./layout/arrangement";
export {
  CAPABILITY_MAP_HEIGHT,
  CAPABILITY_MAP_WIDTH,
  CAPABILITY_READABLE_ZOOM,
} from "./layout/capability-columns";
export {
  ELK_LAYOUT_OPTIONS,
  type LayoutEngine,
  type LayoutViewOptions,
  type LayoutWork,
  layoutView,
} from "./layout/layout-view";
export {
  PROCESS_CARD_LINE_HEIGHT,
  PROCESS_CARD_LINES,
  PROCESS_CARD_PADDING_X,
  PROCESS_CARD_SIZE,
  PROCESS_CHIP_HEIGHT,
  PROCESS_CHIP_PADDING_X,
  PROCESS_CHIP_SIZE,
  PROCESS_MAP_HEADER_HEIGHT,
  PROCESS_MAP_HEADING_HEIGHT,
  PROCESS_MAP_LABEL_INDENT,
  PROCESS_MAP_LABEL_INSET,
  PROCESS_MAP_LABEL_SIZE,
  PROCESS_MAP_LABEL_TOP,
  PROCESS_MAP_META_SIZE,
  PROCESS_MAP_STAGE_HEIGHT,
  PROCESS_MAP_STAGE_POINT,
  PROCESS_MAP_STAGE_TOP,
  processCardRows,
} from "./layout/process-map-columns";
export {
  COMPOUND_HEADER_HEIGHT,
  capabilityBadgeRoom,
  compoundHeaderHeight,
  EDGE_LABEL_TEXT_MAX_WIDTH,
  type LabelText,
  monoWidth,
  textWidth,
  titleBadgeRoom,
} from "./layout/sizes";
export { LINEAGE_UNTRACED_ID, lineageGroupId } from "./lineage/derive-lineage";
export { deriveMasterDataMatrix } from "./master-data/derive-master-data-map";
export {
  filterMasterDataMatrix,
  leadingCounts,
  MATRIX_COLUMN_ORDERS,
  type MasterDataMatrixFilter,
  type MatrixColumnOrder,
} from "./master-data/filter-master-data-matrix";
export {
  foldableObjects,
  foldMasterDataMatrix,
  searchExpandedObjects,
} from "./master-data/fold-master-data-matrix";
export {
  drawnItem,
  itemElement,
  type PreviewTarget,
  type PreviewTargetOptions,
  type PreviewView,
  previewTarget,
} from "./preview-target";
export {
  PROCESS_MAP_MANAGEMENT_ID,
  PROCESS_MAP_SUPPORT_ID,
  PROCESS_MAP_UNPLACED_ID,
} from "./process-map/derive-process-map";
export {
  type BusMatrixColumn,
  type BusMatrixRole,
  type BusMatrixTable,
  type BusMatrixTableCell,
  type BusMatrixTableRow,
  busMatrixLabels,
  busMatrixRoleText,
  deriveBusMatrix,
} from "./tables/bus-matrix";
export { columnBusinessName, tableBusinessLabel } from "./tables/business-names";
export {
  COLUMN_LIST_COLUMNS,
  type ColumnList,
  type ColumnListRow,
  columnListLabels,
  columnLoadsFromLabel,
  columnMapsLabel,
  deriveColumnList,
} from "./tables/column-list";
export { guardCsvFormula, tableCsv } from "./tables/csv";
export {
  DATA_COVERAGE_COLUMNS,
  DATA_COVERAGE_LINE,
  type DataCoverage,
  type DataCoverageFact,
  dataCoverageLabels,
  dataCoverageLine,
  deriveDataCoverage,
} from "./tables/data-coverage";
export {
  DATA_SOURCE_COLUMNS,
  DATA_SOURCE_SIDES,
  type DataSourceRow,
  type DataSourceSide,
  type DataSources,
  type DataSourcesFilter,
  dataSourceHoldsLabel,
  dataSourceRoleLabel,
  dataSourcesLabels,
  dataSourcesLine,
  deriveDataSources,
  filterDataSources,
} from "./tables/data-sources";
export {
  deriveFieldList,
  FIELD_LIST_COLUMNS,
  type FieldList,
  type FieldListGroup,
  type FieldListRow,
  fieldListLabels,
  fieldValuesText,
} from "./tables/field-list";
export type { TableFindingCounts, TableFindings } from "./tables/findings";
export {
  deriveInterfaceCatalog,
  filterInterfaceCatalog,
  type InterfaceCatalog,
  type InterfaceCatalogFilter,
  type InterfaceCatalogRow,
  type InterfaceFindingCounts,
  interfaceDepartment,
} from "./tables/interface-catalog";
export {
  columnText,
  type TableLabelRows,
  tablesText,
  tableTexts,
} from "./tables/labels";
export {
  deriveLoadTable,
  filterLoadTable,
  LOAD_TABLE_COLUMNS,
  type LoadInterface,
  type LoadTable,
  type LoadTableFilter,
  type LoadTableRow,
  loadDataText,
  loadTableLabels,
} from "./tables/load-table";
export {
  deriveMeasureCatalog,
  filterMeasureCatalog,
  MEASURE_CATALOG_COLUMNS,
  type MeasureCatalog,
  type MeasureCatalogFilter,
  type MeasureCatalogRow,
  type MeasureFindingCounts,
  measureCatalogLabels,
} from "./tables/measure-catalog";
export {
  type CoverageLine,
  type CoverageReason,
  type CoverageSource,
  coverageLines,
  deriveMeasureCoverage,
  filterMeasureCoverage,
  MEASURE_COVERAGE_COLUMNS,
  type MeasureCoverage,
  type MeasureCoverageFilter,
  type MeasureCoverageRow,
  measureCoverageLabels,
  measureCoverageLine,
} from "./tables/measure-coverage";
export {
  deriveProcessSystemMatrix,
  filterProcessSystemMatrix,
  type ProcessSystemCell,
  type ProcessSystemMatrix,
  type ProcessSystemMatrixFilter,
  type ProcessSystemRow,
  processSystemTotals,
} from "./tables/process-system-matrix";
export {
  deriveReportInventory,
  filterReportInventory,
  REPORT_INVENTORY_COLUMNS,
  type ReportInventory,
  type ReportInventoryFilter,
  type ReportInventoryRow,
  reportInventoryLabels,
} from "./tables/report-inventory";
export {
  deriveSourceCoverage,
  SOURCE_COVERAGE_LINE,
  type SourceCoverage,
  sourceCoverageLine,
} from "./tables/source-coverage";
export {
  deriveStoredIn,
  type StoredIn,
  type StoredInField,
  type StoredInSystem,
  storedInLines,
} from "./tables/stored-in";
export {
  AUDIENCES,
  type Audience,
  BADGE_KINDS,
  type BadgeKind,
  type CapabilityHeatmapRequest,
  type ChangesBadge,
  COLLAPSE_AUTO_MAX_CARDS,
  type CollapsedBadge,
  type CollapsedGroups,
  DATA_MODEL_COLOR_BY,
  DATA_MODEL_COLOR_PROPERTY,
  type DataModelColorBy,
  type DataModelRequest,
  EDGE_KINDS,
  type EdgeKind,
  EMPHASES,
  type Emphasis,
  type FindingBadge,
  type FindingsBadge,
  GROUP_COUNT_KINDS,
  GROUP_KINDS,
  type GroupCountKind,
  type GroupKind,
  HEATMAP_COLOR_BY,
  HEATMAP_GRADES,
  HEATMAP_LOCAL_SHARES,
  type HeatmapColorBy,
  type HeatmapGrade,
  type HeatmapLocalShare,
  LANDSCAPE_GROUPINGS,
  LANDSCAPE_LEVELS,
  type LandscapeGrouping,
  type LandscapeLevel,
  type LandscapeRequest,
  LEADING_DATA_SUMMARY_MIN,
  LEGEND_FACETS,
  type LegendEntry,
  type LegendFacet,
  LINEAGE_COLOR_BY,
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  LINEAGE_STAGES,
  type LineageColorBy,
  type LineageRequest,
  type LineageStage,
  MATRIX_CELL_KINDS,
  type MasterDataMapRequest,
  NODE_CATEGORIES,
  NODE_SUMMARY_KINDS,
  type NodeCategory,
  type NodeSummaryKind,
  type ProcessJourneyRequest,
  type ProcessMapRequest,
  SYSTEM_PARTS,
  type SystemParts,
  VIEW_CHANGES,
  VIEW_STATUSES,
  VIEW_TYPES,
  type ViewBadge,
  type ViewBox,
  type ViewChange,
  type ViewChanges,
  type ViewContext,
  type ViewEdge,
  type ViewEdgeBundle,
  type ViewEdgeDetails,
  type ViewEdgeLayout,
  type ViewElementRef,
  type ViewElementRefs,
  type ViewFilters,
  type ViewGraph,
  type ViewGraphLayout,
  type ViewGroup,
  type ViewGroupCollapsed,
  type ViewGroupCount,
  type ViewHeatmap,
  type ViewHeatmapBucket,
  type ViewJourney,
  type ViewJourneyHandover,
  type ViewJourneyStep,
  type ViewLabel,
  type ViewLineage,
  type ViewMatrix,
  type ViewMatrixCell,
  type ViewMatrixRow,
  type ViewNode,
  type ViewNodeDetails,
  type ViewNodeSummary,
  type ViewPoint,
  type ViewProcessHint,
  type ViewProcessMap,
  type ViewProcessMapCounts,
  type ViewProcessMapGrid,
  type ViewProcessMapLane,
  type ViewProcessRelations,
  type ViewPropertyBucket,
  type ViewPropertyColoring,
  type ViewPropertyFacet,
  type ViewRequest,
  type ViewStatus,
  type ViewType,
} from "./types";
