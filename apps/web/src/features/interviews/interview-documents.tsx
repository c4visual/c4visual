/**
 * The documents an interview starts from (#579, ADR-0017 update 2026-12-28), wherever an interview shows them: in the
 * lists, on the participant's start page and, with their places, beside the draft and before sending.
 */
import {
  INTERVIEW_DOCUMENT_LIMITS,
  type InterviewDocument,
  type InterviewDraftPreview,
} from "@c4visual/api-contract";
import type { DocumentKey } from "@c4visual/model";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { useContentLocale } from "../../i18n/use-locale";
import { Panel } from "../views/ui/panel";
import { interviewPreviewNames } from "./draft-names";

/** „Interview zu 3 Anleitungen“ under a row's department; nothing for an interview without documents. */
export function DocumentsLine(props: {
  readonly documents: readonly InterviewDocument[] | undefined;
}) {
  const { t } = useTranslation();
  if (!props.documents?.length) return null;
  return (
    <span className="text-text-2 text-xs" data-interview-documents={props.documents.length}>
      {t("interview.invitations.documentsLine", { count: props.documents.length })}
    </span>
  );
}

/** Which of the invitation's documents are read, as the person ticks them before the interview begins. */
export interface DocumentChoice {
  /** The documents to read; `undefined` without any choice to make. */
  readonly read: readonly DocumentKey[] | undefined;
  /** The size of all their texts when it is over the limit: the person leaves one out first. */
  readonly tooLong: number | undefined;
  readonly toggle: (document: string) => void;
}

/** The choice on the start page: everything that can be read, until the person takes something out. */
export function useDocumentChoice(
  documents: readonly InterviewDocument[] | undefined,
): DocumentChoice {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const read = documents?.filter(
    ({ document, bytes }) => typeof bytes === "number" && !left.has(document),
  );
  const size = read?.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0) ?? 0;
  // A server that sends no sizes offers no choice.
  const offered = documents?.some(({ bytes }) => bytes !== undefined) === true;
  return {
    read: offered ? read?.map(({ document }) => document) : undefined,
    tooLong: size > INTERVIEW_DOCUMENT_LIMITS.textBytes ? size : undefined,
    toggle: (document) =>
      setLeft((before) => {
        const next = new Set(before);
        if (!next.delete(document)) next.add(document);
        return next;
      }),
  };
}

/** What the assistant will read, by name, before the person begins; with `choice` they may leave some out. */
export function ParticipantDocuments(props: {
  readonly documents: readonly InterviewDocument[] | undefined;
  readonly choice?: DocumentChoice | undefined;
  readonly disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  if (!props.documents?.length) return null;
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const kilobytes = (bytes: number) => number.format(Math.ceil(bytes / 1000));
  const choice = props.choice?.read === undefined ? undefined : props.choice;
  const nameOf = ({ name }: InterviewDocument) =>
    name ? <span lang={content}>{name}</span> : t("interview.participant.documentGone");
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2 border-border border-t pt-4"
    >
      <h3 id={`${id}-title`} className="font-semibold text-sm">
        {t("interview.participant.documentsTitle")}
      </h3>
      {choice === undefined ? (
        <ul className="m-0 list-disc space-y-1 pl-5 text-sm">
          {props.documents.map((entry) => (
            <li key={entry.document} data-document={entry.document} className="break-words">
              {nameOf(entry)}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col p-0 text-sm">
            {props.documents.map((entry) => {
              const unreadable = typeof entry.bytes !== "number";
              const why = `${id}-${entry.document}`;
              return (
                <li key={entry.document} data-document={entry.document}>
                  <label className="flex min-h-9 items-start gap-2.5 py-1.5">
                    <input
                      type="checkbox"
                      className="mt-1 accent-accent"
                      checked={choice.read?.includes(entry.document) === true}
                      disabled={unreadable || props.disabled}
                      aria-describedby={unreadable ? why : undefined}
                      onChange={() => choice.toggle(entry.document)}
                    />
                    <span className="min-w-0 break-words">
                      {nameOf(entry)}
                      {unreadable && (
                        <span id={why} className="block text-[13px] text-text-3">
                          {t("interview.participant.documentUnreadable")}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="text-[13px] text-text-2">{t("interview.participant.documentsLeaveOut")}</p>
          {choice.tooLong !== undefined && (
            <DialogNote role="alert">
              {t("interview.participant.documentsTooLong", {
                size: kilobytes(choice.tooLong),
                maxSize: kilobytes(INTERVIEW_DOCUMENT_LIMITS.textBytes),
              })}
            </DialogNote>
          )}
        </>
      )}
      <p className="text-[13px] text-text-3">{t("interview.participant.documentsHint")}</p>
    </section>
  );
}

/**
 * Where each document is in the draft, those without a place included. The person changes it in the conversation, like
 * every other part of the draft; there is no form for it.
 */
export function InterviewDocumentPlaces(props: { readonly preview: InterviewDraftPreview }) {
  const { t } = useTranslation();
  const { documents } = props.preview;
  if (!documents?.length) return null;
  const { names, steps } = interviewPreviewNames(props.preview);
  return (
    <Panel title={t("interview.documents.places")}>
      <ul className="m-0 list-disc space-y-2 break-words py-[18px] pr-[18px] pl-9 text-[13px] leading-5">
        {documents.flatMap(({ document, name, describes }) =>
          describes.length === 0
            ? [
                <li key={document} data-document={document}>
                  {t("interview.documents.place.none", { document: name })}
                </li>,
              ]
            : describes.map(({ process, step }) => (
                <li key={`${document} ${process} ${step ?? ""}`} data-document={document}>
                  {step === undefined
                    ? t("interview.documents.place.process", {
                        document: name,
                        process: names[process] ?? t("interview.chat.unknownName"),
                      })
                    : t("interview.documents.place.step", {
                        document: name,
                        process: names[process] ?? t("interview.chat.unknownName"),
                        step: steps[process]?.[step] ?? t("interview.chat.unnamedStep"),
                      })}
                </li>
              )),
        )}
      </ul>
    </Panel>
  );
}
