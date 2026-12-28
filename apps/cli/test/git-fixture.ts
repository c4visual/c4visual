import { type GitRunner, GitWorkspace, processGitRunner } from "@c4visual/workspace";

// The fixtures write few files: on Windows each new file is flushed and scanned on its own, and on a
// machine with a busy disk the hooks of diff.test.ts (187 files) and git-ref.test.ts (99) once took
// longer than 10 s. So no sample hooks (an empty template), one pack instead of a file per object,
// and no flush, as in the server's tests (apps/server/test/git-seed.ts).
const FIXTURE_ENV = { GIT_TEMPLATE_DIR: "", GIT_TEST_FSYNC: "false" } as const;

const fixtureGit: GitRunner = {
  run: (binary, gitDir, args, options) =>
    processGitRunner.run(binary, gitDir, args, {
      ...options,
      env: { ...options?.env, ...FIXTURE_ENV },
    }),
  start: (binary, gitDir, args, options) =>
    processGitRunner.start(binary, gitDir, args, {
      ...options,
      env: { ...options?.env, ...FIXTURE_ENV },
    }),
};

/** A new, empty bare repository for {@link importHistory}. */
export function initRepository(gitDir: string): Promise<GitWorkspace> {
  return GitWorkspace.init(gitDir, { runner: fixtureGit });
}

/** A `git clone` of a fixture's bare repository into the folder `clone`. */
export async function cloneRepository(
  gitDir: string,
  clone: string,
  options: readonly string[] = [],
): Promise<void> {
  await fixtureGit.run("git", undefined, ["clone", "--quiet", ...options, "--", gitDir, clone]);
}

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

/** What {@link importHistory} sets beside the commits' own branches; each names its commit. */
export interface FixtureRefs<Name extends string> {
  /** Further branches and lightweight tags, by their full ref name. */
  readonly refs?: Readonly<Record<`refs/${string}`, Name>>;
  /** Annotated tags, by their name. */
  readonly tags?: Readonly<
    Record<
      string,
      { readonly at: Name; readonly tagger: string; readonly date: Date; readonly message: string }
    >
  >;
}

/**
 * Writes `commits` (parents first) and `refs` with one `git fast-import`; returns the ids by name.
 * The committer and the dates are fixed, so the ids are the same on every run.
 */
export async function importHistory<Name extends string>(
  workspace: GitWorkspace,
  commits: Readonly<Record<Name, FixtureCommit>>,
  { refs = {}, tags = {} }: FixtureRefs<NoInfer<Name>> = {},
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
  for (const [ref, name] of Object.entries(refs)) write(`reset ${ref}\nfrom :${mark(name)}\n\n`);
  for (const [tag, { at, tagger, date, message }] of Object.entries(tags)) {
    write(`tag ${tag}\nfrom :${mark(at)}\ntagger ${tagger} ${date.getTime() / 1000} +0000\n`);
    data(message);
  }
  for (const name of names) write(`get-mark :${mark(name)}\n`);
  write("done\n");
  const result = await fixtureGit.run(
    "git",
    workspace.gitDir,
    // Two names that differ only in letter case stay two, on Windows and macOS too.
    // `unpackLimit=0`: the objects stay in one pack.
    [
      ...["-c", "core.ignorecase=false", "-c", "fastimport.unpackLimit=0"],
      ...["fast-import", "--quiet", "--done"],
    ],
    { input: Buffer.concat(chunks) },
  );
  const lines = result.stdout.toString("utf8").trimEnd().split("\n");
  return Object.fromEntries(names.map((name, index) => [name, lines[index]])) as Record<
    Name,
    string
  >;
}
