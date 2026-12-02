import { SearchIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { browserIsApple } from "../../lib/platform";
import { cn } from "../../lib/utils";
import { useCommandPalette } from "./command-palette-context";

/** The search as its icon alone in a top bar below 900px: 40px square, never growing. */
const ICON_ONLY =
  "@max-[900px]:size-10 @max-[900px]:min-w-10 @max-[900px]:flex-none @max-[900px]:justify-center @max-[900px]:px-0";

/**
 * The search field of the top bar: opens the command palette (also Ctrl+K or ⌘K; the hint shows
 * "⌘ K" on Apple platforms). Where the top bar has 900px or more for its controls, it is the
 * field: it shrinks below its 260px basis (`compact` beside the comparison chip on the Scenario
 * design: to 120px at least), its text truncated with an ellipsis. Below 900px (the `@container`
 * of `TopBar`: 740px in a 1024px window beside the sidebar, every phone width), it is the 40px
 * search icon alone, so the bar's controls stay on one row; its text stays its accessible
 * name, and Ctrl+K still opens the palette.
 */
export function SearchButton({ compact = false }: { readonly compact?: boolean }) {
  const { t } = useTranslation();
  const { setOpen } = useCommandPalette();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      className={cn(
        "relative inline-flex min-h-10 max-w-[420px] cursor-pointer items-center gap-2 rounded-lg border border-border-control bg-surface-subtle px-3 text-left text-[13px] text-text-muted",
        compact ? "min-w-[120px] flex-[1_1_120px]" : "min-w-0 flex-[1_1_260px]",
        ICON_ONLY,
      )}
    >
      <SearchIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.8} />
      <span className="min-w-0 flex-1 truncate @max-[900px]:sr-only">
        {t("shell.search.placeholder")}
      </span>
      <kbd className="rounded-sm border border-border-control bg-surface px-1.5 py-px font-mono text-xs @max-[900px]:hidden">
        {t(browserIsApple() ? "shell.search.shortcutMac" : "shell.search.shortcut")}
      </kbd>
    </button>
  );
}
