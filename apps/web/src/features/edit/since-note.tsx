/** What the save of a form takes back of what somebody else has changed since it was opened, in the amber box of `components/changed-note.tsx` (#1047). */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type Change, ChangedNote, Changes, usePause } from "../../components/changed-note";
import type { Newest } from "./newest";

export interface Since {
  /** Both have changed it, to something else. */
  readonly replaced: readonly Change[];
  /** It goes with what the form takes away. */
  readonly taken?: readonly Change[];
  /** What has changed of the elements the form deletes (`deleted-since.tsx`). */
  readonly element?: ReactNode;
  /** The elements are not deleted but mapped onto another one, which takes some of their fields over. */
  readonly isMapped?: boolean;
}

export const NOTHING_SINCE: Since = { replaced: [] };

const hasSince = ({ replaced, taken = [], element }: Since): boolean =>
  replaced.length + taken.length > 0 || element !== undefined;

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
  const { replaced, taken = [], element } = props.since;
  if (!hasSince(props.since)) return null;
  return (
    <ChangedNote
      title={t("edit.since.title")}
      refusal={props.newest.refusal}
      isInPage={props.isInPage === true}
      leavesFields
    >
      {replaced.length > 0 && <Changes all={replaced}>{t("edit.since.replaces")}</Changes>}
      {taken.length > 0 && <Changes all={taken}>{t("edit.since.deleted")}</Changes>}
      {element !== undefined && (
        <>
          {element}
          <p className="m-0">
            {t(props.since.isMapped === true ? "edit.since.mapped" : "edit.since.deleted")}
          </p>
        </>
      )}
    </ChangedNote>
  );
}
