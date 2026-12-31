/** What somebody else has changed since a person saw it, from what to what, and how a window goes on after such a refusal (#943, #1015). */
import type { KnowledgeSource } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { HistoryIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogAnswer, DialogNote } from "../../components/dialog-parts";
import { useLocale } from "../../i18n/use-locale";
import { findElement } from "../views/text";
import {
  type AsSeen,
  asSeen,
  changedSince,
  factsOf,
  holds,
  NEW_FACTS,
  rebased,
  type SeenField,
  type SeenForm,
} from "./as-seen";
import { AnsweredSince, type SaidNo } from "./knowledge-data";
import { languageName } from "./language-name";
import { answersOf } from "./questions";

export interface Change {
  readonly what: string;
  readonly before: string;
  readonly now: string;
}

/** One line for each, since „Nein“ and „Ja“ stand in the same place and are read over; `children` says how it goes on. */
export function Changes(props: { readonly all: readonly Change[]; readonly children: ReactNode }) {
  return (
    <div data-knowledge-answers-changed="">
      {props.all.map((change) => (
        <p key={change.what} className="m-0 break-words">
          <Trans
            i18nKey="knowledge.state.answerChanged"
            values={change}
            components={{ b: <strong /> }}
            // What somebody typed may have a „<“ in it.
            tOptions={{ interpolation: { escapeValue: true } }}
            shouldUnescape
          />
        </p>
      ))}
      <p className="m-0">{props.children}</p>
    </div>
  );
}

/** Long enough for the second half of a double click, short enough for whoever has read the note. */
const PAUSE_MS = 1000;

/** `true` for a moment after `since` came: a second click that was meant for the first one must not confirm what stands there now. */
export function usePause(since: unknown): boolean {
  const [over, setOver] = useState<unknown>();
  useEffect(() => {
    if (!since) {
      setOver(undefined);
      return;
    }
    const timer = setTimeout(() => setOver(() => since), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [since]);
  return Boolean(since) && over !== since;
}

interface Since {
  readonly before: AsSeen;
  readonly now: AsSeen;
  /** What is another by now, but for what holds just as this person has said it: their own „Nein“ is saved although all else was refused, and is no news to them. */
  readonly changed: readonly SeenField[];
}

/**
 * The form of a window that answers for a source, against what it saw. `refused` takes over what holds now after such a refusal and is `false` for every other error; `saw` moves on what
 * was seen, for a step that has been saved.
 */
export function useSeenForm(source: KnowledgeSource | undefined) {
  const [form, setForm] = useState<SeenForm>(() => ({
    facts: (source && factsOf(source)) ?? NEW_FACTS,
    answers: answersOf(source),
    touched: new Set(),
  }));
  const [since, setSince] = useState<Since>();
  const [isNoSaid, setIsNoSaid] = useState(false);
  /** Not drawn, and a save that runs moves it on: always the latest. */
  const seen = useRef<AsSeen | undefined>(source && asSeen(source));
  return {
    ...form,
    setFacts: (next: Partial<SeenForm["facts"]>) =>
      setForm(({ facts, answers, touched }) => ({
        ...{ facts: { ...facts, ...next }, answers },
        touched: new Set([...touched, ...(Object.keys(next) as SeenField[])]),
      })),
    setAnswers: (answers: SeenForm["answers"], what: SeenField) =>
      setForm(({ facts, touched }) => ({ facts, answers, touched: new Set([...touched, what]) })),
    seen: () => seen.current,
    saw: (now: AsSeen) => {
      seen.current = now;
      // What nobody touched shows what is stored now, also when a later step fails.
      setForm((was) => rebased(was, now));
    },
    since,
    isPaused: usePause(since),
    refused: (error: unknown): boolean => {
      const now = error instanceof AnsweredSince ? asSeen(error.now) : undefined;
      const before = seen.current;
      if (now === undefined || before === undefined) return false;
      seen.current = now;
      setForm((was) => rebased(was, now));
      const changed = changedSince(before, now).filter((field) => !holds(field, form, now));
      setSince({ before, now, changed });
      return true;
    },
    forget: () => {
      setSince(undefined);
      setIsNoSaid(false);
    },
    /** The „Nein“ the person has clicked, for a window that prepares something with it: it goes first and by itself (#1045). `undefined`: there is none. */
    no: (): SaidNo | undefined =>
      form.answers.ai || !form.touched.has("ai")
        ? undefined
        : {
            seen: seen.current?.ai ?? null,
            onSaid: () => {
              if (seen.current !== undefined) seen.current = { ...seen.current, ai: false };
              setIsNoSaid(true);
            },
          },
    /** It is saved, whatever became of the rest. */
    isNoSaid,
  };
}

/**
 * The box of what somebody else has changed, in the look of a document whose step has changed: something has just happened, unlike what the grey notes of the same window say. `title`: what did not happen.
 * `refusal`: with each one it gets the focus, since the button that was pressed does something else from now on. Without one it leaves the focus with whoever is typing.
 */
export function ChangedNote(props: {
  readonly title: string;
  readonly refusal: unknown;
  readonly children: ReactNode;
}) {
  const { refusal } = props;
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refusal) note.current?.focus();
  }, [refusal]);
  return (
    <DialogAnswer>
      <div ref={note} tabIndex={-1} className="outline-none">
        <div
          role="alert"
          className="flex flex-col gap-1.5 rounded-md border border-warning-card-border bg-warning-card px-3.5 py-3 text-[13px] leading-[19px]"
        >
          <p className="m-0 flex items-start gap-1.5 font-semibold text-sm text-warning-text">
            <HistoryIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {props.title}
          </p>
          {props.children}
        </div>
      </div>
    </DialogAnswer>
  );
}

