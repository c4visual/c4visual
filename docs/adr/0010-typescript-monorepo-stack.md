# ADR-0010: TypeScript monorepo stack

- **Status:** Accepted; the DSL row's monaco-languageclient is amended by
  [ADR-0028](0028-monaco-without-monaco-languageclient.md) (monaco-editor + own thin client); the
  Packaging row's bundler is recorded by [ADR-0033](0033-vite-ssr-build-for-node-apps.md) (Vite's
  SSR build for the Node apps)
- **Date:** 2026-11-04

## Context

The DSL is Langium/TypeScript (ADR-0002), and its parser must run in the browser (live preview,
editor support) and on the server (merge, validation). The UI is diagram-heavy (C4 views, BPMN).

## Decision

TypeScript everywhere, in one pnpm monorepo. Versions as of 2026-11:

| Concern | Choice |
|---|---|
| Runtime / package manager | Node 24 LTS, pnpm 12 (via corepack), Turborepo 2 |
| Language / lint / format | TypeScript 7 (strict, ESM), Biome 2 |
| DSL | Langium 4 (grammar, LSP, formatter); Monaco + monaco-languageclient in the browser |
| Frontend | React 19, Vite 8, TanStack Router + TanStack Query, Tailwind CSS 4, shadcn/ui, i18next |
| Diagrams | @xyflow/react 12 (React Flow) + elkjs 0.12 for layout |
| BPMN | bpmn-js 18 (viewer/modeler), bpmn-moddle 10 (parsing) |
| Backend | Fastify 5, zod 4 (shared contracts), openid-client 6, pino logging |
| Data | PostgreSQL 17+, Drizzle ORM + drizzle-kit migrations; git CLI for the repo store |
| MCP | @modelcontextprotocol/sdk (TypeScript) |
| Tests | Vitest 5, Playwright |
| Packaging | One Docker image + `compose.yaml`; apps bundled (Vite's SSR build, ADR-0033) |

**Package style:** internal packages are source packages (`exports` → `src/index.ts`, no build);
only apps are bundled. The core packages (`model`, `dsl`, `bpmn`, `engine`, `views`) are isomorphic.

## Consequences

- One language across parser, UI, server, CLI and VS Code; shared types end to end.
- Heavy work (Langium, ELK) runs in Web Workers in the browser.
- TypeScript 7 is the native compiler. If a tool still needs the JavaScript compiler API of
  TypeScript 6, pin it locally for that tool and note it in that package's CLAUDE.md.

## Alternatives considered

- **TypeScript + Vue 3 / Vue Flow:** viable, with a smaller diagram and BPMN ecosystem.
- **.NET API + React frontend:** familiar to Microsoft-centric IT, but the TypeScript DSL parser would
  need a Node helper process: two runtimes to run and keep in sync.
