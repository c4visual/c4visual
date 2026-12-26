# Tests

In-memory transport tests (`InMemoryTransport` + SDK `Client`; `test/helpers.ts`: `connect`,
`exampleContext`) against the compiled example workspace, read with `node:fs` including
`c4visual.json` (`test/tsconfig.json` adds the Node types). `connect` lists the tools first, so
the SDK client checks every answer against its listed output schema, and `call` checks that the
text and `structuredContent` agree (none on errors). One file per tool (`list-files`,
`get-file`, `propose-change`, `list-proposals`, `get-proposal`, `comment-on-proposal` and
`compare-refs` included, the last with a host whose `compareRefs` answers a comparison of two
tiny compiles; `exampleContext({ propose })` makes the fake host a write host that records every
request, `history` adds older commits `readFile` reads (a `base` behind the head), `documents`
texts of documents, also ones that cannot be read,
`exampleContext({ proposalStore: PROPOSAL_STORE, userId })` one with proposals: proposal 42 open with a
Rückfrage merged withdrawn, each with its `files`, and `proposal/42` readable as a ref;
`exampleContext({ comment: addedComment })` one with `commentOnProposal` that records every
request), plus `permissions` (authorize per tool, denied calls read nothing, host failures),
`server` (listing, descriptions, schemas, exact top-level Returns fields and optional markers, no
transport code), `output-schema` (the listed schemas, every tool and mode on every element of the
example, strictness) and `index` (exports). `output-schema` also checks the public contracts against the registered
JSON Schemas; `apps/server/test/mcp.test.ts` consumes the public file/journey schemas over the
real endpoint and pins its external tool list. `get-join-path.test.ts` holds the join tool's
criterion: every golden fact × role in the ERP's source tables and its reporting tables
with the `ON` fragment where derivable and the reason where not, and a tiny CRM fixture without a
dialect (`exampleContext({ model })`) for the pairs without SQL text. `linked-processes.test.ts` holds
`calls` in the journey, `get_element` and the descriptions (spec 1.5, a workspace of two
departments). `get-process-journey.test.ts` holds
the core journey: `o2c` returns the ordered systems and interfaces and the CRM → ERP
Medienbruch (C4V-PR-003). `journey-view.test.ts` is the views' end-to-end check: `deriveView`
on the compiled example lists the o2c steps with their BPMN names, the same steps as
`get_process_journey`. It is why `@c4visual/views` is a devDependency: `src` uses no views.

A file whose cases reach the example's compile does it once in a `beforeAll(compiledExample)`
(`interview-tools` compiles its own fixture there), and `get-proposal` and `get-file`
connect one shared host in `beforeAll` and empty its records in `beforeEach`: on a loaded CI
runner the first case would otherwise pay for the compile and the connect, and no test gets a
higher timeout.
