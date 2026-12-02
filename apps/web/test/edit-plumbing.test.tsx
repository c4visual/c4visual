// The hooks of features/edit (web-edit-plumbing) against mocked routes: `useEditPreview` checks
// the form's operations, waits for the input to rest and plans them with previewEdits;
// `useEditSubmit` sends a Key-User's operation proposal (createProposal, source "operations"), an
// Expert's commit (commitEdits with the preview's planHash) or, on a proposal ref, one more commit
// of the proposal (commitToProposal, source "operations"), and maps the refusals: forbidden,
// invalid_edit, compile_errors and ref_changed, whose new preview replaces the old one.
import type {
  CommitEditsRequest,
  CommitOperationsToProposalRequest,
  CreateOperationsProposalRequest,
  EditPreview,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test } from "vitest";
import { place } from "../src/features/edit/edit-panel";
import { editProblemText } from "../src/features/edit/errors";
import { type EditTextOptions, NO_NAMES } from "../src/features/edit/labels";
import {
  type EditContext,
  type EditPreviewState,
  useEditPreview,
  useEditSubmit,
} from "../src/features/edit/use-edit";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";
import { type ApiRequest, apiCalls, json, mockApi, REFS, refInfo } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT, NEW_COMMIT, REF_ERROR, SHADOW_IT } from "./review-fixtures";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const COMMIT_URL = "/api/v1/refs/main/edits";
const PROPOSALS_URL = "/api/v1/proposals";

const DESCRIPTION: EditOperation = {
  op: "setDescription",
  element: "element:crm",
  description: "Kundenbeziehungen und Angebote",
};

function preview(overrides: Partial<EditPreview> = {}): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0001",
    files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
    changes: {
      added: [],
      removed: [],
      changed: [
        {
          key: "element:crm",
          kind: "system",
          fields: [{ type: "value", path: ["description"], after: "Kundenbeziehungen" }],
        },
      ],
    },
    renamedKeys: {},
    introduced: [SHADOW_IT],
    resolved: [],
    names: { "element:crm": "CRM" },
    parents: {},
    steps: {},
    summaries: [{ op: "setDescription", params: { description: "x", element: "element:crm" } }],
    canSubmit: true,
    ...overrides,
  };
}

const KEYUSER: EditContext = { role: "keyuser", department: "org:vertrieb", technical: false };
const EXPERT: EditContext = { role: "expert", technical: true };

interface Props {
  readonly operations: readonly EditOperation[];
}

/** Renders both hooks at `main` against `routes`; the operations are the hook's props. */
function renderEdit(
  routes: (request: ApiRequest) => Response | undefined,
  options: {
    readonly context?: EditContext;
    readonly operations?: readonly EditOperation[];
    readonly ref?: string;
    readonly refs?: NonNullable<Parameters<typeof mockApi>[0]>["refs"];
  } = {},
) {
  const { fetchMock } = mockApi({
    routes,
    ...(options.refs === undefined ? {} : { refs: options.refs }),
  });
  const ref = options.ref ?? "main";
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const context = options.context ?? KEYUSER;
  const rendered = renderHook(
    ({ operations }: Props) => ({
      preview: useEditPreview({ ref, operations, context, delay: 20 }),
      submit: useEditSubmit({ ref, context }),
    }),
    { wrapper, initialProps: { operations: options.operations ?? [DESCRIPTION] } },
  );
  const calls = (url: string) =>
    apiCalls(fetchMock).filter((call) => call.endsWith(` ${url}`)).length;
  return { ...rendered, fetchMock, queryClient, calls };
}

function ready(state: EditPreviewState): Extract<EditPreviewState, { status: "ready" }> {
  if (state.status !== "ready") throw new Error(`preview is ${state.status}`);
  return state;
}

