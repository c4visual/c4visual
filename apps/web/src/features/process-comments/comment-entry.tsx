/**
 * The quick entry of a comment (ADR-0044): one text field and the kind as a select (default
 * „Hinweis“), for the process as a whole or one step. Used in the „Kommentare“ panel, in a step's
 * details („Kommentar zum Schritt“) and in the presentation bar („Kommentar“), so a remark is
 * noted without leaving the review. Ctrl+Enter (⌘+Enter) sends it too.
 */
import {
  DEFAULT_PROCESS_COMMENT_KIND,
  PROCESS_COMMENT_KINDS,
  type ProcessCommentKind,
} from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useOpenForm } from "../edit/one-form";
import { COMMENT_BODY_MAX, commentProblem, isCommentBody, useCommentWrites } from "./comments-data";

export const COMMENT_TEXTAREA =
  "box-border w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5 placeholder:text-text-muted";

export const COMMENT_SELECT =
  "box-border min-h-9 rounded-lg border border-border-input bg-surface px-2 text-sm text-text";

/**
 * What is typed, and its save. An entry has its own; the parent of one that goes away and comes back holds it instead
 * (the presentation's popover, closed to read an instruction, #561): the text, a running save and its failure are all
 * still there, so nothing is lost and nothing is sent twice.
 */
export function useCommentDraft() {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ProcessCommentKind>(DEFAULT_PROCESS_COMMENT_KIND);
  const [sent, setSent] = useState(false);
  // The text as typed now: a save that arrives later clears only what it sent.
  const current = useRef(text);
  current.current = text;
  const { create } = useCommentWrites();
  return {
    text,
    kind,
    sent,
    create,
    setKind,
    write: (next: string) => {
      setText(next);
      setSent(false);
    },
    clear: () => {
      setText("");
      setKind(DEFAULT_PROCESS_COMMENT_KIND);
      setSent(false);
      create.reset();
    },
    /** „Kommentar gespeichert.“ was read. */
    seen: () => setSent(false),
    send: (process: ProcessKey, step: string | undefined, onSent: () => void) => {
      if (!isCommentBody(text) || create.isPending) return;
      create.mutate(
        { process, step, kind, body: text },
        {
          onSuccess: () => {
            // What was typed after sending stays (#425): the sent text goes, the rest remains.
            const now = current.current;
            const untouched = now === text;
            setText(
              untouched ? "" : now.startsWith(text) ? now.slice(text.length).trimStart() : now,
            );
            if (untouched) setKind(DEFAULT_PROCESS_COMMENT_KIND);
            setSent(true);
            onSent();
          },
        },
      );
    },
  };
}

export type CommentDraft = ReturnType<typeof useCommentDraft>;

export function CommentEntry(props: {
  readonly process: ProcessKey;
  /** The step's id; absent: the process as a whole. */
  readonly step?: string;
  /** The field's label: „Kommentar zum Prozess“, „Kommentar zu „Prüfen““. */
  readonly label: string;
  /** Takes the focus when it appears (opened from a button). */
  readonly autoFocus?: boolean;
  /** The parent's draft; absent: the entry's own, which goes with it. */
  readonly draft?: CommentDraft;
  /** A cancel button that closes the entry; absent: no cancel. */
  readonly onCancel?: () => void;
  /** After a comment was saved. */
  readonly onSent?: () => void;
  /**
   * The page's one-form host takes part (`useOpenForm`): typed text asks „Änderungen verwerfen?“
   * before the page shows something else in its place (a step's entry, #425). `close` closes it.
   */
  readonly openForm?: { readonly id: string; readonly close: () => void };
}) {
  const { t } = useTranslation();
  const id = useId();
  const own = useCommentDraft();
  const draft = props.draft ?? own;
  const { text, kind, sent, create } = draft;
  const field = useRef<HTMLTextAreaElement>(null);
  useOpenForm(
    props.openForm?.id,
    props.openForm && {
      label: props.label,
      hasInput: text.trim() !== "",
      close: props.openForm.close,
      focus: () => field.current?.focus(),
      busy: create.isPending,
    },
  );
  const { autoFocus } = props;
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  const send = () =>
    draft.send(props.process, props.step, () => {
      field.current?.focus();
      props.onSent?.();
    });

  return (
    <form
      className="flex flex-col gap-2"
      data-comment-entry={props.step ?? ""}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor={`${id}-text`} className="font-medium text-[13px] leading-[19px]">
        {props.label}
      </label>
      <textarea
        ref={field}
        id={`${id}-text`}
        rows={2}
        value={text}
        maxLength={COMMENT_BODY_MAX}
        placeholder={t("explore.comments.entry.placeholder")}
        onChange={(event) => {
          draft.write(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            send();
          }
        }}
        className={COMMENT_TEXTAREA}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-kind`} className="text-[13px] text-text-3">
          {t("explore.comments.entry.kind")}
        </label>
        <select
          id={`${id}-kind`}
          value={kind}
          onChange={(event) => {
            const value = event.currentTarget.value;
            draft.setKind(PROCESS_COMMENT_KINDS.find((entry) => entry === value) ?? "note");
          }}
          className={COMMENT_SELECT}
        >
          {PROCESS_COMMENT_KINDS.map((entry) => (
            <option key={entry} value={entry}>
              {t(`views.table.processComments.kind.${entry}`)}
            </option>
          ))}
        </select>
        <span className="flex-1" />
        {props.onCancel !== undefined && (
          <Button
            type="button"
            className="min-h-9"
            onClick={() => {
              draft.clear();
              props.onCancel?.();
            }}
          >
            {t("explore.comments.entry.cancel")}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          className="min-h-9"
          disabled={!isCommentBody(text) || create.isPending}
        >
          {t("explore.comments.entry.submit")}
        </Button>
      </div>
      {create.isError && (
        <p role="alert" className="m-0 text-[13px] text-error-text leading-[19px]">
          {t(commentProblem(create.error))}
        </p>
      )}
      {sent && !create.isError && (
        <p role="status" className="m-0 text-[13px] text-text-3 leading-[19px]">
          {t("explore.comments.entry.sent")}
        </p>
      )}
    </form>
  );
}
