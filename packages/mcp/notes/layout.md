# Layout

```
src/
  context.ts       McpContext and friends (the host contract)
  errors.ts        MCP_ERROR_CODES, McpToolError, McpMessage, renderMcpMessage (ui:mcp.errors)
  change-problems.ts  changeProblemText (refused change sets by their details)
  server.ts        createMcpServer, SERVER_INSTRUCTIONS
  search.ts        fold, searchElements, resolveElement, candidatesFor
  format/          compact, names (namesOf, kindLabel), diagnostics (diagnosticOutput), source,
                   proposals (proposalOutput, eventOutput, commentOutput, proposalNames)
  tools/           tool.ts (defineTool, runner, pagination, READ_TOOL_NAMES, PROPOSAL_TOOL_NAMES,
                   WRITE_TOOL_NAMES),
                   output.ts (shared output schemas, Answer), one file per tool
  index.ts
```
