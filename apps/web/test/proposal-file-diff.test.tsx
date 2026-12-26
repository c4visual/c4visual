import type { ProposalReview } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import type { ConflictCompareEditorProps } from "../src/features/proposals/conflict-compare-editor";
import { fileComparison } from "../src/features/proposals/proposal-file-diff";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { BASE, HEAD } from "./proposal-fixtures";
import {
  MERGE_BASE,
  MERGE_COMMIT,
  mergedDetail,
  mergedReview,
  proposalDetail,
  proposalReview,
  proposalReviewRoutes,
  TARGET_HEAD,
} from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const surface = vi.hoisted(() => ({
  props: undefined as ConflictCompareEditorProps | undefined,
  unavailable: false,
}));
vi.mock("../src/features/proposals/conflict-compare-editor", () => ({
  ConflictCompareEditor: function Stub(props: ConflictCompareEditorProps) {
    surface.props = props;
    const initial = useRef(props);
    useEffect(() => {
      if (surface.unavailable) initial.current.onUnavailable();
      else initial.current.onReady();
    }, []);
    return <div data-testid="read-only-diff">{props.value}</div>;
  },
}));
let requests: ApiRequest[] = [];
beforeEach(() => {
  requests = [];
  surface.props = undefined;
  surface.unavailable = false;
});

const PATH = "catalog/systems.c4v";
const OLD = '// Existing documentation\nsystem erp "ERP" {}\n';
const NEW = '// Reviewed comment <script>literal</script>\nsystem erp "ERP" {}\n';
async function app(
  options: {
    change?: "added" | "modified" | "deleted";
    fail?: boolean;
    /** The commits at which the file cannot be read (`file_not_found`). */
    unreadable?: readonly string[];
    locale?: "de" | "en";
    path?: string;
    review?: Partial<ProposalReview>;
  } = {},
) {
  const path = options.path ?? PATH;
  const review = proposalReview({
    mergeBase: MERGE_BASE,
    from: TARGET_HEAD,
    files: [{ path, change: options.change ?? "modified" }],
    ...options.review,
  });
  const proposals = proposalReviewRoutes({ detail: proposalDetail(), review });
  const refs = reviewRoutes();
  const opened = await renderApp({
    url: "/r/main/review/proposals/10",
    locale: options.locale ?? "de",
    session: session({ role: "expert" }),
    preferences: { audience: "expert" },
    routes: (request) => {
      requests.push(request);
      const match = /^\/api\/v1\/refs\/([^/]+)\/files\/([^/]+)$/.exec(request.url);
      if (request.method === "GET" && match) {
        const commit = decodeURIComponent(match[1] ?? "");
        const file = decodeURIComponent(match[2] ?? "");
        if (file === path && options.unreadable?.includes(commit))
          return apiErrorResponse(404, "file_not_found");
        if (file === path)
          return options.fail
            ? apiErrorResponse(404, "not_found")
            : json(200, { commit, path, content: commit === MERGE_BASE ? OLD : NEW });
      }
      return proposals.routes(request) ?? refs(request);
    },
  });
  const files = await screen.findByRole("region", {
    name: options.locale === "en" ? "Files" : "Dateien",
  });
  return { ...opened, files };
}
function reads() {
  return requests.filter((request) => request.method === "GET" && request.url.includes("/files/"));
}

