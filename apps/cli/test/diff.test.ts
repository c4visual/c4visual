import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiffJson } from "@c4visual/cli";
import { contentIdOf } from "@c4visual/model";
import { GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { importHistory } from "./git-fixture";
import { CLEAN_FILES, runCli } from "./helpers";

/**
 * One fixture for the whole file, written with one `git fast-import` into the bare
 * repository `company.git`, and `clone`, a `git clone` of it:
 *
 * - `main`: `base` (systems `erp` and `crm`) → `renamed` (`erp` renamed to `sap` with a
 *   `C4visual-Renamed-Key` trailer, its name and tags changed, `crm` removed, `plm` added);
 * - `scenario/erp-2027` off `base`: `erp` renamed to `s4` (with its trailer);
 * - `topic/forged` off `base`: `crm` removed and a module `erp.crm` added, with a trailer that
 *   names it a rename (a kind change, which is no rename);
 * - `topic/orphan`: a root commit with the files of `renamed` and its trailer;
 * - `topic/nested` off `base`: the workspace of `base` in the folder `ws`, then of `renamed`, with
 *   the trailer; `clone/ws` is made in the working tree (`main` has no `ws`);
 * - `topic/scales` off `base`: `scales` adds two value scales and no element, `rescaled`
 *   changes one, removes the other and adds a third (its property a quoted string);
 * - `topic/settings` and `topic/warnings` off `base`: another `c4visual.json` each (currency and
 *   fiscal year; who is told about missing work instructions);
 * - `topic/stages` off `base`: `staged` adds a value stream and a process on two of its stages,
 *   `restaged` swaps the process's two `stage` lines;
 * - `topic/documents` off `base`: `documented` adds a document with its text in the folder `ws`,
 *   `rewritten` changes the text alone.
 */
let fixtureDir: string;
let ids: Record<
  | "base"
  | "renamed"
  | "scenario"
  | "forged"
  | "orphan"
  | "nestedBase"
  | "nestedRenamed"
  | "scales"
  | "rescaled"
  | "settings"
  | "warnings"
  | "staged"
  | "restaged"
  | "documented"
  | "rewritten",
  string
>;

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "en" }\n';
const BASE_SYSTEMS = 'system erp "ERP" {\n  owner it\n  tags "core"\n}\n\nsystem crm "CRM" {\n}\n';
const RENAMED_SYSTEMS =
  'system sap "SAP S/4HANA" {\n  owner it\n  tags "cloud"\n}\n\nsystem plm "PLM" {\n}\n';
const SCENARIO_SYSTEMS =
  'system s4 "ERP" {\n  owner it\n  tags "core"\n}\n\nsystem crm "CRM" {\n}\n';
const FORGED_SYSTEMS = 'system erp "ERP" {\n  owner it\n  tags "core"\n\n  module crm "CRM"\n}\n';
const SCALES =
  'propertyScale criticality "niedrig", "hoch"\npropertyScale lifecycle "plan", "active"\n';
const RESCALED =
  'propertyScale criticality "niedrig", "mittel", "hoch"\npropertyScale "t-shirt" "S", "M"\n';

const VALUE_STREAM =
  'valueStream o2c "Order to Cash" {\n  stage auftrag "Auftrag"\n  stage versand "Versand"\n}\n';
const placedProcess = (stages: readonly string[]) =>
  `department it "IT" {\n  process abwicklung "Abwicklung" {\n${stages.map((stage) => `    stage o2c.${stage}\n`).join("")}  }\n}\n`;

/** A commit message as the app writes it: the trailers in their own last paragraph. */
const renamedMessage = (renames: readonly string[]) =>
  `Rename\n\nC4visual-Origin: editor\n${renames.map((r) => `C4visual-Renamed-Key: ${r}\n`).join("")}`;

