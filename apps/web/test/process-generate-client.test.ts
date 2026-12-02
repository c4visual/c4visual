import { afterEach, expect, test, vi } from "vitest";
import { generateDiagram } from "../src/features/process-edit/generate-diagram";

const REQUEST = {
  files: new Map<string, string>(),
  process: "process:order",
  department: "org:sales",
} as const;
class FakeWorker {
  static current: FakeWorker;
  static throws = false;
  terminated = false;
  onmessage?: (event: MessageEvent) => void;
  onmessageerror?: () => void;
  onerror?: () => void;
  constructor() {
    FakeWorker.current = this;
  }
  postMessage() {
    if (FakeWorker.throws) throw new Error("clone failed");
  }
  terminate() {
    this.terminated = true;
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  FakeWorker.throws = false;
});
function start() {
  vi.stubGlobal("Worker", FakeWorker);
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const answer = generateDiagram(REQUEST, controller.signal);
  return { controller, answer, worker: FakeWorker.current, remove };
}
test("success terminates the one-shot worker and removes its abort listener", async () => {
  const { answer, worker, remove } = start();
  const result = { ok: false, reason: "invalid_context", issues: [] };
  if (worker.onmessage === undefined) throw new Error("worker listener missing");
  worker.onmessage({ data: result } as MessageEvent);
  expect(await answer).toEqual(result);
  expect(worker.terminated).toBe(true);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
});
test("abort terminates the worker and rejects the pending answer", async () => {
  const { answer, controller, worker } = start();
  const rejected = expect(answer).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await rejected;
  expect(worker.terminated).toBe(true);
});
test("message deserialization failure terminates worker and removes listener", async () => {
  const { answer, worker, remove } = start();
  expect(worker.onmessageerror).toBeTypeOf("function");
  const rejected = expect(answer).rejects.toThrow("generation failed");
  worker.onmessageerror?.();
  await rejected;
  expect(worker.terminated).toBe(true);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
});
test("postMessage clone failure also terminates worker and removes listener", async () => {
  FakeWorker.throws = true;
  const { answer, worker, remove } = start();
  await expect(answer).rejects.toThrow("clone failed");
  expect(worker.terminated).toBe(true);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
});
