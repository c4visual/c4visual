// Plays the process with the search model: a line in, a line out. A text says what goes wrong.
import { createInterface } from "node:readline";

for await (const line of createInterface({ input: process.stdin })) {
  const { kind, text } = JSON.parse(line);
  if (text === "end") process.exit(1);
  if (text === "hang") continue;
  const seen =
    text === "surroundings"
      ? JSON.stringify({
          names: Object.keys(process.env).filter((name) => /ORT_|C4V|TOKEN/i.test(name)),
          files: process.permission.has("fs.read", process.cwd()),
          programs: process.permission.has("child"),
        })
      : `${kind}:${JSON.stringify(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")}:${process.pid}`;
  process.stdout.write(`${seen}\n`);
}
