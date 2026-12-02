# Run

```sh
pnpm --filter @c4visual/web dev        # Vite on :5173, /api proxied to apps/server on :3000
pnpm --filter @c4visual/web build      # vite build → dist/
pnpm --filter @c4visual/web generate   # route tree (also run by turbo before typecheck/test/build)
pnpm --filter @c4visual/web test       # Vitest + Testing Library (jsdom)
pnpm e2e                               # root: Playwright E2E (e2e/) against the compose stack
```
