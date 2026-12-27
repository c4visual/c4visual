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
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useOpenForm } from "../edit/one-form";
import { COMMENT_BODY_MAX, isCommentBody, useCommentWrites } from "./comments-data";

export const COMMENT_TEXTAREA =
  "box-border w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5 placeholder:text-text-muted";

export const COMMENT_SELECT =
  "box-border min-h-9 rounded-lg border border-border-input bg-surface px-2 text-sm text-text";

/** What is typed and not sent yet. Held by the parent of an entry that goes away and comes back. */
export interface CommentDraft {
  readonly text: string;
  readonly kind: ProcessCommentKind;
}

export const EMPTY_DRAFT: CommentDraft = { text: "", kind: DEFAULT_PROCESS_COMMENT_KIND };

export function CommentEntry(props: {
  readonly process: ProcessKey;
  /** The step's id; absent: the process as a whole. */
  readonly step?: string;
  /** The field's label: „Kommentar zum Prozess“, „Kommentar zu „Prüfen““. */
  readonly label: string;
  /** Takes the focus when it appears (opened from a button). */
  readonly autoFocus?: boolean;
  /**
   * Keeps the typed text and kind while the entry is not shown: the rail collapsed, the presentation's popover closed
   * to read an instruction (#561). „Abbrechen“ and a saved comment empty it.
   */
  readonly draft?: RefObject<CommentDraft>;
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
  const own = useRef(EMPTY_DRAFT);
  // The text and kind as typed now: a save that arrives later clears only what it sent.
  const current = props.draft ?? own;
  const [text, setText] = useState(() => current.current.text);
  const [kind, setKind] = useState(() => current.current.kind);
  const [sent, setSent] = useState(false);
  current.current = { text, kind };
  const field = useRef<HTMLTextAreaElement>(null);
  const { create } = useCommentWrites();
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

  const send = () => {
    if (!isCommentBody(text) || create.isPending) return;
    const sentText = text;
    const saved = create.mutateAsync(
      { process: props.process, step: props.step, kind, body: text },
      {
        // Only while the entry is still shown.
        onSuccess: () => {
          // What was typed after sending stays (#425): the sent text goes, the rest remains.
          const now = current.current.text;
          const untouched = now === sentText;
          setText(
            untouched
              ? ""
              : now.startsWith(sentText)
                ? now.slice(sentText.length).trimStart()
                : now,
          );
          if (untouched) setKind(DEFAULT_PROCESS_COMMENT_KIND);
          setSent(true);
          field.current?.focus();
          props.onSent?.();
        },
      },
    );
    saved.then(
      () => {
        // The entry may be gone by now: what was sent must not come back with its draft.
        if (current.current.text === sentText) current.current = EMPTY_DRAFT;
      },
      // Shown by the entry (`create.isError`); the text stays.
      () => {},
    );
  };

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
          setText(event.currentTarget.value);
          setSent(false);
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
            setKind(PROCESS_COMMENT_KINDS.find((entry) => entry === value) ?? "note");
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
              setText("");
              current.current = EMPTY_DRAFT;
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
          {t("explore.comments.error")}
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
