// The editor page tests' waits and their warm-up once per file. These files run in project
// `web-mocking` (vitest.config.ts), each with a module graph of its own, so the first editor of a
// file imports the editor page, its lazy surface (the stub) and the working copy's compile
// (handler, engine, Langium) cold, and that compile runs on the main thread in jsdom. On a loaded
// machine that start-up took several seconds and pushed the file's second or third test past its
// 5 s timeout. A file warms up once at module level (no test's timeout), so its tests pay only
// their own work. A file that uses these tracks its working copy (working-copy-probe.ts, in its
// `vi.mock` of the client) and stubs the Monaco surface with a textarea named "Quelltext …".
import { screen } from "@testing-library/react";
import { leaveWarmUp, type MockWorkspace, renderApp, session } from "./helpers";
import { shown } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

/** The stubbed Monaco surface, once the lazy editor has mounted (only the test's timeout bounds it). */
export function editorShown(): Promise<HTMLElement> {
  return shown(() => screen.queryByRole("textbox", { name: /^(?:Quelltext|Source) / }));
}

/**
 * The editor of `main` once mounted and its working copy compiled (and every change since): what a
 * test waits for before it looks at the page, so no compile runs on into the next step or test.
 */
export async function editorSettled(): Promise<void> {
  await editorShown();
  await workingCopySettled();
}

/**
 * How long a warm-up may take. It runs while the file is collected, where no test or hook
 * timeout applies and `editorSettled()` never gives up, so a regression (no surface, an untracked
 * working copy) fails the file with a named error instead of hanging the CI job. This bounds the
 * collection only; no test's timeout changes.
 */
const WARM_UP_LIMIT_MS = 30_000;

/**
 * Waits for a warm-up at a test file's module level (`settling`: the page has mounted and its
 * working copy has compiled) within `WARM_UP_LIMIT_MS`; else fails with `hint`, what to check.
 */
export async function warmUpSettled(settling: Promise<unknown>, hint: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(new Error(`warm-up did not settle within ${WARM_UP_LIMIT_MS / 1000} s: ${hint}`)),
      WARM_UP_LIMIT_MS,
    );
  });
  try {
    await Promise.race([settling, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Opens the editor of `main` on `workspace` as an expert, waits until it has mounted and its
 * working copy has compiled, and leaves nothing behind. Call it once at a test file's module level.
 */
export async function warmUpEditor(workspace: MockWorkspace): Promise<void> {
  const app = await renderApp({
    workspace,
    url: "/r/main/editor",
    session: session({ role: "expert" }),
  });
  await warmUpSettled(
    editorSettled(),
    'did the editor surface mount (a textarea named "Quelltext …") and is the working copy tracked (trackWorkingCopy)?',
  );
  leaveWarmUp(app);
}
