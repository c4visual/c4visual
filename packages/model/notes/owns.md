# Owns

- **Types:** `CompanyModel`, elements per namespace (org, element, data, interface, capability,
  process, role), relations, `Provenance`, `Diagnostic`, `ElementKey`.
- **Merge** of per-file partial models into one `CompanyModel`: union plus duplicate detection
  ([spec §14](../../../docs/reference/language-specification.md#14-merge-semantics)).
- **Domain rules** ([spec §15](../../../docs/reference/language-specification.md#15-diagnostics)): MD, IF, LOC, PR (except
  BPMN file/id checks, which live in `bpmn`), SYS, CAP, OT, ORG.
- **Analyses:** process journey + Medienbruch, master-data lineage, capability coverage, OT
  boundary.
- **Semantic diff** between two models: keys added, removed and renamed, fields changed, value
  scales added, removed and changed (`diff.ts`).
- **Workspace path rules** (`paths.ts`): the one check of the security-relevant rules for
  workspace-relative paths (`..`, `.git` and its NTFS/HFS aliases, `\`, drive letters), shared by
  `api-contract`, `mcp` and the server's uploads. `packages/workspace` keeps a deliberate copy as its second line of
  defence; `apps/server/test/path-rules.test.ts` checks that both give the same answers.
- **Edit operation types** (`edit.ts`, ADR-0022): the vocabulary forms, review actions, the BPMN
  panel and the interview change the model with. Types only; `dsl` plans, `engine` applies,
  `api-contract` validates.
