import type { Diagnostic } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import {
  type PlanRefreshMergeInput,
  planRefreshMerge,
  type RefreshDependencies,
  refreshConflicts,
  refreshPreviewOf,
} from "../src/proposals/refresh.ts";
import type { AppCommits } from "../src/proposals/review.ts";
import { withTrailers } from "../src/write/trailers.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The ref-level refresh core on real git: two heads and an `AppCommits`
// provider, no proposal row (a scenario refreshed from main). The plan of the merge with the
// caller's check on the merge base, its refusals named by the caller, the resolutions, the gate of
// errors new against both heads with the branch's renamed keys from the provider, the preview and
// the conflicts. The proposal refresh drives the same core (test/proposal-refresh.test.ts).
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS_FILE = "catalog/systems.c4v";
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const department = (key: string, name: string) => `department ${key} "${name}" {\n  uses erp\n}\n`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS_FILE]: SYSTEMS,
  [EINKAUF_FILE]: department("einkauf", "Einkauf"),
  [VERTRIEB_FILE]: department("vertrieb", "Vertrieb"),
};

const CLEAN = "scenario/vertrieb-2027";
const CONFLICTED = "scenario/beschaffung";
const ORPHAN = "scenario/orphan";

/**
 * main: c0 (BASE), c1 (Einkauf renamed "Einkauf und Logistik"); `scenario/vertrieb-2027` forks
 * from c0 and renames Vertrieb (merges cleanly); `scenario/beschaffung` forks from c0 and renames
 * Einkauf "Beschaffung" (conflicts with c1); `scenario/orphan` shares no history with main.
 */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    {
      ref: "main",
      parent: 0,
      files: { [EINKAUF_FILE]: department("einkauf", "Einkauf und Logistik") },
    },
    { ref: CLEAN, parent: 0, files: { [VERTRIEB_FILE]: department("vertrieb", "Vertrieb 2027") } },
    { ref: CONFLICTED, parent: 0, files: { [EINKAUF_FILE]: department("einkauf", "Beschaffung") } },
    { ref: ORPHAN, parent: null, files: BASE },
  ],
  { answerRepeats: true },
);

// An inherited error and a rename on two heads: main holds the PLM system and master data naming
// two leading systems (C4V-MD-002, inherited); the scenario renames `plm` to `teamcenter` (its
// commit carries the renamed-key trailer); main moves since and gives `plm` a level outside 0-4
// (C4V-VAL-001).
const SYSTEMS_WITH_PLM = (plm: string, body = "") =>
  `${SYSTEMS}\nsystem ${plm} "PLM" {\n  category plm\n${body}}\n`;
const PLM_FILES = (plm: string): Record<string, string> => ({
  [SYSTEMS_FILE]: SYSTEMS_WITH_PLM(plm),
  "catalog/masterdata.c4v": `masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading ${plm}\n  }\n}\n`,
});
const RENAMED = "scenario/teamcenter";
const seededRenamed = useSeededRepository(
  [
    { ref: "main", parent: null, files: { ...BASE, ...PLM_FILES("plm") } },
    {
      ref: RENAMED,
      parent: 0,
      files: PLM_FILES("teamcenter"),
      message: withTrailers("PLM heißt Teamcenter", {
        origin: "editor",
        renamedKeys: { "element:plm": "element:teamcenter" },
      }),
    },
    { ref: "main", parent: 0, files: { [SYSTEMS_FILE]: SYSTEMS_WITH_PLM("plm", "  level 9\n") } },
  ],
  { answerRepeats: true },
);

interface Fixture {
  readonly server: TestServer;
  readonly deps: RefreshDependencies;
  resolve(ref: string): Promise<string>;
}

