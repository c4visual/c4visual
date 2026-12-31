import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { importSample, TARGET } from "./demo-import-sample.mjs";

const files = await importSample();

test("the English import sample is what the command makes", () => {
  expect(readdirSync(TARGET).sort()).toEqual(Object.keys(files).sort());
  for (const [name, data] of Object.entries(files))
    expect(Buffer.from(data).equals(readFileSync(path.join(TARGET, name))), name).toBe(true);
});