const BASE_FILES = { "c4visual.json": CONFIG, ...CLEAN_FILES, "catalog/systems.c4v": BASE_SYSTEMS };
const inFolder = (files: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(files).map(([path, content]) => [`ws/${path}`, content]));

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4visual-cli-diff-"));
  const bare = await GitWorkspace.init(join(fixtureDir, "company.git"));
  ids = await importHistory(bare, {
    base: { branch: "main", parent: null, upsert: BASE_FILES },
    renamed: {
      branch: "main",
      parent: "base",
      upsert: { "catalog/systems.c4v": RENAMED_SYSTEMS },
      message: renamedMessage(["element:erp -> element:sap"]),
    },
    scenario: {
      branch: "scenario/erp-2027",
      parent: "base",
      upsert: { "catalog/systems.c4v": SCENARIO_SYSTEMS },
      message: renamedMessage(["element:erp -> element:s4"]),
    },
    forged: {
      branch: "topic/forged",
      parent: "base",
      upsert: { "catalog/systems.c4v": FORGED_SYSTEMS },
      message: renamedMessage(["element:crm -> element:erp.crm"]),
    },
    orphan: {
      branch: "topic/orphan",
      parent: null,
      upsert: { ...BASE_FILES, "catalog/systems.c4v": RENAMED_SYSTEMS },
      message: renamedMessage(["element:erp -> element:sap"]),
    },
    nestedBase: { branch: "topic/nested", parent: "base", upsert: inFolder(BASE_FILES) },
    nestedRenamed: {
      branch: "topic/nested",
      parent: "nestedBase",
      upsert: inFolder({ "catalog/systems.c4v": RENAMED_SYSTEMS }),
      message: renamedMessage(["element:erp -> element:sap"]),
    },
    scales: { branch: "topic/scales", parent: "base", upsert: { "catalog/scales.c4v": SCALES } },
    settings: {
      branch: "topic/settings",
      parent: "base",
      upsert: {
        "c4visual.json":
          '{ "dslVersion": "0", "defaultLocale": "en", "currency": "USD", "fiscalYearStart": 4 }\n',
      },
    },
    warnings: {
      branch: "topic/warnings",
      parent: "base",
      upsert: {
        "c4visual.json":
          '{ "dslVersion": "0", "defaultLocale": "en", "workInstructionWarnings": { "company": "always", "departments": { "it": "never", "gone": "never" } } }\n',
      },
    },
    rescaled: {
      branch: "topic/scales",
      parent: "scales",
      upsert: { "catalog/scales.c4v": RESCALED },
    },
    staged: {
      branch: "topic/stages",
      parent: "base",
      upsert: {
        "catalog/value-streams.c4v": VALUE_STREAM,
        "departments/it/it.c4v": placedProcess(["auftrag", "versand"]),
      },
    },
    restaged: {
      branch: "topic/stages",
      parent: "staged",
      upsert: { "departments/it/it.c4v": placedProcess(["versand", "auftrag"]) },
    },
    documented: {
      branch: "topic/documents",
      parent: "base",
      upsert: inFolder({
        ...BASE_FILES,
        "departments/it/it.c4v":
          'department it "IT" {\n  document anmelden "Anmelden" {\n    kind work_instruction\n    file "anmelden.md"\n  }\n}\n',
        "departments/it/anmelden.md": "1. Anmelden\n",
      }),
    },
    rewritten: {
      branch: "topic/documents",
      parent: "documented",
      upsert: inFolder({ "departments/it/anmelden.md": "1. Karte auflegen\n" }),
    },
  });
  await processGitRunner.run("git", undefined, [
    "clone",
    "--quiet",
    "--",
    bare.gitDir,
    join(fixtureDir, "clone"),
  ]);
  await mkdir(join(fixtureDir, "clone", "ws"));
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The CLI with the fixture folder as cwd, so the repository prints as `company.git`. */
function cli(argv: readonly string[]) {
  return runCli(argv, { cwd: fixtureDir });
}

