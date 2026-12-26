// The process editor's replay of its changes on a moved ref (`carry`): a new tool whose
// id the next commit took is declared again under the planner's suggestion, and every later link
// to it follows it there: over two rebases (messe_app, messe_app_2, then the planner's
// messe_app_2_2), with what applied recorded with its final ids, and with two new tools in one
// replay, the second's id taken by the first. A link to a new tool that did not apply again is
// refused on its step instead of linking it to another user's element, and stays the step's refusal
// while a later batch applies; every refused batch of a replay keeps its own step's refusal.
// The hook runs against the in-process working copy (jsdom has no Worker), with the
// commits' files seeded in the query cache; the tests wait until it has answered everything
// (`workingCopySettled`), not `waitFor`'s one second: a replay plans several batches.
// `replayedLink` and `replayedToolBatch` are tested on their own.
import { applyOperations } from "@c4visual/engine";
import type { FileSet, LinkStep } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { UNLINKED } from "../src/features/process-edit/link-options";
import { useLinkWorkingCopy } from "../src/features/process-edit/link-working-copy";
import {
  newToolBatch,
  replayedLink,
  replayedToolBatch,
  toolReplay,
} from "../src/features/process-edit/new-tool";
import { commitWorkspaceQuery } from "../src/features/views/compiled";
import { createI18n } from "../src/i18n";
import { EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { workingCopySettled } from "./working-copy-probe";

const planner = vi.hoisted(() => ({ refuseNewTools: false }));

// `refuseNewTools`: the planner refuses every batch that declares a local system, as it would for
// a department file it cannot edit, so the replay drops the new tool.
vi.mock("@c4visual/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/engine")>();
  return {
    ...actual,
    applyOperations: async (...args: Parameters<typeof actual.applyOperations>) => {
      const index = args[1].findIndex((operation) => operation.op === "addLocalSystem");
      if (planner.refuseNewTools && index >= 0) {
        return {
          ok: false,
          index,
          failure: { reason: "file_has_errors", params: { file: VERTRIEB } },
        } as const;
      }
      return actual.applyOperations(...args);
    },
  };
});

// Every request to the working copy and its answer counted, so a test waits until it is done.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";
const PROCESS = "process:o2c";
const DEPARTMENT = "org:vertrieb";
const MESSE_APP = "element:vertrieb.messe_app";
const SECOND = `2${"0".repeat(39)}`;
const THIRD = `3${"0".repeat(39)}`;

/** The example with other users' local systems `ids` declared in vertrieb meanwhile. */
function taken(...ids: string[]): FileSet {
  const declarations = ids.map((id) => `  local system ${id} "${id} (alt)" {}\n\n`).join("");
  return new Map(EXAMPLE_FILES).set(
    VERTRIEB,
    ORIGINAL.replace("  // A process with BPMN", `${declarations}  // A process with BPMN`),
  );
}

// The first `applyOperations` loads and runs the engine cold, several times slower than the next
// ones: once here, while the file loads, so no test spends its timeout on it.
await applyOperations(EXAMPLE_FILES, [
  { op: "linkStep", process: PROCESS, step: "Task_Auftrag", manual: true },
]);

async function noDrawing(): Promise<undefined> {
  return undefined;
}

/** The hook on `commit`, its files (and those of `more`) seeded as the page loads them. */
function renderLinks(more: ReadonlyMap<string, FileSet>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [commit, files] of [[EXAMPLE_COMMIT, EXAMPLE_FILES] as const, ...more]) {
    queryClient.setQueryData(commitWorkspaceQuery(commit).queryKey, { files });
  }
  const i18n = createI18n("de");
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    </QueryClientProvider>
  );
  return renderHook(
    ({ commit }: { readonly commit: string }) =>
      useLinkWorkingCopy({
        commit,
        process: PROCESS,
        bpmnFile: BPMN_FILE,
        base: undefined,
        enabled: true,
        audience: "keyuser",
      }),
    { wrapper, initialProps: { commit: EXAMPLE_COMMIT } },
  );
}

type Links = ReturnType<typeof renderLinks>["result"];

/**
 * Until the working copy has answered everything and `operations` holds `count` (the replay is
 * through): bounded by the test's timeout only.
 */
