// The spreadsheet import (ADR-0032): the reader (`readImportFile`), rows → edit operations
// (`importRows`, `planImport`) and the template (`importTemplate`). Shared by `apps/server` and
// `apps/cli`; not for the browser.

export {
  compoundFileNames,
  compoundFileStream,
  isCompoundFile,
  isEncryptedPackage,
} from "./cfb";
export {
  columnOf,
  DISPLAY_ONLY_COLUMNS,
  detectKind,
  type HeaderColumn,
  headerKey,
  INFORMATION_SCHEMA_ALIASES,
  LIST_FORM_COLUMNS,
  MAX_HEADER_LENGTH,
  namesAnyColumn,
  REQUIRED_COLUMNS,
  readColumns,
  SHEET_COLUMNS,
  type SheetColumn,
} from "./columns";
export {
  CsvRecords,
  type CsvText,
  csvSheetName,
  decodeCsv,
  detectDelimiter,
  parseCsv,
  readCsv,
} from "./csv";
export { writeCsv } from "./csv-writer";
export {
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  type ImportErrorCode,
  type ImportReadLimits,
  invalidImport,
  tooLarge,
} from "./errors";
export { isOpenDocumentSpreadsheet, readOds } from "./ods";
export {
  type PlanImportInput,
  type PlannedImport,
  planImport,
  type RefusedImportOperation,
} from "./plan";
export {
  contentSheets,
  type FailedRow,
  type ImportRows,
  type ImportRowsInput,
  importRows,
  rowId,
  workbookLocale,
} from "./plan-rows";
export { type ImportFile, RowFile, readImportFile } from "./read";
export {
  CellBudget,
  type CsvDetection,
  type ImportRow,
  type ImportSheet,
  type ImportWorkbook,
  requireContent,
  requireRowLimit,
  SheetRows,
  type SheetSink,
  type WorkbookFormat,
  type WorkbookSheets,
} from "./sheets";
export {
  STARTER_CAPABILITY_MAP,
  type StarterCapability,
  starterCapabilities,
} from "./starter";
export { importTemplate, TEMPLATE_SHEETS, type TemplateFile } from "./template";
export {
  booleanValue,
  cellValue,
  dataKindValue,
  directionValue,
  fieldTypeValue,
  fieldValueItem,
  fieldValueText,
  guardFormula,
  isImportId,
  levelValue,
  listCell,
  listItems,
  matrixMarker,
  normalizedName,
  openValue,
  triggerText,
  triggerValue,
  unguardFormula,
  union,
} from "./values";
export { WordFileError, type WordFileProblem } from "./word/errors";
export { type WordReadLimits, wordReadLimits } from "./word/package";
export { readWordFile, type TakePicture, type WordPicture, type WordText } from "./word/read";
export { readXls } from "./xls";
export { readXlsx } from "./xlsx";
export { columnName, escapeCellText, writeXlsx, type XlsxSheetInput } from "./xlsx-writer";
export {
  inflateZipEntry,
  readZipDirectory,
  type ZipEntry,
  type ZipFileLimit,
  ZipFormatError,
} from "./zip";
export {
  damaged,
  MAX_COLUMN,
  MAX_ROW,
  normalizeLineBreaks,
  numberText,
  parseXml,
  type XmlHandlers,
  ZipPackage,
} from "./zip-xml";
