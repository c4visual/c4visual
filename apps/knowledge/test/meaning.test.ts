// The container's half of the search by meaning (#665), without the model: a program that answers in its place (fixtures/fake-model.mjs).
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import { createLog } from "../src/log";
import { hasMemory, Room, runTexts, type TextsOptions } from "../src/meaning/loop";
import { Model, type ModelOptions } from "../src/meaning/model";
import { containerMemory } from "../src/reading/limits";
import { Unavailable } from "../src/server-client";

const program = fileURLToPath(new URL("./fixtures/fake-model.mjs", import.meta.url));
const never = new AbortController().signal;

function fakeModel(options: ModelOptions = {}) {
  const model = new Model({ program, ...options });
  onTestFinished(() => model.end());
  return model;
}
const ask = (model: Model, ...texts: string[]) =>
  model.numbers(
    texts.map((text) => ({ kind: "passage" as const, text })),
    never,
  );
const pidOf = (answers: readonly string[]) => answers[0]?.split(":").at(-1);

test("one process answers in order, and a new one comes after it has gone", async () => {
  const model = fakeModel();
  expect(model.isRunning).toBe(false);
  const first = await ask(model, "a", "b c");
  expect(first.map((answer) => answer.replace(/\d+$/, ""))).toEqual([
    'passage:"a":',
    'passage:"b c":',
  ]);
  expect(pidOf(await ask(model, "d"))).toBe(pidOf(first));
  await expect(ask(model, "end")).rejects.toThrow("ended");
  expect(model.isRunning).toBe(false);
  expect(pidOf(await ask(model, "e"))).not.toBe(pidOf(first));
});

test("a text may have any sign in it, also those that end a line for some", async () => {
  const [seen] = await ask(fakeModel(), "a\u2028b\u2029c\nd");
  expect(seen).toMatch(/^passage:"a\\u2028b\\u2029c\\nd":\d+$/);
});

test("it hangs, or nobody waits any more: the process ends", async () => {
  await expect(ask(fakeModel({ answerMs: 300 }), "hang")).rejects.toThrow();
  const model = fakeModel();
  const gone = new AbortController();
  const answer = model.numbers([{ kind: "question", text: "hang" }], gone.signal);
  gone.abort();
  await expect(answer).rejects.toThrow();
  expect(model.isRunning).toBe(false);
});

test("the process goes when nobody has needed it for a while", async () => {
  const model = fakeModel({ idleMs: 30 });
  await ask(model, "a");
  await vi.waitFor(() => expect(model.isRunning).toBe(false));
});

test("it knows nothing of its surroundings, and its library sends nothing home", async () => {
  vi.stubEnv("C4V_KNOWLEDGE_TOKEN", "secret");
  onTestFinished(() => void vi.unstubAllEnvs());
  const [seen] = await ask(fakeModel(), "surroundings");
  expect(JSON.parse(seen ?? "")).toEqual({
    names: ["ORT_DISABLE_TELEMETRY"],
    files: false,
    programs: false,
  });
});

test("below 1.5 GB there is no search by meaning", () => {
  const GB = 1024 ** 3;
  expect([null, 2 * GB, 1.5 * GB, GB].map((limit) => hasMemory(limit))).toEqual([
    true,
    true,
    true,
    false,
  ]);
  expect(containerMemory((file) => (file.endsWith("memory.max") ? "max\n" : ""))).toBeNull();
  expect(containerMemory(() => `${2 * GB}\n`)).toBe(2 * GB);
});

const PAUSES = { refused: 5, first: 5, longest: 5 };
type Request = Parameters<TextsOptions["client"]["texts"]>[0];
type Given = Awaited<ReturnType<TextsOptions["client"]["texts"]>>;
const passage = (text: string) => ({ id: text, kind: "passage" as const, text });
const QUESTION = { id: "q", kind: "question", text: "Geheim" } as const;
const ZERO = Buffer.alloc(256).toString("base64");

