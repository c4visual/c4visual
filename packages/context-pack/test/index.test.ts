import * as contextPack from "@c4visual/context-pack";
import { expect, test } from "vitest";

// packages/mcp, the CLI, the web, the dbt export (and the CLI's prefix
// check) and the physical chunks build on this
// API. Changing the list is fine, but deliberate: update packages/context-pack/CLAUDE.md in the
// same change.
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(contextPack).sort()).toEqual([
    "CONTEXT_PACK_CHUNK_KINDS",
    "CONTEXT_PACK_DOCUMENTS_ID",
    "CONTEXT_PACK_FORMAT",
    "CONTEXT_PACK_HEADER_ID",
    "DBT_DEFAULT_PREFIX",
    "DBT_EXPORT_PATH",
    "DBT_SUPPORTED_RANGE",
    "DOCUMENT_DRAFT_MAX_STEPS",
    "MAX_PHYSICAL_COLUMNS",
    "MAX_PHYSICAL_JOINS",
    "MAX_PHYSICAL_MEASURES",
    "MAX_PHYSICAL_TABLES",
    "PHYSICAL_CHUNK_PREFIX",
    "TEST_CASE_CONTEXT_FORMAT",
    "TEST_CASE_CONTEXT_LIMITS",
    "VALUE_STREAM_REVIEW_FORMAT",
    "VALUE_STREAM_REVIEW_LIMITS",
    "contextPack",
    "contextPackChunk",
    "contextPackChunkJson",
    "contextPackJson",
    "contextPackMarkdown",
    "documentDraftContext",
    "documentDraftJson",
    "exportDbt",
    "isDbtPrefix",
    "physicalChunkId",
    "sqlLiteral",
    "templateName",
    "testCaseContext",
    "testCaseContextJson",
    "testCaseDocuments",
    "valueStreamReviewContext",
    "valueStreamReviewJson",
    "valueStreamReviewKeys",
    "yamlDocument",
    "yamlMap",
    "yamlPlain",
    "yamlTemplate",
  ]);
});
