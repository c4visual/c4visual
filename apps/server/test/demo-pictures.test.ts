import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replacePictures } from "@c4visual/model";
import { expect, onTestFinished, test } from "vitest";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import { companyTexts, DEMO_DIR } from "./demo-company.ts";

// The pictures of the demo company's documents: `examples/demo-company-layer/pictures/`, drawn by
// `scripts/demo-pictures.mjs`. No database here; that a load stores them is in `demo.test.ts`.

const FOLDER = join(DEMO_DIR, "pictures");

test("every text finds its pictures, each with an alternative text, and none is left over", async () => {
  const named = new Set<string>();
  for (const [path, text] of companyTexts)
    replacePictures(text, ({ hash, alt }) => {
      expect(alt.length, `${path} describes its picture`).toBeGreaterThan(20);
      named.add(hash);
      return "";
    });
  const pictures = await readDemoPictures(DEMO_DIR);
  expect(pictures).toHaveLength(8);
  expect([...named].sort()).toEqual(pictures.map(({ hash }) => hash).sort());
});

test("a file is stored as it lies there, so its SHA-256 is its address", async () => {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith(".png"));
  expect((await readDemoPictures(DEMO_DIR)).map(({ hash }) => hash)).toEqual(
    files.sort().map((name) =>
      createHash("sha256")
        .update(readFileSync(join(FOLDER, name)))
        .digest("hex"),
    ),
  );
});

test("a layer without the folder has none; a file that is no picture is an error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "c4v-demo-pictures-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  expect(await readDemoPictures(dir)).toEqual([]);
  await mkdir(join(dir, "pictures"));
  await writeFile(join(dir, "pictures/notes.txt"), "x");
  expect(await readDemoPictures(dir)).toEqual([]);
  await writeFile(join(dir, "pictures/a.png"), "x");
  await expect(readDemoPictures(dir)).rejects.toThrow("Neither a PNG");
});
