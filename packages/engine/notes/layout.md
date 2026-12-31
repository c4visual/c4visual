# Layout

```
src/
  classify.ts          classifyFile, FileKind, WORKSPACE_CONFIG_FILE
  workspace-config.ts  checkDslVersion, SUPPORTED_DSL_VERSIONS (C4V-FILE-005), workspaceSettings,
                       setInstructionWarnings
  starter-workspace.ts starterWorkspace, STARTER_ORGANIZATION_FILE: c4visual.json and the company
  scaffold.ts          scaffoldFiles, identifierOf: the four files of a new workspace
  step-names.ts        withBpmnStepNames (internal): BPMN flow-node names for unnamed steps
  step-sequences.ts    stepSequencesOf (internal): BPMN order and flow per file, lanes per process
  compile.ts           compile, CompileResult, CompileStats; classifyFiles, compileLinked,
                       unsupportedVersion (internal)
  compiler.ts          createCompiler, Compiler, CompilerOptions, CompilerChange (incremental)
  apply-operations.ts  applyOperations, ApplyOptions, ApplyResult, AppliedOperations,
                       RefusedOperation; composeRenames (internal)
  process-draft.ts     planProcessDraft, planProcessDiagram, validateProcessDraftResult and types
  process-diagram-description.ts internal derivation of existing DSL-only linear intent
  layout-findings.ts   layoutFindings, isOutsideLayout (internal): C4V-FILE-006, C4V-PR-008
  exchange-texts.ts    exchangeTexts: a workspace with other words
  operation-summary.ts summarizeOperation: OperationSummary of an operation
  plan-hash.ts         planHashOf (public), sha256Hex (internal)
  index.ts
```
