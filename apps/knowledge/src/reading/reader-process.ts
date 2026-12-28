// The process that reads one file from outside (`reader.mjs`): it gets the file over its input, hands out one JSON line per
// part and ends. Started by `read-file.ts` with an empty environment and Node's permission switch.
import "./closed-off-now";
import { once } from "node:events";
import type { FileJobParameters } from "@c4visual/api-contract";
import { READERS, type Reader } from "./readers";

// From the program that started it, which has checked them.
const parameters = JSON.parse(process.argv[2] ?? "{}") as FileJobParameters;
if (!Object.hasOwn(READERS, parameters.reader)) process.exit(2);
const { bytes } = parameters;
const read = READERS[parameters.reader] as Reader<typeof parameters.reader>;

let taken = 0;
async function* counted(): AsyncGenerator<Buffer> {
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    taken += chunk.length;
    if (taken > bytes) process.exit(2);
    yield chunk;
  }
}
const chunks = counted();

await read(
  {
    bytes,
    chunks,
    async whole() {
      // The length is known, so nothing is put together out of pieces.
      const file = Buffer.allocUnsafeSlow(bytes);
      let at = 0;
      for await (const chunk of chunks) at += chunk.copy(file, at);
      // A part of a file is never read as if it were all of it.
      if (at !== bytes) process.exit(2);
      return file;
    },
  },
  async (part) => {
    if (!process.stdout.write(`${JSON.stringify(part)}\n`)) await once(process.stdout, "drain");
  },
  parameters as never,
);
if (taken !== bytes) process.exit(2);
// Said last, so an end in the middle never looks like all of it.
process.stdout.write("end\n");
