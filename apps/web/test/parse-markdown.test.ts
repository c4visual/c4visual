import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  LOAD_LIMIT_MS,
  PARSE_LIMIT_MS,
  parseInWorker,
  WorkerNotLoaded,
} from "../src/features/documents/parse-markdown";

class FakeWorker extends EventTarget {
  static last: FakeWorker;
  readonly posted: unknown[] = [];
  readonly terminate = vi.fn();
  constructor() {
    super();
    FakeWorker.last = this;
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const parse = (signal = new AbortController().signal) => {
  const answer = parseInWorker("Text", signal);
  return { answer, worker: FakeWorker.last };
};

test("answers with the worker's tree and ends the worker", async () => {
  const { answer, worker } = parse();
  expect(worker.posted).toEqual([]);
  worker.dispatchEvent(new MessageEvent("message", { data: "ready" }));
  expect(worker.posted).toEqual(["Text"]);
  worker.dispatchEvent(new MessageEvent("message", { data: { tree: [{ kind: "rule" }] } }));
  expect(await answer).toEqual([{ kind: "rule" }]);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("a text that takes too long, a failure and leaving the page end the worker", async () => {
  const slow = parse();
  // Loading the worker does not count.
  vi.advanceTimersByTime(PARSE_LIMIT_MS * 2);
  expect(slow.worker.terminate).not.toHaveBeenCalled();
  slow.worker.dispatchEvent(new MessageEvent("message", { data: "ready" }));
  vi.advanceTimersByTime(PARSE_LIMIT_MS);
  expect(await slow.answer).toBeNull();
  const failed = parse();
  failed.worker.dispatchEvent(new MessageEvent("message", { data: "ready" }));
  failed.worker.dispatchEvent(new Event("error"));
  expect(await failed.answer).toBeNull();
  const controller = new AbortController();
  const left = parse(controller.signal);
  controller.abort();
  expect(await left.answer).toBeNull();
  for (const { worker } of [slow, failed, left]) expect(worker.terminate).toHaveBeenCalledOnce();
});

test("a worker that does not arrive says nothing about the text", async () => {
  const never = parse();
  const late = expect(never.answer).rejects.toThrow(WorkerNotLoaded);
  vi.advanceTimersByTime(LOAD_LIMIT_MS);
  await late;
  // Its file is gone, as after an upgrade.
  const gone = parse();
  const refused = expect(gone.answer).rejects.toThrow(WorkerNotLoaded);
  gone.worker.dispatchEvent(new Event("error"));
  await refused;
  for (const { worker } of [never, gone]) expect(worker.terminate).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
