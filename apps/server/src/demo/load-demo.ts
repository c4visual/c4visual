import type {
  DemoLanguage,
  DemoRefusalReason,
  RefInfo,
  UploadRequest,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import { documentFileOf, isDocumentPath } from "@c4visual/model";
import type { FileSet, GitWorkspace, Signature } from "@c4visual/workspace";
import type { Principal, Transport } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { ErrorLog, ModelService } from "../model/model-service.ts";
import type { PictureService } from "../pictures/service.ts";
import { authorizeSnapshot } from "../routes/snapshots.ts";
import { extractUpload, type InvalidUploadReason } from "../upload/extract.ts";
import { commitUpload, stageUpload, type UploadDependencies } from "../upload/uploads.ts";
import { requireGate, writeGate } from "../write/gate.ts";
import { createScenario, type ScenarioDependencies } from "../write/scenarios.ts";
import {
  type DemoCommit,
  DemoLanguageMissing,
  type DemoSnapshot,
  type DemoStep,
  type InOtherLanguage,
  readDemoLayer,
} from "./demo-layer.ts";
import { readDemoPictures, storeDemoPictures } from "./demo-pictures.ts";
import { demoLanguages, missingFiles } from "./demo-texts.ts";

// "Beispielunternehmen laden": the demo company onto an empty
// repository, without a checkout. Every step goes through the write path of its channel
// (ADR-0021): commits through the upload path (`authorizeChange`, the gate, origin `upload`), the
// snapshot and the scenario through their services (origin `ref`), each audited by them.

/** The demo is loaded over REST only: MCP and the interview never write it (ADR-0013). */
export const DEMO_TRANSPORT: Transport = "rest";

export interface DemoDependencies {
  /** The upload write path: staging (with the gate) and the commit. */
  readonly uploads: UploadDependencies;
  /** The scenario service's dependencies (`createScenario`). */
  readonly scenarios: ScenarioDependencies;
  /** The snapshot service (`ModelService.createSnapshot`), `resolve` and the ref list. */
  readonly models: ModelService;
  /** The picture store: the demo's documents name its pictures. */
  readonly pictures: Pick<PictureService, "addCleaned">;
  /** The company repository: whether it has any ref. */
  readonly workspace: () => Promise<GitWorkspace>;
  /**
   * Whether a push mirror is configured (`C4V_MIRROR_URL` set): it would publish the demo company
   * to the company's git host, so the load is refused.
   */
  readonly mirrorConfigured: boolean;
  /** The demo layer's folder (`C4V_DEMO_DIR`); read when a load runs. */
  readonly demoDir: string;
}

/**
 * The demo company in the language that was asked for, completely read: nothing is written when one of its parts is missing.
 *
 * @throws ApiProblem `conflict` (`language`) when this install's demo company does not have it, or not completely
 */
export async function readDemoCompany(demoDir: string, other: InOtherLanguage | undefined) {
  if (other === undefined)
    return { steps: await readDemoLayer(demoDir), pictures: await readDemoPictures(demoDir) };
  const { language } = other;
  const missing = (message: string) => new ApiProblem("conflict", message, { reason: "language" });
  const [file] = await missingFiles(demoDir, language);
  if (file !== undefined || !(await demoLanguages(demoDir)).includes(language))
    throw missing(`This demo company is not complete in "${language}"${file ? `: ${file}` : ""}`);
  const steps = await readDemoLayer(demoDir, other).catch((error: unknown) => {
    throw error instanceof DemoLanguageMissing ? missing(error.message) : error;
  });
  return { steps, pictures: await readDemoPictures(demoDir, language) };
}

export interface LoadDemoInput {
  /** The caller, an admin over REST (`principalOf` on the route). */
  readonly principal: Principal;
  /** The commit author and tagger: the caller (`authorOf`). */
  readonly author: Signature;
  /** The language to load it in; German without. */
  readonly other?: InOtherLanguage | undefined;
}

export interface DemoLoaded {
  readonly refs: RefInfo[];
  /** `null` for a layer that commits nothing onto `main`. */
  readonly main: string | null;
}

/** Info lines of each step (the route's request log). */
export interface DemoLog extends ErrorLog {
  info(object: object, message: string): void;
}

/** A refusal before anything is written: 409 `conflict` with `DemoRefusedDetails`. */
function refuse(reason: DemoRefusalReason, message: string): never {
  throw new ApiProblem("conflict", message, { reason });
}

/**
 * Loads the demo company (`loadDemo`):
 *
 * 1. A configured push mirror refuses: 409 `conflict`, `mirror-configured`.
 * 2. Any ref in the repository (a branch, a tag, an archive ref) refuses: 409 `conflict`,
 *    `not-empty`. So a load runs once per install; starting over means new volumes.
 * 3. The demo layer is read and its patches applied in memory (`readDemoLayer`), and its pictures
 *    (`readDemoPictures`), so a broken layer writes nothing (500, logged), and neither does a language it
 *    does not have completely (409 `conflict`, `language`).
 * 4. Every step is played in memory first ({@link checkDemoSteps}): the chain of refs (a
 *    broken layer: 500), and each commit step's upload limits, write gate and changes, with the
 *    codes its write path would answer (`payload_too_large`, `invalid_upload`,
 *    `compile_errors`). So a refusal caused by the layer or the configuration (a low
 *    `C4V_UPLOAD_MAX_MB`) comes before anything is written.
 * 5. The pictures go into the store (`storeDemoPictures`): a full one refuses, still before the first
 *    commit.
 * 6. The manifest's steps in order, each as the caller: a commit is staged and committed through
 *    the upload path (`stageUpload`, `commitUpload`: `authorizeChange`, the write gate, CAS on
 *    the head just staged, origin `upload`, audited), a snapshot through `authorizeSnapshot` and
 *    `ModelService.createSnapshot`, a scenario through `createScenario` (both origin `ref`,
 *    audited). Each step works on the heads the load itself left ({@link LoadedHeads}): the first
 *    commit onto a `main` that still does not exist, every later step on the exact commit its ref
 *    got from the load's previous step. A ref another write created or moved meanwhile refuses the
 *    step with `ref_changed` (`{ ref, expected, actual }`), so the demo is never laid over or
 *    beside someone else's commit. Each step checks again; only a concurrent write can still
 *    refuse one now, and the steps before it stay. A snapshot or scenario that exists already was
 *    created meanwhile by another write: `ref_changed`, not `conflict`.
 *
 * Returns the ref list after the load, and the commit it left on `main`, wherever `main` stands by now. The caller runs one load at a time
 * ({@link createDemoLoader}).
 *
 * @throws ApiProblem `conflict` (only the refusals before the first write, `DemoRefusedDetails`);
 *   before the first write, too: `compile_errors`, `invalid_upload` and `payload_too_large` (the
 *   upload path's gate and limits, checked for every step) and `picture_store_full`; and what a step
 *   throws: `forbidden`,
 *   `ref_changed` (another write moved or created a ref meanwhile), `ref_not_found` (a step's
 *   source ref vanished meanwhile)
 */
export async function loadDemo(
  deps: DemoDependencies,
  input: LoadDemoInput,
  log: DemoLog,
): Promise<DemoLoaded> {
  if (deps.mirrorConfigured) {
    refuse("mirror-configured", "A push mirror is configured; the demo is not loaded");
  }
  if (await (await deps.workspace()).hasRefs()) {
    refuse("not-empty", "The repository is not empty; the demo loads into an empty one only");
  }
  const { steps, pictures } = await readDemoCompany(deps.demoDir, input.other);
  await checkDemoSteps(deps, steps);
  await storeDemoPictures(deps.pictures, input.principal, pictures, log);
  // `main` does not exist yet: the first commit creates it.
  const heads: LoadedHeads = new Map([["main", null]]);
  for (const step of steps) {
    if (step.kind === "commit") {
      heads.set(step.ref, await commitStep(deps, input, step, loadedHead(heads, step.ref), log));
    } else if (step.kind === "snapshot") {
      const commit = await sourceHead(deps, heads, step.ref);
      await snapshotStep(deps, input, step, commit, log);
      // A later scenario may start from the snapshot: it holds the load's commit.
      heads.set(`snapshot/${step.name}`, commit);
    } else {
      const from = await sourceHead(deps, heads, step.from);
      const created = await createScenario(
        deps.scenarios,
        {
          principal: input.principal,
          transport: DEMO_TRANSPORT,
          name: step.name,
          // The load's own commit, not the ref's name: what the ref holds now may be another's.
          from,
        },
        log,
      ).catch((error: unknown) => {
        if (error instanceof ApiProblem && error.code === "conflict") {
          throw takenMeanwhile(`scenario/${step.name}`);
        }
        throw error;
      });
      heads.set(created.name, created.commit);
      log.info({ ref: created.name, from: step.from, commit: created.commit }, "demo scenario");
    }
  }
  return { refs: await deps.models.listRefs(), main: loadedHead(heads, "main") };
}

/**
 * The head each branch and snapshot got from the load so far, by short name (`main`,
 * `scenario/<slug>`, `snapshot/<slug>`): `null` for `main` before the first commit (it must not
 * exist then). A ref the load has not written is absent.
 */
type LoadedHeads = Map<string, string | null>;

/**
 * The head the load left on `ref`.
 *
 * @throws Error for a ref the load has not written (`checkDemoSteps` refuses such a layer first)
 */
function loadedHead(heads: LoadedHeads, ref: string): string | null {
  const head = heads.get(ref);
  if (head === undefined) throw new Error(`The demo load has not written ${ref}`);
  return head;
}

/**
 * The commit the load left on a snapshot's or scenario's source `ref`, checked against the ref's
 * head now: another head (another write moved the ref meanwhile) is 409 `ref_changed`
 * (`{ ref, expected, actual }`), a vanished ref `ref_not_found`.
 *
 * @throws ApiProblem `ref_changed`, `ref_not_found`
 */
async function sourceHead(
  deps: DemoDependencies,
  heads: LoadedHeads,
  ref: string,
): Promise<string> {
  const expected = loadedHead(heads, ref);
  const actual = await deps.models.resolve(ref);
  if (actual === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
  if (expected === null || actual !== expected) {
    throw new ApiProblem("ref_changed", `${ref} moved meanwhile`, { ref, expected, actual });
  }
  return expected;
}

/**
 * A snapshot or scenario of the demo that exists already: the repository was empty when the load
 * began, so another write created it meanwhile. 409 `ref_changed` with `{ ref }`, so a `conflict`
 * of the route is always a refusal before the first write (`DemoRefusedDetails`).
 */
function takenMeanwhile(ref: string): ApiProblem {
  return new ApiProblem("ref_changed", `${ref} was created meanwhile`, { ref });
}

/** A ref while {@link checkDemoSteps} plays the steps: its workspace files and their compile. */
interface CheckedHead {
  readonly files: FileSet;
  readonly compiled: CompileResult;
}

/** What a commit step uploads: its files, as the upload path takes them. */
function uploadOf(step: DemoCommit): UploadRequest {
  return {
    kind: "files",
    files: [...step.files].map(([path, content]) => ({ path, content })),
  };
}

/**
 * Plays the demo's steps in memory before the first write, as their write paths would
 * check them on the empty repository the load found:
 *
 * - The chain: a commit step's ref exists by then (`main` may still be empty), a snapshot's or a
 *   scenario's source has a commit by then, and no snapshot or scenario is named twice (`Error`:
 *   a broken layer, 500).
 * - Each commit step as the upload path checks it: unpacked within the upload limits
 *   (`extractUpload`: `payload_too_large`, `invalid_upload`), laid over its ref's files, compiled
 *   (`ModelService.compileFiles`) and gated against that ref's compile (`requireGate`:
 *   `compile_errors`), with at least one file that differs (`invalid_upload` `no-changes`).
 *
 * Not checked here: the caller's rights (the route admits admins with the `commit` scope, whom
 * every step allows, and each step authorizes again).
 *
 * @throws Error for a layer whose steps do not chain
 * @throws ApiProblem `payload_too_large`, `invalid_upload`, `compile_errors`
 */
async function checkDemoSteps(deps: DemoDependencies, steps: readonly DemoStep[]): Promise<void> {
  // `null`: `main` before its first commit, the empty tree.
  const heads = new Map<string, CheckedHead | null>([["main", null]]);
  const source = (ref: string): CheckedHead => {
    const head = heads.get(ref);
    if (head === undefined || head === null) {
      throw new Error(`The demo layer reads ${ref} before it has a commit`);
    }
    return head;
  };
  const create = (ref: string, head: CheckedHead): void => {
    if (heads.has(ref)) throw new Error(`The demo layer names ${ref} twice`);
    heads.set(ref, head);
  };
  for (const step of steps) {
    if (step.kind === "snapshot") {
      create(`snapshot/${step.name}`, source(step.ref));
      continue;
    }
    if (step.kind === "scenario") {
      create(`scenario/${step.name}`, source(step.from));
      continue;
    }
    const base = heads.get(step.ref);
    if (base === undefined) {
      throw new Error(`The demo layer commits to ${step.ref} before it exists`);
    }
    const { files: upload } = extractUpload(uploadOf(step), deps.uploads.limits);
    const files = new Map(base?.files);
    let changes = 0;
    for (const [path, content] of upload) {
      if (files.get(path) !== content) changes++;
      files.set(path, content);
    }
    const documents = [...files]
      .filter(([path]) => isDocumentPath(path))
      .map(([path, text]) => documentFileOf(path, text));
    const compiled = await deps.models.compileFiles(files, documents);
    requireGate(writeGate(base?.compiled ?? null, compiled));
    if (changes === 0) {
      const reason: InvalidUploadReason = "no-changes";
      throw new ApiProblem("invalid_upload", "The upload changes nothing", { reason });
    }
    heads.set(step.ref, { files, compiled });
  }
}

/**
 * One commit through the upload path: stage (authorize, gate, diff) on `expected`, the head the
 * load left on the ref (`null`: `main` must not exist yet), then commit with CAS on it. Returns
 * the new commit.
 *
 * @throws ApiProblem what the upload path throws, `ref_changed` when the ref is not at `expected`
 */
async function commitStep(
  deps: DemoDependencies,
  input: LoadDemoInput,
  step: DemoCommit,
  expected: string | null,
  log: DemoLog,
): Promise<string> {
  const preview = await stageUpload(deps.uploads, {
    uploader: input.principal,
    ref: step.ref,
    request: uploadOf(step),
    expectedBase: expected,
  });
  const committed = await commitUpload(deps.uploads, {
    uploader: input.principal,
    ref: step.ref,
    uploadId: preview.id,
    author: input.author,
    message: step.message,
  });
  log.info({ ref: step.ref, commit: committed.commit, files: preview.files.length }, "demo commit");
  return committed.commit;
}

/** One snapshot of `commit`, the head the load left on `step.ref`, through the snapshot service. */
async function snapshotStep(
  deps: DemoDependencies,
  input: LoadDemoInput,
  step: DemoSnapshot,
  commit: string,
  log: DemoLog,
): Promise<void> {
  const { principal } = input;
  const name = `snapshot/${step.name}`;
  const verdict = authorizeSnapshot(principal, step.ref, DEMO_TRANSPORT);
  if (!verdict.allowed) {
    throw new ApiProblem("forbidden", `You may not take a snapshot of ${step.ref}`, {
      reason: verdict.reason,
    });
  }
  const created = await deps.models.createSnapshot(
    { name, commit, tagger: input.author, note: step.note },
    { userId: principal.userId, tokenId: principal.tokenId, transport: DEMO_TRANSPORT },
  );
  if ("status" in created) throw takenMeanwhile(name);
  log.info({ ref: name, source: step.ref, commit }, "demo snapshot");
}

/**
 * {@link loadDemo} one at a time: a second request waits for the running load, then finds the
 * repository not empty (409 `not-empty`). Within one server process; across processes the first
 * commit's compare-and-swap onto an empty `main` lets one load win (`ref_changed`).
 */
export function createDemoLoader(
  deps: DemoDependencies,
): (input: LoadDemoInput, log: DemoLog) => Promise<DemoLoaded> {
  let running: Promise<unknown> = Promise.resolve();
  return (input, log) => {
    const load = running.then(() => loadDemo(deps, input, log));
    running = load.catch(() => undefined);
    return load;
  };
}
