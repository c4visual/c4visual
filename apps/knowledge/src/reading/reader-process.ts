// The process that reads one file from outside (`reader.mjs`): it gets the file over its input, hands out one JSON line per
// part and ends. Started by `read-file.ts` with an empty environment and Node's permission switch.
import "./closed-off-now";
import { READERS } from "./readers";

const [name = "", length = "0"] = process.argv.slice(2);
if (!Object.hasOwn(READERS, name)) process.exit(2);
const bytes = Number(length);

let taken = 0;
async function* counted(): AsyncGenerator<Buffer> {
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    taken += chunk.length;
    if (taken > bytes) process.exit(2);
    yield chunk;
  }
}
const chunks = counted();

await READERS[name as keyof typeof READERS](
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
  (part) => {
    process.stdout.write(`${JSON.stringify(part)}\n`);
  },
);
if (taken !== bytes) process.exit(2);
// Said last, so an end in the middle never looks like all of it.
process.stdout.write("end\n");
