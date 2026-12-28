/**
 * Names a knowledge source and asks its two questions (ADR-0053 §6), or changes both. The questions stand in the same dialog, because without them nothing
 * comes in, and the "no" on AI has to be an answer somebody gave.
 */
import {
  KNOWLEDGE_BASES,
  KNOWLEDGE_OUTDATED_MONTHS,
  KNOWLEDGE_PUBLISHERS,
  KNOWLEDGE_SOURCE_KINDS,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import { type CompanyModel, type ElementKey, elementsOfKind } from "@c4visual/model";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { choiceClass, FieldError, fieldClass, LABEL } from "../edit/fields";
import { factsOf, type KnowledgeAnswers, useKnowledgeWrites } from "./knowledge-data";

const LANGUAGES = ["de", "en"] as const;

const NEW: KnowledgeSourceFacts = {
  name: "",
  kind: "files",
  publisher: "vendor",
  version: null,
  language: null,
  licence: null,
  rightsHolder: null,
  responsible: null,
  ended: false,
  outdatedMonths: KNOWLEDGE_OUTDATED_MONTHS,
};

/** What the dialog offers; another number that is stored is offered, too. */
const OUTDATED_CHOICES = [3, 6, 12, 24, 36, 60];

export function SourceDialog(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly element: ElementKey;
  readonly source: KnowledgeSource | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const id = useId();
  const { save } = useKnowledgeWrites();
  const [stored, setStored] = useState(props.source);
  const [facts, setFacts] = useState(
    () => (props.source === undefined ? undefined : factsOf(props.source)) ?? NEW,
  );
  const [basis, setBasis] = useState<KnowledgeAnswers["basis"] | "">(
    props.source?.details?.maintenance?.basis?.basis ?? "",
  );
  const [text, setText] = useState(props.source?.details?.maintenance?.basis?.text ?? "");
  const [ai, setAi] = useState(props.source?.ai ?? false);
  /** How often „Speichern“ was pressed: each time the first missing field gets the focus. */
  const [tried, setTried] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tried > 0) body.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tried]);
  const set = (next: Partial<KnowledgeSourceFacts>) => setFacts((was) => ({ ...was, ...next }));
  const missing = (value: string) =>
    tried > 0 && value.trim() === "" ? t("knowledge.dialog.required") : undefined;
  const busy = save.isPending;
  const { live, maintenance } = props.source?.details ?? {};
  const hasContent = live != null || maintenance?.open != null;

  const submit = () => {
    setTried((times) => times + 1);
    if (facts.name.trim() === "" || basis === "" || text.trim() === "") return;
    save.mutate(
      {
        ref: props.currentRef,
        element: props.element,
        source: stored,
        facts: { ...facts, name: facts.name.trim() },
        answers: { basis, text: text.trim(), ai },
        onStep: setStored,
      },
      { onSuccess: props.onClose },
    );
  };

  const textField = (name: "version" | "licence" | "rightsHolder", help?: string): ReactNode => (
    <Field id={`${id}-${name}`} label={t(`knowledge.field.${name}`)} help={help}>
      <input
        id={`${id}-${name}`}
        type="text"
        maxLength={255}
        value={facts[name] ?? ""}
        disabled={busy}
        aria-describedby={help === undefined ? undefined : `${id}-${name}-help`}
        onChange={(event) =>
          set({
            [name]: event.currentTarget.value.trim() === "" ? null : event.currentTarget.value,
          })
        }
        className={fieldClass(undefined, "min-h-10 px-2.5")}
      />
    </Field>
  );
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const answering = (["department", "role"] as const).map((kind) => ({
    kind,
    elements: [...elementsOfKind(props.model, kind)].sort((a, b) => compare(a.name, b.name)),
  }));

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogContent className="w-[640px]">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>
            {t(props.source === undefined ? "knowledge.add" : "knowledge.dialog.edit")}
          </DialogTitle>
          <DialogDescription>{t("knowledge.dialog.help")}</DialogDescription>
        </div>
        <div ref={body} className="flex max-h-[65vh] flex-col gap-5 overflow-y-auto px-[18px] py-4">
          <DialogSection title={t("knowledge.dialog.source")}>
            <Field id={`${id}-name`} label={t("knowledge.field.name")}>
              <input
                id={`${id}-name`}
                type="text"
                maxLength={120}
                value={facts.name}
                disabled={busy}
                aria-invalid={missing(facts.name) !== undefined}
                aria-describedby={
                  missing(facts.name) === undefined ? undefined : `${id}-name-error`
                }
                onChange={(event) => set({ name: event.currentTarget.value })}
                className={fieldClass(missing(facts.name), "min-h-10 px-2.5")}
              />
              <FieldError id={`${id}-name-error`} text={missing(facts.name)} />
            </Field>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              <Field
                id={`${id}-kind`}
                label={t("knowledge.field.kind")}
                help={hasContent ? t("knowledge.dialog.kindStays") : undefined}
              >
                <select
                  id={`${id}-kind`}
                  value={facts.kind}
                  disabled={busy || hasContent}
                  aria-describedby={hasContent ? `${id}-kind-help` : undefined}
                  onChange={(event) =>
                    set({ kind: event.currentTarget.value as KnowledgeSourceFacts["kind"] })
                  }
                  className={fieldClass(undefined, "min-h-10 px-2")}
                >
                  {KNOWLEDGE_SOURCE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`knowledge.kind.${kind}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id={`${id}-publisher`} label={t("knowledge.field.publisher")}>
                <select
                  id={`${id}-publisher`}
                  value={facts.publisher}
                  disabled={busy}
                  onChange={(event) =>
                    set({
                      publisher: event.currentTarget.value as KnowledgeSourceFacts["publisher"],
                    })
                  }
                  className={fieldClass(undefined, "min-h-10 px-2")}
                >
                  {KNOWLEDGE_PUBLISHERS.map((publisher) => (
                    <option key={publisher} value={publisher}>
                      {t(`knowledge.publisher.${publisher}`)}
                    </option>
                  ))}
                </select>
              </Field>
              {textField("version")}
              <Field id={`${id}-language`} label={t("knowledge.field.language")}>
                <select
                  id={`${id}-language`}
                  value={facts.language ?? ""}
                  disabled={busy}
                  onChange={(event) => set({ language: event.currentTarget.value || null })}
                  className={fieldClass(undefined, "min-h-10 px-2")}
                >
                  <option value="">{t("knowledge.unknown")}</option>
                  {[
                    ...new Set([
                      ...LANGUAGES,
                      ...(facts.language === null ? [] : [facts.language]),
                    ]),
                  ].map((language) => (
                    <option key={language} value={language}>
                      {languageName(language, locale)}
                    </option>
                  ))}
                </select>
              </Field>
              {textField("licence")}
              {textField("rightsHolder")}
            </div>
            <Field id={`${id}-responsible`} label={t("knowledge.field.responsible")}>
              <select
                id={`${id}-responsible`}
                value={facts.responsible ?? ""}
                disabled={busy}
                onChange={(event) =>
                  set({ responsible: (event.currentTarget.value || null) as ElementKey | null })
                }
                className={fieldClass(undefined, "min-h-10 px-2")}
              >
                <option value="">{t("knowledge.unknown")}</option>
                {facts.responsible !== null &&
                  !answering.some(({ elements }) =>
                    elements.some(({ key }) => key === facts.responsible),
                  ) && <option value={facts.responsible}>{t("knowledge.notHere")}</option>}
                {answering.map(({ kind, elements }) => (
                  <optgroup key={kind} label={t(`knowledge.responsible.${kind}`)}>
                    {elements.map(({ key, name }) => (
                      <option key={key} value={key} lang={content}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </Field>
            <Field
              id={`${id}-outdated`}
              label={t("knowledge.field.outdated")}
              help={t("knowledge.dialog.outdatedHelp")}
            >
              <select
                id={`${id}-outdated`}
                value={facts.outdatedMonths}
                disabled={busy}
                aria-describedby={`${id}-outdated-help`}
                onChange={(event) => set({ outdatedMonths: Number(event.currentTarget.value) })}
                className={fieldClass(undefined, "min-h-10 px-2")}
              >
                {[...new Set([...OUTDATED_CHOICES, facts.outdatedMonths])]
                  .sort((a, b) => a - b)
                  .map((months) => (
                    <option key={months} value={months}>
                      {t("knowledge.months", { count: months })}
                    </option>
                  ))}
              </select>
            </Field>
            {props.source !== undefined && (
              <label className="flex min-h-10 items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={facts.ended}
                  disabled={busy}
                  onChange={(event) => set({ ended: event.currentTarget.checked })}
                />
                {t("knowledge.field.ended")}
              </label>
            )}
          </DialogSection>
          <DialogNote>{t("knowledge.dialog.everyone")}</DialogNote>
          <DialogSection title={t("knowledge.dialog.basis")}>
            <Field id={`${id}-basis`} label={t("knowledge.field.basis")}>
              <select
                id={`${id}-basis`}
                value={basis}
                disabled={busy}
                aria-invalid={missing(basis) !== undefined}
                aria-describedby={missing(basis) === undefined ? undefined : `${id}-basis-error`}
                onChange={(event) =>
                  setBasis(event.currentTarget.value as KnowledgeAnswers["basis"] | "")
                }
                className={fieldClass(missing(basis), "min-h-10 px-2")}
              >
                <option value="">{t("knowledge.choose")}</option>
                {KNOWLEDGE_BASES.map((one) => (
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
              help={t("knowledge.field.basisTextHelp")}
            >
              <textarea
                id={`${id}-text`}
                rows={2}
                maxLength={2000}
                value={text}
                disabled={busy}
                aria-invalid={missing(text) !== undefined}
                aria-describedby={`${id}-text-help${missing(text) === undefined ? "" : ` ${id}-text-error`}`}
                onChange={(event) => setText(event.currentTarget.value)}
                className={fieldClass(missing(text), "px-2.5 py-2")}
              />
              <FieldError id={`${id}-text-error`} text={missing(text)} />
            </Field>
            <DialogNote>{t("knowledge.dialog.noAdvice")}</DialogNote>
          </DialogSection>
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
                    onChange={() => setAi(answer)}
                  />
                  {t(answer ? "knowledge.ai.yes" : "knowledge.ai.no")}
                </label>
              ))}
            </div>
            <DialogNote id={`${id}-ai-help`}>{t("knowledge.dialog.aiHelp")}</DialogNote>
          </DialogSection>
          {save.isError && (
            <DialogNote role="alert">
              {t(
                save.error instanceof ApiRequestError && save.error.code === "not_found"
                  ? "knowledge.error.gone"
                  : "knowledge.error.save",
              )}
            </DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            {t("knowledge.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field(props: {
  readonly id: string;
  readonly label: string;
  readonly help?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={props.id} className={LABEL}>
        {props.label}
      </label>
      {props.children}
      {props.help !== undefined && (
        <span id={`${props.id}-help`} className="text-text-muted text-xs leading-[18px]">
          {props.help}
        </span>
      )}
    </div>
  );
}

export function languageName(language: string, locale: string): string {
  return (
    new Intl.DisplayNames(locale, { type: "language", fallback: "code" }).of(language) ?? language
  );
}