describe("useEditPreview", () => {
  test("waits for the input to rest, then previews the checked operations once", async () => {
    const bodies: unknown[] = [];
    const { result, rerender, calls } = renderEdit(
      (request) => {
        if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
        bodies.push(request.body);
        return json(200, preview());
      },
      { operations: [] },
    );
    expect(result.current.preview.state).toEqual({ status: "idle" });

    const typing = { ...DESCRIPTION, description: "Kunden" };
    rerender({ operations: [typing] });
    expect(result.current.preview.state).toEqual({ status: "pending" });
    rerender({ operations: [DESCRIPTION] });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));

    expect(calls(PREVIEW_URL)).toBe(1);
    expect(bodies).toEqual([{ operations: [DESCRIPTION] } satisfies PreviewEditsRequest]);
    const state = ready(result.current.preview.state);
    expect(state.operations).toEqual([DESCRIPTION]);
    expect(state.preview.planHash).toBe("planhash-0001");
  });

  test("fields the schema refuses are marked, and nothing is sent", async () => {
    const { result, calls } = renderEdit(() => json(200, preview()), {
      operations: [DESCRIPTION, { op: "addRole", department: "org:vertrieb", name: " " }],
    });
    await waitFor(() =>
      expect(result.current.preview.state).toEqual({
        status: "invalid",
        fields: [{ index: 1, field: "name" }],
      }),
    );
    expect(calls(PREVIEW_URL)).toBe(0);
  });

  test("a planner's refusal names the field; forbidden names the department", async () => {
    let answer = json(422, {
      code: "invalid_edit",
      message: "not found",
      details: { index: 0, reason: "not_found", params: { element: "element:crm" } },
    });
    const { result, rerender } = renderEdit((request) =>
      request.url === PREVIEW_URL ? answer.clone() : undefined,
    );
    await waitFor(() => expect(result.current.preview.state.status).toBe("failed"));
    const failed = result.current.preview.state;
    if (failed.status !== "failed") throw new Error("not failed");
    expect(failed.problem).toMatchObject({
      key: "edit.errors.invalid.not_found",
      params: { element: "element:crm", ref: "main" },
      fields: [{ index: 0, field: "element" }],
    });

    answer = json(403, {
      code: "forbidden",
      message: "outside your scope",
      details: { reason: "department", paths: ["catalog/systems.c4v"] },
    });
    rerender({ operations: [{ ...DESCRIPTION, description: "Andere" }] });
    await waitFor(() =>
      expect(result.current.preview.state).toMatchObject({
        status: "failed",
        problem: { key: "edit.errors.outsideScope", params: {} },
      }),
    );
  });
});

