// The tutorial (docs/model/tutorial.md) replayed: every command it runs prints
// exactly the output it shows, every file it writes or edits is applied in order, its last state is
// the fixture examples/tutorial file by file, and the fixture validates with exactly the findings
// the tutorial names.
//
// The tutorial marks its steps with HTML comments, each followed by a fenced block:
// `<!-- tutorial: run -->` (one `c4visual …` command), `<!-- tutorial: output [exit=<n>] -->` (the
// stdout of the run before, and its exit code, default 0), `<!-- tutorial: write <path> -->` (the
// whole file) and `<!-- tutorial: edit <path> -->` (a diff block: ` ` context, `-` removed and `+`
// added lines, whose old lines occur exactly once in the file).

import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { ValidationJson } from "@c4visual/cli";
import { beforeAll, describe, expect, test } from "vitest";
import { REPO_ROOT, runCli, tempDir, writeFiles } from "./helpers";

const TUTORIAL = join(REPO_ROOT, "docs", "model", "tutorial.md");
const FIXTURE = join(REPO_ROOT, "examples", "tutorial");
const FIXTURE_ARG = "examples/tutorial";
/** The workspace folder the tutorial creates. */
const FOLDER = "valves";

type Step =
  | { readonly kind: "run"; readonly argv: readonly string[]; readonly line: number }
  | { readonly kind: "output"; readonly text: string; readonly exit: number; readonly line: number }
  | { readonly kind: "write"; readonly path: string; readonly text: string; readonly line: number }
  | {
      readonly kind: "edit";
      readonly path: string;
      readonly before: string;
      readonly after: string;
      readonly line: number;
    };

/** A command line split like a shell would: words, double quotes grouping. */
function words(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, word]) => quoted ?? word ?? "");
}

/** The tutorial's steps, in order. */
function stepsOf(markdown: string): Step[] {
  const lines = markdown.split("\n");
  const steps: Step[] = [];
  for (let i = 0; i < lines.length; i++) {
    const directive = /^<!-- tutorial: (\w+)(?: (.+?))? -->$/.exec(lines[i] ?? "");
    if (!directive) continue;
    const [, kind, argument = ""] = directive;
    const line = i + 1;
    let open = i + 1;
    while (lines[open] === "") open++;
    const fence = /^(`{3,})\w*$/.exec(lines[open] ?? "");
    if (!fence) throw new Error(`tutorial.md:${line}: the directive is not followed by a block`);
    const close = lines.indexOf(fence[1] ?? "", open + 1);
    if (close === -1) throw new Error(`tutorial.md:${line}: the block is not closed`);
    const body = lines.slice(open + 1, close);
    i = close;
    if (kind === "run") {
      if (body.length !== 1 || !body[0]?.startsWith("c4visual ")) {
        throw new Error(`tutorial.md:${line}: a run block holds one c4visual command`);
      }
      steps.push({ kind, argv: words(body[0]).slice(1), line });
    } else if (kind === "output") {
      const exit = /^exit=(\d)$/.exec(argument);
      if (argument && !exit) throw new Error(`tutorial.md:${line}: unknown option ${argument}`);
      steps.push({ kind, text: `${body.join("\n")}\n`, exit: Number(exit?.[1] ?? 0), line });
    } else if (kind === "write") {
      steps.push({ kind, path: argument, text: `${body.join("\n")}\n`, line });
    } else if (kind === "edit") {
      if (body.some((text) => !/^[ +-]/.test(text))) {
        throw new Error(`tutorial.md:${line}: an edit block holds diff lines only`);
      }
      const side = (changed: "-" | "+") =>
        body
          .filter((text) => text[0] === " " || text[0] === changed)
          .map((text) => text.slice(1))
          .join("\n");
      steps.push({ kind, path: argument, before: side("-"), after: side("+"), line });
    } else {
      throw new Error(`tutorial.md:${line}: unknown directive ${kind}`);
    }
  }
  return steps;
}

/** The workspace files below `root` (what `FolderWorkspace` reads), POSIX paths, sorted. */
async function workspaceFiles(root: string): Promise<Map<string, string>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = new Map<string, string>();
  for (const entry of entries.filter((e) => e.isFile())) {
    const full = join(entry.parentPath, entry.name);
    const path = relative(root, full).split(sep).join("/");
    if (path === "c4visual.json" || /\.(c4v|bpmn)$/.test(path)) {
      files.set(path, await readFile(full, "utf8"));
    }
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
}

interface Replay {
  readonly outputs: { readonly step: Step; readonly expected: string; readonly actual: string }[];
  readonly exits: { readonly line: number; readonly expected: number; readonly actual: number }[];
  readonly stderr: string;
  readonly finalFiles: Map<string, string>;
  readonly lastOutput: string;
}

let markdown: string;
let steps: Step[];
let replay: Replay;

/** Runs the tutorial in a fresh folder, step by step. */
async function replayTutorial(): Promise<Replay> {
  const parent = await tempDir();
  const outputs: Replay["outputs"][number][] = [];
  const exits: Replay["exits"][number][] = [];
  let stderr = "";
  let last: { stdout: string; code: number } | undefined;
  let lastOutput = "";
  for (const step of steps) {
    if (step.kind === "run") {
      const outcome = await runCli(step.argv, { cwd: parent });
      stderr += outcome.stderr;
      last = outcome;
    } else if (step.kind === "output") {
      if (!last) throw new Error(`tutorial.md:${step.line}: an output without a run before it`);
      outputs.push({ step, expected: step.text, actual: last.stdout });
      exits.push({ line: step.line, expected: step.exit, actual: last.code });
      lastOutput = step.text;
      last = undefined;
    } else if (step.kind === "write") {
      await writeFiles(parent, { [step.path]: step.text });
    } else {
      const file = join(parent, ...step.path.split("/"));
      const text = await readFile(file, "utf8");
      const count = text.split(step.before).length - 1;
      if (count !== 1) {
        throw new Error(`tutorial.md:${step.line}: the edit's old lines occur ${count} times`);
      }
      await writeFiles(parent, { [step.path]: text.replace(step.before, () => step.after) });
    }
  }
  return {
    outputs,
    exits,
    stderr,
    finalFiles: await workspaceFiles(join(parent, FOLDER)),
    lastOutput,
  };
}