async function diffJson(argv: readonly string[]): Promise<DiffJson> {
  const { code, stdout, stderr } = await cli([...argv, "--json"]);
  expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  return JSON.parse(stdout) as DiffJson;
}

describe("diff", () => {
  test("prints the elements added, removed and changed; a recorded rename is one change", async () => {
    const { code, stdout, stderr } = await cli(["diff", "main~1", "main", "company.git"]);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    expect(stdout).toBe(
      [
        `Compared main~1 (commit ${ids.base}) with main (commit ${ids.renamed}) in the git repository “company.git”.`,
        "",
        "- system crm",
        "+ system plm",
        "~ system sap",
        '    key: "element:erp" → "element:sap"',
        '    name: "ERP" → "SAP S/4HANA"',
        '    tags: + "cloud", - "core"',
        "",
        "Changes to the model: 1 added, 1 removed, 1 changed.",
        "",
      ].join("\n"),
    );
  });

  test("--json: both commits, the merge base and the model diff", async () => {
    const document = await diffJson(["diff", "main~1", "main", "company.git"]);

    expect(document).toEqual({
      workspace: join(fixtureDir, "company.git"),
      base: { ref: "main~1", commit: ids.base },
      head: { ref: "main", commit: ids.renamed },
      mergeBase: ids.base,
      changeCount: 3,
      diff: {
        added: [{ key: "element:plm", kind: "system" }],
        removed: [{ key: "element:crm", kind: "system" }],
        changed: [
          {
            key: "element:sap",
            kind: "system",
            fields: [
              { type: "value", path: ["key"], before: "element:erp", after: "element:sap" },
              { type: "value", path: ["name"], before: "ERP", after: "SAP S/4HANA" },
              { type: "items", path: ["tags"], added: ["cloud"], removed: ["core"] },
            ],
          },
        ],
      },
    });
  });

  test("between diverged refs, the renames of both sides compose (direct mode)", async () => {
    // main renamed erp to sap, the scenario erp to s4: from main, sap became s4.
    const document = await diffJson(["diff", "main", "scenario/erp-2027", "company.git"]);

    expect(document.mergeBase).toBe(ids.base);
    expect(document.diff.added.map((entry) => entry.key)).toEqual(["element:crm"]);
    expect(document.diff.removed.map((entry) => entry.key)).toEqual(["element:plm"]);
    expect(document.diff.changed.map((entry) => [entry.key, entry.fields[0]])).toEqual([
      ["element:s4", { type: "value", path: ["key"], before: "element:sap", after: "element:s4" }],
    ]);
    // The other way round, the rename is undone.
    const back = await diffJson(["diff", "scenario/erp-2027", "main", "company.git"]);
    expect(back.diff.changed.map((entry) => [entry.key, entry.fields[0]])).toEqual([
      ["element:sap", { type: "value", path: ["key"], before: "element:s4", after: "element:sap" }],
    ]);
  });

  test("a trailer that names no genuine rename counts nothing", async () => {
    // A system "renamed" into a module of another system: removed and added.
    const document = await diffJson(["diff", "main~1", "topic/forged", "company.git"]);

    expect(document.diff.removed.map((entry) => entry.key)).toEqual(["element:crm"]);
    expect(document.diff.added).toEqual([{ key: "element:erp.crm", kind: "module" }]);
    expect(document.diff.changed.some((entry) => entry.fields[0]?.path[0] === "key")).toBe(false);
  });

  test("without a common history, no rename counts", async () => {
    const document = await diffJson(["diff", ids.base, "topic/orphan", "company.git"]);

    expect(document.mergeBase).toBeNull();
    expect(document.diff.added.map((entry) => entry.key)).toEqual(["element:plm", "element:sap"]);
    expect(document.diff.removed.map((entry) => entry.key)).toEqual(["element:crm", "element:erp"]);
    expect(document.diff.changed).toEqual([]);
  });

  test("the same commit twice: no changes, in the chosen language", async () => {
    const en = await cli(["diff", "main", "main", "company.git"]);
    expect(en).toEqual({
      code: 0,
      stdout: `Compared main (commit ${ids.renamed}) with main (commit ${ids.renamed}) in the git repository “company.git”.\n\nNo changes to the model.\n`,
      stderr: "",
    });
    const de = await cli(["diff", "main", "main", "company.git", "--lang", "de"]);
    expect(de.stdout).toBe(
      `main (Commit ${ids.renamed}) mit main (Commit ${ids.renamed}) im Git-Repository „company.git“ verglichen.\n\nKeine Änderungen am Modell.\n`,
    );
  });

  test("value scales are changes of their own: a scale-only diff is not empty", async () => {
    const added = await cli(["diff", "main~1", ids.scales, "company.git"]);
    expect({ code: added.code, stderr: added.stderr }).toEqual({ code: 0, stderr: "" });
    expect(added.stdout.trimEnd().split("\n").slice(2)).toEqual([
      "+ propertyScale criticality",
      "+ propertyScale lifecycle",
      "",
      "Changes to the model: 2 added, 0 removed, 0 changed.",
    ]);

    const changed = await cli(["diff", ids.scales, "topic/scales", "company.git", "--lang", "de"]);
    expect(changed.stdout.trimEnd().split("\n").slice(2)).toEqual([
      "~ propertyScale criticality",
      '    values: ["niedrig","hoch"] → ["niedrig","mittel","hoch"]',
      "- propertyScale lifecycle",
      '+ propertyScale "t-shirt"',
      "",
      "Änderungen am Modell: 1 hinzugefügt, 1 entfernt, 1 geändert.",
    ]);

    const document = await diffJson(["diff", ids.scales, "topic/scales", "company.git"]);
    expect(document.changeCount).toBe(3);
    expect(document.diff).toEqual({
      added: [],
      removed: [],
      changed: [],
      propertyScales: [
        {
          property: "criticality",
          change: "changed",
          before: ["niedrig", "hoch"],
          after: ["niedrig", "mittel", "hoch"],
        },
        { property: "lifecycle", change: "removed", before: ["plan", "active"] },
        { property: "t-shirt", change: "added", after: ["S", "M"] },
      ],
    });
  });

  test("swapped stage lines of a process are a change of the stages' order", async () => {
    const swapped = await cli(["diff", ids.staged, "topic/stages", "company.git", "--lang", "de"]);
    expect({ code: swapped.code, stderr: swapped.stderr }).toEqual({ code: 0, stderr: "" });
    expect(swapped.stdout.trimEnd().split("\n").slice(2)).toEqual([
      "~ process abwicklung",
      "    stages (Reihenfolge): stage:o2c.auftrag, stage:o2c.versand → stage:o2c.versand, stage:o2c.auftrag",
      "",
      "Änderungen am Modell: 0 hinzugefügt, 0 entfernt, 1 geändert.",
    ]);

    const document = await diffJson(["diff", ids.staged, "topic/stages", "company.git"]);
    expect(document.changeCount).toBe(1);
    expect(document.diff.changed).toEqual([
      {
        key: "process:abwicklung",
        kind: "process",
        department: "org:it",
        fields: [
          {
            type: "order",
            path: ["stages"],
            before: ["stage:o2c.auftrag", "stage:o2c.versand"],
            after: ["stage:o2c.versand", "stage:o2c.auftrag"],
          },
        ],
      },
    ]);
  });

  test("a workspace-only diff names and counts both changed settings", async () => {
    const args = ["diff", ids.base, ids.settings, "company.git"];
    const { stdout, code } = await cli(args);
    expect(code).toBe(0);
    expect(stdout.trimEnd().split("\n").slice(2)).toEqual([
      '~ c4visual.json.currency: "EUR" → "USD"',
      "~ c4visual.json.fiscalYearStart: 1 → 4",
      "",
      "Changes to the model: 0 added, 0 removed, 2 changed.",
    ]);
    expect(await diffJson(args)).toMatchObject({
      changeCount: 2,
      diff: {
        workspaceSettings: [
          { setting: "currency", before: "EUR", after: "USD" },
          { setting: "fiscalYearStart", before: 1, after: 4 },
        ],
      },
    });
  });

  test("who is told about missing work instructions: the company, and a department by its id", async () => {
    const args = ["diff", ids.base, ids.warnings, "company.git"];
    const { stdout, code } = await cli(args);
    expect(code).toBe(0);
    // "gone" is no department, so its entry is no change.
    expect(stdout.trimEnd().split("\n").slice(2)).toEqual([
      '~ c4visual.json.workInstructionWarnings.company: "automatic" → "always"',
      '~ c4visual.json.workInstructionWarnings.departments.it: null → "never"',
      "",
      "Changes to the model: 0 added, 0 removed, 2 changed.",
    ]);
    expect(await diffJson(args)).toMatchObject({
      changeCount: 2,
      diff: {
        workspaceSettings: [
          { setting: "workInstructionWarnings", before: "automatic", after: "always" },
          { department: "org:it", name: "IT", before: null, after: "never" },
        ],
      },
    });
  });

  test("a folder inside a clone compares that folder of both commits", async () => {
    const { code, stdout, stderr } = await cli([
      "diff",
      ids.nestedBase,
      ids.nestedRenamed,
      "clone/ws",
    ]);

    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    const lines = stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(
      `Compared the folder “ws” of ${ids.nestedBase} (commit ${ids.nestedBase}) with ` +
        `${ids.nestedRenamed} (commit ${ids.nestedRenamed}) in the git repository “clone”.`,
    );
    expect(lines.slice(2)).toEqual([
      "- system crm",
      "+ system plm",
      "~ system sap",
      '    key: "element:erp" → "element:sap"',
      '    name: "ERP" → "SAP S/4HANA"',
      '    tags: + "cloud", - "core"',
      "",
      "Changes to the model: 1 added, 1 removed, 1 changed.",
    ]);
    const document = await diffJson(["diff", ids.nestedBase, ids.nestedRenamed, "clone/ws"]);
    expect(document.folder).toBe("ws");
    expect(document.workspace).toBe(join(fixtureDir, "clone", "ws"));
  });

  test("a changed text alone is a changed document, by its content id", async () => {
    const { code, stdout } = await cli(["diff", ids.documented, ids.rewritten, "clone/ws"]);

    expect(code).toBe(0);
    expect(stdout.trimEnd().split("\n").slice(2)).toEqual([
      "~ document it.anmelden",
      `    content: "${contentIdOf("1. Anmelden\n")}" → "${contentIdOf("1. Karte auflegen\n")}"`,
      "",
      "Changes to the model: 0 added, 0 removed, 1 changed.",
    ]);
  });

  test("an unknown revision, a commit without the folder and no repository exit with 2", async () => {
    expect(await cli(["diff", "main", "nope", "company.git"])).toEqual({
      code: 2,
      stdout: "",
      stderr: "c4visual: The git repository “company.git” has no commit “nope”.\n",
    });
    const missing = await cli(["diff", "main", ids.nestedBase, "clone/ws"]);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain(`has no folder “ws”`);
    const notRepository = await cli(["diff", "main", "main"]);
    expect(notRepository.code).toBe(2);
    expect(notRepository.stderr).toContain("is not a git repository");
  });

  test("without two revisions it is a usage error", async () => {
    expect(await cli(["diff", "main", "--lang", "en"])).toEqual({
      code: 2,
      stdout: "",
      stderr:
        "c4visual: diff compares two revisions: c4visual diff <base> <head> [folder].\n" +
        "For help, run “c4visual diff --help”.\n",
    });
  });
});