describe("useEditSubmit", () => {
  test("a Key-User sends an operation proposal on the preview's base", async () => {
    const bodies: unknown[] = [];
    const { result, calls } = renderEdit((request) => {
      if (request.url === PREVIEW_URL) return json(200, preview());
      if (request.method === "POST" && request.url === PROPOSALS_URL) {
        bodies.push(request.body);
        return json(201, proposal(15, { title: "Beschreibung von CRM ändern", origin: "form" }));
      }
      return undefined;
    });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);

    act(() =>
      result.current.submit.submit({
        kind: "propose",
        operations: state.operations,
        preview: state.preview,
        title: "",
        suggested: "Beschreibung von CRM ändern",
        note: "Bitte prüfen",
      }),
    );
    await waitFor(() => expect(result.current.submit.submitted?.kind).toBe("proposal"));
    expect(bodies).toEqual([
      {
        source: "operations",
        title: "Beschreibung von CRM ändern",
        target: "main",
        base: BASE_COMMIT,
        operations: [DESCRIPTION],
        note: "Bitte prüfen",
      } satisfies CreateOperationsProposalRequest,
    ]);
    expect(calls(COMMIT_URL)).toBe(0);
    expect(result.current.submit.problem).toBeUndefined();
  });

  test("a Key-User on their proposal's ref adds to it: the number from the ref list", async () => {
    // A git-pushed `proposal/<slug>` has its number only in the ref list.
    const ref = "proposal/messeleads";
    const bodies: unknown[] = [];
    const { result, calls } = renderEdit(
      (request) => {
        if (request.url === "/api/v1/refs/proposal%2Fmesseleads/edits/preview") {
          return json(200, preview());
        }
        if (request.method === "POST" && request.url === "/api/v1/proposals/7/commits") {
          bodies.push(request.body);
          return json(200, proposal(7, { ref, title: "Messeleads", head: NEW_COMMIT }));
        }
        return undefined;
      },
      {
        ref,
        refs: [
          ...REFS,
          { ...refInfo(ref, "proposal"), proposal: { number: 7, title: "Messeleads" } },
        ],
      },
    );
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);

    act(() =>
      result.current.submit.submit({
        kind: "append",
        operations: state.operations,
        preview: state.preview,
      }),
    );
    await waitFor(() => expect(result.current.submit.submitted?.kind).toBe("appended"));
    expect(bodies).toEqual([
      {
        source: "operations",
        expectedHead: BASE_COMMIT,
        operations: [DESCRIPTION],
      } satisfies CommitOperationsToProposalRequest,
    ]);
    expect(calls(PROPOSALS_URL)).toBe(0);
    expect(result.current.submit.problem).toBeUndefined();
  });

  test("an Expert commits the previewed plan; ref_changed shows the new preview", async () => {
    const moved = preview({
      baseCommit: NEW_COMMIT,
      planHash: "planhash-0002",
      introduced: [],
    });
    const bodies: CommitEditsRequest[] = [];
    const { result, calls } = renderEdit(
      (request) => {
        if (request.url === PREVIEW_URL) return json(200, preview());
        if (request.method !== "POST" || request.url !== COMMIT_URL) return undefined;
        const body = request.body as CommitEditsRequest;
        bodies.push(body);
        if (body.planHash === "planhash-0001") {
          return json(409, { code: "ref_changed", message: "moved", details: { preview: moved } });
        }
        return json(200, { ref: "main", commit: "f".repeat(40), parent: NEW_COMMIT });
      },
      { context: EXPERT },
    );
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const first = ready(result.current.preview.state);

    act(() =>
      result.current.submit.submit({
        kind: "commit",
        operations: first.operations,
        preview: first.preview,
      }),
    );
    await waitFor(() => expect(result.current.submit.problem?.key).toBe("edit.errors.refChanged"));
    // The preview block shows what would be committed now; nothing was planned again.
    const second = ready(result.current.preview.state);
    expect(second.preview).toEqual(moved);
    expect(calls(PREVIEW_URL)).toBe(1);

    act(() =>
      result.current.submit.submit({
        kind: "commit",
        operations: second.operations,
        preview: second.preview,
        message: "CRM beschrieben",
      }),
    );
    await waitFor(() => expect(result.current.submit.submitted?.kind).toBe("commit"));
    expect(bodies).toEqual([
      { operations: [DESCRIPTION], expectedHead: BASE_COMMIT, planHash: "planhash-0001" },
      {
        operations: [DESCRIPTION],
        expectedHead: NEW_COMMIT,
        planHash: "planhash-0002",
        message: "CRM beschrieben",
      },
    ]);
    expect(result.current.submit.problem).toBeUndefined();
  });

  test("the gate's refusal carries the new errors; forbidden the department", async () => {
    let answer = json(422, {
      code: "compile_errors",
      message: "new errors",
      details: { introduced: [REF_ERROR] },
    });
    const { result } = renderEdit((request) => {
      if (request.url === PREVIEW_URL) return json(200, preview());
      return request.url === PROPOSALS_URL ? answer.clone() : undefined;
    });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);
    const send = () =>
      result.current.submit.submit({
        kind: "propose",
        operations: state.operations,
        preview: state.preview,
        title: "CRM",
        suggested: "x",
      });

    act(send);
    await waitFor(() =>
      expect(result.current.submit.problem).toMatchObject({
        key: "edit.errors.compileErrors",
        introduced: [REF_ERROR],
      }),
    );

    answer = json(403, { code: "forbidden", message: "no", details: { reason: "department" } });
    act(send);
    await waitFor(() =>
      expect(result.current.submit.problem).toMatchObject({
        key: "edit.errors.forbidden",
        params: { department: "org:vertrieb", role: "keyuser" },
      }),
    );
    expect(result.current.submit.submitted).toBeUndefined();
  });
});

