import type { Locale } from "@c4visual/i18n";
import { LanguagesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { Button } from "../ui/button";
import { DropdownMenuItem } from "../ui/dropdown-menu";

/** The other UI language: the toggle switches between German and English. */
export function otherLocale(locale: Locale): Locale {
  return locale === "de" ? "en" : "de";
}

/**
 * DE / EN button: shows the current language first and switches to the other one. Its name
 * starts with the text it shows (WCAG 2.5.3): "DE / EN – Sprache wechseln: English".
 */
export function LanguageToggle({ inMenu = false }: { readonly inMenu?: boolean }) {
  const { t } = useTranslation();
  const { locale, setLocale } = useLocale();
  const next = otherLocale(locale);
  const label = t("shell.language.switchTo", {
    current: t(`shell.language.short.${locale}`),
    next: t(`shell.language.short.${next}`),
    language: t(`shell.language.names.${next}`),
  });
  if (inMenu)
    return (
      <DropdownMenuItem onSelect={() => setLocale(next)}>
        <LanguagesIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {label}
      </DropdownMenuItem>
    );
  return (
    <Button className="gap-1 px-2.5" aria-label={label} onClick={() => setLocale(next)}>
      <b>{t(`shell.language.short.${locale}`)}</b>
      <span className="text-text-muted">/ {t(`shell.language.short.${next}`)}</span>
    </Button>
  );
}
