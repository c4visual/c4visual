import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose builder writes dist/ and the .vsix for `pnpm build` only.
// `test/vsix.setup.ts` builds the .vsix once into a temporary folder for the package tests.
// `vscode` exists only inside VS Code: the tests of the client options get test/vscode-stub.ts.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^vscode$/,
        replacement: fileURLToPath(new URL("./test/vscode-stub.ts", import.meta.url)),
      },
    ],
  },
  test: {
    globalSetup: ["./test/vsix.setup.ts"],
  },
});
