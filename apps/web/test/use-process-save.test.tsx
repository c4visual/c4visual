// The process editor's save hook where the page tests cannot reach: an answer that comes after the
// page rendered anew. It goes to the function of the click, so the new diagram and the session are
// those the save was sent with, while the page it is compared with is the one at the answer; only an
// answer that waited for a link change is read again by the newest one. The rest of the hook is
// process-edit-save and -save-pending.
import { compile } from "@c4visual/engine";
import type { ProcessKey } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { beforeAll, expect, test, vi } from "vitest";
import type { LinkWorkingCopy } from "../src/features/process-edit/link-working-copy";
import {
  NOTHING_LOADED,
  type PageDiagram,
  type PageDiagramChange,
} from "../src/features/process-edit/loaded-diagram";
import {
  type ProcessSaveInput,
  useProcessSave,
} from "../src/features/process-edit/use-process-save";
import type { Compiled } from "../src/features/views/compiled";
import { createI18n } from "../src/i18n";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { json } from "./helpers";

const PROCESS: ProcessKey = "process:o2c";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const XML = EXAMPLE_FILES.get(BPMN_FILE) ?? "";
const OWN = "a".repeat(40);
const CREATED = { path: BPMN_FILE, xml: XML };

let base: Compiled;
beforeAll(async () => {
  base = { ...(await compile(EXAMPLE_FILES)), commit: EXAMPLE_COMMIT } as unknown as Compiled;
});

function links(applying: boolean): LinkWorkingCopy {
  return {
    loaded: EXAMPLE_FILES,
    files: EXAMPLE_FILES,
    operations: [],
    applying,
    carry: vi.fn(),
  } as unknown as LinkWorkingCopy;
}

/** The hook on a page whose drawing the user changes after the submit, and what it did. */
function renderSave() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => json(200, {}));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const i18n = createI18n("de");
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <AudienceProvider>{children}</AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
  let page: PageDiagram = { ...NOTHING_LOADED, diagram: { commit: EXAMPLE_COMMIT, xml: XML } };
  const version = { current: 0 };
  const check = vi.fn(async () => true);
  const leave = vi.fn();
  const update = (change: PageDiagramChange) => {
    page = change(page);
  };
  const input = (overrides: Partial<ProcessSaveInput>): ProcessSaveInput => ({
    currentRef: "main",
    process: PROCESS,
    bpmnFile: BPMN_FILE,
    created: undefined,
    page,
    update,
    links: links(false),
    loadedCompiled: base,
    head: EXAMPLE_COMMIT,
    drawingDirty: true,
    readDrawing: async () => `${XML}<!-- ${version.current} -->`,
    drawingVersion: version,
    session: { lost: false, check, release: vi.fn() },
    leave,
    ...overrides,
  });
  const hook = renderHook((props: Partial<ProcessSaveInput>) => useProcessSave(input(props)), {
    wrapper,
    initialProps: { created: CREATED } as Partial<ProcessSaveInput>,
  });
  return {
    ...hook,
    check,
    leave,
    page: () => page,
    lost: { lost: true, check, release: vi.fn() },
    draw: () => {
      version.current += 1;
    },
    prepared: async () => {
      const prepared = await act(() => hook.result.current.prepare());
      if (prepared.kind !== "ready") throw new Error("not prepared");
      return prepared;
    },
  };
}

test("an answer after another render goes to the function of the click", async () => {
  const save = renderSave();
  const sent = await save.prepared();
  const clicked = save.result.current.onSaved;
  // Meanwhile the user drew on, the page has no new diagram any more and the session is gone.
  save.draw();
  save.rerender({ created: undefined, session: save.lost });
  await act(async () => clicked({ ref: "main", commit: OWN }, sent));
  expect(save.check).not.toHaveBeenCalled();
  expect(save.leave).not.toHaveBeenCalled();
  expect(save.page().diagram?.commit).toBe(OWN);
  expect(save.page().committedPath).toBe(BPMN_FILE);
  save.unmount();
  vi.restoreAllMocks();
});

test("an answer that waited for a link change is read again by the newest render", async () => {
  const save = renderSave();
  const sent = await save.prepared();
  const clicked = save.result.current.onSaved;
  save.draw();
  save.rerender({ created: CREATED, links: links(true) });
  await act(async () => clicked({ ref: "main", commit: OWN }, sent));
  // The page waits for the change; its own commit is known already.
  expect(save.page().diagram?.commit).toBe(EXAMPLE_COMMIT);
  expect(save.page().ownCommit).toEqual({ from: EXAMPLE_COMMIT, to: OWN });
  const applied = links(false);
  await act(async () => save.rerender({ links: applied, session: save.lost }));
  expect(applied.carry).toHaveBeenCalledTimes(1);
  expect(save.check).toHaveBeenCalledTimes(1);
  expect(save.page().diagram?.commit).toBe(OWN);
  save.unmount();
  vi.restoreAllMocks();
});
