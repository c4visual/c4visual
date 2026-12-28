// Turns texts into vectors with one of the search models of #658. Runs in a container without network:
// node embed.mjs <e5|bekko|granite|arctic-m> <question|passage> <in.jsonl> <out.f32> [--part 0/7] [--threads 2] [--limit n]
// The vectors of all lines of the part stand one after the other, 384 or 768 numbers each, of length 1.

import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import { parseArgs } from "node:util";
import { Tokenizer } from "@huggingface/tokenizers";

const MODELS = {
  // As each model's card asks for it.
  e5: { question: "query: ", passage: "passage: ", pooling: "mean" },
  bekko: { question: "", passage: "", pooling: "mean" },
  granite: { question: "", passage: "", pooling: "first" },
  "arctic-m": { question: "query: ", passage: "", pooling: "first" },
};
const LONGEST = 512;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    part: { type: "string", default: "0/1" },
    threads: { type: "string", default: "2" },
    limit: { type: "string" },
    batch: { type: "string", default: "8" },
    // The WebAssembly form (onnxruntime-web), which has no native part.
    wasm: { type: "boolean", default: false },
  },
});
const [name, kind, from, to] = positionals;
const library = await import(values.wasm ? "onnxruntime-web" : "onnxruntime-node");
const ort = library.default ?? library;
if (values.wasm) ort.env.wasm.numThreads = Number(values.threads);
const model = MODELS[name];
const begin = performance.now();
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
const before = rss();
const tokenizer = new Tokenizer(
  JSON.parse(readFileSync(`/models/${name}/tokenizer.json`, "utf8")),
  {},
);
const path = `/models/${name}/model.onnx`;
const session = await ort.InferenceSession.create(
  values.wasm ? new Uint8Array(readFileSync(path)) : path,
  {
    ...(values.wasm && { executionProviders: ["wasm"] }),
    intraOpNumThreads: Number(values.threads),
    interOpNumThreads: 1,
  },
);
const loaded = performance.now() - begin;
const [part, parts] = values.part.split("/").map(Number);
const texts = readFileSync(from, "utf8")
  .trim()
  .split("\n")
  .filter((_, at) => at % parts === part)
  .slice(0, values.limit === undefined ? undefined : Number(values.limit))
  .map((line) => model[kind] + JSON.parse(line).text);

const out = openSync(to, "w");
// Texts of about the same length together, so little is filled up; written where they belong.
const tokens = texts.map((text) => {
  const { ids } = tokenizer.encode(text);
  return ids.length > LONGEST ? [...ids.slice(0, LONGEST - 1), ids.at(-1)] : ids;
});
const order = tokens.map((_, at) => at).sort((a, b) => tokens[a].length - tokens[b].length);
const size = Number(values.batch);
let first;
for (let at = 0; at < order.length; at += size) {
  const some = order.slice(at, at + size);
  const long = Math.max(...some.map((one) => tokens[one].length));
  const ids = new BigInt64Array(some.length * long);
  const mask = new BigInt64Array(some.length * long);
  for (const [row, one] of some.entries())
    for (const [column, id] of tokens[one].entries()) {
      ids[row * long + column] = BigInt(id);
      mask[row * long + column] = 1n;
    }
  const tensor = (data) => new ort.Tensor("int64", data, [some.length, long]);
  const feeds = { input_ids: tensor(ids), attention_mask: tensor(mask) };
  if (session.inputNames.includes("token_type_ids"))
    feeds.token_type_ids = tensor(new BigInt64Array(ids.length));
  const { data, dims } = Object.values(await session.run(feeds))[0];
  first ??= performance.now() - begin;
  const width = dims.at(-1);
  for (const [row, one] of some.entries()) {
    const vector = new Float32Array(width);
    if (dims.length === 2) vector.set(data.subarray(row * width, (row + 1) * width));
    else {
      const until = model.pooling === "first" ? 1 : tokens[one].length;
      for (let column = 0; column < until; column++)
        for (let value = 0; value < width; value++)
          vector[value] += data[(row * long + column) * width + value];
    }
    const length = Math.hypot(...vector);
    for (let value = 0; value < width; value++) vector[value] /= length;
    writeSync(out, new Uint8Array(vector.buffer), 0, width * 4, one * width * 4);
  }
}
closeSync(out);
const seconds = (performance.now() - begin - loaded) / 1000;
console.log(
  JSON.stringify({
    model: name,
    form: values.wasm ? "wasm" : "native",
    kind,
    texts: texts.length,
    tokens: tokens.reduce((sum, one) => sum + one.length, 0),
    inputs: session.inputNames,
    loadMs: Math.round(loaded),
    firstMs: Math.round(first ?? 0),
    perSecond: Number((texts.length / seconds).toFixed(1)),
    extraMb: rss() - before,
    peakMb: Math.round(process.resourceUsage().maxRSS / 1024),
  }),
);
// Its threads would keep the process alive.
process.exit(0);
