import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose SSR bundle settings are for `pnpm build` only.
export default defineConfig({ test: { globalSetup: ["./test/bundle.setup.ts"] } });
