/**
 * `@c4visual/context-pack`: the AI context pack (ADR-0013 update 2026-11-28; its physical
 * chunks, update 2026-11-29) and the YAML writer and the dbt export (ADR-0042 §11; its MetricFlow
 * part, ADR-0042 §12). Isomorphic: no Node or DOM API, no IO, no clock, no randomness; depends on
 * `@c4visual/model`, `@c4visual/i18n` and `@c4visual/diagnostic-text` only.
 */

export type { ReviewData, ReviewInterface, ReviewSystem } from "./context-elements";
export {
  CONTEXT_PACK_CHUNK_KINDS,
  CONTEXT_PACK_FORMAT,
  CONTEXT_PACK_HEADER_ID,
  type ContextPackChunkKind,
  type ContextPackData,
  type ContextPackEntry,
  type ContextPackNames,
  type FactData,
  type FactDimensionData,
  type FieldData,
  type GroupData,
  type HeaderData,
  type MasterDataData,
  type MeasureData,
  type MeasureOriginData,
  type WritingStepData,
} from "./data";
export {
  DBT_DEFAULT_PREFIX,
  DBT_EXPORT_PATH,
  DBT_SUPPORTED_RANGE,
  type DbtExportOptions,
  exportDbt,
  isDbtPrefix,
} from "./dbt";
export {
  DOCUMENT_DRAFT_MAX_STEPS,
  type DocumentDraftContext,
  type DocumentDraftInput,
  type DocumentDraftPlace,
  type DraftChange,
  type DraftElement,
  type DraftProcess,
  type DraftStep,
  documentDraftContext,
  documentDraftJson,
} from "./document-draft";
export {
  CONTEXT_PACK_DOCUMENTS_ID,
  type DocumentEntryData,
  type DocumentPlaceData,
  type DocumentsData,
} from "./documents";
export type { MetricFlowSkip, MetricFlowSkipReason } from "./metricflow";
export {
  type ContextPack,
  type ContextPackChunk,
  type ContextPackOptions,
  contextPack,
  contextPackChunk,
  contextPackChunkJson,
  contextPackJson,
  contextPackMarkdown,
} from "./pack";
export {
  MAX_PHYSICAL_COLUMNS,
  MAX_PHYSICAL_JOINS,
  MAX_PHYSICAL_MEASURES,
  MAX_PHYSICAL_TABLES,
  PHYSICAL_CHUNK_PREFIX,
  type PhysicalAliasData,
  type PhysicalColumnData,
  type PhysicalData,
  type PhysicalFilterData,
  type PhysicalJoinData,
  type PhysicalMeasureBlock,
  type PhysicalMeasureData,
  type PhysicalStepData,
  type PhysicalTableData,
  type PhysicalTimeData,
  physicalChunkId,
} from "./physical";
export {
  TEST_CASE_CONTEXT_FORMAT,
  TEST_CASE_CONTEXT_LIMITS,
  type TestCaseContext,
  type TestCaseContextInput,
  type TestCaseContextOptions,
  type TestCaseDocument,
  type TestCaseSource,
  type TestCaseStep,
  type TestCaseTextMissing,
  testCaseContext,
  testCaseContextJson,
  testCaseDocuments,
} from "./test-cases";
export {
  type ReviewFinding,
  type ReviewMeasure,
  type ReviewProcess,
  type ReviewStep,
  type ReviewTarget,
  type ReviewTargets,
  VALUE_STREAM_REVIEW_FORMAT,
  VALUE_STREAM_REVIEW_LIMITS,
  type ValueStreamReviewContext,
  type ValueStreamReviewInput,
  type ValueStreamReviewOptions,
  valueStreamReviewContext,
  valueStreamReviewJson,
  valueStreamReviewKeys,
} from "./value-stream-review";
export {
  type SqlLiteral,
  sqlLiteral,
  type TemplateName,
  templateName,
  type YamlDocumentOptions,
  type YamlEntry,
  type YamlMapping,
  type YamlPlain,
  type YamlTemplate,
  type YamlValue,
  yamlDocument,
  yamlMap,
  yamlPlain,
  yamlTemplate,
} from "./yaml";
