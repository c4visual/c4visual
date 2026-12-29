/** What the page of drafted test cases (#578) asks the server, and its words for what is sent and what failed. */
import {
  type DocumentDraftFailure,
  ROUTES,
  sentDocuments,
  type TestCaseDraftBasis,
  type TestCaseDraftDocument,
  type UiLocale,
} from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { callApi } from "../../lib/api";
import { failureText, isDraftGone, POLL_MS } from "../document-editor/ai-draft-data";

export interface TestCasePlace {
  readonly ref: string;
  readonly process: ProcessKey;
}

const paramsOf = ({ ref, process }: TestCasePlace) => ({ ref, process });

export const testCaseBasisKey = ({ ref, process }: TestCasePlace) => [
  "test-case-draft-basis",
  ref,
  process,
];

/** What is open and what would be sent now, with the person's draft. Read anew whenever the page opens. */
export const testCaseBasisQuery = (place: TestCasePlace, locale: UiLocale) =>
  queryOptions({
    queryKey: [...testCaseBasisKey(place), locale],
    queryFn: ({ signal }) =>
      callApi(ROUTES.testCaseDraftBasis, { params: paramsOf(place), query: { locale }, signal }),
    staleTime: 0,
    gcTime: 0,
  });

export const testCaseDraftKey = (id: string) => ["test-case-draft", id];

export const testCaseDraftQuery = (id: string) =>
  queryOptions({
    queryKey: testCaseDraftKey(id),
    queryFn: ({ signal }) => callApi(ROUTES.testCaseDraft, { params: { id }, signal }),
    retry: (count, error) => !isDraftGone(error) && count < 2,
    refetchInterval: ({ state }) => (state.data?.state === "running" ? POLL_MS : false),
  });

/** `documents`: those the notice was made of, so that no other text goes out than it named. */
export const startTestCaseDraft = (
  place: TestCasePlace,
  { commit, documents }: Pick<TestCaseDraftBasis, "commit" | "documents">,
  locale: UiLocale,
) =>
  callApi(ROUTES.startTestCaseDraft, {
    params: paramsOf(place),
    body: {
      commit,
      named: sentDocuments(documents).sent.map(({ key }) => key),
      locale,
      confirmed: true,
    },
  });

/** Gone already is what was asked for. */
export const discardTestCaseDraft = (id: string) =>
  callApi(ROUTES.discardTestCaseDraft, { params: { id } }).catch((error: unknown) => {
    if (!isDraftGone(error)) throw error;
  });

/** The notice's two lists: every document whose text goes, and every one whose text does not, by name; one of a called process with that process. */
export function noticeOf(
  documents: readonly TestCaseDraftDocument[],
  t: TFunction,
  locale: UiLocale,
): {
  readonly sent: string[];
  readonly leftOut: { readonly what: string; readonly why: string }[];
} {
  const { sent, leftOut } = sentDocuments(documents);
  const processesOf = (names: readonly string[]) => ({
    count: names.length,
    process: new Intl.ListFormat(locale, { type: "conjunction" }).format(names),
  });
  const seen = new Map<string, number>();
  // Two documents may have one name: then they are numbered, so that both are read.
  const named = ({ name }: TestCaseDraftDocument) => {
    const number = (seen.get(name) ?? 0) + 1;
    seen.set(name, number);
    return number === 1 ? name : `${name} (${number})`;
  };
  return {
    sent: [
      t("testCases.notice.process"),
      ...sent.map((document) =>
        document.calledProcesses === undefined
          ? t("testCases.notice.document", { name: named(document) })
          : t("testCases.notice.documentCalled", {
              name: named(document),
              ...processesOf(document.calledProcesses),
            }),
      ),
    ],
    leftOut: leftOut.map((document) => ({
      what:
        document.calledProcesses === undefined
          ? t("testCases.notice.text", { name: named(document) })
          : t("testCases.notice.textCalled", {
              name: named(document),
              ...processesOf(document.calledProcesses),
            }),
      why: t(`testCases.notice.missing.${document.missing ?? "unreadable"}`),
    })),
  };
}

/** As for a document, but where that speaks of files and a note there are none here. */
export function testCaseFailure(t: TFunction, failure: DocumentDraftFailure): string {
  const { reason, scope = "draft" } = failure;
  if (reason === "budget" && scope === "draft") return t("testCases.failed.budget_draft");
  if (reason === "max_tokens" || reason === "refusal") return t(`testCases.failed.${reason}`);
  return failureText(t, failure);
}
