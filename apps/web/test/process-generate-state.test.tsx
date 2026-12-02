import type { OrgKey } from "@c4visual/model";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { generateDiagram } from "../src/features/process-edit/generate-diagram";
import type { GenerateDiagramResult } from "../src/features/process-edit/generate-diagram-plan";
import { useGenerateDiagram } from "../src/features/process-edit/use-generate-diagram";

vi.mock("../src/features/process-edit/generate-diagram", () => ({
  generateDiagram: vi.fn(),
  generationRefusal: () => "unsupported",
}));
beforeEach(() => {
  vi.mocked(generateDiagram).mockReset();
});
const PREVIEW = {
  ok: true,
  diagram: { generated: true, path: "departments/sales/processes/order.bpmn", xml: "fixture" },
} as const;
function options(department: OrgKey = "org:sales", commit = "first", enabled = true) {
  return {
    identity: JSON.stringify(["main", "process:order", department]),
    department,
    commit,
    enabled,
    files: new Map<string, string>(),
    process: "process:order" as const,
  };
}
function deferred() {
  let finish: ((result: GenerateDiagramResult) => void) | undefined;
  vi.mocked(generateDiagram).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  return (result: GenerateDiagramResult = PREVIEW) => {
    if (!finish) throw new Error("not started");
    finish(result);
  };
}

test("permission withdrawal aborts a running task and ignores a late successful answer", async () => {
  const finish = deferred();
  const { result, rerender } = renderHook((props) => useGenerateDiagram(props), {
    initialProps: options(),
  });
  act(() => {
    void result.current.generate();
    void result.current.generate();
  });
  expect(generateDiagram).toHaveBeenCalledTimes(1);
  const signal = vi.mocked(generateDiagram).mock.calls[0]?.[1];
  if (signal === undefined) throw new Error("generation did not start");
  rerender(options("org:sales", "first", false));
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(result.current.generated).toBeUndefined();
  expect(result.current.pending).toBe(false);
});

test("changed head during planning aborts and drops the old-head result", async () => {
  const finish = deferred();
  const { result, rerender } = renderHook((props) => useGenerateDiagram(props), {
    initialProps: options(),
  });
  act(() => {
    void result.current.generate();
  });
  rerender(options("org:sales", "second"));
  await act(async () => finish());
  expect(result.current.generated).toBeUndefined();
});

test("a finished preview keeps the original CAS commit when the same process head advances", async () => {
  vi.mocked(generateDiagram).mockResolvedValue(PREVIEW);
  const { result, rerender } = renderHook((props) => useGenerateDiagram(props), {
    initialProps: options(),
  });
  await act(async () => result.current.generate());
  rerender(options("org:sales", "second"));
  expect(result.current.generated).toEqual({ commit: "first", diagram: PREVIEW.diagram });
});

test("a true department identity change drops a finished preview even when Expert remains writable", async () => {
  vi.mocked(generateDiagram).mockResolvedValue(PREVIEW);
  const { result, rerender } = renderHook((props) => useGenerateDiagram(props), {
    initialProps: options(),
  });
  await act(async () => result.current.generate());
  expect(result.current.generated).toBeDefined();
  rerender(options("org:other", "second"));
  await waitFor(() => expect(result.current.generated).toBeUndefined());
});

test("unmount aborts planning without publishing a late answer", async () => {
  const finish = deferred();
  const { result, unmount } = renderHook(() => useGenerateDiagram(options()));
  act(() => {
    void result.current.generate();
  });
  const signal = vi.mocked(generateDiagram).mock.calls[0]?.[1];
  if (signal === undefined) throw new Error("generation did not start");
  unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
});
