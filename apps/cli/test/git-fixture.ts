import { type GitWorkspace, processGitRunner } from "@c4visual/workspace";

/** One commit of {@link importHistory}. */
export interface FixtureCommit {
  readonly branch: string;
  /** The parent by name; `null` for a root commit. */
  readonly parent: string | null;
  /** Files written on top of the parent's tree. */
  readonly upsert: Readonly<Record<string, string | Uint8Array>>;
  /** Files of the parent's tree left out. */
  readonly delete?: readonly string[];
  /** The commit message; the commit's name by default. */
  readonly message?: string;
}

/**
 * Writes `commits` (parents first) with one `git fast-import`; returns the ids by name. The
 * committer and the dates are fixed, so the ids are the same on every run.
 */
export async function importHistory<Name extends string>(
  workspace: GitWorkspace,
  commits: Readonly<Record<Name, FixtureCommit>>,
): Promise<Record<Name, string>> {
  const names = Object.keys(commits) as Name[];
  const mark = (name: string) => names.indexOf(name as Name) + 1;
  const chunks: Uint8Array[] = [];
  const write = (text: string) => chunks.push(Buffer.from(text));
  const data = (content: string | Uint8Array) => {
    const bytes = Buffer.from(content);
    write(`data ${bytes.length}\n`);
    chunks.push(bytes);
    write("\n");
  };
  names.forEach((name, index) => {
    const commit = commits[name];
    write(`commit refs/heads/${commit.branch}\nmark :${mark(name)}\n`);
    write(
      `committer Jörg Müller <joerg.mueller@example.com> ${1_793_000_000 + index * 60} +0000\n`,
    );
    data(commit.message ?? name);
    if (commit.parent !== null) write(`from :${mark(commit.parent)}\n`);
    for (const path of commit.delete ?? []) write(`D ${path}\n`);
    for (const [path, content] of Object.entries(commit.upsert)) {
      write(`M 100644 inline ${path}\n`);
      data(content);
    }
    write("\n");
  });
  for (const name of names) write(`get-mark :${mark(name)}\n`);
  write("done\n");
  const result = await processGitRunner.run(
    "git",
    workspace.gitDir,
    // Two names that differ only in letter case stay two, on Windows and macOS too.
    ["-c", "core.ignorecase=false", "fast-import", "--quiet", "--done"],
    { input: Buffer.concat(chunks) },
  );
  const lines = result.stdout.toString("utf8").trimEnd().split("\n");
  return Object.fromEntries(names.map((name, index) => [name, lines[index]])) as Record<
    Name,
    string
  >;
}
