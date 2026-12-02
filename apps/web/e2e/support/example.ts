/**
 * The example workspace as a user uploads it: the folder `examples/muster-fertigung` zipped
 * with its top-level folder (README included; the server ignores what is outside the layout), and
 * the severity counts of the README's "Expected diagnostics" table, the golden list; and the
 * counts of the demo company's README.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const FOLDER = "muster-fertigung";
const EXAMPLE_DIR = fileURLToPath(new URL(`../../../../examples/${FOLDER}`, import.meta.url));

/** Fixed entry dates, so the same files make the same archive. */
const MTIME = new Date("2026-01-01T00:00:00Z");

/** Every file of the example, by path relative to its folder (POSIX), sorted. */
function exampleFiles(): ReadonlyMap<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const relative = path.relative(EXAMPLE_DIR, full).split(path.sep).join("/");
      files.set(relative, readFileSync(full));
    }
  };
  walk(EXAMPLE_DIR);
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** `muster-fertigung.zip` for a file input. */
export function exampleZip(): { name: string; mimeType: string; buffer: Buffer } {
  const entries = Object.fromEntries(
    [...exampleFiles()].map(([file, content]) => [`${FOLDER}/${file}`, content]),
  );
  const zip = zipSync(entries, { mtime: MTIME });
  return { name: `${FOLDER}.zip`, mimeType: "application/zip", buffer: Buffer.from(zip) };
}

export interface SeverityCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
}

/** How many findings of each severity the README's table expects. */
export function expectedCounts(): SeverityCounts {
  return countsOf(path.join(EXAMPLE_DIR, "README.md"));
}

/**
 * The same for the demo company (`examples/demo-company`), which „Beispielunternehmen laden“
 * loads onto `main`: its README's "Expected diagnostics" table.
 */
export function demoCompanyCounts(): SeverityCounts {
  return countsOf(
    fileURLToPath(new URL("../../../../examples/demo-company/README.md", import.meta.url)),
  );
}

function countsOf(file: string): SeverityCounts {
  const readme = readFileSync(file, "utf8");
  const rows = [...readme.matchAll(/^\| (error|warning|info) \| C4V-[A-Z]+-\d{3} \|/gm)];
  const count = (severity: string) => rows.filter((row) => row[1] === severity).length;
  return { error: count("error"), warning: count("warning"), info: count("info") };
}