beforeAll(async () => {
  markdown = await readFile(TUTORIAL, "utf8");
  steps = stepsOf(markdown);
  replay = await replayTutorial();
});

describe("docs/model/tutorial.md", () => {
  test("starts with c4visual init and has runs, outputs, writes and edits", () => {
    const first = steps[0];
    expect(first?.kind === "run" && first.argv[0]).toBe("init");
    const kinds = new Set(steps.map((step) => step.kind));
    expect([...kinds].sort()).toEqual(["edit", "output", "run", "write"]);
    // Every run is followed by its output.
    const runs = steps.filter((step) => step.kind === "run").length;
    expect(steps.filter((step) => step.kind === "output")).toHaveLength(runs);
  });

  test("every command prints exactly the output the tutorial shows", () => {
    for (const { step, expected, actual } of replay.outputs) {
      expect(actual, `tutorial.md:${step.line}`).toBe(expected);
    }
    for (const { line, expected, actual } of replay.exits) {
      expect(actual, `exit code, tutorial.md:${line}`).toBe(expected);
    }
    expect(replay.stderr).toBe("");
  });

  test("the last state is examples/tutorial, file by file", async () => {
    const fixture = await workspaceFiles(FIXTURE);
    expect([...replay.finalFiles.keys()]).toEqual([...fixture.keys()]);
    for (const [path, text] of fixture) {
      expect(replay.finalFiles.get(path), path).toBe(text);
    }
  });

  test("examples/tutorial validates with exactly the findings of the last step", async () => {
    const { code, stdout, stderr } = await runCli(["validate", FIXTURE_ARG]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toBe(replay.lastOutput.replaceAll(`${FOLDER}/`, `${FIXTURE_ARG}/`));
  });

  test("the findings tables of the tutorial and the fixture's README match the fixture", async () => {
    const { stdout } = await runCli(["validate", FIXTURE_ARG, "--json"]);
    const actual = (JSON.parse(stdout) as ValidationJson).diagnostics
      .map((diagnostic) => `${diagnostic.severity} ${diagnostic.code} ${diagnostic.target}`)
      .sort();
    const rows = (text: string) =>
      [...text.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm)]
        .map(([, severity, code, target]) => `${severity} ${code} ${target}`)
        .sort();
    expect(rows(markdown)).toEqual(actual);
    expect(rows(await readFile(join(FIXTURE, "README.md"), "utf8"))).toEqual(actual);
  });

  test("names only diagnostics that one of its outputs shows", () => {
    const shown = new Set(
      replay.outputs.flatMap(({ expected }) => expected.match(/C4V-[A-Z]+-\d{3}/g) ?? []),
    );
    const named = new Set(markdown.match(/C4V-[A-Z]+-\d{3}/g) ?? []);
    expect([...named].filter((code) => !shown.has(code))).toEqual([]);
    expect(shown.size).toBeGreaterThan(0);
  });
});
