import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ComparisonChip, useComparisonChip } from "../../features/scenarios/comparison-chip";
import { cn } from "../../lib/utils";
import { LanguageToggle } from "./language-toggle";
import { ModeSwitcher } from "./mode-switcher";
import { RefSwitcher } from "./ref-switcher";
import { SearchButton } from "./search-button";
import { ThemeToggle } from "./theme-toggle";
import { UserAvatar } from "./user-avatar";

/**
 * Top bar of every page (docs/design/README.md): ref switcher, the comparison chip of a scenario
 * or a compared ref (Scenario design), search, spacer, mode switcher, DE/EN, light/dark
 * toggle, avatar. The available width depends on both the viewport and the navigation rail.
 */
export function TopBar({
  currentRef,
  navigation,
}: {
  readonly currentRef: string;
  readonly navigation?: ReactNode;
}) {
  const chip = useComparisonChip(currentRef);
  const header = useRef<HTMLElement>(null);
  const [preferencesInMenu, setPreferencesInMenu] = useState(false);
  useLayoutEffect(() => {
    if (!header.current || typeof ResizeObserver === "undefined") return;
    // The avatar menu is portalled outside the CSS size container.
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPreferencesInMenu(entry.contentRect.width < 900);
    });
    observer.observe(header.current);
    return () => observer.disconnect();
  }, []);
  return (
    <header
      ref={header}
      data-shell-part=""
      className="@container border-border border-b bg-surface px-2 py-3 sm:px-8"
    >
      <div className="flex min-w-0 flex-nowrap items-center gap-1 @min-[560px]:gap-3">
        {navigation}
        <div
          className={cn(
            "flex min-w-0 items-center gap-3",
            chip &&
              "@max-[640px]:gap-0 @max-[640px]:rounded-lg @max-[640px]:border @max-[640px]:border-border-control @max-[640px]:bg-surface @max-[640px]:pr-1 @max-[640px]:[&>button:first-child]:border-0",
          )}
        >
          <RefSwitcher currentRef={currentRef} />
          {chip !== undefined && <ComparisonChip state={chip} />}
        </div>
        <SearchButton compact={chip !== undefined} />
        <div className="hidden flex-1 @min-[560px]:block" />
        <ModeSwitcher />
        {!preferencesInMenu && (
          <>
            <LanguageToggle />
            <ThemeToggle />
          </>
        )}
        <UserAvatar preferencesInMenu={preferencesInMenu} />
      </div>
    </header>
  );
}
