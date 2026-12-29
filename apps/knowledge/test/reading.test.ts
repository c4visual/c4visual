// One file, one closed-off process (#661 "Every file is treated as hostile"): what it reaches, what ends it, and that whatever it
// does the program itself goes on. The programs run as built (test/bundle.setup.ts).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { zipSync } from "fflate";
import { afterAll, describe, expect, inject, test } from "vitest";
import { hostilePdf } from "../../../examples/knowledge-material/make/hostile-pdf.mjs";
import { readingMemory } from "../src/reading/limits";
import { type NotRead, type ReadingLimits, readFileApart } from "../src/reading/read-file";
import { fakeServer } from "./fake-server";

const MIB = 1024 * 1024;
const LIMITS: ReadingLimits = {
  memory: 600 * MIB,
  time: 4000,
  whole: 20_000,
  output: 50 * MIB,
  part: MIB,
  lookMs: 20,
};
const isLinux = existsSync("/proc/self/status");
const folder = mkdtempSync(join(tmpdir(), "c4v-knowledge-reading-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Reads `file` with the image's reader, or with the prober of the tests; answers the parts. */
async function read(
  file: Buffer | Readable,
  options: {
    readonly reader?: string;
    readonly bytes?: number;
    readonly limits?: Partial<ReadingLimits>;
    readonly signal?: AbortSignal;
  } = {},
): Promise<unknown[]> {
  const parts: unknown[] = [];
  await readFileApart({
    file: file instanceof Readable ? file : Readable.from([file]),
    parameters: {
      bytes: options.bytes ?? (file instanceof Readable ? 0 : file.length),
      reader: options.reader ?? "probe",
    },
    part: async (part) => void parts.push(part),
    signal: options.signal ?? new AbortController().signal,
    limits: { ...LIMITS, ...options.limits },
    program: join(inject("dist"), options.reader === undefined ? "reader.mjs" : "prober.mjs"),
  });
  return parts;
}

const notRead = (reason: NotRead["reason"]) =>
  expect.objectContaining({ name: "NotRead", reason }) as NotRead;

test("the probe says how long the file is and its SHA-256", async () => {
  const file = randomBytes(3 * MIB);
  const sha256 = createHash("sha256").update(file).digest("hex");
  expect(await read(file)).toEqual([{ bytes: file.length, sha256 }]);
});

/** The parts of a sample file, read as in the image. */
const readSample = (name: string) =>
  readHere(readFileSync(new URL(`../../../examples/knowledge-material/${name}`, import.meta.url)));

async function readHere(file: Buffer): Promise<Record<string, unknown>[]> {
  const parts: Record<string, unknown>[] = [];
  const parameters = {
    ...{ reader: "document", bytes: file.length, name: "handbuch", copyAllowed: false },
    ...{ pictures: true, pictureBytes: 10 * 1024 * 1024 },
    zip: { files: 1000, unpackedBytes: 100 * 1024 * 1024 },
  };
  await readFileApart({
    ...{ file: Readable.from([file]), parameters, signal: new AbortController().signal },
    part: async (part) => void parts.push(part as Record<string, unknown>),
    limits: { ...LIMITS, part: 4 * MIB },
    program: join(inject("dist"), "reader.mjs"),
  });
  return parts;
}

test("a PDF file is read behind the closed door: its pages, the picture of the scan before its page, and how many there are", async () => {
  const parts = await readSample("mes-manual/mes-manual-de.pdf");
  expect(parts.map((part) => Object.keys(part)[0])).toEqual([
    ...Array.from({ length: 8 }, () => "page"),
    ...["picture", "page", "page", "total"],
  ]);
  const name = String(parts[8]?.picture);
  expect(parts[9]).toMatchObject({
    page: {
      number: 9,
      text: `![](picture:${name})`,
      lost: expect.arrayContaining([{ code: "scanned", count: 1 }]),
    },
  });
  expect(parts.at(-1)).toEqual({ total: 10 });
});

test("a deck, a Word file and a zip are read behind the same door", async () => {
  const slides = await readSample("crm-slides/crm-grundlagen-de.pptx");
  expect(slides.map((part) => Object.keys(part)[0])).toEqual([
    ...Array.from({ length: 7 }, () => "page"),
    ...["picture", "page", "total"],
  ]);
  const word = readFileSync(
    new URL("../../../packages/import/test/fixtures/word.docx", import.meta.url),
  );
  expect((await readHere(word)).map((part) => Object.keys(part)[0])).toEqual([
    ...["lost", "page", "page", "picture", "page", "total"],
  ]);
  const zip = zipSync({
    "a.html": Buffer.from('<title>A</title><p><a href="b.md">weiter</a></p>'),
    "b.md": Buffer.from("# B\n\nText"),
  });
  expect(await readHere(Buffer.from(zip))).toMatchObject([
    { page: { kind: "entry", path: "a.html", title: "A" } },
    { page: { kind: "entry", path: "b.md", title: "B", text: "Text" } },
    { total: 2 },
  ]);
});

test("a file with a password says so and nothing else", async () => {
  expect(await readSample("pdf-samples/09-encrypted.pdf")).toEqual([{ problem: "encrypted" }]);
});

test("a process that reads reaches nothing: no secret, file, process, thread, signal or network", async () => {
  const secret = join(folder, "token");
  writeFileSync(secret, "the-credential-of-the-container");
  process.env.C4V_KNOWLEDGE_TOKEN = "the-credential-of-the-container";
  const server = await fakeServer(() => ({ body: {} }));
  try {
    const port = Number(new URL(server.url).port);
    const [seen] = await read(Buffer.from(JSON.stringify({ url: server.url, port, secret })), {
      reader: "look-around",
    });
    expect(JSON.stringify(seen)).not.toContain("the-credential");
    const { environment, ...attempts } = seen as { readonly environment: string[] };
    // Windows gives every process a few names of its own.
    expect(isLinux ? environment : environment.filter((name) => /C4V|TOKEN/i.test(name))).toEqual(
      [],
    );
    expect(attempts).toEqual({
      secret: "ERR_ACCESS_DENIED",
      parent: "ERR_ACCESS_DENIED",
      itself: "ERR_ACCESS_DENIED",
      folder: "ERR_ACCESS_DENIED",
      write: "ERR_ACCESS_DENIED",
      process: "ERR_ACCESS_DENIED",
      thread: "ERR_ACCESS_DENIED",
      code: "EvalError",
      signal: "NOT_ALLOWED",
      fetch: "NOT_ALLOWED",
      http: "NOT_ALLOWED",
      connect: "NOT_ALLOWED",
      socket: "NOT_ALLOWED",
      listen: "NOT_ALLOWED",
      name: "NOT_ALLOWED",
      module: "NOT_ALLOWED",
      debugger: "NOT_ALLOWED",
      priority: "NOT_ALLOWED",
      handle: "NOT_ALLOWED",
      listenHandle: "NOT_ALLOWED",
      database: "ERR_UNKNOWN_BUILTIN_MODULE",
    });
    expect(server.asked).toEqual([]);
    for (const name of ["left-behind", "left-behind.db"])
      expect(existsSync(join(tmpdir(), name)), name).toBe(false);
  } finally {
    delete process.env.C4V_KNOWLEDGE_TOKEN;
  }
});

describe("a file that does not arrive whole", () => {
  test.each([
    ["shorter", 100],
    ["longer", 5],
  ])("%s than promised", async (_name, bytes) => {
    await expect(read(Buffer.from("ten bytes!"), { bytes })).rejects.toEqual(
      notRead("file-needed-again"),
    );
  });

  test("broken off in the middle", async () => {
    const file = Readable.from(
      (async function* () {
        yield Buffer.from("half");
        throw new Error("connection lost");
      })(),
    );
    await expect(read(file, { bytes: 8 })).rejects.toEqual(notRead("file-needed-again"));
  });
});

describe("a process that does not behave is ended, and only that one", () => {
  const file = Buffer.from("x");

  test("one that calculates for ever", async () => {
    await expect(read(file, { reader: "endless", limits: { time: 200 } })).rejects.toEqual(
      notRead("file-too-slow"),
    );
  });

  test.each(["chatter", "half", "after-the-end", "no-json", "error"])("%s", async (reader) => {
    await expect(read(file, { reader })).rejects.toEqual(notRead("error"));
  });

  test("one line without an end is refused long before it is all there", async () => {
    const before = process.memoryUsage().rss;
    await expect(read(file, { reader: "one-line" })).rejects.toEqual(notRead("error"));
    expect(process.memoryUsage().rss - before).toBeLessThan(30 * MIB);
  });

  test("one that ends while it is being fed is not taken for a broken upload", async () => {
    // Otherwise the page would send the same file again and again.
    for (let i = 0; i < 3; i++) {
      await expect(read(Buffer.alloc(5 * MIB), { reader: "early-exit" })).rejects.toEqual(
        notRead("error"),
      );
    }
  });

  test("the container stops, or has lost the job", async () => {
    const stop = new AbortController();
    const reading = read(file, { reader: "endless", signal: stop.signal });
    setTimeout(() => stop.abort(), 50);
    await expect(reading).rejects.toThrow("aborted");
  });

  // Without /proc nobody knows its memory; then only the system's own limit would hold it.
  test.runIf(isLinux)("one that unpacks a few kilobytes to gigabytes", async () => {
    const limits = { memory: 200 * MIB };
    await expect(read(hostilePdf(4096), { reader: "unpack", limits })).rejects.toEqual(
      notRead("file-too-large"),
    );
  });

  test("the next file is read as if nothing had happened", async () => {
    await expect(read(file, { reader: "error" })).rejects.toBeDefined();
    expect(await read(file)).toHaveLength(1);
  });
});

test("the memory for one file is 60 % of the container's, whichever way the kernel says it", () => {
  const files =
    (known: Record<string, string>) =>
    (file: string): string => {
      const text = known[file];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    };
  const v2 = "/sys/fs/cgroup/memory.max";
  const v1 = "/sys/fs/cgroup/memory/memory.limit_in_bytes";
  expect(readingMemory(files({ [v2]: `${1024 * MIB}\n` }))).toBe(Math.floor(614.4 * MIB));
  expect(readingMemory(files({ [v1]: `${2048 * MIB}\n` }))).toBe(Math.floor(1228.8 * MIB));
  // No limit: as with 1 GB, not all the memory of the host.
  for (const none of [{ [v2]: "max\n" }, { [v1]: "9223372036854771712\n" }, {}]) {
    expect(readingMemory(files(none as Record<string, string>))).toBe(Math.floor(614.4 * MIB));
  }
});
