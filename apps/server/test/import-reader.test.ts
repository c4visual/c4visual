import { DEFAULT_IMPORT_READ_LIMITS, readImportFile } from "@c4visual/import";
import { afterEach, expect, test } from "vitest";
import { importFixture } from "../../../packages/import/test/import-fixtures.ts";
import { ImportReader, type ImportReaderOptions } from "../src/write/import-reader.ts";

// The reader of imported spreadsheets: a worker thread per file, one file at a time, with a time
// and a memory limit. The first test runs the real worker from the sources; the others a stand-in
// (fixtures/import-worker.ts) that does what the file's name says and starts in a few milliseconds.

const LIMITS = DEFAULT_IMPORT_READ_LIMITS;
const STAND_IN = new URL("./fixtures/import-worker.ts", import.meta.url);

const readers: ImportReader[] = [];
afterEach(async () => {
  await Promise.all(readers.splice(0).map((reader) => reader.close()));
});

function readerOf(options: ImportReaderOptions = {}): ImportReader {
  const reader = new ImportReader(options);
  readers.push(reader);
  return reader;
}

const named = (name: string) => ({ name, data: new Uint8Array([1, 2, 3]) });

test("answers what readImportFile answers, a refusal with its code and details", async () => {
  const reader = readerOf();
  const file = { name: "excel.xls", data: importFixture("excel.xls") };
  expect(await reader.read(file, LIMITS)).toStrictEqual(readImportFile(file, LIMITS));
  // The caller's bytes stay its own.
  expect(file.data.byteLength).toBeGreaterThan(0);
  await expect(reader.read(file, { maxBytes: 10, maxFiles: 5 })).rejects.toMatchObject({
    name: "ImportError",
    code: "payload_too_large",
    statusCode: 413,
    details: { limit: "maxBytes", maxBytes: 10, maxFiles: 5 },
  });
});

test("the server's thread goes on while a file is read", async () => {
  const reader = readerOf({ workerUrl: STAND_IN });
  let done = false;
  const reading = reader.read(named("busy"), LIMITS).then(() => {
    done = true;
  });
  // The stand-in computes for 300 ms; a timer of this thread fires meanwhile.
  await new Promise((resolve) => setTimeout(resolve, 1));
  expect(done).toBe(false);
  await reading;
});

test("a file past the time or the memory limit is refused, and the next one is read", async () => {
  const reader = readerOf({ workerUrl: STAND_IN, timeLimitMs: 2000, memoryLimitMb: 32 });
  const refused = { code: "invalid_import", details: { reason: "unsupported_format" } };
  await expect(reader.read(named("endless"), LIMITS)).rejects.toMatchObject({
    ...refused,
    message: "The file takes too long to read",
  });
  await expect(reader.read(named("allocate"), LIMITS)).rejects.toMatchObject({
    ...refused,
    message: "The file needs too much memory to be read",
  });
  expect(await reader.read(named("echo"), LIMITS)).toMatchObject({ format: "csv" });
});

test("an unexpected error and an unexpected exit reject as such", async () => {
  const reader = readerOf({ workerUrl: STAND_IN });
  await expect(reader.read(named("throw"), LIMITS)).rejects.toThrow("the reader failed");
  await expect(reader.read(named("exit"), LIMITS)).rejects.toThrow("exit code 3");
});

test("files are read one at a time, in order; past the waiting ones the reader is overloaded", async () => {
  const reader = readerOf({ workerUrl: STAND_IN, maxWaiting: 2 });
  const order: string[] = [];
  const read = (name: string, mark: string) =>
    reader.read(named(name), LIMITS).finally(() => order.push(mark));
  const reads = [read("busy", "a"), read("throw", "b"), read("echo", "c")];
  await expect(reader.read(named("echo"), LIMITS)).rejects.toMatchObject({
    code: "service_unavailable",
    details: { dependency: "import_reader", reason: "overloaded", retryable: true },
  });
  const settled = await Promise.allSettled(reads);
  expect(settled.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  expect(order).toEqual(["a", "b", "c"]);
});

test("closing ends the read under way and refuses the waiting ones", async () => {
  const reader = readerOf({ workerUrl: STAND_IN });
  const reads = [reader.read(named("endless"), LIMITS), reader.read(named("echo"), LIMITS)];
  const settled = Promise.allSettled(reads);
  await reader.close();
  for (const outcome of await settled) {
    expect(outcome).toMatchObject({
      status: "rejected",
      reason: { code: "service_unavailable", details: { reason: "closed", retryable: false } },
    });
  }
  await expect(reader.read(named("echo"), LIMITS)).rejects.toMatchObject({
    details: { reason: "closed" },
  });
});