async function settled(result: Links, count: number) {
  for (;;) {
    await workingCopySettled();
    if (!result.current.applying && result.current.operations.length === count) return;
  }
}

/** "Neues Werkzeug…" Messe-App on Task_Auftrag, then Task_Auftragsbestaetigung linked to it. */
async function linkTwice(result: Links) {
  const tool = newToolBatch(
    { op: "linkStep", process: PROCESS, step: "Task_Auftrag" },
    DEPARTMENT,
    "Messe-App",
    "messe_app",
    "spreadsheet",
  );
  act(() => result.current.applyNewTool(tool, { ...UNLINKED, system: MESSE_APP }, noDrawing));
  act(() =>
    result.current.apply(
      { op: "linkStep", process: PROCESS, step: "Task_Auftragsbestaetigung", system: MESSE_APP },
      undefined,
      noDrawing,
    ),
  );
  await settled(result, 3);
}

/**
 * The ref moved: the changes carry over onto `commit`'s files and apply again there, until
 * `operations` holds the `count` that applied.
 */
async function rebase(
  result: Links,
  rerender: (props: { readonly commit: string }) => void,
  commit: string,
  count: number,
) {
  act(() => result.current.carry(noDrawing));
  rerender({ commit });
  await settled(result, count);
}

/** The systems the carried links name, by step. */
function linkedSystems(result: Links): Record<string, unknown> {
  return Object.fromEntries(
    result.current.operations
      .filter((operation): operation is LinkStep => operation.op === "linkStep")
      .map((operation) => [operation.step, operation.system]),
  );
}

describe("a change's callback", () => {
  test("one that throws leaves the change applied and the next one counted", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, unmount } = renderLinks(new Map());
    const failure = new Error("not drawn");
    const link = (step: string, onApplied?: () => void) =>
      act(() =>
        result.current.apply(
          { op: "linkStep", process: PROCESS, step, calls: "process:p2p" },
          { ...UNLINKED, calls: "process:p2p" },
          noDrawing,
          onApplied,
        ),
      );
    link("Task_Auftrag", () => {
      throw failure;
    });
    await settled(result, 1);
    expect(logged.mock.calls).toEqual([[failure]]);
    logged.mockRestore();
    expect(result.current.refusals.size).toBe(0);
    expect(result.current.pending).toEqual({});

    link("Task_Versand");
    expect(result.current.applying).toBe(true);
    await settled(result, 2);
    expect(result.current.pending).toEqual({});
    unmount();
  });
});

