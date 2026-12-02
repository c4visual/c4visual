# Release version

`src/version.ts` reads the root `package.json` version, as the web bundle does. CLI help, --version,
MCP initialization and bundle checks use that canonical version dynamically; no literal 0.0.0
expectation survives a release bump. `scripts/version.test.mjs` checks every app/package manifest
against root and requires the chosen non-placeholder version's changelog heading. The first version
bump/tag remains the owner's decision.
