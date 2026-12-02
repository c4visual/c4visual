import type { FileSet, GitWorkspace } from "@c4visual/workspace";
import type { Database } from "../db/client.ts";
import { proposals } from "../db/schema.ts";
import type { DemoStep } from "./demo-layer.ts";
import { readDemoLayer } from "./demo-layer.ts";

// The public demo's content rule (ADR-0037): `C4V_PUBLIC_DEMO=true` starts only on a repository
// that holds the demo company and nothing else, or nothing at all while the local admin may still
// load it. "Beispielunternehmen laden" leaves no marker to trust (a marker says the demo was
// loaded, not that nothing followed), so the repository is compared with the image's own demo
// layer: the same refs, the same files in each, and no commit beyond the load's. The database is
// checked beside it: a visitor also reads change proposals, whose titles, comments and authors are
// rows in PostgreSQL (ADR-0023), and the load creates none.

/** One ref the demo layer builds: its files and how many commits its history has. */
export interface DemoRef {
  /** The full ref name: `refs/heads/main`, `refs/heads/scenario/<name>`, `refs/tags/snapshot/<name>`. */
  readonly ref: string;
  readonly files: FileSet;
  /** Commits reachable from the ref after the load. */
  readonly commits: number;
}

/**
 * The refs a load of `steps` leaves ("Beispielunternehmen laden", `loadDemo`), played in memory:
 * a commit step replaces its ref's files by the files it uploads on top of them and adds one
 * commit, a snapshot or a scenario takes its source's files and history.
 *
 * @throws Error for steps that do not chain (a broken layer)
 */
export function demoRefsOf(steps: readonly DemoStep[]): DemoRef[] {
  const heads = new Map<string, { files: FileSet; commits: number }>();
  const source = (ref: string) => {
    const head = heads.get(ref);
    if (head === undefined) throw new Error(`The demo layer reads ${ref} before it has a commit`);
    return head;
  };
  for (const step of steps) {
    if (step.kind === "snapshot") heads.set(`snapshot/${step.name}`, source(step.ref));
    else if (step.kind === "scenario") heads.set(`scenario/${step.name}`, source(step.from));
    else {
      const base = heads.get(step.ref);
      heads.set(step.ref, {
        files: new Map([...(base?.files ?? []), ...step.files]),
        commits: (base?.commits ?? 0) + 1,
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
  /** The demo company as this image's demo layer builds it, and nothing else. */
  | { readonly kind: "demo" }
  /** Anything else; `reason` is one English sentence for the startup refusal, without contents. */
  | { readonly kind: "other"; readonly reason: string };

/**
 * Compares the repository with the demo layer in `demoDir`: every ref below `refs/` (branches,
 * tags, archive refs, demo refs, anything a push left) must be one the demo's load creates; each
 * one's tree must hold exactly the demo's files, with their contents (every path counts, also a
 * file that is no workspace file); and each one's history must have exactly the load's commits,
 * so nothing an earlier commit held stays readable.
 *
 * @throws Error for a missing or broken demo layer (a broken install)
 */
export async function publicDemoContent(
  workspace: GitWorkspace,
  demoDir: string,
): Promise<PublicDemoContent> {
  const refs = await workspace.listAllRefs();
  if (refs.length === 0) return { kind: "empty" };
  const expected = demoRefsOf(await readDemoLayer(demoDir));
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
  for (const demo of expected) {
    const commit = found.get(demo.ref);
    if (commit === undefined || commit === null) {
      return { kind: "other", reason: `the demo company's ${demo.ref} is missing` };
    }
    const paths = (await workspace.changedPaths(null, commit)).map((change) => change.path);
    const files = await workspace.readFiles(commit);
    const same =
      paths.length === demo.files.size &&
      files.size === demo.files.size &&
      [...demo.files].every(([path, content]) => files.get(path) === content);
    if (!same) {
      return { kind: "other", reason: `${demo.ref} differs from the demo company of this version` };
    }
    if ((await workspace.commitCount(null, commit)) !== demo.commits) {
      return { kind: "other", reason: `${demo.ref} has commits beyond the demo company's` };
    }
  }
  return { kind: "demo" };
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
): Promise<PublicDemoContent["kind"]> {
  const content = await publicDemoContent(workspace, demoDir);
  if (content.kind === "other")
    throw new PublicDemoRefusal(`the repository is not the demo: ${content.reason}`);
  if (content.kind === "empty" && !adminLogin) {
    throw new PublicDemoRefusal(
      "the repository is empty and nobody can load the demo company; start once with " +
        "C4V_PUBLIC_DEMO_ADMIN_LOGIN=true, sign in as the local admin and load it",
    );
  }
  return content.kind;
}

/**
 * Refuses to start a public demo on a database that holds change proposals. The repository check
 * does not see them: with only the repository replaced, or `DATABASE_URL` pointing at an earlier
 * install's database, the start-up reconcile keeps closed proposals and declines open ones without
 * a branch, and a visitor would read their titles, comments and authors. The demo's load creates
 * no proposal, so any row is another install's.
 *
 * @throws PublicDemoRefusal
 */
export async function requireNoProposals(db: Database): Promise<void> {
  const [row] = await db.select({ number: proposals.number }).from(proposals).limit(1);
  if (row !== undefined) {
    throw new PublicDemoRefusal(
      "the database holds change proposals, which the demo company does not have; start the " +
        "public demo on an empty database",
    );
  }
}