describe("the replay of a moved ref", () => {
  test("later links follow a new tool's new id, across two rebases, recorded with the final ids", async () => {
    const { result, rerender, unmount } = renderLinks(
      new Map([
        [SECOND, taken("messe_app")],
        [THIRD, taken("messe_app", "messe_app_2")],
      ]),
    );
    await linkTwice(result);

    await rebase(result, rerender, SECOND, 3);
    expect(result.current.refusals.size).toBe(0);
    // Recorded as applied: a second rebase starts from messe_app_2.
    expect(linkedSystems(result)).toEqual({
      Task_Auftrag: "element:vertrieb.messe_app_2",
      Task_Auftragsbestaetigung: "element:vertrieb.messe_app_2",
    });

    await rebase(result, rerender, THIRD, 3);
    expect(result.current.refusals.size).toBe(0);
    expect(linkedSystems(result)).toEqual({
      Task_Auftrag: "element:vertrieb.messe_app_2_2",
      Task_Auftragsbestaetigung: "element:vertrieb.messe_app_2_2",
    });
    const content = result.current.changes.find(({ path }) => path === VERTRIEB)?.content ?? "";
    // The other users' tools stay theirs, and nothing links to them.
    expect(content).toContain('  local system messe_app "messe_app (alt)" {}\n');
    expect(content).toContain('  local system messe_app_2 "messe_app_2 (alt)" {}\n');
    expect(content).toContain('  local system messe_app_2_2 "Messe-App" {');
    expect(content).toContain("    step Task_Auftrag {\n      system messe_app_2_2\n");
    expect(content).toContain("    step Task_Auftragsbestaetigung {\n      system messe_app_2_2\n");
    expect(content).not.toMatch(/system messe_app(_2)?\n/);
    unmount();
  });

  test("two new tools in one replay: each later link follows its own tool", async () => {
    const { result, rerender, unmount } = renderLinks(new Map([[SECOND, taken("messe_app")]]));
    await linkTwice(result);
    // A second new tool, messe_app_2 since the first has messe_app, and a later link to it.
    const second = newToolBatch(
      { op: "linkStep", process: PROCESS, step: "Task_Kommissionieren" },
      DEPARTMENT,
      "Messe-App Lager",
      "messe_app_2",
      "software",
    );
    const secondKey = "element:vertrieb.messe_app_2";
    act(() => result.current.applyNewTool(second, { ...UNLINKED, system: secondKey }, noDrawing));
    act(() =>
      result.current.apply(
        { op: "linkStep", process: PROCESS, step: "Task_Versand", system: secondKey },
        undefined,
        noDrawing,
      ),
    );
    await settled(result, 6);

    // messe_app is taken: the first tool gets messe_app_2, so the second's is taken too.
    await rebase(result, rerender, SECOND, 6);
    expect(result.current.refusals.size).toBe(0);
    expect(linkedSystems(result)).toEqual({
      Task_Auftrag: "element:vertrieb.messe_app_2",
      Task_Auftragsbestaetigung: "element:vertrieb.messe_app_2",
      Task_Kommissionieren: "element:vertrieb.messe_app_2_2",
      Task_Versand: "element:vertrieb.messe_app_2_2",
    });
    unmount();
  });

  test("a link to a new tool that did not apply again is refused on its step, also when a later change applies", async () => {
    const { result, rerender, unmount } = renderLinks(new Map([[SECOND, taken("messe_app")]]));
    await linkTwice(result);
    // A later change on another step, which applies again.
    const manual: LinkStep = {
      op: "linkStep",
      process: PROCESS,
      step: "Task_Kommissionieren",
      manual: true,
    };
    act(() => result.current.apply(manual, undefined, noDrawing));
    await settled(result, 4);

    planner.refuseNewTools = true;
    try {
      await rebase(result, rerender, SECOND, 1);
      // The other user's messe_app is not linked to Task_Auftragsbestaetigung, and the change
      // after it does not hide that.
      expect(result.current.refusals.get("Task_Auftragsbestaetigung")).toEqual({
        kind: "refused",
        step: "Task_Auftragsbestaetigung",
        failure: { reason: "not_found", params: { element: MESSE_APP } },
      });
      expect(result.current.operations).toEqual([manual]);
      const content = result.current.changes.find(({ path }) => path === VERTRIEB)?.content ?? "";
      expect(content).toContain("    step Task_Kommissionieren {");
      expect(content).not.toMatch(/system messe_app\n/);
    } finally {
      planner.refuseNewTools = false;
    }
    unmount();
  });

  test("a link to a process the new head no longer has is refused on its step", async () => {
    const LOGISTIK = "departments/logistik/logistik.c4v";
    const gone = new Map(EXAMPLE_FILES).set(
      LOGISTIK,
      (EXAMPLE_FILES.get(LOGISTIK) ?? "").replace("process ware_annehmen", "process ware_neu"),
    );
    const { result, rerender, unmount } = renderLinks(new Map([[SECOND, gone]]));
    const link: LinkStep = {
      op: "linkStep",
      process: PROCESS,
      step: "Task_Auftrag",
      calls: "process:ware_annehmen",
    };
    act(() => result.current.apply(link, undefined, noDrawing));
    await settled(result, 1);
    await rebase(result, rerender, SECOND, 0);
    expect(result.current.refusals.get("Task_Auftrag")).toMatchObject({
      kind: "refused",
      step: "Task_Auftrag",
      failure: { reason: "not_found" },
    });
    unmount();
  });

  test("every refused batch of a replay keeps its own step's refusal, until a change of that step applies", async () => {
    const { result, rerender, unmount } = renderLinks(new Map([[SECOND, taken("messe_app")]]));
    await linkTwice(result);

    planner.refuseNewTools = true;
    try {
      await rebase(result, rerender, SECOND, 0);
    } finally {
      planner.refuseNewTools = false;
    }
    // The new tool is refused on Task_Auftrag, and its dropped link on Task_Auftragsbestaetigung:
    // the second refusal does not overwrite the first, so each step shows its note.
    expect(result.current.refusals).toEqual(
      new Map([
        [
          "Task_Auftrag",
          {
            kind: "refused",
            step: "Task_Auftrag",
            failure: { reason: "file_has_errors", params: { file: VERTRIEB } },
          },
        ],
        [
          "Task_Auftragsbestaetigung",
          {
            kind: "refused",
            step: "Task_Auftragsbestaetigung",
            failure: { reason: "not_found", params: { element: MESSE_APP } },
          },
        ],
      ]),
    );
    expect(result.current.operations).toEqual([]);

    // A change of Task_Auftragsbestaetigung applies: only that step's refusal goes.
    const manual: LinkStep = {
      op: "linkStep",
      process: PROCESS,
      step: "Task_Auftragsbestaetigung",
      manual: true,
    };
    act(() => result.current.apply(manual, undefined, noDrawing));
    await settled(result, 1);
    expect([...result.current.refusals.keys()]).toEqual(["Task_Auftrag"]);
    unmount();
  });
});

