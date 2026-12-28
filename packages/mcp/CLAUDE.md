# @c4visual/mcp

MCP tool definitions for the company model
([ADR-0013](../../docs/adr/0013-mcp-server-and-ai-assistance.md)), independent of the transport.
`apps/server` serves them over Streamable HTTP, `apps/cli` over stdio. The package
holds no transport, auth, HTTP, Node APIs, clock or randomness; the host (`McpContext`) supplies
refs, compiles, files and permission checks. Its write tools never commit: `propose_change` only
creates or appends to a proposal branch, never writes to `main` or scenarios (invariant 10), and
`compare_refs` creates no ref.

## Rules

- **Purity:** no transport, auth, HTTP, Node APIs, clock or randomness in `src`
  (`test/server.test.ts` checks the imports); deterministic like the engine: same compile result,
  same answer. `@c4visual/views` is a devDependency only (`src` uses no views).
  `@c4visual/context-pack` builds the AI context pack `get_context_pack` serves; the
  tools never build it from `views` either.
- **`validate_dsl`** imports path classification from `@c4visual/engine/classify`, never the
  compiler entry; the host supplies `compiled`/`compileOverlay` (the server runs them in workers).
- **Authorization first:** every tool calls `ctx.authorize` exactly once, before it reads
  anything, like the REST API (viewer for reads, keyuser/expert for proposals within their scope).
  A denied call (anything but `true`) answers `forbidden`; a throwing `authorize` denies too, as
  `internal_error` with the error sent to `onError` (a host failure, `test/permissions.test.ts`).
  Either way no other `ctx` method is called. `comment_on_proposal` asks `comment`, not `propose` (ADR-0023 lets viewers comment).
- **Inputs:** zod raw shapes (the SDK validates and lists them as JSON Schema).
- **Outputs:** compact JSON with element keys and a `names` map (key → display name); messages and
  kind labels in the `ctx` locale. Keep them small: paginate lists, drop empty lists, `false`
  flags and `provenance` (report `source` once).
- **Strict output schemas:** every tool declares a strict zod object (`output`, built from
  `tools/output.ts`); `run` returns `Answer<Output>`; the answer goes out as `structuredContent`
  and as the same JSON text. A new output field goes into the schema and the description's
  top-level `Returns { … }` list in the same change (optional fields with `?`; two-form tools list
  the union first). An undeclared field is an `Output validation error`. A new `ModelDiff` field
  is added to `compare_refs`' schema too.
- **Descriptions** are written for LLMs: what it returns, which ids it accepts, an
  `Example: <tool> {…} -> {…}` (checked by `test/server.test.ts`). Keep them and
  `SERVER_INSTRUCTIONS` stable: clients cache them.
- **Errors are user-facing (invariant 9):** a tool throws
  `new McpToolError(code, { key, params? })` (or `{ key, count, params? }`) with a key of
  `ui:mcp.errors` in `packages/i18n`, never an English sentence; host refusals are such messages
  too (never an `ApiProblem.message` passed through). Texts name tools and arguments verbatim in
  both languages. Exception: the interview draft tools' `issues[].reason` stays English (a text
  from `ui:mcp.errors.interview` is rendered in `en`).
- **Error envelope:** `isError: true`, text `{"error":{code,message,candidates?,diagnostics?}}`,
  no `structuredContent`. A throwing host method gives `internal_error`; the error goes to
  `onError`, its message never to the client.
- **`MCP_ERROR_CODES` are stable;** add new codes at the end only.
- **Registration order:** `READ_TOOL_NAMES`, then `PROPOSAL_TOOL_NAMES` (host has `listProposals`
  and `getProposal`), then `COMPARE_TOOL_NAMES` (`compareRefs`), then `COMMENT_TOOL_NAMES`
  (`listProcessComments`, ADR-0044), then `REPORT_TOOL_NAMES` (`valueStreamReport`, ADR-0045),
  then `KNOWLEDGE_TOOL_NAMES` (`knowledge`, ADR-0053), then `WRITE_TOOL_NAMES`, each
  write tool only when its host method exists (the CLI serves read tools only). One server per
  `ctx`, i.e. per caller.
