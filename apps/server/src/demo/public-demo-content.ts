import type { DemoLanguage } from "@c4visual/api-contract";
import { WORKSPACE_CONFIG_FILE } from "@c4visual/engine/classify";
import { contentIdOf, isDocumentPath } from "@c4visual/model";
import type { CommitInfo, FileSet, GitWorkspace } from "@c4visual/workspace";
import { notInArray, type SQL, sql } from "drizzle-orm";
import type { AnyPgTable } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import {
  elementCommentReplies,
  elementComments,
  pictures,
  proposals,
  readerReports,
  valueStreamReportDrafts,
  valueStreamReports,
} from "../db/schema.ts";
import { workspaceLocale } from "../locale.ts";
import type { CleanedPicture } from "../pictures/service.ts";
import { holdsOnlyDemoApprovals } from "./demo-approvals.ts";
import type { TranslateDemoFunction } from "./demo-exchange.ts";
import { type DemoSource, holdsOnlyDemoKnowledge } from "./demo-knowledge.ts";
import { type DemoStep, inLanguage, readDemoLayer } from "./demo-layer.ts";
import { demoLanguages } from "./demo-texts.ts";

// The public demo's content rule (ADR-0037): `C4V_PUBLIC_DEMO=true` starts only on a repository
// that holds the demo company and nothing else, or nothing at all while the local admin may still
// load it. "Beispielunternehmen laden" leaves no marker to trust (a marker says the demo was
// loaded, not that nothing followed), so the repository is compared with the image's own demo
// layer: the same refs, the same files in each, and each history commit by commit as the load
// writes it, nothing beyond. The verified commits are the only ones a visitor reads by id
// (`PublicDemoCommits`). The database is
// checked beside it: a visitor also reads change proposals, whose titles, comments and authors are
// rows in PostgreSQL (ADR-0023), and the load creates none.

/** One commit the demo load writes: the commit step that writes it and the files it holds. */
export interface DemoCommit {
  /** The index of the commit step in the layer's steps: the commit's identity across refs. */
  readonly step: number;
  readonly files: FileSet;
}

/** One ref the demo layer builds: its files and its history. */
export interface DemoRef {
  /** The full ref name: `refs/heads/main`, `refs/heads/scenario/<name>`, `refs/tags/snapshot/<name>`. */
  readonly ref: string;
  readonly files: FileSet;
  /** Commits reachable from the ref after the load. */
  readonly commits: number;
  /**
   * The commits of the ref's history, root first and the head last (`files`): the load writes a
   * chain, each commit with one parent but the root. Refs that share a step share the commit.
   */
  readonly history: readonly DemoCommit[];
}

/**
 * The refs a load of `steps` leaves ("Beispielunternehmen laden", `loadDemo`), played in memory:
 * a commit step replaces its ref's files by the files it uploads on top of them and adds one
 * commit, a snapshot or a scenario takes its source's files and history.
 *
 * @throws Error for steps that do not chain (a broken layer)
 */
export function demoRefsOf(steps: readonly DemoStep[]): DemoRef[] {
  const heads = new Map<string, { files: FileSet; commits: number; history: DemoCommit[] }>();
  const source = (ref: string) => {
    const head = heads.get(ref);
    if (head === undefined) throw new Error(`The demo layer reads ${ref} before it has a commit`);
    return head;
  };
  for (const [index, step] of steps.entries()) {
    if (step.kind === "snapshot") heads.set(`snapshot/${step.name}`, source(step.ref));
    else if (step.kind === "scenario") heads.set(`scenario/${step.name}`, source(step.from));
    else {
      const base = heads.get(step.ref);
      const files = new Map([...(base?.files ?? []), ...step.files]);
      heads.set(step.ref, {
        files,
        commits: (base?.commits ?? 0) + 1,
        history: [...(base?.history ?? []), { step: index, files }],
      });
    }
  }
  return [...heads]
    .map(([name, head]) => ({
      ref: name.startsWith("snapshot/") ? `refs/tags/${name}` : `refs/heads/${name}`,
      ...head,
    }))
    .sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}

/** What a repository holds, as a public demo sees it. */
export type PublicDemoContent =
  /** No ref at all: the demo company is not loaded yet. */
  | { readonly kind: "empty" }
  /**
   * The demo company as this image's demo layer builds it, and nothing else; `commits` are the
   * verified commits of every demo ref's history.
   */
  | {
      readonly kind: "demo";
      readonly commits: ReadonlySet<string>;
      /** The verified roots (commits without a parent), sorted. */
      readonly roots: readonly string[];
      /** Which of the image's demo companies it is. */
      readonly language: DemoLanguage;
    }
  /** Anything else; `reason` is one English sentence for the startup refusal, without contents. */
  | { readonly kind: "other"; readonly reason: string };

/**
 * Whether `commit`'s tree holds exactly `files` with the documents' texts among them (every path
 * counts, also a non-workspace file).
 */
