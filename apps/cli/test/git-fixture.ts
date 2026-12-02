import { type GitWorkspace, processGitRunner } from "@c4visual/workspace";

/** One commit of {@link importHistory}. */
export interface FixtureCommit {
  readonly branch: string;
  /** The parent by name; `null` for a root commit. */
  readonly parent: string | null;
  /** Files written on top of the parent's tree. */
  readonly upsert: Readonly<Record<string, string>>;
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
  const data = (text: string) => `data ${Buffer.byteLength(text, "utf8")}\n${text}\n`;
  let input = "";
  names.forEach((name, index) => {
    const commit = commits[name];
    input += `commit refs/heads/${commit.branch}\nmark :${mark(name)}\n`;
    input += `committer Jörg Müller <joerg.mueller@example.com> ${1_793_000_000 + index * 60} +0000\n`;
    input += data(commit.message ?? name);
    if (commit.parent !== null) input += `from :${mark(commit.parent)}\n`;
    for (const path of commit.delete ?? []) input += `D ${path}\n`;
    for (const [path, content] of Object.entries(commit.upsert)) {
      input += `M 100644 inline ${path}\n${data(content)}`;
    }
    input += "\n";
  });
  for (const name of names) input += `get-mark :${mark(name)}\n`;
  input += "done\n";
  const result = await processGitRunner.run(
    "git",
    workspace.gitDir,
    ["fast-import", "--quiet", "--done"],
    { input },
  );
  const lines = result.stdout.toString("utf8").trimEnd().split("\n");
  return Object.fromEntries(names.map((name, index) => [name, lines[index]])) as Record<
    Name,
    string
  >;
}