/** Runs the loop against `texts` until it has been asked `rounds` times; a model that fails for what `fails` says. */
async function loop(options: {
  readonly rounds: number;
  readonly texts: (round: number, signal: AbortSignal) => Promise<Given>;
  readonly fails?: (text: string, round: number) => boolean;
  readonly room?: Room;
  readonly hasMemory?: boolean;
}) {
  const stop = new AbortController();
  const asked: Request[] = [];
  const lines: string[] = [];
  await runTexts({
    client: {
      texts: async (request, signal) => {
        asked.push(request);
        if (asked.length === options.rounds) stop.abort();
        return options.texts(asked.length, signal);
      },
    },
    model: {
      numbers: async (texts) => {
        if (texts.some(({ text }) => options.fails?.(text, asked.length)))
          throw new Error("Geheim");
        return texts.map(({ text }) => `n:${text}`);
      },
    },
    room: options.room ?? new Room({ end: async () => {} }),
    hasMemory: options.hasMemory ?? true,
    log: createLog((line) => lines.push(line)),
    signal: stop.signal,
    alive: () => {},
    pauses: PAUSES,
  });
  return { asked, lines };
}

test("each request brings the numbers of the texts before it", async () => {
  const { asked, lines } = await loop({
    rounds: 3,
    texts: async (round) => (round === 1 ? [QUESTION] : null),
  });
  expect(asked.map(({ done }) => done)).toEqual([[], [{ id: "q", vector: "n:Geheim" }], []]);
  expect(lines).toEqual([]);
});

test("a container with too little memory says so", async () => {
  const { asked } = await loop({ rounds: 1, texts: async () => null, hasMemory: false });
  expect(asked).toEqual([{ model: "memory", done: [] }]);
});

test("a text the model cannot do holds up no other, and does not come back", async () => {
  const { asked, lines } = await loop({
    rounds: 2,
    texts: async () => [passage("a"), passage("bad"), QUESTION, passage("c")],
    fails: (text) => text === "bad" || text === QUESTION.text,
  });
  expect(asked[1]).toEqual({
    model: "ready",
    done: [
      { id: "a", vector: "n:a" },
      { id: "bad", vector: ZERO },
      { id: "c", vector: "n:c" },
    ],
  });
  expect(lines).toEqual([]);
});

test("a model that does not work is told to the server and once to the log, without the text, and is used again when it works", async () => {
  const { asked, lines } = await loop({
    rounds: 5,
    texts: async (round) => (round === 1 ? [QUESTION] : null),
    fails: (_text, round) => round < 4,
  });
  expect(asked.map(({ model }) => model)).toEqual(["ready", "broken", "broken", "broken", "ready"]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain("Geheim");
});

test("a server that is away is asked again, without a line of its own", async () => {
  const { asked, lines } = await loop({
    rounds: 3,
    texts: async () => {
      throw new Unavailable("ECONNREFUSED");
    },
  });
  expect(asked).toHaveLength(3);
  expect(lines).toEqual([]);
});

test("while a file is read the server hears that, and no model runs", async () => {
  const model = fakeModel();
  const room = new Room(model);
  await ask(model, "a");
  const happened: string[] = [];
  let read = () => {};
  const { asked } = await loop({
    rounds: 3,
    room,
    texts: async (round, signal) => {
      if (round === 3) return null;
      if (round === 1)
        void room.alone(async () => {
          happened.push(model.isRunning ? "model" : "no model");
          await new Promise<void>((resolve) => {
            read = resolve;
          });
        });
      else void vi.waitFor(() => expect(happened).toHaveLength(1)).then(() => read());
      // Both requests end when what they said is no longer true.
      if (!signal.aborted)
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
      throw new Error("aborted");
    },
  });
  expect(asked.map((request) => request.model)).toEqual(["ready", "busy", "ready"]);
  expect(happened).toEqual(["no model"]);
});
