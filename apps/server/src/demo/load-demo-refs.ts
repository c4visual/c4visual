import type { RefInfo } from "@c4visual/api-contract";
import type { FileSet, GitWorkspace, Signature } from "@c4visual/workspace";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { PictureService } from "../pictures/service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { withTrailers } from "../write/trailers.ts";
import type { DemoStep, InOtherLanguage } from "./demo-layer.ts";
import { storeDemoPictures } from "./demo-pictures.ts";
import {
  DEMO_TRANSPORT,
  type DemoDependencies,
  type DemoLog,
  readDemoCompany,
} from "./load-demo.ts";

// The demo beside real data (ADR-0035): the demo company of "Beispielunternehmen laden"
// as read-only refs below `refs/demo/`, next to the company's own refs, which it never touches.
// No channel writes a demo ref afterwards: every write path names its target kinds positively
// (`authorizeChange`, the contract's `WritableRef` and friends), pushes refuse every ref outside
// `refs/heads/` (`unmanaged-ref`), and the mirror's refspecs name `main`, `scenario/*` and
// `snapshot/*` only (ADR-0031).

export interface DemoRefsDependencies extends Pick<DemoDependencies, "demoDir"> {
  /** The ref list after the load (`ModelService.listRefs`). */
  readonly models: Pick<ModelService, "listRefs">;
  /** The picture store: the demo's documents name its pictures. */
  readonly pictures: Pick<PictureService, "addCleaned">;
  /** The company repository: the demo refs, the commits and their one ref transaction. */
  readonly workspace: () => Promise<GitWorkspace>;
  /** The audit port: one `ref-update` event (origin `ref`) per created demo ref. */
  readonly recordAudit: RecordAudit;
}

export interface LoadDemoRefsInput {
  /** The caller, an admin over REST (`principalOf` on the route). */
  readonly principal: Principal;
  /** The commit author: the caller (`authorOf`). */
  readonly author: Signature;
  /** The language to load it in; German without. */
  readonly other?: InOtherLanguage | undefined;
}

/** A demo ref while the load builds it: its commit and that commit's workspace files. */
interface DemoHead {
  readonly commit: string;
  readonly files: FileSet;
}

/** 409 `conflict` with `DemoRefsRefusedDetails`: a demo ref exists; nothing is written. */
function demoPresent(): ApiProblem {
  return new ApiProblem("conflict", "The demo is loaded already", { reason: "demo-present" });
}

/**
 * 409 `conflict` with `DemoRefsRefusedDetails`: the repository has no ref; nothing is written. An
 * empty install loads the demo onto `main` (`loadDemo`), which refuses once any ref exists, so
 * demo refs written here would block it for good (there is no remove action).
 */
function repositoryEmpty(): ApiProblem {
  return new ApiProblem(
    "conflict",
    "The repository is empty; load the demo company onto it with POST /api/v1/admin/demo",
    { reason: "empty" },
  );
}

/**
 * The demo ref of a manifest ref (`demo/<name>`, ADR-0035): `main` → `demo/main`, a scenario
 * `scenario/<slug>` or a snapshot `snapshot/<slug>` → `demo/<slug>`.
 */
export function demoRefName(ref: string): string {
  if (ref === "main") return "demo/main";
  const slash = ref.indexOf("/");
  return `demo/${ref.slice(slash + 1)}`;
}

/**
 * The demo refs the manifest's steps build, in memory: each commit step becomes a commit on the
 * demo ref of its ref (`writeCommit`, which moves no ref) with the step's files, the files its
 * parent had and the step lacks deleted, its message with the trailer `C4visual-Origin: upload`
 * as on an empty install; a snapshot step and a scenario step name the commit their source holds
 * then. Returns the demo refs' heads by short name.
 *
 * @throws Error for a manifest whose steps do not chain (a broken install)
 */
