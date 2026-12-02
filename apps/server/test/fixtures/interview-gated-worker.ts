// Actual compiler/planners; only the reply is held, so durable fences face a real late result.
import "../../src/resolve-hooks.ts";
import { workerData } from "node:worker_threads";
import {
  type InterviewApplyOperationsFunction,
  serveCompiles,
} from "../../src/model/compile-pool.ts";

const { compile, applyOperations, planProcessDraft, planProcessDiagram } = await import(
  "@c4visual/engine"
);
const gate = new Int32Array(workerData.gate);
const apply: InterviewApplyOperationsFunction = async (files, operations, options) => {
  const result = await applyOperations(files, operations, options);
  if (Atomics.load(gate, 0) === 1) {
    Atomics.store(gate, 1, 1);
    Atomics.notify(gate, 1);
    Atomics.wait(gate, 0, 1);
  }
  return result;
};
serveCompiles(compile, applyOperations, {
  apply,
  processDraft: planProcessDraft,
  processDiagram: planProcessDiagram,
});
