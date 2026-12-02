// Rewrites CRLF line endings to LF in generated files: `node scripts/normalize-eol.mjs <path>...`
// (files or directories, recursively). Run it in a package's `generate` script, right after the
// generator.
//
// Why: generators such as langium-cli write the platform line ending, so CRLF on Windows.
// The repo stores LF (`.gitattributes`), and git lists a CRLF working-tree file whose size differs
// from its index entry as modified, although `git diff` shows nothing. Normalizing inside the task
// also keeps the outputs turbo caches and restores LF. Files that are already LF stay untouched.
// Tests: scripts/normalize-eol.test.mjs.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/** All files below `target` (or `target` itself), in a stable order. */
function* filesOf(target) {
  if (!statSync(target).isDirectory()) {
    yield target;
    return;
  }
  const entries = readdirSync(target).sort();
  for (const entry of entries) yield* filesOf(path.join(target, entry));
}

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error("Usage: node scripts/normalize-eol.mjs <file-or-directory>...");
  process.exit(2);
}

let rewritten = 0;
for (const target of targets) {
  for (const file of filesOf(target)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("\r\n")) continue;
    writeFileSync(file, text.replaceAll("\r\n", "\n"));
    rewritten++;
  }
}
if (rewritten > 0) console.log(`normalize-eol: rewrote ${rewritten} file(s) to LF`);