describe("changes dropped before the next commit is loaded", () => {
  test("carry, then reset: nothing applies on the next commit", async () => {
    const { result, rerender, unmount } = renderLinks(new Map([[SECOND, taken("messe_app")]]));
    await linkTwice(result);
    act(() => {
      result.current.carry(noDrawing);
      result.current.reset();
    });
    rerender({ commit: SECOND });
    await settled(result, 0);
    expect(result.current.applying).toBe(false);
    expect(result.current.changes).toEqual([]);
    expect(result.current.refusals.size).toBe(0);
    unmount();
  });
});

describe("replayedLink", () => {
  const link: LinkStep = { op: "linkStep", process: PROCESS, step: "Task_B", system: MESSE_APP };

  test("names a new tool by the key the replay gave it, looked up once", () => {
    const replay = toolReplay();
    expect(replayedLink(link, replay)).toBe(link);
    // messe_app went to messe_app_3 (two ids taken), and the recorded messe_app_2 to messe_app_4.
    replay.renamed.set(MESSE_APP, "element:vertrieb.messe_app_3");
    replay.renamed.set("element:vertrieb.messe_app_2", "element:vertrieb.messe_app_4");
    expect(replayedLink(link, replay)).toEqual({ ...link, system: "element:vertrieb.messe_app_3" });
    expect(replayedLink({ ...link, system: "element:vertrieb.messe_app_2" }, replay)).toEqual({
      ...link,
      system: "element:vertrieb.messe_app_4",
    });
    // Other systems, no system, and an unlink stay as they are.
    const crm = { ...link, system: "element:crm" } as const;
    expect(replayedLink(crm, replay)).toBe(crm);
    const reads: LinkStep = { op: "linkStep", process: PROCESS, step: "Task_B", reads: [] };
    expect(replayedLink(reads, replay)).toBe(reads);
    const unlink = { ...link, system: null };
    expect(replayedLink(unlink, replay)).toBe(unlink);
  });

  test("refuses a link to a new tool the replay dropped", () => {
    const replay = toolReplay();
    replay.dropped.add(MESSE_APP);
    expect(replayedLink(link, replay)).toEqual({
      reason: "not_found",
      params: { element: MESSE_APP },
    });
  });

  test("a new tool's batch: its link as replayedLink has it, the tool unchanged", () => {
    const batch = newToolBatch(
      { op: "linkStep", process: PROCESS, step: "Task_A" },
      DEPARTMENT,
      "Messe-App",
      "messe_app_2",
      "software",
    );
    const replay = toolReplay();
    expect(replayedToolBatch(batch, replay)).toEqual(batch);
    // An earlier tool went from messe_app to messe_app_2; this one's own link is not about it.
    replay.renamed.set(MESSE_APP, "element:vertrieb.messe_app_2");
    expect(replayedToolBatch(batch, replay)).toEqual(batch);
  });
});
