import { MoonIcon, SunIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../theme/theme-provider";
import { Button } from "../ui/button";
import { DropdownMenuItem } from "../ui/dropdown-menu";

/** Moon / sun button: switches to the other theme. "System" is offered in the command palette. */
export function ThemeToggle({ inMenu = false }: { readonly inMenu?: boolean }) {
  const { t } = useTranslation();
  const { theme, setPreference } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const label = t(`shell.theme.${next}`);
  const Icon = theme === "dark" ? SunIcon : MoonIcon;
  if (inMenu)
    return (
      <DropdownMenuItem onSelect={() => setPreference(next)}>
        <Icon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {label}
      </DropdownMenuItem>
    );
  return (
    <Button size="icon" aria-label={label} title={label} onClick={() => setPreference(next)}>
      <Icon aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
    </Button>
  );
}