/** The note after a refusal. `of`: the fields this window asks for. */
export function AnsweredNote(props: {
  readonly since: Since;
  readonly title: string;
  readonly of: readonly SeenField[] | undefined;
  readonly model: CompanyModel | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { since, of, model } = props;
  const said = (field: SeenField, { facts, basis, ai }: AsSeen): string => {
    const yes = (is: boolean) => t(is ? "knowledge.ai.yes" : "knowledge.ai.no");
    if (field === "ai") return ai === null ? t("knowledge.unanswered") : yes(ai);
    if (field === "basis")
      return basis === null
        ? t("knowledge.unanswered")
        : `${t(`knowledge.basis.${basis.basis}`)} (${basis.text})`;
    if (field === "kind") return t(`knowledge.kind.${facts.kind}`);
    if (field === "publisher") return t(`knowledge.publisher.${facts.publisher}`);
    if (field === "ended") return yes(facts.ended);
    if (field === "outdatedMonths") return t("knowledge.months", { count: facts.outdatedMonths });
    const value = facts[field];
    if (value === null) return t("knowledge.page.difference.none");
    if (field === "language") return languageName(value, locale);
    if (field === "responsible")
      return (model && findElement(model, value)?.name) ?? t("knowledge.notHere");
    return value;
  };
  const all = since.changed
    .filter((field) => of === undefined || of.includes(field))
    .map((field) => ({
      what: t(`knowledge.field.${field === "outdatedMonths" ? "outdated" : field}`),
      ...{ before: said(field, since.before), now: said(field, since.now) },
    }));
  return (
    <ChangedNote title={props.title} refusal={since}>
      <Changes all={all}>
        {all.length === 0 && `${t("knowledge.since.back")} `}
        {props.children}
      </Changes>
    </ChangedNote>
  );
}

/** For a window that stays open after a „Nein“: that alone is saved. `isUnsure`: nobody knows about the rest. */
export function NoIsSaid({ isUnsure }: { readonly isUnsure: boolean }) {
  const { t } = useTranslation();
  return (
    <DialogAnswer>
      <DialogNote role="status">
        {t("knowledge.since.noSaid")}
        {!isUnsure && ` ${t("knowledge.since.nothingRead")}`}
      </DialogNote>
    </DialogAnswer>
  );
}
