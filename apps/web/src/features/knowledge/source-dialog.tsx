/**
 * Names a knowledge source and asks its two questions (ADR-0053 §6), or changes both. The questions stand in the same dialog, because without them nothing
 * comes in, and the "no" on AI has to be an answer somebody gave.
 */
import {
  KNOWLEDGE_PUBLISHERS,
  KNOWLEDGE_SOURCE_KINDS,
  type KnowledgeSource,
  type KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import { type CompanyModel, type ElementKey, elementsOfKind } from "@c4visual/model";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DialogAnswer,
  DialogNote,
  DialogSection,
  LONG_DIALOG,
  LONG_DIALOG_BODY,
  useFirstMissing,
} from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { cn } from "../../lib/utils";
import { FieldError, fieldClass } from "../edit/fields";
import { NOTHING_SEEN } from "./as-seen";
import { AnsweredNote, NoIsSaid, useSeenForm } from "./changed-since";
import { AnsweredSince, saysOtherAnswers, useKnowledgeWrites } from "./knowledge-data";
import { languageName } from "./language-name";
import { Field, givenAnswers, KnowledgeQuestions } from "./questions";

const LANGUAGES = ["de", "en"] as const;

/** The button on the card of a new source that brings its content in. */
const BRINGS_IN = {
  files: "knowledge.files.bringIn",
  wiki: "knowledge.site.read",
  dictionary: "knowledge.dictionary.bringIn",
} as const;

/** What the dialog offers; another number that is stored is offered, too. */
const OUTDATED_CHOICES = [3, 6, 12, 24, 36, 60];

export function SourceDialog(props: {
  readonly currentRef: string;
  readonly model: CompanyModel;
  readonly element: ElementKey;
  readonly source: KnowledgeSource | undefined;
  /** Whether a dictionary may be named here: only for a system, and only one. */
  readonly takesDictionary: boolean;
  /** Whether content can come in now. */
  readonly container: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const id = useId();
  const { save } = useKnowledgeWrites();
  /** Set once it is named: trying again does not name it a second time. */
  const [stored, setStored] = useState(props.source?.id);
  const form = useSeenForm(props.source);
  const { facts, answers, touched } = form;
  const [tried, setTried] = useState(0);
  const body = useFirstMissing(tried);
  const set = form.setFacts;
  // A dictionary stays one, and no other source becomes one: what came in is stored in another way.
  const kinds = KNOWLEDGE_SOURCE_KINDS.filter((kind) =>
    props.source === undefined
      ? kind !== "dictionary" || props.takesDictionary
      : (kind === "dictionary") === (props.source.details?.kind === "dictionary"),
  );
  const choose = (kind: KnowledgeSourceFacts["kind"]) => {
    const suggested = t("knowledge.dictionary.name");
    if (kind === "dictionary" && facts.name.trim() === "") set({ kind, name: suggested });
    else if (kind !== "dictionary" && facts.name === suggested) set({ kind, name: "" });
    else set({ kind });
  };
  const missing = (value: string) =>
    tried > 0 && value.trim() === "" ? t("knowledge.dialog.required") : undefined;
  const busy = save.isPending;
  const { live, maintenance } = props.source?.details ?? {};
  const hasContent = live != null || maintenance?.open != null;

  const submit = () => {
    setTried((times) => times + 1);
    const given = givenAnswers(facts.kind, answers);
    const no = form.no();
    if (facts.name.trim() === "" || given === undefined) {
      if (stored === undefined || no === undefined) return;
      form.forget();
      // Back to the field that is still empty: it was locked for a moment.
      const onSettled = () => setTried((times) => times + 1);
      save.mutate({ whole: undefined, id: stored, no }, { onSettled });
      return;
    }
    form.forget();
    const seen = form.seen();
    const whole = {
      ref: props.currentRef,
      element: props.element,
      // Only without a stored source it is named: whatever else is missing, a second one would be wrong.
      source: stored === undefined ? undefined : { id: stored, seen: seen ?? NOTHING_SEEN },
      facts: { ...facts, name: facts.name.trim() },
      answers: given,
      touched,
      no,
    };
    save.mutate(
      {
        whole,
        onStep: ({ id: named, seen: now }) => {
          setStored(named);
          form.saw(now);
        },
      },
      { onSuccess: props.onClose, onError: form.refused },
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
      <DialogContent className={cn(LONG_DIALOG, "w-[640px]")}>
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>
            {t(props.source === undefined ? "knowledge.add" : "knowledge.dialog.edit")}
          </DialogTitle>
          <DialogDescription>{t("knowledge.dialog.help")}</DialogDescription>
        </div>
        <div ref={body} className={cn(LONG_DIALOG_BODY, "flex flex-col gap-5 px-[18px] py-4")}>
          {props.source === undefined && (
            <DialogNote>
              {props.container
                ? t(`knowledge.dialog.next.${facts.kind}`, { button: t(BRINGS_IN[facts.kind]) })
                : t("knowledge.waits")}
            </DialogNote>
          )}
          <DialogSection title={t("knowledge.dialog.source")}>
            <Field id={`${id}-name`} label={t("knowledge.field.name")} required>
              <input
                id={`${id}-name`}
                required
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
                    choose(event.currentTarget.value as KnowledgeSourceFacts["kind"])
                  }
                  className={fieldClass(undefined, "min-h-10 px-2")}
                >
                  {kinds.map((kind) => (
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
              help={t(
                facts.kind === "dictionary"
                  ? "knowledge.dialog.outdatedHelpDictionary"
                  : "knowledge.dialog.outdatedHelp",
              )}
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
          <KnowledgeQuestions
            of={facts.kind}
            answers={answers}
            tried={tried > 0}
            busy={busy}
            onChange={form.setAnswers}
          />
        </div>
        {form.since !== undefined && (
          <AnsweredNote
            since={form.since}
            title={t("knowledge.since.notSaved")}
            of={undefined}
            model={props.model}
          >
            {t("knowledge.since.saveAgain")}
          </AnsweredNote>
        )}
        {save.isError && !(save.error instanceof AnsweredSince) && (
          <DialogAnswer>
            <DialogNote role="alert">
              {t(
                isOutcomeUnknown(save.error)
                  ? "shell.unknown.list"
                  : saysOtherAnswers(save.error)
                    ? "knowledge.since.notLoaded"
                    : save.error instanceof ApiRequestError && save.error.code === "not_found"
                      ? "knowledge.error.gone"
                      : "knowledge.error.save",
              )}
            </DialogNote>
          </DialogAnswer>
        )}
        {form.isNoSaid && !busy && (
          <NoIsSaid
            // Of the steps after it some may be saved: the note above says what is not.
            isUnsure={save.variables?.whole !== undefined}
            rest={t("knowledge.since.nothingElse")}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || form.isPaused}>
            {t("knowledge.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
