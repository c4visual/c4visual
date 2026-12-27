import { useTranslation } from "react-i18next";
import { LeaveDialog as SharedLeaveDialog } from "../../components/leave-dialog";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import type { LeaveRequest } from "../../lib/leave-guard";
import { refDisplayName } from "../../lib/refs";
import { fullTime, relativeTime } from "../../lib/relative-time";
import { draftFileCount, type FoundDraft } from "./editor-drafts";
import { Note } from "./note";

/** When a draft was written, as the app says "how long ago" ("vor 20 Min."), full on hover. */
function useSavedAt(savedAt: string): { readonly text: string; readonly full: string } {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const at = new Date(savedAt);
  const ago = relativeTime(at, new Date(), locale);
  return { text: ago.key === "date" ? ago.date : t(ago.key, ago), full: fullTime(at, locale) };
}

/** "Entwurf wiederhergestellt.": the editor opened with a draft of this browser. */
export function RestoredDraftNote(props: {
  readonly found: FoundDraft;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const saved = useSavedAt(props.found.draft.savedAt);
  return (
    <Note action={<Button onClick={props.onDismiss}>{t("editor.drafts.dismiss")}</Button>}>
      <b className="text-text">{t("editor.drafts.restored.label")}</b>{" "}
      <span title={saved.full}>
        {t("editor.drafts.restored.text", {
          count: draftFileCount(props.found.changes),
          time: saved.text,
        })}
      </span>
    </Note>
  );
}

/**
 * "Entwurf in einem anderen Tab ersetzt.": another tab of this browser on the same ref replaced or
 * removed the draft, so a reload would not bring this tab's work back. The work stays
 * in this tab; "Hier behalten" (or the next edit) writes it as the draft again, which ends the
 * note. The editor's neutral note, as the other draft notes.
 */
export function ReplacedDraftNote(props: {
  readonly currentRef: string;
  readonly onKeepHere: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Note
      action={<Button onClick={props.onKeepHere}>{t("editor.drafts.replaced.keepHere")}</Button>}
    >
      <b className="text-text">{t("editor.drafts.replaced.label")}</b>{" "}
      {t("editor.drafts.replaced.text", { ref: refDisplayName(props.currentRef) })}
    </Note>
  );
}

/**
 * "Änderungen verwerfen?" before the header's "Verwerfen" drops the unsaved work of `count` files
 * and its draft: the leave dialog's title and choices, without "wenn Sie die Seite
 * verlassen". The shared leave dialog (`components/leave-dialog.tsx`).
 */
export function DiscardDialog(props: {
  readonly open: boolean;
  readonly count: number;
  readonly onDiscard: () => void;
  /** Also on Escape and a click outside. */
  readonly onKeep: () => void;
  readonly closeFocus: () => (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <SharedLeaveDialog
      open={props.open}
      title={t("editor.leave.discardTitle")}
      description={t("editor.discard.description", { count: props.count })}
      leaveLabel={t("editor.leave.discard")}
      keepLabel={t("editor.leave.keep")}
      onLeave={props.onDiscard}
      onKeep={props.onKeep}
      closeFocus={props.closeFocus}
    />
  );
}

/**
 * Before leaving the editor with unsaved work for another page or ref: "Editor verlassen?" when
 * the draft keeps the work, "Änderungen verwerfen?" (the process editor's words) when it does not:
 * this browser keeps no drafts, or the user signs out, which removes them. The shared leave dialog
 * (`components/leave-dialog.tsx`).
 */
export function LeaveDialog(props: {
  readonly request: LeaveRequest | undefined;
  readonly currentRef: string;
  readonly count: number;
  readonly kept: boolean;
}) {
  const { t } = useTranslation();
  const { request, count } = props;
  const kept = props.kept && request?.signOut !== true;
  const description = kept
    ? t("editor.leave.kept", { count, ref: refDisplayName(props.currentRef) })
    : t(request?.signOut === true ? "editor.leave.signOut" : "editor.leave.lost", { count });
  return (
    <SharedLeaveDialog
      open={request !== undefined}
      title={t(kept ? "editor.leave.title" : "editor.leave.discardTitle")}
      description={description}
      leaveLabel={t(kept ? "editor.leave.leave" : "editor.leave.discard")}
      keepLabel={t("editor.leave.keep")}
      onLeave={() => request?.proceed()}
      onKeep={() => request?.stay()}
    />
  );
}
