# Rules

- **Isomorphic:** Langium services must work in a Web Worker and in Node. Use `EmptyFileSystem` in
  the browser; Node file-system access only in apps (`cli`, `vscode`). Never `langium/node` in
  `src`. `langium/lsp` only in `src/lsp/`, and the main entry (`src/index.ts`) never reaches it;
  `src/monarch.ts` imports no package at all (`test/isomorphic.test.ts` checks all three).
  `tsconfig.json` type-checks `src` without Node types; tests (`test/tsconfig.json`) may use Node.
- A grammar change ships together with the spec update, the example update and builder tests.
- Keep the reserved-word list short: value sets (`category`, `protocol`, `format`, `trigger`,
  `kind`) are identifiers checked by the validator, not keywords.
- **Edit API invariants** ([ADR-0007](../../../docs/adr/0007-editing-dsl-and-guided-forms.md)):
  untouched text stays byte-identical, comments survive, inserted statements follow the
  surrounding indentation, and whole files are never pretty-printed. Text edits come only from the
  primitives in `src/edit/primitives.ts`. Every primitive and every operation has a round-trip
  test through `test/edit-helpers.ts` (see Tests).
- The formatter runs only on an explicit format command, never as a side effect of edits.
- Diagnostics carry code + params; messages come from `packages/i18n`.
