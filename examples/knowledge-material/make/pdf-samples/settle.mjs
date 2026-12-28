// The last step after making sample files: gives every date and every random identifier in them one
// fixed value of the same length, so that the same text gives the same bytes.
// Run: node examples/knowledge-material/make/pdf-samples/settle.mjs

import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const folder = new URL("../../pdf-samples/", import.meta.url);
for (const name of readdirSync(folder)) {
  const file = new URL(name, folder);
  const before = readFileSync(file, "latin1");
  const after = before
    .replace(/D:\d{14}(?:[+-]\d\d'\d\d'?)?/g, (date) =>
      `D:20260202080000${date.length > 16 ? "+00'00'" : ""}`
        .padEnd(date.length, "'")
        .slice(0, date.length),
    )
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/g, "2026-02-02T08:00:00")
    .replace(/uuid:[0-9a-f-]{36}/g, "uuid:00000000-0000-0000-0000-000000000658")
    .replace(/(\/ID\s*\[\s*<)([0-9A-Fa-f]+)(>\s*<)([0-9A-Fa-f]+)(>)/g, (_, a, one, b, two, c) =>
      [a, "0".repeat(one.length), b, "0".repeat(two.length), c].join(""),
    )
    .replace(/(\/DocChecksum\s*\/)([0-9A-F]+)/g, (_, a, sum) => a + "0".repeat(sum.length));
  // The key of an encrypted file is made from its identifier.
  if (after !== before && !before.includes("/Encrypt")) writeFileSync(file, after, "latin1");
}