describe("refusals at submit and lost answers", () => {
  test("more operations than one request takes: no field is wrong, nothing is sent", async () => {
    const many: EditOperation[] = Array.from({ length: 51 }, (_, index) => ({
      ...DESCRIPTION,
      description: `Beschreibung ${index}`,
    }));
    const { result, calls } = renderEdit(() => json(200, preview()), { operations: many });
    await waitFor(() =>
      expect(result.current.preview.state).toEqual({ status: "invalid", fields: [], tooMany: 50 }),
    );
    expect(calls(PREVIEW_URL)).toBe(0);
  });

  test("a refusal of the plan made at submit plans the preview again", async () => {
    const { result, calls } = renderEdit((request) => {
      if (request.url === PREVIEW_URL) return json(200, preview());
      if (request.method === "POST" && request.url === PROPOSALS_URL) {
        return json(422, {
          code: "compile_errors",
          message: "new errors",
          details: { introduced: [REF_ERROR] },
        });
      }
      return undefined;
    });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);
    expect(calls(PREVIEW_URL)).toBe(1);
    act(() =>
      result.current.submit.submit({
        kind: "propose",
        operations: state.operations,
        preview: state.preview,
        title: "CRM",
        suggested: "x",
      }),
    );
    await waitFor(() =>
      expect(result.current.submit.problem?.key).toBe("edit.errors.compileErrors"),
    );
    // The server planned on a head that moved: the preview shows that plan, not the older one.
    expect(calls(PREVIEW_URL)).toBe(2);
  });

  test("a propose whose answer got lost shows the proposal the server made; no second one", async () => {
    let created = false;
    const posts: unknown[] = [];
    const queries: string[] = [];
    const { result, calls } = renderEdit((request) => {
      if (request.url === PREVIEW_URL) return json(200, preview());
      if (request.method === "POST" && request.url === PROPOSALS_URL) {
        posts.push(request.body);
        created = true;
        // The proposal is made; the answer does not reach the browser (a proxy's 502).
        return json(502, { code: "internal_error", message: "bad gateway" });
      }
      if (request.method === "GET" && request.url.startsWith(`${PROPOSALS_URL}?`)) {
        queries.push(request.url);
        const own = proposal(21, {
          title: "Beschreibung von CRM ändern",
          origin: "form",
          createdBy: { id: "u-dirk", displayName: "Dirk Mertens" },
          createdAt: new Date().toISOString(),
        });
        return json(200, page(created ? [own] : []));
      }
      return undefined;
    });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);
    act(() =>
      result.current.submit.submit({
        kind: "propose",
        operations: state.operations,
        preview: state.preview,
        title: "",
        suggested: "Beschreibung von CRM ändern",
      }),
    );
    await waitFor(() => expect(result.current.submit.submitted?.kind).toBe("proposal"));
    const submitted = result.current.submit.submitted;
    expect(submitted?.kind === "proposal" ? submitted.proposal.number : undefined).toBe(21);
    expect(posts).toHaveLength(1);
    expect(calls(PROPOSALS_URL)).toBe(1);
    expect(queries).toHaveLength(1);
    expect(new URL(queries[0] ?? "", "http://x").searchParams.get("createdBy")).toBe("u-dirk");
  });

  test("a retry after a lost answer looks for the proposal again before it sends", async () => {
    let made = false;
    let posts = 0;
    const { result } = renderEdit((request) => {
      if (request.url === PREVIEW_URL) return json(200, preview());
      if (request.method === "POST" && request.url === PROPOSALS_URL) {
        posts += 1;
        return json(503, { code: "internal_error", message: "unavailable" });
      }
      if (request.method === "GET" && request.url.startsWith(`${PROPOSALS_URL}?`)) {
        // The server finished the proposal only after the first lookup.
        const own = proposal(22, {
          title: "CRM",
          origin: "form",
          createdBy: { id: "u-dirk", displayName: "Dirk Mertens" },
          createdAt: new Date().toISOString(),
        });
        const answer = page(made ? [own] : []);
        made = true;
        return json(200, answer);
      }
      return undefined;
    });
    await waitFor(() => expect(result.current.preview.state.status).toBe("ready"));
    const state = ready(result.current.preview.state);
    const send = () =>
      result.current.submit.submit({
        kind: "propose",
        operations: state.operations,
        preview: state.preview,
        title: "CRM",
        suggested: "x",
      });
    act(send);
    await waitFor(() => expect(result.current.submit.problem?.retry).toBe(true));
    expect(posts).toBe(1);
    // "Erneut versuchen": the proposal is there now; nothing is sent twice.
    act(send);
    await waitFor(() => expect(result.current.submit.submitted?.kind).toBe("proposal"));
    expect(posts).toBe(1);
  });
});

describe("place", () => {
  test("too many operations: a note with the limit, no field marked", () => {
    for (const [locale, text] of [
      ["de", "Höchstens 50 Änderungen auf einmal. Senden Sie einen Teil, dann den Rest."],
      ["en", "At most 50 changes at once. Send part of them, then the rest."],
    ] as const) {
      const i18n = createI18n(locale);
      const options: EditTextOptions = { t: i18n.t, locale, audience: "keyuser" };
      const placed = place(
        { status: "invalid", fields: [], tooMany: 50 },
        undefined,
        [DESCRIPTION],
        { fields: () => ["description"] },
        options,
        NO_NAMES,
        i18n.t,
      );
      expect(placed.fields.size).toBe(0);
      expect(placed.invalidNote).toBeUndefined();
      expect(placed.note === undefined ? "" : editProblemText(placed.note, options)).toBe(text);
    }
  });
});