- **Texts from outside** (`format/knowledge.ts`, ADR-0053) go out only through `quoted` or `describedAs`, in `foreignText`, every other string about them through `oneLined`; the description of every tool with one holds `FOREIGN_TEXT_NOTE`.
- **Interview draft tools** are in-process definitions only, never registered in
  `createMcpServer`, `/mcp` or the CLI.
- **`propose_change` safety:** checked against the version the client loaded (`base`,
  ADR-0021), never moved onto a newer head; refusals create nothing; the "no new errors" gate uses
  `diagnosticsDelta` with `movedPathsOf` like the server's gate.
- **Pinned together:** `test/index.test.ts` pins the runtime exports; `scripts/docs.test.mjs`
  requires [docs/model/expert-tools.md](../../docs/model/expert-tools.md) to list every tool of
  the seven name lists and every client-facing `MCP_ERROR_CODES` entry (all but `invalid_edit`):
  change them together. `apps/server/test/mcp.test.ts` pins the external tool list and consumes
  the public schemas; `apps/server/test/compare.test.ts` checks `compare_refs` against the route.
- **Tests:** one file per tool in `test/`, in-memory transport against the compiled example
  workspace (`test/helpers.ts`: `connect`, `exampleContext`). A file that compiles the example
  does it once in `beforeAll` and shares one connected host; no test gets a higher timeout.
 `get-process-journey.test.ts` holds the core journey (o2c, CRM → ERP
  Medienbruch C4V-PR-003).

## Map

```
src/
  index.ts            public exports
  context.ts          McpContext and its types (the host contract)
  errors.ts           MCP_ERROR_CODES, McpToolError, McpMessage, renderMcpMessage (ui:mcp.errors)
  change-problems.ts  changeProblemText (refused change sets by their details)
  server.ts           createMcpServer, SERVER_INSTRUCTIONS
  search.ts           fold, element search, key resolution, candidates
  interview-tools.ts  createInterviewDraftTools (internal interview draft tools)
  format/             compact, names, diagnostics (DiagnosticOutput), source, proposals,
                      business (the derived business model per compiled model, fields, steps),
                      physical (physical names, stored tables and columns, lineage, joins),
                      documents (an element's documents with their state), parts (a long text in parts),
                      knowledge (sources from outside, their mark of trust and the quotation)
  tools/              tool.ts (defineTool, runner, pagination, tool name lists), output.ts
                      (shared output schemas, Answer), one file per tool
test/                 one *.test.ts per tool, plus permissions, server, output-schema, index,
                      journey-view, errors, format-diagnostics; helpers.ts
```

## Notes

- [Owns](notes/owns.md): read before changing which tools exist, when each is registered and what
  each host method (`propose`, proposals, `compareRefs`, `commentOnProposal`) is for.
- [Rules](notes/rules.md): the original rule text (authorization, schemas, descriptions, purity)
  in full.
- [Public API](notes/public-api.md): read before changing an export, a tool name list, the output
  schema exports, `MCP_ERROR_CODES` or the `McpContext` contract and its per-method semantics
  (authorize requests, overlays, file sizes, propose/append, proposal reads, compare).
- [Tools](notes/tools.md): read before changing a tool's inputs, outputs or behaviour (search
  ranking and aliases, DiagnosticOutput, journey order, lineage, `validate_dsl`, files,
  `propose_change`'s check order, proposals, `compare_refs`, `comment_on_proposal`, the error
  envelope and localization, the KPI and data-model tools, `get_context_pack`,
  the physical tools `get_join_path` and `find_source` and the physical blocks, the documents with their state).
- [Layout](notes/layout.md): the original source layout.
- [Tests](notes/tests.md): read before changing tests, `test/helpers.ts`'s fake hosts or the
  shared `beforeAll` setup.
- [Internal interview draft tools](notes/internal-interview-draft-tools.md): read before
  changing `createInterviewDraftTools`, its host contract, scope limits, `INTERVIEW_TOOL_LIMITS`,
  result shape or the ordinary transport's `invalid_edit` fallback.
- [Host release identity](notes/host-release-identity.md): read before changing the
  version the hosts pass to `createMcpServer`.
