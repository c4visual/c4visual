// Tracks the working copies a page starts, so a test waits until each one has answered everything
// sent to it: the load's compile, every update's and every apply's. In jsdom the worker's
// handler runs on the main thread, and on a busy CI runner one compile of the example takes longer
// than `waitFor`'s one second. A test file wraps the client with it in a module mock:
//
//   vi.mock("../src/features/working-copy/client", async (importOriginal) => {
//     const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
//     const { trackWorkingCopy } = await import("./working-copy-probe");
//     return {
//       ...actual,
//       createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
//         trackWorkingCopy(actual.createWorkingCopyClient(...args)),
//     };
//   });
import type { FileSet } from "@c4visual/model";
import type { WorkingCopyClient } from "../src/features/working-copy/client";
import { macrotask, until } from "./settle";

interface Tracked {
  /** The newest version a load or an update was sent as. */
  sent: number;
  /** The newest version answered (compiled, applied, refused or failed). */
  answered: number;
  /** Applies not answered yet. */
  applying: number;
  /** The client's files (`WorkingCopyClient.files`). */
  readonly files: () => FileSet;
}

/** The working copies of mounted pages (a terminated one is gone until its next request). */
const live = new Set<Tracked>();
const waiting = new Set<() => void>();

function changed(): void {
  for (const notify of [...waiting]) notify();
}

function nextChange(): Promise<void> {
  return new Promise((resolve) => {
    const notify = () => {
      waiting.delete(notify);
      resolve();
    };
    waiting.add(notify);
  });
}

/** The client, unchanged, with every request and answer counted. */
export function trackWorkingCopy(client: WorkingCopyClient): WorkingCopyClient {
  const tracked: Tracked = { sent: 0, answered: 0, applying: 0, files: () => client.files() };
  live.add(tracked);
  client.subscribe((response) => {
    tracked.answered = Math.max(tracked.answered, response.version);
    changed();
  });
  // A terminated client starts a new worker on its next load (React StrictMode does that), so
  // every request tracks it again; the Set ignores a duplicate.
  const sent = (version: number) => {
    live.add(tracked);
    tracked.sent = Math.max(tracked.sent, version);
    changed();
    return version;
  };
  return {
    ...client,
    load: (files, render) => sent(client.load(files, render)),
    update: (change) => sent(client.update(change)),
    apply(operations, change) {
      live.add(tracked);
      tracked.applying += 1;
      changed();
      return client.apply(operations, change).finally(() => {
        tracked.applying -= 1;
        changed();
      });
    },
    terminate() {
      live.delete(tracked);
      client.terminate();
      changed();
    },
  };
}

/** Loaded, and every request answered. */
function settled(tracked: Tracked): boolean {
  return tracked.sent > 0 && tracked.applying === 0 && tracked.answered >= tracked.sent;
}

function allSettled(): boolean {
  return live.size > 0 && [...live].every(settled);
}

/**
 * Waits until the page's working copy has loaded its files and answered every load, update and
 * apply sent to it, and stays so for a turn of the event loop: a change the user just made (its
 * apply waits for the drawing's `saveXML`) and what React renders from an answer get to send
 * theirs first. Not for the drawing's debounce (`DRAWING_DEBOUNCE_MS`): a modeler change is read
 * later. Only the test's timeout bounds the wait.
 */
export function workingCopySettled(): Promise<void> {
  return until(async () => {
    for (;;) {
      await macrotask();
      if (allSettled()) {
        await macrotask();
        if (allSettled()) return;
        continue;
      }
      await nextChange();
    }
  });
}

/**
 * The files of the one working copy of the mounted page (its load, the changes since and the
 * applied operations): what a save of it sends. Call it once the working copy has settled
 * (`workingCopySettled`); throws while no or several working copies run (a save preparing
 * starts one of its own).
 */
export function workingCopyFiles(): FileSet {
  const copies = [...live];
  if (copies.length !== 1) throw new Error(`${copies.length} working copies run, not one`);
  return (copies[0] as Tracked).files();
}
