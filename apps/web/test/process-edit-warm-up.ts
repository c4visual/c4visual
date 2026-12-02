// The process editor's warm-up once per test file, as test/editor-warm-up.ts does for the
// DSL editor. A process-editor test file runs in project `web-mocking` (vitest.config.ts),
// with a module graph of its own, so its first editor imported the page, the lazy modeler surface
// (the stub) and the working copy's compile (handler, engine, Langium) cold, and that compile runs
// on the main thread in jsdom: on a loaded CI runner the file's first editor test ran out of its
// 5 s timeout. A file warms up once at module level (no test's timeout), so its tests pay only
// their own work. A file that uses it stubs the modeler with `test/modeler-stub.tsx` and tracks
// its working copy (`trackWorkingCopy` in its `vi.mock` of the client).
import { warmUpSettled } from "./editor-warm-up";
import { leaveWarmUp, type RenderAppOptions, renderApp } from "./helpers";
import { modelerMounted, resetModeler } from "./modeler-stub";
import { queriesSettled } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

/**
 * Opens the process editor at `options.url` once, waits until the modeler has mounted, the
 * requests are answered and the working copy has compiled, and leaves nothing behind. Call it once
 * at a test file's module level; the 30 s limit of `warmUpSettled` fails the file with a named
 * error instead of hanging the job.
 */
export async function warmUpProcessEditor(options: RenderAppOptions): Promise<void> {
  resetModeler();
  const app = await renderApp(options);
  await warmUpSettled(
    (async () => {
      await modelerMounted();
      await queriesSettled(app.queryClient);
      await workingCopySettled();
    })(),
    "did the modeler mount (modeler-stub) and is the working copy tracked (trackWorkingCopy)?",
  );
  leaveWarmUp(app);
  resetModeler();
}
