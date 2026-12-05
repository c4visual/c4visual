import { AUDIENCES, type Audience } from "@c4visual/api-contract";
import { ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

/** i18n keys (namespace `ui`) of each audience mode: name and the short description. */
export const AUDIENCE_LABELS = {
  management: { label: "audience.management.label", subtitle: "audience.management.subtitle" },
  keyuser: { label: "audience.keyUser.label", subtitle: "audience.keyUser.subtitle" },
  expert: { label: "audience.expert.label", subtitle: "audience.expert.subtitle" },
} as const satisfies Record<Audience, { label: string; subtitle: string }>;

/** Segmented control Management / Key user / Expert. A presentation preset, not a permission. */
export function ModeSwitcher() {
  const { t } = useTranslation();
  const { audience, setAudience } = useAudience();
  return (
    <>
      <fieldset className="m-0 inline-flex shrink-0 gap-0.5 rounded-xl border-0 bg-track p-[3px] @max-[560px]:hidden">
        <legend className="sr-only">{t("shell.mode.label")}</legend>
        {AUDIENCES.map((mode) => {
          const active = mode === audience;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active}
              onClick={() => setAudience(mode)}
              className={cn(
                "c4v-segment inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
                active
                  ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                  : "text-text-2 hover:text-text",
              )}
            >
              {t(AUDIENCE_LABELS[mode].label)}
            </button>
          );
        })}
      </fieldset>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="ml-auto hidden gap-1 px-2 @max-[560px]:inline-flex"
            aria-label={`${t("shell.mode.label")} · ${t(AUDIENCE_LABELS[audience].label)}`}
          >
            {t(AUDIENCE_LABELS[audience].label)}
            <ChevronDownIcon aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={t("shell.mode.label")}>
          <DropdownMenuRadioGroup value={audience}>
            {AUDIENCES.map((mode) => (
              <DropdownMenuRadioItem key={mode} value={mode} onSelect={() => setAudience(mode)}>
                {t(AUDIENCE_LABELS[mode].label)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