async function holdsExactly(
  workspace: GitWorkspace,
  commit: string,
  files: FileSet,
): Promise<boolean> {
  const paths = (await workspace.changedPaths(null, commit)).map((change) => change.path);
  const read = await workspace.readFiles(commit);
  // The texts by content id, which the workspace remembers: the demo's commits share nearly all of them.
  const texts = await workspace.readDocuments(commit, contentIdOf);
  const ids = new Map(texts.map(({ path, id }) => [path, id]));
  return (
    paths.length === files.size &&
    read.size + texts.length === files.size &&
    [...files].every(([path, content]) =>
      isDocumentPath(path) ? ids.get(path) === contentIdOf(content) : read.get(path) === content,
    )
  );
}

/**
 * Compares the repository with the demo layer in `demoDir`: every ref below `refs/` (branches,
 * tags, archive refs, demo refs, anything a push left) must be one the demo's load creates; each
 * one's tree must hold exactly the demo's files, with their contents (every path counts, also a
 * file that is no workspace file); each one's history must have exactly the load's commits; and
 * each commit of that history, followed parent by parent from the head, must have exactly one
 * parent (the root none) and hold exactly the files the load wrote at that step; and a step the
 * layer's refs share (a snapshot or scenario taken from another ref) must be the same commit in
 * each, so their histories are one history, as the comparison of refs expects. So nothing an
 * earlier commit held stays readable, and the answer names every commit it verified.
 *
 * @throws Error for a missing or broken demo layer (a broken install)
 */
export async function publicDemoContent(
  workspace: GitWorkspace,
  demoDir: string,
  translate: TranslateDemoFunction,
): Promise<PublicDemoContent> {
  const refs = await workspace.listAllRefs();
  if (refs.length === 0) return { kind: "empty" };
  const language = await languageOf(
    workspace,
    refs.find(({ ref }) => ref === "refs/heads/main")?.commit ?? null,
    demoDir,
  );
  const expected = demoRefsOf(await readDemoLayer(demoDir, inLanguage(language, translate)));
  const expectedNames = new Set(expected.map((ref) => ref.ref));
  const other = refs.map((ref) => ref.ref).filter((ref) => !expectedNames.has(ref));
  if (other.length > 0) {
    const names = other.slice(0, 3).join(", ");
    const more = other.length > 3 ? ` and ${other.length - 3} more` : "";
    return {
      kind: "other",
      reason: `it holds refs the demo company does not have: ${names}${more}`,
    };
  }
  const found = new Map(refs.map((ref) => [ref.ref, ref.commit]));
  const verified = new Set<string>();
  const roots = new Set<string>();
  /** The commit each commit step was found to be, by step index. */
  const byStep = new Map<number, string>();
  for (const demo of expected) {
    const commit = found.get(demo.ref);
    if (commit === undefined || commit === null) {
      return { kind: "other", reason: `the demo company's ${demo.ref} is missing` };
    }
    if (!(await holdsExactly(workspace, commit, demo.files))) {
      return { kind: "other", reason: `${demo.ref} differs from the demo company of this version` };
    }
    if ((await workspace.commitCount(null, commit)) !== demo.commits) {
      return { kind: "other", reason: `${demo.ref} has commits beyond the demo company's` };
    }
    const differs = {
      kind: "other",
      reason: `the history of ${demo.ref} differs from the demo company of this version`,
    } as const;
    // From the head to the root: one parent each, the root none, each tree the load's step, and
    // each step the same commit in every ref that has it.
    let current: string | undefined = commit;
    for (let index = demo.history.length - 1; index >= 0; index--) {
      const { step, files } = demo.history[index] as DemoCommit;
      const info: CommitInfo | null =
        current === undefined ? null : await workspace.readCommit(current);
      if (info === null || info.parents.length !== (index === 0 ? 0 : 1)) return differs;
      const known = byStep.get(step);
      if (known !== undefined && known !== info.id) return differs;
      if (known === undefined && !(await holdsExactly(workspace, info.id, files))) return differs;
      byStep.set(step, info.id);
      verified.add(info.id);
      if (index === 0) roots.add(info.id);
      current = info.parents[0];
    }
  }
  return { kind: "demo", commits: verified, roots: [...roots].sort(), language };
}

/**
 * Which of the image's demo companies the repository says it is, by `defaultLocale` on `main`; German when it says nothing of use. A public demo holds one language. The word comes from the
 * repository that is checked, so it is no proof: it only chooses what the repository is compared with, and both are the image's own.
 */
async function languageOf(
  workspace: GitWorkspace,
  main: string | null,
  demoDir: string,
): Promise<DemoLanguage> {
  const text =
    main === null ? undefined : (await workspace.readFiles(main)).get(WORKSPACE_CONFIG_FILE);
  const said = workspaceLocale(text);
  if (said === undefined || said === "de") return "de";
  return (await demoLanguages(demoDir)).includes(said) ? said : "de";
}

/** What a public demo's content check verified: its commits and their roots. */
export interface VerifiedDemo {
  readonly commits: ReadonlySet<string>;
  readonly roots: readonly string[];
}

