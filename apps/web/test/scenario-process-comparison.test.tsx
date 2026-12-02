import type { CompareResponse } from "@c4visual/api-contract";
import { type BpmnViewChanges, READABLE_ZOOM } from "@c4visual/diagram-ui";
import { screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { compiledExample, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, refInfo, renderApp, session } from "./helpers";
import { shown, viewsSettled } from "./settle";

const diagrams = vi.hoisted(() => ({
  shown: [] as { xml: string; changes?: BpmnViewChanges; minFitZoom?: number }[],
}));
vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return {
    ...actual,
    BpmnView: (props: { xml: string; changes?: BpmnViewChanges; minFitZoom?: number }) => {
      diagrams.shown.push(props);
      return <div data-testid="compared-bpmn" />;
    },
  };
});
beforeEach(() => {
  diagrams.shown = [];
});
const HEAD = "2".repeat(40);
const FROM = "3".repeat(40);
const OTHER = "4".repeat(40);
const PATH = "departments/vertrieb/processes/order-to-cash.bpmn";
const example = await compiledExample();
const original = EXAMPLE_FILES.get(PATH);
if (original === undefined) throw new Error("Missing actual example BPMN");
const changed = original.replace(
  /<\/(\w+:)?process>/,
  (_, prefix = "") =>
    `<${prefix}task id="Task_New" name="Zusätzliche Prüfung"/></${prefix}process>`,
);
if (changed === original) throw new Error("The example process was not changed");
async function open({
  locale = "de",
  unavailable = false,
  stale = false,
  direct = false,
}: {
  locale?: "de" | "en";
  unavailable?: boolean;
  stale?: boolean;
  direct?: boolean;
} = {}) {
  const requests: ApiRequest[] = [];
  const answer: CompareResponse = {
    mode: direct ? "direct" : "fork",
    base: { ref: direct ? "snapshot/before" : "main", commit: FROM },
    head: { ref: "scenario/flow", commit: HEAD },
    mergeBase: FROM,
    from: FROM,
    fromCommittedAt: "2026-11-02T09:30:00.000Z",
    diff: { added: [], removed: [], changed: [] },
    diagrams: [
      {
        process: "process:o2c",
        bpmnFile: PATH,
        file: "modified",
        comparison: unavailable ? "unavailable" : "available",
      },
    ],
    changeCount: 1,
    diagnosticsDelta: { introduced: [], resolved: [] },
    baseCommitsSinceFork: 0,
    names: { "process:o2c": "Order-to-Cash" },
    parents: {},
    steps: {},
  };
  const { queryClient } = await renderApp({
    url: `/r/scenario%2Fflow/landscape?changeList=true${direct ? "&compare=snapshot%2Fbefore" : ""}`,
    locale,
    session: session({ role: "viewer" }),
    refs: [
      refInfo("main", "main"),
      refInfo("scenario/flow", "scenario"),
      refInfo("snapshot/before", "snapshot"),
    ],
    workspace: {
      result: example,
      files: new Map(EXAMPLE_FILES).set(PATH, changed),
      commit: stale ? OTHER : HEAD,
    },
    routes: (request) => {
      requests.push(request);
      if (request.url.startsWith("/api/v1/compare?")) return json(200, answer);
      if (request.url === `/api/v1/refs/${FROM}/files/${encodeURIComponent(PATH)}`)
        return json(200, { commit: FROM, path: PATH, content: original });
      if (request.url === `/api/v1/refs/${HEAD}/files/${encodeURIComponent(PATH)}`)
        return json(200, { commit: HEAD, path: PATH, content: changed });
      return undefined;
    },
  });
  await shown(() => document.querySelector('aside[id="comparison-changes"]'));
  await shown(() => document.querySelector('button[aria-controls="comparison-changes"]'));
  await viewsSettled(queryClient);
  return {
    requests,
    panel: screen.getByRole("complementary", {
      name: locale === "de" ? "Änderungen im Szenario" : "Changes in the scenario",
    }),
  };
}
test("a drawing-only process appears with existing change chips and marked read-only BPMN, not a false empty list", async () => {
  const { panel, requests } = await open();
  expect(within(panel).queryByText("Änderungen im Ablauf: Order-to-Cash")).not.toBeNull();
  await shown(() =>
    diagrams.shown.find((props) => props.changes?.elements.Task_New?.includes("added")),
  );
  expect(
    diagrams.shown.find((props) => props.changes?.elements.Task_New?.includes("added")),
  ).toMatchObject({ minFitZoom: READABLE_ZOOM });
  expect(panel.textContent).toContain("1 neu");
  expect(panel.textContent).not.toContain("Keine Elemente geändert");
  expect(
    within(panel).getByRole("link", { name: "Zum Ablauf: Order-to-Cash" }).getAttribute("href"),
  ).toContain("/process/o2c");
  expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
  expect(
    requests
      .filter((request) => /\/files\//.test(request.url))
      .map((request) => request.url)
      .sort(),
  ).toEqual(
    [FROM, HEAD].map((commit) => `/api/v1/refs/${commit}/files/${encodeURIComponent(PATH)}`).sort(),
  );
  expect(
    requests.some(
      (request) => request.url.includes(`${FROM}/model`) || request.url.includes(`${HEAD}/model`),
    ),
  ).toBe(false);
});
test("English direct comparison keeps the selected base on its journey link", async () => {
  const { panel } = await open({ locale: "en", direct: true });
  expect(within(panel).queryByText("Changes to the flow: Order-to-Cash")).not.toBeNull();
  const href = within(panel)
    .getByRole("link", { name: "Open flow: Order-to-Cash" })
    .getAttribute("href");
  expect(new URL(href ?? "", "http://localhost").searchParams.get("compare")).toBe(
    "snapshot/before",
  );
});
test("a compiled head mismatch never renders a previous diagram comparison or reads its XML", async () => {
  const { panel, requests } = await open({ stale: true });
  expect(within(panel).queryByRole("status")).not.toBeNull();
  expect(diagrams.shown).toEqual([]);
  expect(requests.some((request) => request.url.includes("/files/"))).toBe(false);
});
test("unreadable drawing metadata shows an explicit error without pretending there are no changes", async () => {
  const { panel, requests } = await open({ unavailable: true });
  expect(within(panel).queryByRole("alert")).not.toBeNull();
  expect(panel.textContent).not.toContain("Keine Elemente geändert");
  expect(diagrams.shown).toEqual([]);
  expect(requests.some((request) => request.url.includes("/files/"))).toBe(false);
});
