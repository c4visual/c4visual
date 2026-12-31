/** What the save of a form takes back of what somebody else has changed since it was opened, in the amber box of `components/changed-note.tsx` (#1047). */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type Change, ChangedNote, Changes, usePause } from "../../components/changed-note";
import type { Newest } from "./newest";

export interface Since {
  /** Both have changed it, to something else. */
  readonly replaced: readonly Change[];
  /** It is part of what the form deletes. */
  readonly deleted: readonly Change[];
  /** The same for a whole element (`useDeletedSince`). */
  readonly element?: ReactNode;
}

export const NOTHING_SINCE: Since = { replaced: [], deleted: [] };

const hasSince = ({ replaced, deleted, element }: Since): boolean =>
  replaced.length + deleted.length > 0 || element !== undefined;

/** `true` for a moment after a save was refused and the note came instead. */
export const useSincePause = (newest: Newest, since: Since): boolean =>
  usePause(hasSince(since) && newest.refusal);

export function SinceNote(props: {
  readonly newest: Newest;
  readonly since: Since;
  /** In a form on a page (`ChangedNote`). */
  readonly isInPage?: boolean;
}) {
  const { t } = useTranslation();
  const { replaced, deleted, element } = props.since;
  if (!hasSince(props.since)) return null;
  return (
    <ChangedNote
      title={t("edit.since.title")}
      refusal={props.newest.refusal}
      isInPage={props.isInPage === true}
    >
      {replaced.length > 0 && <Changes all={replaced}>{t("edit.since.replaces")}</Changes>}
      {element !== undefined && (
        <>
          {element}
          <p className="m-0">{t("edit.since.deleted")}</p>
        </>
      )}
      {deleted.length > 0 && <Changes all={deleted}>{t("edit.since.deleted")}</Changes>}
    </ChangedNote>
  );
}
