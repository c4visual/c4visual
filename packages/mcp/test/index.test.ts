import * as mcp from "@c4visual/mcp";
import { expect, test } from "vitest";

// apps/server and apps/cli build on this API. Changing the list is fine, but
// deliberate: update packages/mcp/CLAUDE.md ("Public API") in the same change.
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(mcp).sort()).toEqual(
    [
      "COMMENT_TOOL_NAMES",
      "COMPARE_TOOL_NAMES",
      "CompareRefsOutputSchema",
      "MCP_ERROR_CODES",
      "PROPOSAL_TOOL_NAMES",
      "changeProblemText",
      "renderMcpMessage",
      "READ_TOOL_NAMES",
      "REPORT_TOOL_NAMES",
      "SERVER_INSTRUCTIONS",
      "WRITE_TOOL_NAMES",
      "createMcpServer",
      "createInterviewDraftTools",
      "INTERVIEW_DRAFT_TOOL_NAMES",
      "INTERVIEW_TOOL_LIMITS",
      "InterviewToolResultSchema",
      "ExplainMeasureOutputSchema",
      "FindSourceOutputSchema",
      "GetCapabilityCoverageOutputSchema",
      "GetContextPackOutputSchema",
      "GetDataObjectOutputSchema",
      "GetDocumentOutputSchema",
      "GetElementOutputSchema",
      "GetFactOutputSchema",
      "GetFileOutputSchema",
      "GetJoinPathOutputSchema",
      "GetMasterDataLineageOutputSchema",
      "GetProcessJourneyOutputSchema",
      "GetProcessMapOutputSchema",
      "GetProposalOutputSchema",
      "GetValueStreamMaturityOutputSchema",
      "GetValueStreamReportOutputSchema",
      "ListDiagnosticsOutputSchema",
      "ListFilesOutputSchema",
      "ListProcessCommentsOutputSchema",
      "ListProposalsOutputSchema",
      "ListRefsOutputSchema",
      "SearchElementsOutputSchema",
      "ValidateDslOutputSchema",
    ].sort(),
  );
});

test("the comment read tool is list_process_comments (ADR-0044)", () => {
  expect([...mcp.COMMENT_TOOL_NAMES]).toEqual(["list_process_comments"]);
});

test("the proposal read tools are list_proposals and get_proposal", () => {
  expect([...mcp.PROPOSAL_TOOL_NAMES]).toEqual(["list_proposals", "get_proposal"]);
});

test("the error codes only grow at the end: unrelated_histories follows invalid_content", () => {
  expect(mcp.MCP_ERROR_CODES.slice(-9)).toEqual([
    "edit_failed",
    "compile_errors",
    "no_changes",
    "ref_changed",
    "proposal_closed",
    "base_required",
    "invalid_edit",
    "invalid_content",
    "unrelated_histories",
  ]);
});

test("the comparison read tool is compare_refs", () => {
  expect([...mcp.COMPARE_TOOL_NAMES]).toEqual(["compare_refs"]);
});

test("the write tools are propose_change and comment_on_proposal", () => {
  expect([...mcp.WRITE_TOOL_NAMES]).toEqual(["propose_change", "comment_on_proposal"]);
});

test("the read tools are the eight of ADR-0013 plus list_files and get_file, the KPI and data-model tools, get_context_pack, the physical tools get_join_path and find_source, and get_document", () => {
  expect([...mcp.READ_TOOL_NAMES].sort()).toEqual([
    "explain_measure",
    "find_source",
    "get_capability_coverage",
    "get_context_pack",
    "get_data_object",
    "get_document",
    "get_element",
    "get_fact",
    "get_file",
    "get_join_path",
    "get_masterdata_lineage",
    "get_process_journey",
    "get_process_map",
    "get_value_stream_maturity",
    "list_diagnostics",
    "list_files",
    "list_refs",
    "search_elements",
    "validate_dsl",
  ]);
});
