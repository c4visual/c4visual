// Reads PDF files in the trial container and compares the result with expected.mjs.
// node examples/knowledge-material/measure/run-readers.mjs --out <folder> [--reader unpdf,liteparse]
//   [--memory 1g] [--files <part of the name>] [--folder <another folder with PDF files>] [--parallel 4]
//   [--repeat 1] [--seconds 60] [--image c4v-658-reader] [--quiet] [--node=<option>]
// Without --folder it also reads the hostile file, made in a temporary folder that is deleted afterwards.
// The container: read-only, no network, no privileges, 2 processors, no swap. Its image holds Node 24 and,
// in /app/node_modules, the readers (measure/README.md).

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { hostilePdf } from "../make/hostile-pdf.mjs";
import { EXPECTED } from "./expected.mjs";
import { score } from "./score.mjs";

const run = promisify(execFile);
const HERE = fileURLToPath(new URL("./", import.meta.url));
const MATERIAL = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    reader: { type: "string", default: "unpdf,liteparse" },
    memory: { type: "string", default: "1g" },
    files: { type: "string", default: "" },
    folder: { type: "string" },
    parallel: { type: "string", default: "4" },
    repeat: { type: "string", default: "1" },
    seconds: { type: "string", default: "60" },
    image: { type: "string", default: "c4v-658-reader" },
    platform: { type: "string", default: "linux/amd64" },
    quiet: { type: "boolean", default: false },
    node: { type: "string", multiple: true, default: [] },
  },
});
const folders = values.folder
  ? [path.resolve(values.folder)]
  : [path.join(MATERIAL, "mes-manual"), path.join(MATERIAL, "pdf-samples")];
const temporary = values.folder ? undefined : mkdtempSync(path.join(tmpdir(), "c4v-658-"));
if (temporary !== undefined) {
  writeFileSync(path.join(temporary, "10-HOSTILE-unpacks-to-4-GB.pdf"), hostilePdf());
  folders.push(temporary);
}
mkdirSync(values.out, { recursive: true });
// Files made on demand carry what is expected of them beside them.
const beside = path.join(folders[0], "expected.json");
const expectations = existsSync(beside) ? JSON.parse(readFileSync(beside, "utf8")) : EXPECTED;

async function read(folder, file, reader, turn) {
  const name = `c4v-658-${reader}-${values.memory}-${file.replace(/[^\w-]/g, "_")}-${turn}`;
  const mount = (from, to) => ["--mount", `type=bind,src=${from},dst=${to},readonly`];
  const args = [
    ...["run", "--rm", "--name", name, "--platform", values.platform, "--network", "none"],
    ...["--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"],
    ...["--pids-limit", "256", "--cpus", "2", "--memory", values.memory],
    ...["--memory-swap", values.memory, ...mount(folder, "/files"), ...mount(HERE, "/app/measure")],
    ...[values.image, "node", "/app/measure/guard.mjs", values.seconds, ...values.node, "--"],
    ...[reader, `/files/${file}`, ...(values.quiet ? ["--quiet"] : [])],
  ];
  const { stdout } = await run("docker", args, { maxBuffer: 1 << 28 }).catch((error) => ({
    stdout: JSON.stringify({ containerEnded: error.code, error: String(error.stderr).slice(-500) }),
  }));
  return JSON.parse(stdout);
}

const jobs = folders.flatMap((folder) =>
  readdirSync(folder)
    .filter((file) => file.endsWith(".pdf") && file.includes(values.files))
    .flatMap((file) =>
      values.reader.split(",").flatMap((reader) =>
        Array.from({ length: Number(values.repeat) }, (_, turn) => ({
          folder,
          file,
          reader,
          turn,
        })),
      ),
    ),
);
const results = [];
async function work() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const answer = await read(job.folder, job.file, job.reader, job.turn);
    const { result, ...how } = answer;
    const expected = expectations[job.file];
    const recognised = result && job.reader === "liteparse-ocr" && expected?.sheet !== undefined;
    const scored =
      result && expected && Array.isArray(result.pages)
        ? score(
            // What text recognition finds on the scanned page is compared with the sheet behind it.
            recognised
              ? result.pages.filter((_, at) => !expected.scanned.includes(at + 1))
              : result.pages,
            expected,
          )
        : undefined;
    if (recognised)
      scored.sheet = score(
        result.pages.filter((_, at) => expected.scanned.includes(at + 1)),
        expected.sheet,
      );
    if (scored) {
      scored.scannedRight =
        JSON.stringify(result.scanned) === JSON.stringify(expected.scanned ?? []);
      writeFileSync(
        path.join(values.out, `${job.file}.${job.reader}.md`),
        result.pages.join("\n\n---\n\n"),
      );
    }
    results.push({
      file: job.file,
      reader: job.reader,
      memory: values.memory,
      ...how,
      ...(result && {
        ...result,
        pages: Array.isArray(result.pages) ? result.pages.length : result.pages,
        whole: undefined,
      }),
      score: scored,
    });
  }
}
try {
  await Promise.all(Array.from({ length: Number(values.parallel) }, work));
} finally {
  if (temporary !== undefined) rmSync(temporary, { recursive: true, force: true });
}
results.sort((a, b) => (a.reader + a.file < b.reader + b.file ? -1 : 1));
const label = `${values.reader.replaceAll(",", "+")}-${values.memory}${values.files}${values.repeat > 1 ? "-times" : ""}${values.quiet ? "-quiet" : ""}${values.folder ? `-${path.basename(folders[0])}` : ""}`;
writeFileSync(path.join(values.out, `${label}.json`), `${JSON.stringify(results, null, 1)}\n`);
for (const one of results) {
  const s = one.score;
  const of = ([part, whole]) => `${part}/${whole}`;
  console.log(
    one.reader.padEnd(13),
    one.file.slice(0, 32).padEnd(32),
    `${one.ms ?? "-"} ms`.padStart(9),
    `${one.containerPeakMb ?? "-"} MB`.padStart(8),
    s
      ? `codes ${of(s.codes)} order ${of(s.order)} headings ${of(s.headings)}+${s.wrongHeadings.length} rows ${of(s.rows)} scans ${s.scannedRight ? "ok" : JSON.stringify(one.scanned)} hidden ${JSON.stringify(s.hiddenShown)}${s.sheet ? ` sheet: codes ${of(s.sheet.codes)} rows ${of(s.sheet.rows)}` : ""} ${s.usable ? "USABLE" : ""}`
      : `${one.signal ?? ""} ${one.late ? "too late" : ""} ${one.containerEnded ?? ""} ${(one.error ?? "").split("\n").find((line) => /Error|rror:/.test(line)) ?? ""} ${one.pages ?? ""}`,
  );
}
