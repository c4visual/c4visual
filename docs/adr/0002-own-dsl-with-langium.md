# ADR-0002: Own DSL built with Langium

- **Status:** Accepted
- **Date:** 2026-11-04
- **Updated:** 2026-11-14: amendment, the language's version and compatibility promise.

## Context

We want file-based, versionable architecture descriptions like Structurizr's "models as code". Our
domain needs concepts that the C4 model and Structurizr DSL don't have: departments, Stammdaten with
a leading system per attribute group, processes linked to BPMN, interfaces as objects,
capabilities and shop-floor assets. These need real validation rules (e.g. exactly one leading
system), not conventions on tags and properties.

## Decision

- An own, C4-inspired DSL in `.c4v` files with English keywords and built-in domain concepts
  ([language specification](../reference/language-specification.md)).
- Implemented with **Langium** (TypeScript): grammar → parser, AST types, scoping, validation, a
  language server (LSP) for VS Code and Monaco, formatting and code actions. The same parser runs in
  the browser, server, CLI and VS Code.
- Language versioning via `dslVersion` in `c4visual.json`; v0 may break, v1 freezes the core syntax
  (made concrete for the first release in the amendment below).
- Interoperability (Structurizr DSL/JSON import; PlantUML/Mermaid/ArchiMate export) is a roadmap
  feature, not a design constraint.

## Consequences

- Full control over semantics and error messages; first-class completion and validation for users.
- We own grammar evolution: the spec, the example workspace and migrations must be maintained.
- Scoping (typed namespaces, department-local resolution) is custom Langium code.

## Amendment 2026-11-14 — spec 1.0 and the compatibility promise

**** the public "spec 1.0" promise below is confirmed (every
later 1.x release reads existing workspaces with the same meaning; new keywords only where they
cannot collide with identifiers; a breaking change needs 2.0 with a migration note). This stays within
this ADR's frame ("v1 freezes the core syntax"); the first release's language reference no longer
calls itself a draft. The details follow the same frame: `dslVersion` `"0"` for spec 1.x, no
`migrate` command, a missing check is a fix, no formatter.

- The language reference ([language specification](../reference/language-specification.md)) is **spec
  1.0** at the first release. The language has its own version `major.minor`, independent of the
  application's version.
- **Minor versions only add** (declarations, statements, values, diagnostics): a workspace that
  compiles with a release keeps compiling, with the same meaning, with every later release of the
  same major version. A new keyword is added only where it cannot collide with an identifier that
  was allowed before; otherwise the change is breaking.
- **A breaking change needs a new major version and a migration note** in the release notes
  ([CHANGELOG.md](../../CHANGELOG.md)) that names the step for existing files. It raises
  `dslVersion`. A check that was missing for something the reference already forbids is a fix,
  named in the release notes, not a breaking change.
- `dslVersion` in `c4visual.json` is the file-format marker: `"0"` for every spec 1.x, with no
  code change at the first release (the engine keeps `SUPPORTED_DSL_VERSIONS = ["0"]`, the
  scaffold and the web editor keep writing `"0"`). An upgrade never rewrites the files in git,
  and no `migrate` command is promised: the migration note says what to do.
- Not built: a formatter. The decision above lists "formatting" among Langium's services; the
  language server has none, and the reference no longer names it.

## Alternatives considered

- **Structurizr DSL compatible:** reuses an ecosystem, but needs a Java service for the parser and
  encodes our concepts as plain strings.
- **Build on LikeC4:** modern TypeScript stack with multi-file merge, but our concepts would live
  in metadata strings and we'd depend on their grammar and roadmap.
- **YAML + JSON Schema:** no custom tooling, but verbose and unpleasant to write for large models.
