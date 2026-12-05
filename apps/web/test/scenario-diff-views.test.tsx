// "Änderungen zeigen" on the process journey and the Stammdaten map: the same toggle as
// on the landscape (Scenario design) draws the change overlay on the journey pane and the object's
// data flow; the matrix has none. BpmnView is a stub: bpmn-js needs SVG layout that jsdom lacks.

import { isDeepStrictEqual } from "node:util";
import type { CompareResponse, RefInfo } from "@c4visual/api-contract";
import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import { screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { parseChangesSearch } from "../src/features/scenarios/change-overlay";
import { compiledExample, EXAMPLE_FILES } from "./example";
import { type ApiRequest, apiCalls, json, refInfo, renderApp, session } from "./helpers";
import { holds, shown, viewsSettled } from "./settle";

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return { ...actual, BpmnView: () => <div data-testid="bpmn-view" /> };
});

const HEAD = "2222222222222222222222222222222222222222";
const FROM = "3333333333333333333333333333333333333333";

const REFS: RefInfo[] = [refInfo("main", "main"), refInfo("scenario/erp-2027", "scenario")];

const example = await compiledExample();

function described(key: string, description: string): ModelElement {
  const element = example.model.elements[key as keyof CompanyModel["elements"]];
  if (element === undefined) throw new Error(`no ${key} in the example`);
  return { ...element, description } as ModelElement;
}

/** The scenario describes the WMS (on the o2c journey) and the CRM (leads the Kundenstamm) anew. */
const HEAD_MODEL: CompanyModel = {
  ...example.model,
  elements: {
    ...example.model.elements,
    ...({
      "element:wms": described("element:wms", "Lager neu"),
      "element:crm": described("element:crm", "Kundenportal"),
    } as Readonly<Record<string, ModelElement>>),
  },
};
const DIFF = diff(example.model, HEAD_MODEL);

const ANSWER: CompareResponse = {
  mode: "fork",
  base: { ref: "main", commit: FROM },
  head: { ref: "scenario/erp-2027", commit: HEAD },
  mergeBase: FROM,
  from: FROM,
  fromCommittedAt: "2026-11-02T09:30:00.000Z",
  diff: DIFF,
  diagrams: [],
  changeCount: DIFF.added.length + DIFF.removed.length + DIFF.changed.length,
  diagnosticsDelta: { introduced: [], resolved: [] },
  baseCommitsSinceFork: 0,
  names: {},
  parents: {},
  steps: {},
};

function routes({ method, url }: ApiRequest) {
  if (method !== "GET") return undefined;
  if (url.startsWith("/api/v1/compare?")) return json(200, ANSWER);
  if (url === `/api/v1/refs/${FROM}/model`) {
    return json(200, {
      commit: FROM,
      model: example.model,
      stepSequences: example.stepSequences,
      bpmnCoverage: [],
    });
  }
  return undefined;
}

function renderScenario(url: string) {
  return renderApp({
    url,
    session: session({ role: "viewer" }),
    refs: REFS,
    workspace: { result: { ...example, model: HEAD_MODEL }, files: EXAMPLE_FILES, commit: HEAD },
    routes,
  });
}

/** The canvas card of an element (`data-change` sits on the card inside the React Flow node). */
function card(key: string): Promise<HTMLElement> {
  return shown(() =>
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"] [data-kind]`),
  );
}

/** The toggle, once the comparison has loaded. */
function toggle(): Promise<HTMLElement> {
  return shown(() =>
    [...document.querySelectorAll<HTMLElement>("button[aria-pressed]")].find(
      (button) => button.textContent === "Änderungen zeigen",
    ),
  );
}

test("the toggle's param: a set flag only", () => {
  expect(parseChangesSearch({ changes: true, level: "L2" })).toEqual({ changes: true });
  expect(parseChangesSearch({ changes: "true" })).toEqual({ changes: true });
  expect(parseChangesSearch({ changes: "yes" })).toEqual({});
});

describe("on a scenario", () => {
  test("the process journey: 'Änderungen zeigen' marks the changed systems of the journey", async () => {
    const { user, router, queryClient, fetchMock } = await renderScenario(
      "/r/scenario%2Ferp-2027/process/o2c",
    );
    const button = await toggle();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    await viewsSettled(queryClient);
    expect((await card("element:wms")).dataset.change).toBeUndefined();

    await user.click(button);
    await holds(() => isDeepStrictEqual({ ...router.state.location.search }, { changes: true }));
    await holds(() => apiCalls(fetchMock).includes(`GET /api/v1/refs/${FROM}/model`));
    await viewsSettled(queryClient);
    await holds(
      () =>
        document
          .querySelector('.react-flow__node[data-id="element:wms"] [data-kind]')
          ?.getAttribute("data-change") === "changed",
    );
    expect((await card("element:erp")).dataset.change).toBeUndefined();
    expect((await toggle()).getAttribute("aria-pressed")).toBe("true");
  });

  test("the Stammdaten map: the object's data flow is marked", async () => {
    const { queryClient } = await renderScenario(
      "/r/scenario%2Ferp-2027/masterdata/kunde?changes=true",
    );
    expect((await toggle()).getAttribute("aria-pressed")).toBe("true");
    await viewsSettled(queryClient);
    await holds(
      () =>
        document
          .querySelector('.react-flow__node[data-id="element:crm"] [data-kind]')
          ?.getAttribute("data-change") === "changed",
    );
    expect((await card("data:kunde")).dataset.change).toBeUndefined();
  });

  test("the matrix has no toggle", async () => {
    await renderScenario("/r/scenario%2Ferp-2027/masterdata/data-ownership");
    // The comparison has loaded once the top bar's chip counts it.
    await shown(() =>
      [...document.querySelectorAll("button[aria-expanded]")].find(
        (button) => button.getAttribute("aria-label") === "Szenario · 2 Änderungen gegenüber main",
      ),
    );
    await shown(() => document.querySelector('[aria-label="Datenhoheitsmatrix"]'));
    expect(screen.queryByRole("button", { name: "Änderungen zeigen" })).toBeNull();
  });
});
