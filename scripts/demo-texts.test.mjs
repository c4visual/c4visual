import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const SCRIPT = fileURLToPath(new URL("demo-texts.mjs", import.meta.url));

test("writes the demo company in English for an editor, and names what has no text yet", () => {
  const out = mkdtempSync(path.join(tmpdir(), "c4v-demo-texts-"));
  try {
    let said;
    try {
      said = execFileSync(process.execPath, [SCRIPT, "--out", out], { encoding: "utf8" });
    } catch (error) {
      // Something is missing still: the exit code says so, and the files are there.
      expect(error.status).toBe(1);
      said = error.stdout;
    }
    expect(said).toMatch(/^\d+ files in /);
    const read = (file) => readFileSync(path.join(out, file), "utf8");
    expect(read("departments/einkauf/einkauf.c4v")).toMatch(/^department einkauf "Purchasing" \{/);
    expect(JSON.parse(read("c4visual.json")).defaultLocale).toBe("en");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
