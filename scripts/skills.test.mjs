// The ready-made skills (#754): instructions for a person's own AI client. What a machine can check without an AI: that a client can read them, that they
// speak of tools that exist, and that the release packs exactly them. Whether they do their job stands in docs/process/skill-cases.md.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { skillFiles, skillsArchive, skillsArchiveName } from "./skills-archive.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { unzipSync, strFromU8 } = createRequire(
  new URL("../apps/vscode/package.json", import.meta.url),
)("fflate");

const NAMES = ["c4visual-answer", "c4visual-complete-instruction", "c4visual-fix-finding"];
/** The tools that change something, by the name of their file in packages/mcp. */
const WRITING = ["propose_change", "comment_on_proposal"];
const toolFiles = readdirSync(
  fileURLToPath(new URL("../packages/mcp/src/tools/", import.meta.url)),
).map((file) => read(`packages/mcp/src/tools/${file}`));
const TOOLS = toolFiles.flatMap((text) =>
  [...text.matchAll(/^ {2}name: "([a-z_]+)",$/gm)].map(([, name]) => name),
);

/** The error codes of a tool call, which are written alike. */
const CODES = [...read("packages/mcp/src/errors.ts").matchAll(/^ {2}"([a-z_]+)",$/gm)].map(
  ([, code]) => code,
);

/** The header of a skill, `key: value` a line, and what follows it. */
function parts(name) {
  const text = read(`skills/${name}/SKILL.md`).replaceAll("\r\n", "\n");
  const [, header, body] = /^---\n(.*?)\n---\n(.*)$/s.exec(text) ?? [];
  const fields = Object.fromEntries(
    (header ?? "").split("\n").map((line) => {
      const at = line.indexOf(": ");
      return [line.slice(0, at), line.slice(at + 2)];
    }),
  );
  return { text, fields, body };
}

/** Every word in backticks that is written like a tool: small letters with an underscore. */
const named = (body) => [
  ...new Set([...body.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map(([, name]) => name)),
];

test("skills/ holds the three skills, one file each", () => {
  expect(skillFiles()).toEqual(NAMES.map((name) => `${name}/SKILL.md`));
});

test.each(NAMES)("%s has a header that every client of the open format reads", (name) => {
  const { text, fields } = parts(name);
  // agentskills.io/specification: a client may refuse a skill with any other field.
  expect(Object.keys(fields)).toEqual(["name", "description", "license"]);
  expect(fields.name).toBe(name);
  expect(fields.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  expect(fields.license).toBe("MIT");
  expect(fields.description.length).toBeLessThanOrEqual(1024);
  // An unquoted YAML value ends at ` #` and must not hold `: `, nor begin with a sign that means something.
  expect(fields.description).toMatch(/^[A-Z]/);
  expect(fields.description).not.toMatch(/: | #/);
  expect(text.split("\n").length).toBeLessThanOrEqual(150);
});

test.each(NAMES)("%s names only tools that exist", (name) => {
  const tools = named(parts(name).body).filter((word) => !CODES.includes(word));
  expect(TOOLS).toEqual(expect.arrayContaining(WRITING));
  expect(tools.length).toBeGreaterThan(3);
  expect(tools.filter((tool) => !TOOLS.includes(tool))).toEqual([]);
});

test("the skill that answers names no tool that writes, the others only the one for proposals", () => {
  const writes = (name) => WRITING.filter((tool) => parts(name).text.includes(tool));
  expect(NAMES.map(writes)).toEqual([[], ["propose_change"], ["propose_change"]]);
});

test("the archive holds exactly the skills, and two builds are the same", () => {
  const archive = skillsArchive();
  const files = Object.entries(unzipSync(archive)).map(([path, bytes]) => [path, strFromU8(bytes)]);
  expect(files).toEqual(NAMES.map((name) => [`${name}/SKILL.md`, parts(name).text]));
  expect(Buffer.from(archive).equals(Buffer.from(skillsArchive()))).toBe(true);
  // The mode of each entry stands in the table at the end of the archive: a file its owner writes and all may read.
  const bytes = Buffer.from(archive);
  const entries = [];
  for (let at = bytes.indexOf("PK\x01\x02"); at !== -1; at = bytes.indexOf("PK\x01\x02", at + 4))
    entries.push((bytes.readUInt32LE(at + 38) >>> 16).toString(8));
  expect(entries).toEqual(NAMES.map(() => "100644"));
  expect(skillsArchiveName("0.6.3")).toBe("c4visual-skills-0.6.3.zip");
  const release = read("scripts/release.mjs");
  expect(release.indexOf("skillsArchive()")).toBeGreaterThan(0);
  expect(release.indexOf("skillsArchive()")).toBeLessThan(release.indexOf("checksums(assets)"));
});

test("both guides say in the same words who gets a token that may propose", () => {
  for (const [folder, start] of [
    ["docs", "**An assistant that answers without a person watching"],
    ["docs/de", "**Ein Assistent, der antwortet, ohne dass jemand zusieht"],
  ]) {
    const [tools, helpdesk] = ["model/expert-tools.md", "operate/helpdesk-assistant.md"].map(
      (page) =>
        read(`${folder}/${page}`)
          .split("\n")
          .find((line) => line.startsWith(start)),
    );
    expect(tools).toBeDefined();
    expect(helpdesk).toBe(tools);
  }
});

test("the sentences of the person stand in the note as they are said", () => {
  const cases = JSON.parse(read("examples/skill-cases/cases.json"));
  const note = read("docs/process/skill-cases.md");
  expect(cases).toHaveLength(12);
  for (const name of NAMES) expect(cases.filter(({ skill }) => skill === name)).toHaveLength(4);
  const helpdesk = JSON.parse(read("examples/skill-cases/helpdesk.json"));
  for (const { id, person } of [...cases, ...helpdesk]) {
    expect(note).toContain(`### ${id}: `);
    for (const sentence of person) expect(note).toContain(`> ${sentence}\n`);
  }
});
