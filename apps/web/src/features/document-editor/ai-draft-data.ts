/** What the page of a draft by the AI (#577) asks the server, and what it says when the server refuses. */
import {
  type DocumentDraft,
  DocumentDraftBudgetDetails,
  type DocumentDraftFailure,
  DocumentDraftFullDetails,
  type DocumentDraftSubject,
  InvalidDraftFileDetails,
  PayloadTooLargeDetails,
  ROUTES,
  routeUrl,
} from "@c4visual/api-contract";
import type { CompanyModel, DocumentTarget, ProcessKey } from "@c4visual/model";
import { queryOptions } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ApiRequestError, callApi, isOutcomeUnknown } from "../../lib/api";
import { stepChoices } from "../documents/link-document";
import type { Compiled } from "../views/compiled";
import { findElement, nameOf } from "../views/text";

/** How often the page asks whether a running draft is ready. */
export const POLL_MS = 2_000;

export const documentDraftsQuery = queryOptions({
  queryKey: ["document-drafts"],
  queryFn: ({ signal }) => callApi(ROUTES.documentDrafts, { signal }),
  staleTime: 0,
});

export const documentDraftKey = (id: string) => ["document-draft-by-ai", id];

export const documentDraftQuery = (id: string) =>
  queryOptions({
    queryKey: documentDraftKey(id),
    queryFn: ({ signal }) => callApi(ROUTES.documentDraft, { params: { id }, signal }),
    refetchInterval: ({ state }) => (state.data?.state === "running" ? POLL_MS : false),
  });

export const isDraftGone = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "document_draft_not_found";

export const isConflict = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "conflict";

/** Where a picture of a draft is served until the text is saved. */
export const draftPictureUrl = (id: string, hash: string) =>
  routeUrl(ROUTES.documentDraftPicture, { params: { id, hash } });

/** Everything a draft shows of its files, each picture once. */
export const picturesOfDraft = (draft: Pick<DocumentDraft, "files">) => {
  const seen = new Set<string>();
  return draft.files.flatMap(({ name, pictures }) =>
    pictures.flatMap((picture, index) => {
      if (seen.has(picture.hash)) return [];
      seen.add(picture.hash);
      return [{ ...picture, file: name, number: index + 1 }];
    }),
  );
};

/** The address of the page a draft belongs to: where it is written for, or the document it revises. */
export function placeSearch(subject: DocumentDraftSubject): {
  readonly process?: ProcessKey;
  readonly step?: string;
  readonly about?: DocumentTarget["target"];
} {
  if ("document" in subject) return {};
  const { target, step } = subject;
  return target.startsWith("process:")
    ? { process: target as ProcessKey, ...(step === undefined ? {} : { step }) }
    : { about: target };
}

/** What a draft is about, in words of the version shown, which may not have it any more. */
export function subjectName(compiled: Compiled, subject: DocumentDraftSubject): string {
  const { model } = compiled;
  if ("document" in subject) return nameOf(model, subject.document);
  const step =
    subject.step === undefined ? undefined : stepName(compiled, subject.target, subject.step);
  return [nameOf(model as CompanyModel, subject.target), step].filter(Boolean).join(" · ");
}

function stepName(compiled: Compiled, target: string, step: string): string {
  const process = findElement(compiled.model, target);
  return (
    (process?.kind === "process"
      ? stepChoices(process, compiled.stepSequences).find(({ id }) => id === step)?.name
      : undefined) ?? step
  );
}

export function failureText(
  t: TFunction,
  { reason, scope = "draft" }: DocumentDraftFailure,
): string {
  return reason === "budget"
    ? t(`documents.aiDraft.failed.budget_${scope}`)
    : t(`documents.aiDraft.failed.${reason}`);
}

const MIB = 1024 * 1024;

/** The same for a save; {@link draftProblem} is also about what is only read. */
export const draftSaveProblem = (
  t: TFunction,
  error: unknown,
  then: "again" | "list" | "page",
  name?: string,
): string => (isOutcomeUnknown(error) ? t(`shell.unknown.${then}`) : draftProblem(t, error, name));

/** Why a file was not taken or a draft did not start. `name`: the file it is about. */
export function draftProblem(t: TFunction, error: unknown, name = ""): string {
  const say = (
    key: "changed" | "type" | "failed" | "gone" | "goneSubject" | "forbidden" | "off" | "session",
  ) => t(`documents.aiDraft.errors.${key}`, { name });
  if (!(error instanceof ApiRequestError)) return say("failed");
  switch (error.code) {
    case "invalid_draft_file": {
      const details = InvalidDraftFileDetails.safeParse(error.details);
      if (!details.success) return say("type");
      return "word" in details.data
        ? t("documents.aiDraft.errors.word", {
            name,
            why: t(`wordImport.errors.${details.data.word}`),
          })
        : t(`documents.aiDraft.errors.${details.data.reason}`, { name });
    }
    case "payload_too_large": {
      const details = PayloadTooLargeDetails.safeParse(error.details);
      return details.success ? tooLarge(t, name, details.data.maxBytes) : say("failed");
    }
    case "document_draft_full": {
      const details = DocumentDraftFullDetails.safeParse(error.details);
      if (!details.success) return say("failed");
      const { limit, max } = details.data;
      return t(`documents.aiDraft.errors.full_${limit}`, {
        name,
        max: limit === "sent_bytes" ? Math.floor(max / MIB) : max,
      });
    }
    case "ai_budget_exhausted": {
      const details = DocumentDraftBudgetDetails.safeParse(error.details);
      return t(`documents.aiDraft.blocked.${details.success ? details.data.scope : "month"}`);
    }
    case "ai_unavailable":
      return say("off");
    case "document_draft_not_found":
      return say("gone");
    case "element_not_found":
    case "ref_not_found":
    case "invalid_edit":
      return say("goneSubject");
    case "conflict":
      return say("changed");
    case "forbidden":
      return say("forbidden");
    case "unauthenticated":
      return say("session");
    default:
      return say("failed");
  }
}

export const tooLarge = (t: TFunction, name: string, maxBytes: number) =>
  t("documents.aiDraft.errors.tooLarge", { name, max: Math.floor(maxBytes / MIB) });
