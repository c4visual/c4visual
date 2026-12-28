// The process that reads one file from outside (`reader.mjs`): it gets the file over its input, hands out one JSON line per
// part and ends. Started by `read-file.ts` with an empty environment and Node's permission switch.
import { closeOff } from "./closed-off";
import { READERS } from "./readers";

closeOff();

const [name = "", length = "0"] = process.argv.slice(2);
// The length is known, so the file stands in memory once, not twice.
const file = Buffer.allocUnsafeSlow(Number(length));
let at = 0;
for await (const chunk of process.stdin as AsyncIterable<Buffer>) at += chunk.copy(file, at);
if (at !== file.length || !Object.hasOwn(READERS, name)) process.exit(2);

await READERS[name as keyof typeof READERS](file, (part) => {
  process.stdout.write(`${JSON.stringify(part)}\n`);
});
// Said last, so an end in the middle never looks like all of it.
process.stdout.write("end\n");
