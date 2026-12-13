# Rules

- `validate_dsl` imports path classification from `@c4visual/engine/classify`, never the
  compiler entry. The host supplies `compiled`/`compileOverlay`; the server runs them in workers.
- Every tool checks permissions through `ctx.authorize` before it reads anything, exactly like
  the REST API: viewer for reads, keyuser/expert for proposals within their scope. A denied call
  (anything but `true`) answers `forbidden`; a throwing `authorize` denies as `internal_error`,
  the error going to `onError` like every host failure. Neither calls another `ctx` method.
- Validate tool inputs with zod (raw shapes; the SDK validates them and lists them as JSON
  Schema). Outputs are compact JSON with element keys (for follow-up calls) and a `names` map
  from key to display name; diagnostic messages and kind labels in the `ctx` locale. Keep outputs
  small: paginate lists, drop empty lists, `false` flags and `provenance` (report `source` once; `compact` drops only a
  real provenance, `isProvenance`, never a property named so, #441).
- Every tool declares its answer as a **strict zod object** (`output`, built from
  `tools/output.ts`). The SDK lists it as `outputSchema` (JSON Schema,
  `additionalProperties: false`) and checks every answer against it; `run`'s return type is
  checked against it too (`Answer<Output>`). The runner sends the answer twice: as
  `structuredContent` (clients that validate and type results) and as the same JSON in the text
  block (text-only clients and LLMs; the MCP spec's backwards-compatibility SHOULD). A new output
  field goes into the schema and the description's top-level `Returns { … }` list in the same
  change (optional fields have `?`; two-form tools list the union before describing each form).
  An undeclared field turns the call into an error (`Output validation error`), not silently into
  data.
- Write tool descriptions for LLMs: what the tool returns, which ids it accepts, an example
  (`Example: <tool> {…} -> {…}`, checked by `test/server.test.ts`). Keep them and
  `SERVER_INSTRUCTIONS` stable, because clients cache them.
- No transport, auth, HTTP, Node APIs, clock or randomness in `src` (`test/server.test.ts`
  checks the imports). Deterministic like the engine: same compile result, same answer.
