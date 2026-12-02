import { useLocation } from "@tanstack/react-router";
import { CircleHelpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { pageGuide } from "../../lib/help";
import { useAudience } from "../../preferences/audience-provider";
import { Button } from "../ui/button";

/** Existing icon-link part, outside the h1; a new tab never leaves unsaved work. */
export function PageHelpLink() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const role = useSession().data?.role;
  const pathname = useLocation({ select: (location) => location.pathname });
  const help = pageGuide(pathname, { audience, locale, role });
  const label = t(help.fallback ? "shell.help.sectionEnglish" : "shell.help.section");
  return (
    <Button variant="secondary" size="icon" className="size-6" asChild>
      <a
        href={help.href}
        hrefLang={help.language}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        title={label}
      >
        <CircleHelpIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </a>
    </Button>
  );
}
