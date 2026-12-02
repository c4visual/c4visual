// Run by test/native-start.test.ts with plain Node, as `pnpm start` does:
//   node --import ./src/resolve-hooks.ts test/native/load-server.ts
// Loads the whole server (and with it every workspace package) and compiles a tiny workspace,
// here and in the compile worker that `pnpm start` would use (from the sources).

import { compile } from "@c4visual/engine";
import { buildApp } from "../../src/app.ts";
import { CompilePool } from "../../src/model/compile-pool.ts";
import { engineVersion } from "../../src/model/engine-version.ts";

const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
]);
const result = await compile(files);
const pool = new CompilePool({ size: 1 });
const inWorker = await pool.compile(files).finally(() => pool.close());
process.stdout.write(
  `${JSON.stringify({
    buildApp: typeof buildApp,
    elements: Object.keys(result.model.elements),
    workerElements: Object.keys(inWorker.model.elements),
    engineVersion: await engineVersion(),
  })}\n`,
);
