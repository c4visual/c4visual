// A change of a document's text alone (#568, #623) against a scripted server: what is sent again, what counts as saved
// already and what is refused, when the version moves, the text changes or an answer is lost.
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { QueryClient } from "@tanstack/react-query";
import { beforeAll, expect, test } from "vitest";
import {
  type AskedProposal,
  saveText,
  type TextChange,
  TextChangedError,
} from "../src/features/document-editor/save-text";
import { type ApiRequest, apiErrorResponse, json, mockApi, REFS } from "./helpers";
import { proposal } from "./proposal-fixtures";

const [FIRST, SECOND, SAVED] = ["1", "2", "3"].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
];
const SCAN = "departments/lager/scan.md";
const MOVED = "departments/lager/tor/scan.md";

/** The model with the document's text at `file`, or in another system. */
async function modelWith(file: string | undefined): Promise<CompileResult> {
  const place =
    file === undefined
      ? 'url "https://dms.example/7"'
      : `file "${file.slice("departments/lager/".length)}"`;
  return compile(
    new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      [
        "departments/lager/lager.c4v",
        `department lager "Lager" {\n  document scan "Scannen" {\n    ${place}\n  }\n}\n`,
      ],
    ]),
    file === undefined ? [] : [documentFileOf(file, "x\n")],
  );
}
let models: Record<"scan" | "moved" | "none", CompileResult>;
beforeAll(async () => {
  models = {
    scan: await modelWith(SCAN),
    moved: await modelWith(MOVED),
    none: await modelWith(undefined),
  };
});

interface State {
  commit: string;
  text: string | null;
  model: keyof typeof models;
}
type Answer = (state: State) => Response;
const taken: Answer = () => json(201, { ref: "main", commit: SAVED, files: [] });
const refused = (code: "ref_changed" | "proposal_changed") => apiErrorResponse(409, code);
const lost: Answer = () => {
  throw new TypeError("Failed to fetch");
};

