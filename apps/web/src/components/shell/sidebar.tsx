import { Link, useMatches } from "@tanstack/react-router";
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ActivityBadge,
  activityLabel,
  useProposalActivityCount,
} from "../../features/proposals/activity-badge";
import { useWaitingCount } from "../../features/waiting/queries";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { Brand, BrandFooter } from "./brand";
import { isActiveEntry, MY_AREA_ENTRY_ID, navEntriesFor, REVIEW_ENTRY_ID } from "./navigation";

/**
 * Main navigation: brand, then the views, the editor (Expert mode) and the review pages at the
 * current ref. `rail` is the 64px icon rail of the `Editor` designs (the user's collapse setting
 * from 780px; the narrow sheet shows the labelled entries): icons with
 * their names as accessible name and tooltip. "Prüfung" carries the count badge of the viewer's
 * proposal activity (`ActivityBadge`), "Mein Bereich" the one of what waits for their departments. The wide sidebar ends with the company name
 * (`BrandFooter`); on the rail the name is the logo's tooltip. With
 * `onToggleRail` (the sidebar from 780px, not the narrow sheet) a 32px icon button at its foot
 * collapses it to the rail and expands it again, "Menü einklappen" / "Menü ausklappen";
 * it stays in view at the window's bottom edge on a long page.
 */
export function Sidebar({
  currentRef,
  rail = false,
  id,
  onToggleRail,
}: {
  readonly currentRef: string;
  readonly rail?: boolean;
  readonly id?: string;
  readonly onToggleRail?: () => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const areas = useAreas(currentRef);
  const routeIds = useMatches({ select: (matches) => matches.map((match) => match.routeId) });
  const activity = useProposalActivityCount();
  const waiting = useWaitingCount(currentRef)?.count;
  return (
    <nav
      id={id}
      aria-label={t("shell.nav.label")}
      data-shell-part=""
      className={cn(
        "flex flex-col border-border border-r bg-sidebar",
        rail
          ? "shrink-0 grow-0 basis-16 items-center gap-1.5 px-2.5 py-4"
          : "shrink grow basis-[220px] gap-1 px-3.5 py-5",
      )}
    >
      <Brand compact={rail} />
      {navEntriesFor(audience, areas).map((view) => {
        const active = isActiveEntry(view, routeIds);
        const Icon = view.icon;
        const label = t(view.label);
        const badge =
          view.id === REVIEW_ENTRY_ID
            ? activity
            : view.id === MY_AREA_ENTRY_ID
              ? waiting
              : undefined;
        const name =
          view.id === MY_AREA_ENTRY_ID && badge !== undefined && badge > 0
            ? t("waiting.navLabel", { label, count: badge })
            : activityLabel(t, label, badge);
        return (
          <Link
            key={view.id}
            to={view.to}
            params={{ ref: currentRef }}
            // Without it the router marks each entry whose address the page's begins with.
            activeOptions={{ exact: true }}
            aria-current={active ? "page" : undefined}
            aria-label={rail || name !== label ? name : undefined}
            title={rail ? label : undefined}
            className={cn(
              "flex items-center rounded-lg text-sm no-underline",
              rail ? "relative size-11 justify-center" : "min-h-11 gap-2.5 p-2.5",
              active
                ? "bg-accent-tint font-semibold text-accent hover:text-accent"
                : "text-text-2 hover:bg-surface-subtle hover:text-text",
            )}
          >
            <Icon
              aria-hidden="true"
              className={cn("shrink-0", rail ? "size-5" : "size-[18px]")}
              strokeWidth={1.8}
            />
            {!rail && label}
            {badge !== undefined && <ActivityBadge count={badge} rail={rail} />}
          </Link>
        );
      })}
      {!rail && (
        // The foot of the wide sidebar: the company name, then the collapse button.
        <div className="mt-auto flex flex-col">
          <BrandFooter />
        </div>
      )}
      {onToggleRail !== undefined && (
        <RailToggle
          rail={rail}
          onToggle={onToggleRail}
          label={t(rail ? "shell.nav.expand" : "shell.nav.collapse")}
        />
      )}
    </nav>
  );
}

/**
 * The collapse button (lucide `panel-left-close` / `panel-left-open`): the same element in both
 * states, so the focus stays on it after a click. Sticky at the bottom, on the sidebar's colour,
 * as the sidebar is as tall as the page.
 */
function RailToggle(props: {
  readonly rail: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}) {
  const Icon = props.rail ? PanelLeftOpenIcon : PanelLeftCloseIcon;
  return (
    <div
      className={cn(
        "sticky bottom-0 flex bg-sidebar py-2",
        props.rail ? "mt-auto justify-center self-stretch" : "px-[3px]",
      )}
    >
      <button
        type="button"
        onClick={props.onToggle}
        aria-label={props.label}
        title={props.label}
        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-text-2 hover:bg-surface-subtle hover:text-text"
      >
        <Icon
          aria-hidden="true"
          className={props.rail ? "size-5" : "size-[18px]"}
          strokeWidth={1.8}
        />
      </button>
    </div>
  );
}
