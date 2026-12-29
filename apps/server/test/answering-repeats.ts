import { createHash } from "node:crypto";
import type { CompileResult } from "@c4visual/engine";
import type { CompileFunction } from "../src/model/model-service.ts";

/** How many compiled workspaces a file keeps: the ones it was seeded with, and what a test made of them. */
const KEPT_COMPILES = 12;

/**
 * `compile`, which answers the same workspace from the last time. Each test has a server and a database of its own, so
 * each compiled the workspace its file was seeded with again: more than a second for the demo company. The
 * result depends on the files and the documents alone (root invariant 2). Each caller gets a copy, as from
 * the worker, so no test can change what another one gets.
 */
export function answeringRepeats(compile: CompileFunction): CompileFunction {
  const kept = new Map<string, Promise<CompileResult>>();
  return async (files, documents) => {
    const hash = createHash("sha256");
    // In the order they came: whoever shows that the order means nothing gets a compile for each.
    hash.update(JSON.stringify([[...files], documents ?? null]));
    const key = hash.digest("hex");
    let result = kept.get(key);
    kept.delete(key);
    result ??= compile(files, documents);
    kept.set(key, result);
    // A failed one is tried again.
    result.catch(() => kept.delete(key));
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT_COMPILES) break;
      kept.delete(oldest);
    }
    return structuredClone(await result);
  };
}
