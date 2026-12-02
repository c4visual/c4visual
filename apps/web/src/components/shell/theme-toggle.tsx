import { MoonIcon, SunIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../theme/theme-provider";
import { Button } from "../ui/button";

/** Moon / sun button: switches to the other theme. "System" is offered in the command palette. */
export function ThemeToggle() {
  const { t } = useTranslation();
  const { theme, setPreference } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const label = t(`shell.theme.${next}`);
  const Icon = theme === "dark" ? SunIcon : MoonIcon;
  return (
    <Button size="icon" aria-label={label} title={label} onClick={() => setPreference(next)}>
      <Icon aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
    </Button>
  );
}
