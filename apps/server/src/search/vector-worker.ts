// Holds the vectors and compares them in a thread of its own for `VectorIndex` (vector-index.ts). Bundled as `dist/vector-worker.mjs`
// (vite.config.ts, mode `vector-worker`); from the sources it starts through vector-worker-source.ts.
import { parentPort } from "node:worker_threads";
import { type Near, type VectorBatch, VectorStore } from "./vectors.ts";

export type VectorOrder =
  /** Starts a second store; it takes over with `use`, and until then the first one answers. */
  | { readonly kind: "renew" }
  | { readonly kind: "use" }
  | ({ readonly kind: "add"; readonly to: "used" | "new" } & VectorBatch)
  | {
      readonly kind: "nearest";
      readonly id: number;
      readonly question: Int8Array;
      readonly allowed: readonly string[];
      readonly limit: number;
    };

export interface VectorAnswer {
  readonly id: number;
  readonly near: readonly Near[];
}

let used = new VectorStore();
let next = new VectorStore();

parentPort?.on("message", (order: VectorOrder) => {
  if (order.kind === "renew") next = new VectorStore();
  else if (order.kind === "use") {
    used = next;
    next = new VectorStore();
  } else if (order.kind === "add") (order.to === "used" ? used : next).add(order);
  else {
    const { id, question, allowed, limit } = order;
    parentPort?.postMessage({
      id,
      near: used.nearest(question, allowed, limit),
    } satisfies VectorAnswer);
  }
});
