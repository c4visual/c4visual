/**
 * What happens to a document that loses its last `describes` line, because its step or its process goes (ADR-0049
 * §3, #562): it stays for the department or it is deleted. Both are mistakes a default would hide, so nothing is
 * preselected and saving waits for the answer. Shared by „Prozess löschen“ and the save of the process editor.
 */

import type { DocumentKey, LastLineAnswer } from "@c4visual/model";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { DialogSection } from "../../components/dialog-parts";
import { useContentLocale } from "../../i18n/use-locale";

/** A document the question is about. */
export interface AskedDocument {
  readonly key: DocumentKey;
  readonly name: string;
}

export type DocumentAnswer = "keep" | "remove";

/** The answers so far, by document. */
export type DocumentAnswers = Readonly<Partial<Record<DocumentKey, DocumentAnswer>>>;

/** The answer an operation carries, once every asked document has one; `undefined` before, or without a question. */
export function lastLineAnswer(
  asked: readonly DocumentKey[],
  answers: DocumentAnswers,
): LastLineAnswer | undefined {
  if (asked.length === 0 || asked.some((key) => answers[key] === undefined)) return undefined;
  const keep = asked.filter((key) => answers[key] === "keep");
  const remove = asked.filter((key) => answers[key] === "remove");
  return {
    ...(keep.length === 0 ? {} : { keepDocuments: keep }),
    ...(remove.length === 0 ? {} : { removeDocuments: remove }),
  };
}

export function LastDocumentsQuestion(props: {
  readonly documents: readonly AskedDocument[];
  readonly answers: DocumentAnswers;
  readonly onAnswer: (key: DocumentKey, answer: DocumentAnswer) => void;
  readonly disabled?: boolean;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  return (
    <DialogSection title={t("documents.last.title")}>
      <p className="m-0 text-[13px] text-text-2">{t("documents.last.help")}</p>
      {props.documents.map((document) => (
        <fieldset
          key={document.key}
          className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0"
          data-last-document={document.key}
        >
          <legend className="break-words p-0 font-semibold text-[13px]" lang={content}>
            {document.name}
          </legend>
          {(["keep", "remove"] as const).map((answer) => (
            <label key={answer} className="flex cursor-pointer items-center gap-2.5 text-[13px]">
              <input
                type="radio"
                name={`${id}-${document.key}`}
                checked={props.answers[document.key] === answer}
                disabled={props.disabled}
                onChange={() => props.onAnswer(document.key, answer)}
                className="size-4 shrink-0 accent-accent-fill"
              />
              {t(`documents.last.${answer}`)}
            </label>
          ))}
        </fieldset>
      ))}
    </DialogSection>
  );
}
