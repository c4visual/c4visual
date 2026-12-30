/**
 * The two questions of ADR-0053 §6: on what basis the company keeps a copy, and whether excerpts may go to an AI. Asked when a source is named, and
 * again with each file of a dictionary.
 */
import {
  KNOWLEDGE_BASES,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { choiceClass, FieldError, fieldClass, LABEL } from "../edit/fields";
import type { KnowledgeAnswers } from "./knowledge-data";

/** What stands in the form, also when nothing is chosen yet. */
export type TypedAnswers = Omit<KnowledgeAnswers, "basis"> & {
  readonly basis: KnowledgeAnswers["basis"] | "";
};

export const answersOf = (source: KnowledgeSource | undefined): TypedAnswers => ({
  basis: source?.details?.maintenance?.basis?.basis ?? "",
  text: source?.details?.maintenance?.basis?.text ?? "",
  ai: source?.ai ?? false,
});

/** The own database is a basis for a dictionary only, an own document for everything else. */
const basesOf = (kind: KnowledgeSourceFacts["kind"]) =>
  KNOWLEDGE_BASES.filter((basis) => basis !== (kind === "dictionary" ? "own" : "own-database"));

/** The answers when both are given. */
export function givenAnswers(
  kind: KnowledgeSourceFacts["kind"],
  { basis, text, ai }: TypedAnswers,
): KnowledgeAnswers | undefined {
  if (basis === "" || !basesOf(kind).includes(basis) || text.trim() === "") return undefined;
  return { basis, text: text.trim(), ai };
}

/** For the body of a form. `tries`: how often somebody wanted to go on; each time the first field that stops them gets the focus and comes into sight. */
export function useFirstMissing(tries: number) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tries > 0) body.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tries]);
  return body;
}

interface QuestionProps {
  readonly of: KnowledgeSourceFacts["kind"];
  readonly answers: TypedAnswers;
  /** Whether somebody has tried to go on: only then a missing answer is marked. */
  readonly tried: boolean;
  readonly busy: boolean;
  readonly onChange: (answers: TypedAnswers) => void;
}

export function BasisQuestion(props: QuestionProps) {
  const { t } = useTranslation();
  const id = useId();
  const { answers, tried, busy, onChange } = props;
  const { text } = answers;
  const bases = basesOf(props.of);
  const isDictionary = props.of === "dictionary";
  const basis = answers.basis !== "" && bases.includes(answers.basis) ? answers.basis : "";
  const missing = (value: string) =>
    tried && value.trim() === "" ? t("knowledge.dialog.required") : undefined;
  return (
    <DialogSection title={t("knowledge.dialog.basis")}>
      <Field id={`${id}-basis`} label={t("knowledge.field.basis")} required>
        <select
          id={`${id}-basis`}
          required
          value={basis}
          disabled={busy}
          aria-invalid={missing(basis) !== undefined}
          aria-describedby={missing(basis) === undefined ? undefined : `${id}-basis-error`}
          onChange={(event) =>
            onChange({ ...answers, basis: event.currentTarget.value as TypedAnswers["basis"] })
          }
          className={fieldClass(missing(basis), "min-h-10 px-2")}
        >
          <option value="">{t("knowledge.choose")}</option>
          {bases.map((one) => (
            <option key={one} value={one}>
              {t(`knowledge.basis.${one}`)}
            </option>
          ))}
        </select>
        <FieldError id={`${id}-basis-error`} text={missing(basis)} />
      </Field>
      <Field
        id={`${id}-text`}
        label={t("knowledge.field.basisText")}
        required
        help={t(
          isDictionary ? "knowledge.dictionary.basisTextHelp" : "knowledge.field.basisTextHelp",
        )}
      >
        <textarea
          id={`${id}-text`}
          required
          rows={2}
          maxLength={2000}
          value={text}
          disabled={busy}
          aria-invalid={missing(text) !== undefined}
          aria-describedby={`${id}-text-help${missing(text) === undefined ? "" : ` ${id}-text-error`}`}
          onChange={(event) => onChange({ ...answers, text: event.currentTarget.value })}
          className={fieldClass(missing(text), "px-2.5 py-2")}
        />
        <FieldError id={`${id}-text-error`} text={missing(text)} />
      </Field>
      {isDictionary && <DialogNote>{t("knowledge.dictionary.contract")}</DialogNote>}
      <DialogNote>{t("knowledge.dialog.noAdvice")}</DialogNote>
    </DialogSection>
  );
}

export function KnowledgeQuestions(props: QuestionProps) {
  const { t } = useTranslation();
  const id = useId();
  const { answers, busy, onChange } = props;
  const { ai } = answers;
  return (
    <>
      <BasisQuestion {...props} />
      <DialogSection title={t("knowledge.dialog.ai")}>
        <div
          role="radiogroup"
          aria-label={t("knowledge.dialog.ai")}
          aria-describedby={`${id}-ai-help`}
          className="flex flex-wrap gap-2"
        >
          {[false, true].map((answer) => (
            <label key={String(answer)} className={choiceClass(ai === answer)}>
              <input
                type="radio"
                name={`${id}-ai`}
                className="sr-only"
                checked={ai === answer}
                disabled={busy}
                onChange={() => onChange({ ...answers, ai: answer })}
              />
              {t(answer ? "knowledge.ai.yes" : "knowledge.ai.no")}
            </label>
          ))}
        </div>
        <DialogNote id={`${id}-ai-help`}>{t("knowledge.dialog.aiHelp")}</DialogNote>
      </DialogSection>
    </>
  );
}

export function Field(props: {
  readonly id: string;
  readonly label: string;
  /** Says so beside the label. A screen reader hears it from `required` of the control itself. */
  readonly required?: boolean | undefined;
  readonly help?: string | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <label htmlFor={props.id} className={LABEL}>
          {props.label}
        </label>
        {props.required && (
          <span aria-hidden="true" className="text-text-muted text-xs">
            {t("knowledge.dialog.mandatory")}
          </span>
        )}
      </div>
      {props.children}
      {props.help !== undefined && (
        <span id={`${props.id}-help`} className="text-text-muted text-xs leading-[18px]">
          {props.help}
        </span>
      )}
    </div>
  );
}