/**
 * The commits a public demo serves by commit id (`ModelService`'s `verifiedCommits`): those of
 * the demo company `publicDemoContent` verified, set at startup and again after a demo load (and
 * what the app writes on top of them later, which `ModelService` finds from the roots). `null`
 * while the repository holds no demo yet (it was empty at startup): then only a commit a ref
 * reaches is read, which before a load is none.
 */
export class PublicDemoCommits {
  private demo: VerifiedDemo | null = null;
  /** The language of the demo company the repository holds; `null` while it holds none. */
  language: DemoLanguage | null = null;

  /** The verified commits and roots, or `null` before the demo company is loaded. */
  verified(): VerifiedDemo | null {
    return this.demo;
  }

  /** Takes a content check's answer: the demo's commits; none for anything but an empty one. */
  update(content: PublicDemoContent): void {
    this.language = content.kind === "demo" ? content.language : null;
    this.demo =
      content.kind === "demo"
        ? { commits: content.commits, roots: content.roots }
        : content.kind === "empty"
          ? null
          : { commits: new Set(), roots: [] };
  }
}

/** The startup refusal of a public demo (main.ts logs it and exits). */
export class PublicDemoRefusal extends Error {
  constructor(reason: string) {
    super(
      `C4V_PUBLIC_DEMO=true: ${reason}. A public demo starts only on a repository that holds the ` +
        "demo company (Beispielunternehmen laden) and nothing else; see docs/operate/public-demo.md",
    );
    this.name = "PublicDemoRefusal";
  }
}

/**
 * Refuses to start a public demo on anything but the demo company: a repository with other
 * content, and an empty one unless the local admin may sign in to load the demo.
 *
 * @throws PublicDemoRefusal
 */
export async function requirePublicDemoContent(
  workspace: GitWorkspace,
  demoDir: string,
  adminLogin: boolean,
  translate: TranslateDemoFunction,
): Promise<PublicDemoContent> {
  const content = await publicDemoContent(workspace, demoDir, translate);
  if (content.kind === "other")
    throw new PublicDemoRefusal(`the repository is not the demo: ${content.reason}`);
  if (content.kind === "empty" && !adminLogin) {
    throw new PublicDemoRefusal(
      "the repository is empty and nobody can load the demo company; start once with " +
        "C4V_PUBLIC_DEMO_ADMIN_LOGIN=true, sign in as the local admin and load it",
    );
  }
  return content;
}

/**
 * Refuses to start a public demo on a database that holds another install's app data a visitor
 * would read (#420): change proposals, comments on processes and their replies (ADR-0044), AI
 * value stream reports and their drafts (ADR-0045), pictures of documents (ADR-0049) other than
 * `demoPictures`, knowledge sources (ADR-0053) other than `demoKnowledge`, confirmations of documents, which name a person, other than the demo company's own, told by `demoTexts` and `demoCommits`. The repository check does not see them: with only the repository replaced, or
 * `DATABASE_URL` pointing at an earlier install's database, a visitor would read their titles, texts
 * and authors. The demo's load creates none of them but its own pictures, sources and approvals, told by their hashes and names, and a
 * public demo has no AI key, so any other row is another install's.
 *
 * @throws PublicDemoRefusal
 */
export async function requireNoForeignAppData(
  db: Database,
  demoPictures: readonly Pick<CleanedPicture, "hash">[],
  demoKnowledge: readonly DemoSource[],
  demoTexts: ReadonlySet<string> = new Set(),
  demoCommits: ReadonlySet<string> = new Set(),
  language: DemoLanguage = "de",
): Promise<void> {
  const holds = async (table: AnyPgTable, where?: SQL): Promise<boolean> =>
    (await db.select({ one: sql<number>`1` }).from(table).where(where).limit(1)).length > 0;
  const found: string[] = [];
  if (await holds(proposals)) found.push("change proposals");
  if ((await holds(elementComments)) || (await holds(elementCommentReplies)))
    found.push("comments");
  if ((await holds(valueStreamReports)) || (await holds(valueStreamReportDrafts)))
    found.push("AI value stream reports");
  if (await holds(readerReports)) found.push("reports of readers");
  if (!(await holdsOnlyDemoApprovals(db, demoTexts, demoCommits, language)))
    found.push("confirmations of documents");
  // Also one that is on its way out: its pages may still be there.
  if (!(await holdsOnlyDemoKnowledge(db, demoKnowledge))) found.push("knowledge sources");
  const own = [
    ...demoPictures.map(({ hash }) => hash),
    ...demoKnowledge.flatMap(({ pictures }) => [...(pictures?.keys() ?? [])]),
  ];
  if (await holds(pictures, own.length === 0 ? undefined : notInArray(pictures.hash, own)))
    found.push("pictures of documents");
  if (found.length > 0) {
    throw new PublicDemoRefusal(
      `the database holds ${found.join(", ")}, which the demo company does not have; start the ` +
        "public demo over, with an empty repository and an empty database, and load it again",
    );
  }
}
