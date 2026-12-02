import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/api";
import { canManageInvitations, isRevocableInvitation } from "../interviews/invitations";
import { invitationListQuery } from "../interviews/queries";
import { otherRefSearch } from "../scenarios/ref-search";
import { Segmented } from "../views/ui/panel";

/** The review tabs; Interviews is available to Experts/admins while AI is available. */
export type ReviewTab = "proposals" | "local" | "interviews";

/** A tab's count: how many it shows (the server's totals for Vorschläge). */
export interface TabCount {
  readonly count: number;
}

/**
 * The tabs of "Prüfung": a segmented control "Vorschläge · n | Lokale
 * Elemente · n" under the page header, plus the Expert/admin Interviews entry
 * (docs/design/interview.md). Architecture tabs retain their ref; Interviews always uses main.
 * With AI off or no key the feature is hidden (ADR-0017): the Interviews
 * tab then stays only while an open, unexpired invitation exists, so it can still be revoked,
 * and on the Interviews page itself.
 * Each tab has its own route; switching leaves the other tab's filters behind. A count still
 * loading (or failed) shows the tab's name alone.
 */
export function ReviewTabs(props: {
  readonly currentRef: string;
  readonly active: ReviewTab;
  readonly proposals: TabCount | undefined;
  readonly local: TabCount | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const interviews = useInterviewsTab(props.active === "interviews");
  return (
    <div className="self-start">
      <Segmented<ReviewTab>
        label={t("proposals.page.title")}
        options={[
          {
            value: "proposals",
            label:
              props.proposals === undefined
                ? t("proposals.tabs.proposals")
                : t("proposals.tabs.proposalsCount", { count: props.proposals.count }),
          },
          {
            value: "local",
            label:
              props.local === undefined
                ? t("proposals.tabs.local")
                : t("proposals.tabs.localCount", { count: props.local.count }),
          },
          ...(interviews
            ? [{ value: "interviews" as const, label: t("proposals.tabs.interviews") }]
            : []),
        ]}
        value={props.active}
        onChange={(tab) => {
          if (tab === props.active) return;
          void navigate(
            tab === "interviews"
              ? {
                  to: "/r/$ref/review/interviews",
                  params: { ref: "main" },
                  search: otherRefSearch(props.currentRef, "main"),
                }
              : tab === "local"
                ? { to: "/r/$ref/review/local", params: { ref: props.currentRef } }
                : { to: "/r/$ref/review", params: { ref: props.currentRef } },
          );
        }}
      />
    </div>
  );
}

/**
 * Whether "Interviews" is offered. With AI off, the invitation list (the cache the Interviews page
 * shares) is read page by page until an invitation that can still be revoked turns up.
 */
function useInterviewsTab(active: boolean): boolean {
  const session = useSession().data;
  const manage = canManageInvitations(session);
  // The Interviews page keeps its own explicit pagination; the probe never pages its list.
  const probe = manage && session?.aiAvailable !== true && !active;
  const list = useInfiniteQuery({ ...invitationListQuery(session?.user.id ?? ""), enabled: probe });
  const open =
    list.data?.pages.some((page) => page.items.some((row) => isRevocableInvitation(row))) ?? false;
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = list;
  useEffect(() => {
    if (probe && !open && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [probe, open, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  return manage && (session?.aiAvailable === true || active || (probe && open));
}
