import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitWorkspace, type Signature } from "@c4visual/workspace";
import { onTestFinished } from "vitest";
import { runGit } from "../src/git/run-git";

/** A fresh directory in the OS temp dir, removed when the current test finishes. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  onTestFinished(async () => {
    // git writes read-only object files; `rm` with `force` handles them on Windows too.
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return dir;
}

/** A new, empty bare repository (`git init --bare`) in a temp dir. */
export async function emptyRepo(): Promise<GitWorkspace> {
  return GitWorkspace.init(join(await tempDir(), "workspace.git"));
}

/** Runs raw git against a test repository (setup and inspection only). */
export async function rawGit(
  gitDir: string | undefined,
  args: readonly string[],
  input?: string | Uint8Array,
): Promise<string> {
  const result = await runGit("git", gitDir, args, input === undefined ? {} : { input });
  return result.stdout.toString("utf8");
}

export const joerg: Signature = {
  name: "Jörg Müller",
  email: "joerg.mueller@example.com",
  date: new Date("2026-11-04T10:00:00Z"),
};

export const anna: Signature = {
  name: "Anna Weiß",
  email: "anna.weiss@example.com",
  date: new Date("2026-11-04T11:30:00Z"),
};

export function files(entries: Record<string, string>): ReadonlyMap<string, string> {
  return new Map(Object.entries(entries));
}

/** Commits on `ref` and fails the test unless the commit succeeded. */
export async function mustCommit(
  workspace: GitWorkspace,
  ref: string,
  expectedParent: string | null,
  changes: { upsert?: ReadonlyMap<string, string>; delete?: readonly string[] },
  message = "Änderung",
): Promise<string> {
  const result = await workspace.commit({ ref, expectedParent, changes, author: joerg, message });
  if (result.status !== "committed") throw new Error(`unexpected conflict on ${result.ref}`);
  return result.commit;
}

/** A commit for `importHistory`. */
export interface FixtureCommit {
  /** The branch the commit goes on (short name, `refs/heads/` is added). */
  readonly branch: string;
  /** The name of the parent, an earlier commit of the same import; `null` for a root commit. */
  readonly parent: string | null;
  readonly upsert?: Readonly<Record<string, string>>;
  readonly delete?: readonly string[];
  /** Default: "Änderung". */
  readonly message?: string;
}

/** `data <byte count>` and the bytes, as `git fast-import` reads them. */
function fastImportData(text: string): string {
  return `data ${Buffer.byteLength(text, "utf8")}\n${text}\n`;
}

/**
 * Writes a whole fixture history with one `git fast-import` process instead of seven git processes
 * per `mustCommit`: `commits` in order (a parent before its children), each by `joerg` and
 * moving its branch, then `branches` (short name → commit name) as extra branches. Returns the
 * commit ids by name. For test setup only; the tests of `commit` itself use `mustCommit`.
 */
export async function importHistory<Name extends string>(
  workspace: GitWorkspace,
  commits: Readonly<Record<Name, FixtureCommit>>,
  branches: Readonly<Record<string, NoInfer<Name>>> = {},
): Promise<Record<Name, string>> {
  const entries = Object.entries(commits) as [Name, FixtureCommit][];
  const marks = new Map<string, number>(entries.map(([name], index) => [name, index + 1]));
  const mark = (name: string): number => {
    const found = marks.get(name);
    if (found === undefined) throw new Error(`no fixture commit ${name}`);
    return found;
  };
  const time = `${Math.floor((joerg.date?.getTime() ?? 0) / 1000)} +0000`;
  let input = "";
  for (const [name, commit] of entries) {
    const ref = `refs/heads/${commit.branch}`;
    // A root commit on a branch the import already moved needs the branch reset first.
    if (commit.parent === null) input += `reset ${ref}\n`;
    input += `commit ${ref}\nmark :${mark(name)}\n`;
    input += `committer ${joerg.name} <${joerg.email}> ${time}\n`;
    input += fastImportData(commit.message ?? "Änderung");
    if (commit.parent !== null) input += `from :${mark(commit.parent)}\n`;
    for (const path of commit.delete ?? []) input += `D ${path}\n`;
    for (const [path, content] of Object.entries(commit.upsert ?? {})) {
      input += `M 100644 inline ${path}\n${fastImportData(content)}`;
    }
    input += "\n";
  }
  for (const [name, commit] of Object.entries(branches)) {
    input += `reset refs/heads/${name}\nfrom :${mark(commit)}\n\n`;
  }
  // `get-mark` answers on stdout, one id per line, in this order.
  for (const name of marks.keys()) input += `get-mark :${mark(name)}\n`;
  input += "done\n";

  const ids = (await rawGit(workspace.gitDir, ["fast-import", "--quiet", "--done"], input))
    .trimEnd()
    .split("\n");
  if (ids.length !== marks.size) throw new Error(`fast-import returned ${ids.length} ids`);
  return Object.fromEntries(entries.map(([name], index) => [name, ids[index]])) as Record<
    Name,
    string
  >;
}
