# Release version

`src/version.ts` reads the root `package.json` version, as the web bundle does. CLI help, --version,
MCP initialization and bundle checks use that canonical version dynamically; no literal version
expectation survives a release bump. `scripts/version.test.mjs` checks every app/package manifest
against root and requires the chosen non-placeholder version's changelog heading. The first release
is 0.1.1 (tag `v0.1.1`); each later bump and tag remain the owner's decision
([release runbook](../../../docs/process/release.md)).
