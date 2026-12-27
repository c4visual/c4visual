import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { editorBundleGuard } from "./vite-plugins/editor-bundle-guard.ts";
import { fontLicenseGuard } from "./vite-plugins/font-license-guard.ts";
import { sameOriginFonts } from "./vite-plugins/same-origin-fonts.ts";

// Route generation options live in tsr.config.json, shared with `pnpm generate` (tsr generate).
// The router plugin must come before the React plugin. sameOriginFonts() fails the build on a font
// URL to another origin (ADR-0019), fontLicenseGuard() on a font file whose license is unchecked
// (neither IBM Plex nor named in scripts/embedded-licenses.mjs). editorBundleGuard() fails it
// when the initial bundle holds editor or modeler code, or the editor or its workers exceed their
// gzip budgets (CLAUDE.md, Editor).
export default defineConfig({
  plugins: [
    tanstackRouter(),
    react(),
    tailwindcss(),
    sameOriginFonts(),
    fontLicenseGuard(),
    editorBundleGuard(),
  ],
  resolve: {
    // zod without its `new Function` probe, which the server's CSP reports (src/lib/zod-jitless.ts).
    alias: [
      {
        find: /^zod$/,
        replacement: fileURLToPath(new URL("src/lib/zod-jitless.ts", import.meta.url)),
      },
      // The Markdown parser's character names without the DOM (src/lib/character-references.ts).
      {
        find: /^decode-named-character-reference$/,
        replacement: fileURLToPath(new URL("src/lib/character-references.ts", import.meta.url)),
      },
    ],
  },
  server: {
    // `pnpm dev` runs apps/server on its default port (C4V_PORT=3000) next to Vite.
    proxy: {
      "/api": "http://localhost:3000",
      // The in-app help is the docs dev server (`pnpm dev` starts it with base /help/).
      "/help": "http://localhost:5174",
    },
  },
});
