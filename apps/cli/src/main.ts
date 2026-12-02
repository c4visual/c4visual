// The `c4visual` executable: the entry point of the bundle (dist/c4visual.mjs, `pnpm build`).
import { run } from "./cli";
import { processIo } from "./io";

process.exitCode = await run(process.argv.slice(2), processIo());