async function setup(seed: () => SeededRepository): Promise<Fixture> {
  const { repoPath, workspace } = await seed().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const deps: RefreshDependencies = {
    workspace,
    models: server.app.models,
    limits: { maxFiles: 500, maxBytes: 1_000 },
  };
  const resolve = async (ref: string) => {
    const commit = await workspace.resolve(`refs/heads/${ref}`);
    if (commit === null) throw new Error(`No ${ref}`);
    return commit;
  };
  return { server, deps, resolve };
}

/** An `AppCommits` provider that counts its calls. */
function provider(commits: AppCommits = new Map()) {
  return vi.fn(async () => commits);
}

/** The input for refreshing scenario `ref` from main. */
function fromMain(
  head: string,
  targetHead: string,
  ref: string,
  more: Partial<PlanRefreshMergeInput> = {},
): PlanRefreshMergeInput {
  return {
    head,
    targetHead,
    names: { branch: ref, target: "main" },
    appCommits: provider(),
    ...more,
  };
}

async function refusal(promise: Promise<unknown>): Promise<ApiProblem> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ApiProblem);
  return error as ApiProblem;
}

const errorCodes = (findings: readonly Diagnostic[]) =>
  findings
    .filter((finding) => finding.severity === "error")
    .map((finding) => finding.code)
    .sort();

