# Stack

React 19 · Vite 8 · TanStack Router (file-based routes via `@tanstack/router-plugin`) · TanStack
Query · Tailwind CSS 4 (`@tailwindcss/vite`) · shadcn/ui (components copied into
`src/components/ui` and owned by us; Radix primitives, cmdk, lucide icons) · react-i18next on
`@c4visual/i18n` · diagrams via `@c4visual/diagram-ui`.

## What each workspace package is for

The root `CLAUDE.md`'s table says which packages the app may use; this is where each one comes in.

| Package | Used by |
|---|---|
| `dsl` | The DSL editor |
| `engine` | The working-copy worker (compiles, the process editor's link operations); the `scaffoldFiles` of „Eigenes Unternehmen anlegen“, loaded on demand |
| `bpmn` | On the main thread: the process editor's task list, the save bar's counts, the save's `diffBpmn` and orphan check, the review's diagram changes and the roles note's lane names (`parseBpmn`) |
| `context-pack` | The „Exportieren“ menu's AI context pack in Expert mode, loaded on demand |
| `diagnostic-text` | `features/diagnostics/render.ts` |
