# Owns

- `createMcpServer(ctx)` on `@modelcontextprotocol/sdk` (`McpServer`). `ctx` (`McpContext`) is
  the host: refs, compiled models, overlay compiles, workspace files, permission checks and the
  locale.
- **Read tools:** `list_refs`, `search_elements`, `get_element`, `list_diagnostics`,
  `get_process_journey`, `get_process_map`, `get_value_stream_maturity`, `get_masterdata_lineage`, `get_capability_coverage`, `validate_dsl`;
  **:** `list_files`, `get_file` (the exact file text, for targeted edits);
  **:** `explain_measure`, `get_data_object`, `get_fact` (the KPIs and the business
  data model, over `semanticModel` of `@c4visual/model`), served by the server and the CLI; `get_context_pack` (the AI context pack of
  `@c4visual/context-pack`, the same tools' content as one text), also served by both;
  **:** `get_join_path` and `find_source` (the physical joins and where a field is
  stored, over `joinPaths` and `findSource` of `@c4visual/model`), served by both; `get_document` (the text of a
  document and how far it can be relied on, #580), served by both, with a state only where the host has records.
- **Write tool:** `propose_change` checks a change (paths, edits, the "no new errors"
  gate of ADR-0021) and hands it to `ctx.propose`, which creates a proposal branch (permission
  `propose`, with every path). It never writes to `main` or scenarios (invariant 10). Registered
  only when the host implements `propose` (the server, through `ProposalService`); the CLI
  does not, so stdio serves the read tools only.
- **Proposal follow-up:** `list_proposals` and `get_proposal` read proposals with
  their review comments (permission `read`), and `propose_change` with `proposal: <n>` adds the
  change to that open proposal as one commit (`ProposalService.append` on the server) instead of
  opening a new one, so an AI client answers a reviewer's Rückfrage on its own proposal. The two
  read tools are registered only when the host implements `listProposals` and `getProposal` (the
  server; not the CLI). `get_proposal` also lists the `files` the proposal changes, so a
  client knows which files to read.
- **Value stream reports (ADR-0045):** `get_value_stream_report` reads the AI review report the
  host stores (the newest of a value stream, or one by id) through `ctx.valueStreamReport`
  (permission `read`, on the default ref, whose model names the keys); `stale` when it judged
  another commit than the default ref's. Registered only when the host implements it (the server;
  the CLI has no reports). No MCP tool makes a report.
- **Knowledge from outside (ADR-0053):** `list_knowledge_sources`, `search_knowledge`, `get_knowledge_page`,
  `search_tables` and `get_table` read what `ctx.knowledge` has (the server; the CLI has none). Every
  method answers as for an AI client. The systems and modules of the version that is read decide which
  sources there are (`sourcesAbout`), also when a source is read by its id (`sourceOf`). `search_knowledge` asks
  `ctx.knowledge.search`, which joins the searches and orders the hits; the tool drops hits of sources and
  documents this version lacks, adds each document's state (`documentStates`, one call; `documentRecord` reads a history for each) and says what no hit means.
- **Comparing refs:** `compare_refs` answers the semantic diff of two refs (`base`,
  default `defaultRef`; `head`; `mode` `fork` or `direct`, default `fork`) through
  `ctx.compareRefs`, which answers exactly the compare route's `CompareResponse` (server:
  `compareRefModels` of `GET /api/v1/compare`). Read-only: it creates no ref (ADR-0013).
  Registered only when the host implements `compareRefs` (the server; not the CLI). Following ADR-0013 (MCP read tools only, never creates refs). Its strict output schema
  names every key of the model's diff: `diff.propertyScales` (the value scales that
  differ, optional) is listed there, so a new `ModelDiff` field is added to the schema too.
- **Comments:** `comment_on_proposal` adds the caller's comment to an open proposal
  (permission `comment`), through `ctx.commentOnProposal` (server: `ProposalService.addComment`
  over `mcp`), so an AI client answers a Rückfrage in words; the author's comment resets it
  (ADR-0023). Registered only when the host implements `commentOnProposal` (the server).

- `listProcessComments` (ADR-0044): the host's comments on the default ref's processes for
  `list_process_comments`; optional, so the CLI lists no such tool.