describe("the refresh core on two heads", () => {
  test("a clean merge: the caller's check on the merge base, the plan, the preview and the file sides", async () => {
    const { deps, resolve } = await setup(seeded);
    const [base, head, targetHead] = await Promise.all([
      deps.workspace.mergeBase(await resolve("main"), await resolve(CLEAN)),
      resolve(CLEAN),
      resolve("main"),
    ]);
    const appCommits = provider();
    const beforeMerge = vi.fn(async () => {});
    const planned = await planRefreshMerge(
      deps,
      fromMain(head, targetHead, CLEAN, { appCommits, beforeMerge }),
    );
    expect(beforeMerge).toHaveBeenCalledWith(base);
    expect(planned).toMatchObject({ head, targetHead, mergeBase: base, resolutions: undefined });
    expect(planned.merge.status).toBe("clean");
    expect(planned.gate.passes).toBe(true);
    // The head alone passes the gate: the target side and the app's commits are never read.
    expect(appCommits).not.toHaveBeenCalled();
    expect(planned.result.files.get(VERTRIEB_FILE)).toBe(department("vertrieb", "Vertrieb 2027"));
    expect(planned.result.files.get(EINKAUF_FILE)).toBe(
      department("einkauf", "Einkauf und Logistik"),
    );
    expect(refreshPreviewOf(planned)).toMatchObject({
      head,
      targetHead,
      introducedErrors: [],
      canRefresh: true,
    });

    expect(await refreshConflicts(deps.workspace, { head, targetHead })).toEqual({
      head,
      targetHead,
      mergeBase: base,
      conflicts: [],
      proposalOnly: [VERTRIEB_FILE],
      bothChanged: [],
      targetOnly: [EINKAUF_FILE],
    });
  });

  test("a refusal of the caller's check comes first; up to date and unrelated histories are refused", async () => {
    const { deps, resolve } = await setup(seeded);
    const [head, main, orphan] = await Promise.all([
      resolve(CLEAN),
      resolve("main"),
      resolve(ORPHAN),
    ]);
    const denied = new ApiProblem("forbidden", "Not in scope", { reason: "scope" });
    const beforeMerge = vi.fn(async () => {
      throw denied;
    });
    expect(
      await refusal(planRefreshMerge(deps, fromMain(orphan, main, ORPHAN, { beforeMerge }))),
    ).toBe(denied);
    expect(beforeMerge).toHaveBeenCalledWith(null);

    const unrelated = await refusal(planRefreshMerge(deps, fromMain(orphan, main, ORPHAN)));
    expect([unrelated.code, unrelated.message, unrelated.details]).toEqual([
      "merge_conflict",
      `${ORPHAN} and main share no history`,
      { conflicts: [], reason: "unrelated-histories" },
    ]);
    // The branch already holds the head brought in: here main refreshed from its fork point.
    const base = await deps.workspace.mergeBase(main, head);
    if (base === null) throw new Error("No merge base");
    const upToDate = await refusal(planRefreshMerge(deps, fromMain(main, base, "main")));
    expect([upToDate.code, upToDate.message, upToDate.details]).toEqual([
      "invalid_changes",
      "main already holds main",
      { reason: "up-to-date" },
    ]);

    expect(await refreshConflicts(deps.workspace, { head: orphan, targetHead: main })).toEqual({
      head: orphan,
      targetHead: main,
      mergeBase: null,
      conflicts: [],
      proposalOnly: [],
      bothChanged: [],
      targetOnly: [],
    });
  });

  test("conflicts: refused without resolutions, shown with both sides, resolved by a side or a text", async () => {
    const { deps, resolve } = await setup(seeded);
    const [head, targetHead] = await Promise.all([resolve(CONFLICTED), resolve("main")]);

    const refused = await refusal(planRefreshMerge(deps, fromMain(head, targetHead, CONFLICTED)));
    expect([refused.code, refused.message, refused.details]).toEqual([
      "merge_conflict",
      `${CONFLICTED} conflicts with main; an Expert resolves it`,
      { conflicts: [{ path: EINKAUF_FILE, kind: "content" }] },
    ]);

    const shown = await refreshConflicts(deps.workspace, { head, targetHead });
    expect(shown).toMatchObject({ proposalOnly: [], bothChanged: [], targetOnly: [] });
    expect(shown.conflicts).toHaveLength(1);
    expect(shown.conflicts[0]).toMatchObject({
      path: EINKAUF_FILE,
      base: department("einkauf", "Einkauf"),
      proposal: department("einkauf", "Beschaffung"),
      target: department("einkauf", "Einkauf und Logistik"),
      files: { base: "text", proposal: "text", target: "text" },
    });
    // git's markers, the branch's side first.
    expect(shown.conflicts[0]?.marked).toMatch(/^<{7} .*\n.*Beschaffung.*\n={7}\n.*Logistik/m);

    const marked = shown.conflicts[0]?.marked ?? "";
    const withMarkers = await refusal(
      planRefreshMerge(
        deps,
        fromMain(head, targetHead, CONFLICTED, {
          resolutions: [{ path: EINKAUF_FILE, content: marked }],
        }),
      ),
    );
    expect([withMarkers.code, withMarkers.details]).toEqual([
      "invalid_resolution",
      { reason: "conflict-markers", path: EINKAUF_FILE },
    ]);
    const tooLarge = await refusal(
      planRefreshMerge(
        deps,
        fromMain(head, targetHead, CONFLICTED, {
          resolutions: [{ path: EINKAUF_FILE, content: department("einkauf", "x".repeat(1_000)) }],
        }),
      ),
    );
    expect([tooLarge.code, tooLarge.details]).toEqual([
      "payload_too_large",
      { limit: "maxBytes", maxFiles: 500, maxBytes: 1_000 },
    ]);

    const taken = await planRefreshMerge(
      deps,
      fromMain(head, targetHead, CONFLICTED, {
        resolutions: [{ path: EINKAUF_FILE, take: "target" }],
      }),
    );
    expect(taken.resolutions).toEqual(new Map([[EINKAUF_FILE, { take: "theirs" }]]));
    expect(taken.result.files.get(EINKAUF_FILE)).toBe(
      department("einkauf", "Einkauf und Logistik"),
    );
    expect(taken.gate.passes).toBe(true);

    const edited = department("einkauf", "Beschaffung und Logistik");
    const written = await planRefreshMerge(
      deps,
      fromMain(head, targetHead, CONFLICTED, {
        resolutions: [{ path: EINKAUF_FILE, content: edited }],
      }),
    );
    expect(written.result.files.get(EINKAUF_FILE)).toBe(edited);
    expect(refreshPreviewOf(written).canRefresh).toBe(true);
  });

  test("edits of non-conflicted files count towards maxFiles and maxBytes; nothing is written", async () => {
    const { deps, resolve } = await setup(seeded);
    const [head, targetHead] = await Promise.all([resolve(CLEAN), resolve("main")]);
    const limits = { maxFiles: 1, maxBytes: 1_000 };
    const small = { ...deps, limits };
    const authorizeEdits = vi.fn();

    // Two edited files against a limit of one file.
    const tooMany = await refusal(
      planRefreshMerge(
        small,
        fromMain(head, targetHead, CLEAN, {
          authorizeEdits,
          resolutions: [
            { path: VERTRIEB_FILE, content: department("vertrieb", "Vertrieb 2028") },
            { path: EINKAUF_FILE, content: department("einkauf", "Einkauf 2028") },
          ],
        }),
      ),
    );
    expect([tooMany.code, tooMany.details]).toEqual([
      "payload_too_large",
      { limit: "maxFiles", ...limits },
    ]);

    // One edited file whose text alone is past maxBytes.
    const tooLarge = await refusal(
      planRefreshMerge(
        small,
        fromMain(head, targetHead, CLEAN, {
          authorizeEdits,
          resolutions: [
            { path: VERTRIEB_FILE, content: department("vertrieb", "x".repeat(1_000)) },
          ],
        }),
      ),
    );
    expect([tooLarge.code, tooLarge.details]).toEqual([
      "payload_too_large",
      { limit: "maxBytes", ...limits },
    ]);
    // Both are refused before the rights on the edited paths are asked for.
    expect(authorizeEdits).not.toHaveBeenCalled();

    // Within the limits the edit lands in the result; the plan itself writes nothing.
    const edited = department("vertrieb", "Vertrieb 2028");
    const planned = await planRefreshMerge(
      small,
      fromMain(head, targetHead, CLEAN, {
        authorizeEdits,
        resolutions: [{ path: VERTRIEB_FILE, content: edited }],
      }),
    );
    expect(authorizeEdits).toHaveBeenCalledWith([VERTRIEB_FILE]);
    expect(planned.edits).toEqual(new Map([[VERTRIEB_FILE, edited]]));
    expect(planned.result.files.get(VERTRIEB_FILE)).toBe(edited);
    expect(await Promise.all([resolve(CLEAN), resolve("main")])).toEqual([head, targetHead]);
  });

  test("the gate: an error the target has counts as the target's through the provider's renamed keys", async () => {
    const { deps, resolve } = await setup(seededRenamed);
    const [head, targetHead] = await Promise.all([resolve(RENAMED), resolve("main")]);

    // The scenario's commit, written by the app from files: its renamed-key trailer counts.
    const appCommits = provider(new Map([[head, false]]));
    const mapped = await planRefreshMerge(
      deps,
      fromMain(head, targetHead, RENAMED, { appCommits }),
    );
    // main's VAL-001 comes in, now on `teamcenter`: new against the head, main's through the rename.
    expect(appCommits).toHaveBeenCalledOnce();
    expect(errorCodes(mapped.gate.delta.introduced)).toEqual(["C4V-VAL-001"]);
    expect(mapped.gate.introducedErrors).toEqual([]);
    expect(refreshPreviewOf(mapped)).toMatchObject({ introducedErrors: [], canRefresh: true });

    // Without the app's commits (a pushed rename) nothing maps: VAL-001 is new against both heads.
    const unmapped = await planRefreshMerge(deps, fromMain(head, targetHead, RENAMED));
    expect(errorCodes(unmapped.gate.introducedErrors)).toEqual(["C4V-VAL-001"]);
    const preview = refreshPreviewOf(unmapped);
    expect(preview.canRefresh).toBe(false);
    expect(errorCodes(preview.introducedErrors)).toEqual(["C4V-VAL-001"]);
    expect(preview.names).toMatchObject({ "element:teamcenter": "PLM" });
  });
});
