/**
 * The documents an interview starts from (#579, ADR-0017 update 2026-12-28), wherever an interview shows them: in the
 * lists, on the participant's start page and, with their places, beside the draft and before sending.
 */
import type { InterviewDocument, InterviewDraftPreview } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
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

/** What the assistant will read, by name, before the person begins. */
export function ParticipantDocuments(props: {
  readonly documents: readonly InterviewDocument[] | undefined;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  if (!props.documents?.length) return null;
  return (
    <section className="flex flex-col gap-2 border-border border-t pt-4">
      <h3 className="font-semibold text-sm">{t("interview.participant.documentsTitle")}</h3>
      <ul className="m-0 list-disc space-y-1 pl-5 text-sm">
        {props.documents.map(({ document, name }) => (
          <li key={document} data-document={document} className="break-words">
            {name ? <span lang={content}>{name}</span> : t("interview.participant.documentGone")}
          </li>
        ))}
      </ul>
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
