import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { activityCount, proposalActivityQuery } from "./queries";

/**
 * The number on the "Prüfung" nav entry (docs/design/README.md "Prüfung", Entry): what waits for
 * the viewer's review plus their own proposals with news (`activityCount`), polled with
 * `proposalActivityQuery` while a session is there. `undefined` while it loads or after an error,
 * so the badge then stays away.
 */
export function useProposalActivityCount(): number | undefined {
  const signedIn = useSession().data !== undefined;
  const activity = useQuery({ ...proposalActivityQuery, enabled: signedIn });
  return activity.data === undefined ? undefined : activityCount(activity.data);
}

/**
 * The count badge of "Prüfung": `accent-tint` / `accent`, 12px 600, 18px high, a 2px `sidebar`
 * ring; at the end of the wide sidebar's entry, at the icon's top right on the 64px rail. Nothing
 * for 0. The number is hidden from screen readers: the entry's name carries "<n> neu"
 * (`activityLabel`).
 */
export function ActivityBadge(props: { readonly count: number; readonly rail: boolean }) {
  if (props.count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      data-activity-badge=""
      className={cn(
        "box-border h-[18px] min-w-[18px] rounded-[9px] bg-accent-tint px-[5px] text-center font-semibold text-accent text-xs leading-[18px] ring-2 ring-sidebar",
        props.rail ? "absolute top-0.5 right-0" : "ml-auto",
      )}
    >
      {props.count}
    </span>
  );
}

/** The accessible name of the "Prüfung" entry with its badge: "Prüfung, 2 neu"; plain without. */
export function activityLabel(t: TFunction, label: string, count: number | undefined): string {
  return count === undefined || count <= 0
    ? label
    : t("proposals.activity.navLabel", { label, count });
}
