// The process with the search model (`model.mjs`, ADR-0053 §11): a line of JSON in, `{ kind, text }`, and a line out, the numbers of the
// text in base64. Started by `model.ts` with Node's permission switch and nothing but its own files. The model is
// `Snowflake/snowflake-arctic-embed-m-v2.0` as `search-model-1` of this repository's releases has it; how it wants to be asked stands on its card.
import "../reading/closed-off-now";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { KNOWLEDGE_VECTOR_BYTES } from "@c4visual/api-contract";
import { Tokenizer } from "@huggingface/tokenizers";
import { InferenceSession, Tensor } from "onnxruntime-node";

/** Longer texts are cut; a passage of the server has far less. */
const TOKENS_MAX = 512;
/** A vector gets the length 1, times this: the largest number seen was 0.29, so all of them fit into a byte. */
const SCALE = 254;

const file = (name: string) => fileURLToPath(new URL(`./model/${name}`, import.meta.url));
const tokenizer = new Tokenizer(JSON.parse(readFileSync(file("tokenizer.json"), "utf8")), {});
const session = await InferenceSession.create(file("model.onnx"), {
  // By itself the library would take all processors of the host.
  intraOpNumThreads: Math.min(availableParallelism(), 4),
  interOpNumThreads: 1,
});

async function numbersOf(kind: string, text: string): Promise<string> {
  const { ids } = tokenizer.encode(kind === "question" ? `query: ${text}` : text) as {
    ids: number[];
  };
  // The last one says that the text ends.
  const kept = ids.length > TOKENS_MAX ? [...ids.slice(0, TOKENS_MAX - 1), ids.at(-1) ?? 0] : ids;
  const row = (values: readonly number[]) =>
    new Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length]);
  const out = await session.run({ input_ids: row(kept), attention_mask: row(kept.map(() => 1)) }, [
    "token_embeddings",
  ]);
  // What the first one says holds for the whole text, and its first numbers are the ones that count most.
  const first = (out.token_embeddings?.data ?? []).slice(0, KNOWLEDGE_VECTOR_BYTES) as Float32Array;
  const length = Math.hypot(...first);
  const bytes = Int8Array.from(first, (value) =>
    Math.max(-127, Math.min(127, Math.round((value / length) * SCALE))),
  );
  return Buffer.from(bytes.buffer).toString("base64");
}

// One at a time: several together would each depend on the others, since the model counts in whole numbers.
for await (const line of createInterface({ input: process.stdin })) {
  const { kind, text } = JSON.parse(line) as { kind: string; text: string };
  process.stdout.write(`${await numbersOf(kind, text)}\n`);
}
// Its threads would keep the process alive.
process.exit(0);
