/** What the save of a form takes back of what somebody else has changed since it was opened, in the amber box of `components/changed-note.tsx` (#1047). */
import { useTranslation } from "react-i18next";
import { type Change, ChangedNote, Changes, usePause } from "../../components/changed-note";
import type { Newest } from "./newest";

export interface Since {
  /** Both have changed it, to something else. */
  readonly replaced: readonly Change[];
  /** It is part of what the form deletes. */
  readonly deleted: readonly Change[];
}

export const NOTHING_SINCE: Since = { replaced: [], deleted: [] };

/** `true` for a moment after a save was refused and the note came instead. */
export const useSincePause = (newest: Newest, { replaced, deleted }: Since): boolean =>
  usePause(replaced.length + deleted.length > 0 && newest.refusal);

export function SinceNote(props: {
  readonly newest: Newest;
  readonly since: Since;
  /** In a form on a page (`ChangedNote`). */
  readonly isInPage?: boolean;
}) {
  const { t } = useTranslation();
  const { replaced, deleted } = props.since;
  if (replaced.length + deleted.length === 0) return null;
  return (
    <ChangedNote
      title={t("edit.since.title")}
      refusal={props.newest.refusal}
      isInPage={props.isInPage === true}
    >
      {replaced.length > 0 && <Changes all={replaced}>{t("edit.since.replaces")}</Changes>}
      {deleted.length > 0 && <Changes all={deleted}>{t("edit.since.deleted")}</Changes>}
    </ChangedNote>
  );
}