/** A server that answers each write with the next of `answers`, which may move its version first. */
function server(...answers: Answer[]) {
  const state: State = { commit: FIRST, text: "Alt\n", model: "scan" };
  /** Every version there was, by commit: a commit never changes. */
  const versions = new Map<string, State>();
  const sent: { readonly url: string; readonly body: Record<string, unknown> }[] = [];
  mockApi({
    refs: REFS,
    routes: ({ url, method, body }: ApiRequest) => {
      versions.set(state.commit, { ...state });
      if (method === "POST") {
        sent.push({ url, body: body as Record<string, unknown> });
        const answer = answers.shift();
        if (answer === undefined) throw new Error(`nobody expected ${url}`);
        return answer(state);
      }
      const [, ref = "", rest = ""] = /^\/api\/v1\/refs\/([^/]+)\/(.+)$/.exec(url) ?? [];
      const at = versions.get(ref) ?? state;
      const { stepSequences, bpmnCoverage, model } = models[at.model];
      if (rest === "model")
        return json(200, { commit: at.commit, model, stepSequences, bpmnCoverage });
      if (rest.startsWith("diagnostics")) return json(200, { commit: at.commit, diagnostics: [] });
      if (!rest.startsWith("documents/")) return undefined;
      return json(200, {
        document: "document:lager.scan",
        commit: at.commit,
        text: at.text,
        pictures: [],
        approval: null,
        target: null,
        basis: [],
        standing: {
          changes: [],
          confirmation: null,
          comparable: true,
          noKeyUser: false,
          confirm: null,
        },
      });
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const asked: { current: AskedProposal | undefined } = { current: undefined };
  const ids = new Map<string, string>();
  const save = (more: Partial<TextChange> = {}) =>
    saveText(queryClient, {
      ref: "main",
      document: "document:lager.scan",
      base: "Alt\n",
      text: "Neu\n",
      kind: "commit",
      title: "Text ändern",
      requestId: (body) => {
        const key = JSON.stringify(body);
        const id = ids.get(key) ?? `00000000-0000-4000-8000-00000000000${ids.size}`;
        ids.set(key, id);
        return id;
      },
      asked,
      ...more,
    });
  return { state, sent, save, queryClient };
}
const textAt = (path: string) => ({ upsert: [{ path, content: "Neu\n" }], delete: [] });

test("somebody saved something else: the text goes onto the new version, into the file it names", async () => {
  const { sent, save } = server((state) => {
    Object.assign(state, { commit: SECOND, model: "moved" });
    return refused("ref_changed");
  }, taken);
  await expect(save()).resolves.toMatchObject({ kind: "commit", commit: { commit: SAVED } });
  expect(sent.map(({ body }) => [body.expectedParent, body.changes, body.origin])).toEqual([
    [FIRST, textAt(SCAN), "form"],
    [SECOND, textAt(MOVED), "form"],
  ]);
});

test.each<[string, Partial<State>]>([
  ["somebody changed the text", { text: "Deren\n" }],
  ["the text is in another system by now", { text: null, model: "none" }],
  ["the document has no file any more", { model: "none" }],
])("%s: nothing more is sent", async (_name, change) => {
  const { sent, save } = server((state) => {
    Object.assign(state, { commit: SECOND, ...change });
    return refused("ref_changed");
  });
  await expect(save()).rejects.toBeInstanceOf(TextChangedError);
  expect(sent).toHaveLength(1);
});

test("a version that keeps moving is given up after three tries", async () => {
  const moves = ["4", "5", "6"].map(
    (digit): Answer =>
      (state) => {
        state.commit = digit.repeat(40);
        return refused("ref_changed");
      },
  );
  const { sent, save } = server(...moves);
  await expect(save()).rejects.toMatchObject({ code: "ref_changed" });
  expect(sent).toHaveLength(3);
});

test("a commit whose answer was lost is there already: it is not sent again", async () => {
  const { sent, save } = server((state) => {
    Object.assign(state, { commit: SECOND, text: "Neu\n" });
    return lost(state);
  });
  await expect(save()).rejects.toMatchObject({ code: "outcome_unknown" });
  await expect(save()).resolves.toMatchObject({ kind: "commit", commit: { commit: SECOND } });
  expect(sent).toHaveLength(1);
});

test.each<[TextChange["kind"], string, unknown]>([
  ["propose", "/api/v1/proposals", proposal(41)],
  [
    "approve",
    "/api/v1/proposals/create-and-merge",
    { merged: true, proposal: proposal(41, { status: "merged" }), commit: SAVED },
  ],
])(
  "%s after a lost answer is the same request, though the version moved",
  async (kind, url, answer) => {
    const { sent, save } = server(
      (state) => {
        state.commit = SECOND;
        return lost(state);
      },
      () => json(201, answer),
    );
    await expect(save({ kind })).rejects.toMatchObject({ code: "outcome_unknown" });
    await save({ kind });
    expect(sent.map((request) => request.url)).toEqual([url, url]);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]?.body).toMatchObject({ baseCommit: FIRST, requestId: expect.any(String) });
  },
);

test("on a proposal's version it is one more commit of the proposal, on the head it was read from", async () => {
  const { sent, save } = server(
    (state) => {
      state.commit = SECOND;
      return refused("proposal_changed");
    },
    () => json(201, proposal(12)),
  );
  await expect(save({ ref: "proposal/12", kind: "append" })).resolves.toMatchObject({
    kind: "appended",
  });
  const request = (expectedHead: string) => ({
    url: "/api/v1/proposals/12/commits",
    body: { expectedHead, changes: textAt(SCAN), message: "Text ändern", origin: "form" },
  });
  expect(sent).toEqual([request(FIRST), request(SECOND)]);
});

test("the same queries are read anew as after every form", async () => {
  const { save, queryClient } = server(taken);
  const keys = [
    ["valueStreamReports", "x"],
    ["proposals", "mine"],
    ["edit-preview", "main"],
  ];
  for (const key of keys) queryClient.setQueryData(key, 1);
  await save();
  expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    true,
    true,
  ]);
});