test("a comment-only comparison waits for an explicit action and reads merge base/head, never moving target or branch", async () => {
  const { user, files } = await app();
  expect(reads()).toEqual([]);
  const opener = within(files).getByRole("button", { name: "Änderungen anzeigen" });
  await user.click(opener);
  await screen.findByTestId("read-only-diff");
  expect(surface.props).toMatchObject({ path: PATH, original: OLD, value: NEW, readOnly: true });
  expect(
    reads()
      .map((request) => request.url)
      .sort(),
  ).toEqual(
    [MERGE_BASE, HEAD].map((commit) => `/api/v1/refs/${commit}/files/catalog%2Fsystems.c4v`).sort(),
  );
  expect(screen.getByRole("dialog").querySelector("script")).toBeNull();
  // The refresh dialog's roomy sizes, not the cramped 600px/280px box.
  expect(screen.getByRole("dialog").className).toContain("w-[1100px]");
  const pane = screen.getByTestId("read-only-diff").parentElement;
  expect(pane?.className).toContain("h-[60dvh]");
  expect(pane?.className).toContain("min-h-[280px]");
  await user.click(screen.getByRole("button", { name: "Schließen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(opener);
  expect(
    requests.filter((request) => ["POST", "PUT", "PATCH", "DELETE"].includes(request.method)),
  ).toEqual([]);
});

test.each(["added", "deleted"] as const)(
  "a %s file compares against an empty side without reading a missing file",
  async (change) => {
    const { user, files } = await app({ change });
    await user.click(within(files).getByRole("button", { name: "Änderungen anzeigen" }));
    await screen.findByTestId("read-only-diff");
    expect(surface.props).toMatchObject({
      original: change === "added" ? "" : OLD,
      value: change === "deleted" ? "" : NEW,
      readOnly: true,
    });
    expect(reads()).toHaveLength(1);
    expect(reads()[0]?.url).toContain(change === "added" ? HEAD : MERGE_BASE);
  },
);

test("BPMN XML loads only when requested; an unavailable Monaco surface leaves both exact texts read-only", async () => {
  surface.unavailable = true;
  const { user, files } = await app({ locale: "en", path: "departments/vertrieb/unused.bpmn" });
  expect(reads()).toEqual([]);
  await user.click(within(files).getByRole("button", { name: "Show changes" }));
  const fields = await screen.findAllByRole("textbox");
  expect(fields.map((field) => (field as HTMLTextAreaElement).value)).toEqual([OLD, NEW]);
  expect(fields.every((field) => (field as HTMLTextAreaElement).readOnly)).toBe(true);
  expect(fields.every((field) => field.className.includes("h-[60dvh] min-h-[280px]"))).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("could not load");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("a failed file read is an explicit error, never an invented empty/unchanged comparison", async () => {
  const { user, files } = await app({ fail: true });
  await user.click(within(files).getByRole("button", { name: "Änderungen anzeigen" }));
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByRole("alert")).textContent).toContain("nicht geladen");
  expect(within(dialog).queryByTestId("read-only-diff")).toBeNull();
});

test("a document's text that cannot be read is named by its version, without asking to try again", async () => {
  const path = "departments/vertrieb/anleitungen/angebot.md";
  const one = await app({ path, unreadable: [MERGE_BASE] });
  await one.user.click(within(one.files).getByRole("button", { name: "Änderungen anzeigen" }));
  const text = (await within(await screen.findByRole("dialog")).findByRole("alert")).textContent;
  expect(text).toBe(
    `Der Text in Stand ${MERGE_BASE.slice(0, 7)} lässt sich nicht anzeigen: Er ist kein UTF-8-Text oder größer als 1 MB.`,
  );
  expect(screen.queryByTestId("read-only-diff")).toBeNull();
  one.unmount();

  const both = await app({ path, unreadable: [MERGE_BASE, HEAD], locale: "en" });
  await both.user.click(within(both.files).getByRole("button", { name: "Show changes" }));
  await screen.findByText(
    `The texts at ${MERGE_BASE.slice(0, 7)}, ${HEAD.slice(0, 7)} cannot be shown: they are not UTF-8 texts or they are larger than 1 MB.`,
  );
  both.unmount();

  // A readable one compares as any text; another file that is missing stays a failed read.
  const readable = await app({ path });
  await readable.user.click(
    within(readable.files).getByRole("button", { name: "Änderungen anzeigen" }),
  );
  await screen.findByTestId("read-only-diff");
  expect(surface.props).toMatchObject({ path, original: OLD, value: NEW });
  readable.unmount();
  const other = await app({ unreadable: [HEAD] });
  await other.user.click(within(other.files).getByRole("button", { name: "Änderungen anzeigen" }));
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByRole("alert")).textContent).toContain("nicht geladen");
});

test("comparison commit selection covers clean, conflict, empty-base and merged proposals; missing merge evidence is unavailable", () => {
  const file = { path: PATH, change: "modified" } as const;
  const detail = proposalDetail();
  expect(fileComparison(proposalReview({ mergeBase: MERGE_BASE }), detail, file)).toMatchObject({
    before: MERGE_BASE,
    after: HEAD,
  });
  expect(
    fileComparison(
      proposalReview({ compared: "head", from: BASE, mergeBase: MERGE_BASE }),
      detail,
      file,
    ),
  ).toMatchObject({ before: BASE, after: HEAD });
  expect(
    fileComparison(proposalReview({ mergeBase: null }), detail, { ...file, change: "added" }),
  ).toMatchObject({ before: null, after: HEAD });
  expect(fileComparison(mergedReview(), mergedDetail(), file)).toMatchObject({
    before: TARGET_HEAD,
    after: MERGE_COMMIT,
  });
  expect(fileComparison(mergedReview(), { ...mergedDetail(), events: [] }, file)).toBeUndefined();
});

test("target-renamed semantic paths are never used for raw text reads", async () => {
  const { user, files } = await app({
    review: {
      files: [{ path: "catalog/moved.c4v", change: "modified" }],
      textFiles: [{ path: PATH, change: "modified" }],
    },
  });
  expect(files.textContent).toContain(PATH);
  expect(files.textContent).not.toContain("catalog/moved.c4v");
  await user.click(within(files).getByRole("button", { name: "Änderungen anzeigen" }));
  await screen.findByTestId("read-only-diff");
  expect(surface.props).toMatchObject({ path: PATH, original: OLD, value: NEW });
  expect(reads().every((request) => request.url.endsWith("catalog%2Fsystems.c4v"))).toBe(true);
});

test("a legacy clean-merge response disables comparison without guessing a path", async () => {
  const { files } = await app({ review: { textFiles: undefined } });
  expect(
    (within(files).getByRole("button", { name: "Änderungen anzeigen" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(within(files).getByRole("status").textContent).toContain("nicht verfügbar");
  expect(reads()).toEqual([]);
});
