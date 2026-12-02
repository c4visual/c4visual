// A stand-in for src/model/compile-worker.ts in the pools of test/compile-pool.test.ts. Every
// compile and every plan (`applyOperations`) is counted (CompileGate); what a compile does is the
// text of the file `command`, else `workerData.command`, else `echo`; a plan the file `command`,
// else `workerData.applyCommand`, else `echo` (`workerData.plans: false`: the worker plans
// nothing, as `serveCompiles(compile)` alone):
//   echo          answers `workerData.result`, else { threadId, paths } (the FileSet's paths); a
//                 plan `workerData.applied`, else { threadId, paths, operations, options }
//   hold          like echo, after the gate is released; blocks the worker thread until then
//   throw         throws an EngineFailure (own name and `code`)
//   throw-string  rejects with a string
//   uncloneable   answers a function, which structured clone cannot copy
//   exit          ends the worker thread with exit code 3
//   crash         throws outside the compile; it never answers
//   allocate      keeps allocating until the worker's heap limit (`resourceLimits`) ends it
// Imports only `.ts` files and Node built-ins, so it runs without the resolve hooks.

import { threadId, workerData } from "node:worker_threads";
import type { ApplyResult, CompileResult } from "@c4visual/engine";
import {
  type InterviewApplyOperationsFunction,
  serveCompiles,
} from "../../src/model/compile-pool.ts";
import type { CompileFunction } from "../../src/model/model-service.ts";
import { CompileGate } from "./compile-gate.ts";

export interface FixtureWorkerData {
  readonly gate: SharedArrayBuffer;
  readonly command?: string;
  readonly result?: CompileResult;
  readonly applyCommand?: string;
  readonly diagramCommand?: string;
  readonly applied?: ApplyResult;
  /** `false`: the worker serves compiles only. */
  readonly plans?: boolean;
}

class EngineFailure extends Error {
  readonly code = "E_ENGINE";

  constructor() {
    super("the engine failed");
    this.name = "EngineFailure";
  }
}

const data = workerData as FixtureWorkerData;
const gate = new CompileGate(data.gate);

/** Counts a compile or a plan, then does `command`; `echo` makes the answer. */
async function run<T>(command: string, echo: () => T): Promise<T> {
  gate.count();
  switch (command) {
    case "hold":
      gate.hold();
      return echo();
    case "throw":
      throw new EngineFailure();
    case "throw-string":
      return Promise.reject("not an error");
    case "uncloneable":
      return { model: () => undefined } as never;
    case "exit":
      process.exit(3);
      break;
    case "allocate": {
      // About 8 MB per array, every one kept: past a small heap limit in a few steps.
      const kept: number[][] = [];
      for (;;) kept.push(new Array<number>(1 << 20).fill(kept.length));
    }
    case "crash":
      setImmediate(() => {
        throw new Error("the worker crashed");
      });
      return new Promise<never>(() => {});
  }
  return echo();
}

const compileFixture: CompileFunction = (files) =>
  run(
    files.get("command") ?? data.command ?? "echo",
    () => data.result ?? ({ threadId, paths: [...files.keys()] } as never),
  );

const applyFixture: InterviewApplyOperationsFunction = (files, operations, options) =>
  run(
    files.get("command") ?? data.applyCommand ?? "echo",
    () => data.applied ?? ({ threadId, paths: [...files.keys()], operations, options } as never),
  );

serveCompiles(
  compileFixture,
  data.plans === false ? undefined : applyFixture,
  data.plans === false ? undefined : { apply: applyFixture },
  () => run(data.diagramCommand ?? "echo", () => []),
);