async function buildDemoHeads(
  workspace: GitWorkspace,
  steps: readonly DemoStep[],
  author: Signature,
): Promise<Map<string, DemoHead>> {
  const heads = new Map<string, DemoHead>();
  const source = (ref: string): DemoHead => {
    const head = heads.get(demoRefName(ref));
    if (head === undefined) throw new Error(`The demo layer reads ${ref} before it has a commit`);
    return head;
  };
  const create = (name: string, head: DemoHead): void => {
    if (heads.has(name)) throw new Error(`The demo layer names ${name} twice`);
    heads.set(name, head);
  };
  for (const step of steps) {
    if (step.kind === "commit") {
      const name = demoRefName(step.ref);
      const parent = heads.get(name);
      if (parent === undefined && step.ref !== "main") {
        throw new Error(`The demo layer commits to ${step.ref} before it exists`);
      }
      const removed = [...(parent?.files.keys() ?? [])].filter((path) => !step.files.has(path));
      const { commit } = await workspace.writeCommit({
        parent: parent?.commit ?? null,
        changes: { upsert: step.files, delete: removed },
        author,
        message: withTrailers(step.message, { origin: "upload" }),
      });
      heads.set(name, { commit, files: step.files });
    } else if (step.kind === "snapshot") {
      create(demoRefName(`snapshot/${step.name}`), source(step.ref));
    } else {
      create(demoRefName(`scenario/${step.name}`), source(step.from));
    }
  }
  return heads;
}

/**
 * Loads the demo beside real data (`loadDemoRefs`):
 *
 * 1. A demo ref below `refs/demo/` refuses: 409 `conflict`, `demo-present`. A load runs once per
 *    install, and no route moves or deletes a demo ref. A repository without any ref refuses as
 *    well (`empty`): its demo belongs on `main` (`loadDemo`), which any ref, also a demo ref,
 *    would block for good. The web hides the action there too; the server decides (invariant 8).
 * 2. The demo layer is read and its patches applied in memory (`readDemoLayer`); a broken layer
 *    writes nothing (500, logged).
 * 3. The layer's pictures go into the company's picture store (`storeDemoPictures`), where they count
 *    as used while a demo ref names them; a full store refuses (`picture_store_full`).
 * 4. The commits are written as the caller (`buildDemoHeads`), on no ref yet; then every demo ref
 *    is created in one create-only ref transaction (`createDemoRefs`). A demo ref another load
 *    created meanwhile refuses as in 1, and the commits stay unreachable.
 * 5. Each created demo ref is audited as a ref creation (origin `ref`, old `null`, no paths): the
 *    demo writes no company content, only the image's demo layer.
 *
 * No push mirror refusal: the mirror never pushes `refs/demo/*` (ADR-0031, ADR-0035). No gate:
 * the demo layer is the one `loadDemo` gates on an empty install, which the engine's demo-layer
 * test compiles. Returns the ref list after the load.
 *
 * @throws ApiProblem `conflict` with `DemoRefsRefusedDetails`, `picture_store_full`
 */
export async function loadDemoRefs(
  deps: DemoRefsDependencies,
  input: LoadDemoRefsInput,
  log: DemoLog,
): Promise<RefInfo[]> {
  const workspace = await deps.workspace();
  if ((await workspace.listDemoRefs()).length > 0) throw demoPresent();
  if (!(await workspace.hasRefs())) throw repositoryEmpty();
  const { steps, pictures } = await readDemoCompany(deps.demoDir, input.other);
  await storeDemoPictures(deps.pictures, input.principal, pictures, log);
  const heads = await buildDemoHeads(workspace, steps, input.author);
  const created = await workspace.createDemoRefs(
    new Map([...heads].map(([name, head]) => [`refs/${name}`, head.commit])),
  );
  if (created.status !== "created") throw demoPresent();
  const { principal } = input;
  for (const [ref, commit] of created.refs) {
    const name = ref.slice("refs/".length);
    await recordAuditSafely(
      deps.recordAudit,
      {
        type: "ref-update",
        actor: { userId: principal.userId, tokenId: principal.tokenId, transport: DEMO_TRANSPORT },
        origin: "ref",
        ref: name,
        old: null,
        new: commit,
        paths: [],
      },
      log,
      { ref: name, commit },
    );
    log.info({ ref: name, commit }, "demo ref");
  }
  return deps.models.listRefs();
}
