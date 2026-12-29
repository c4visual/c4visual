// The ready-made skills (#754) as the release hands them out: `skills/<name>/SKILL.md`, packed so that unpacking into a client's folder for skills is all it
// takes. The same files give the same bytes, on every system and day.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));
// The extension packs its .vsix with the same library.
const { strToU8, zipSync } = createRequire(new URL("../apps/vscode/package.json", import.meta.url))(
  "fflate",
);
/** The first day a zip entry can hold, as local time: that is how fflate writes it. */
const DAY = new Date(1980, 0, 1);

/** Every file below `skills/`, by its path there. */
export function skillFiles(dir = SKILLS) {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(dir, name)).isFile())
    .map((name) => name.replaceAll("\\", "/"))
    .sort();
}

export const skillsArchiveName = (version) => `c4visual-skills-${version}.zip`;

export function skillsArchive(dir = SKILLS) {
  const entries = skillFiles(dir).map((name) => [
    name,
    strToU8(readFileSync(join(dir, name), "utf8").replaceAll("\r\n", "\n")),
  ]);
  // Marked as made on Unix, where an entry without a mode would be unpacked as a file that nobody may read.
  return zipSync(Object.fromEntries(entries), {
    ...{ mtime: DAY, level: 9 },
    ...{ os: 3, attrs: 0o100644 << 16 },
  });
}
