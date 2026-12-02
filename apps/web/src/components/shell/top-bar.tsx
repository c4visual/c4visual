import type { ReactNode } from "react";
import { ComparisonChip, useComparisonChip } from "../../features/scenarios/comparison-chip";
import { LanguageToggle } from "./language-toggle";
import { ModeSwitcher } from "./mode-switcher";
import { RefSwitcher } from "./ref-switcher";
import { SearchButton } from "./search-button";
import { ThemeToggle } from "./theme-toggle";
import { UserAvatar } from "./user-avatar";

/**
 * Top bar of every page (docs/design/README.md): ref switcher, the comparison chip of a scenario
 * or a compared ref (Scenario design), search, spacer, mode switcher, DE/EN, light/dark
 * toggle, avatar. Controls are 40px high; the bar wraps on narrow windows. With the chip, the
 * search shrinks to 120px at least, so the bar stays on one line beside the wide navigation. The
 * bar is a size container: with less than 900px for its controls (740px in a 1024px window beside
 * the sidebar) the search is its icon alone, so mode, language, theme and avatar stay on the first
 * row.
 */
export function TopBar({
  currentRef,
  navigation,
}: {
  readonly currentRef: string;
  readonly navigation?: ReactNode;
}) {
  const chip = useComparisonChip(currentRef);
  return (
    <header className="@container flex flex-wrap items-center gap-3 border-border border-b bg-surface px-8 py-3">
      {navigation}
      <RefSwitcher currentRef={currentRef} />
      {chip !== undefined && <ComparisonChip state={chip} />}
      <SearchButton compact={chip !== undefined} />
      <div className="flex-1" />
      <ModeSwitcher />
      <LanguageToggle />
      <ThemeToggle />
      <UserAvatar />
    </header>
  );
}
