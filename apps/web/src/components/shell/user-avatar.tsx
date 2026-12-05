import { ROUTES, roleAllows } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import {
  BellIcon,
  BookOpenIcon,
  InfoIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  LogOutIcon,
  MessageSquareIcon,
  ShieldIcon,
  UserIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useLogout } from "../../lib/auth";
import { audienceGuide } from "../../lib/help";
import { useAudience } from "../../preferences/audience-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

import { AboutDialog } from "./about-dialog";
import { LanguageToggle } from "./language-toggle";
import { ThemeToggle } from "./theme-toggle";

/** Two initials: first and last word ("Dirk Mertens" → "DM"), else two letters ("admin" → "AD"). */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const first = [...(words[0] ?? "")];
  const last = [...(words.at(-1) ?? "")];
  const letters = words.length > 1 ? [first[0], last[0]] : first.slice(0, 2);
  return letters.join("").toLocaleUpperCase();
}

const AVATAR =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-tint font-semibold text-[13px] text-accent";

/**
 * The signed-in user's initials; they open the account menu: the name, "Meine Interviews" (while
 * AI is available, and always for role-less participants, whose landing page it is),
 * "API-Tokens" (every role, docs/design/README.md "Account menu"), "Benachrichtigungen" (every
 * signed-in user, while the server sends mails: ADR-0036), "Passwort ändern" (a local account
 * including a person without a role, ADR-0038), "Administration" (admins only), sign
 * out. A neutral icon while there is no session. The shared visitor of a public demo
 * (`session.visitor`, ADR-0037) is „Gast“: the name, „Über C4visual“ and the version footer, so
 * the demo too names its version, licence and notices; no account pages, and no
 * sign-out, which would only start the next visitor session.
 */
export function UserAvatar({
  preferencesInMenu = false,
}: {
  readonly preferencesInMenu?: boolean;
}) {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const logout = useLogout();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const help = audienceGuide({ audience, locale, role: session?.role });
  const [aboutOpen, setAboutOpen] = useState(false);
  const avatar = useRef<HTMLButtonElement>(null);
  if (session === undefined) {
    return (
      <span role="img" aria-label={t("shell.account.signedOut")} className={AVATAR}>
        <UserIcon aria-hidden="true" className="size-[18px]" strokeWidth={1.8} />
      </span>
    );
  }
  const visitor = session.visitor === true;
  const name = visitor
    ? t("shell.publicDemo.visitor")
    : (session.user.displayName ??
      (session.role === null ? t("interview.participant.you") : session.user.id));
  const signedInAs = t("shell.account.signedInAs", { name });
  // The name starts with the initials the button shows (WCAG 2.5.3).
  const avatarName = t("shell.account.avatar", { initials: initials(name), name });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={avatar}
            type="button"
            aria-label={avatarName}
            className={`${AVATAR} cursor-pointer`}
          >
            {initials(name)}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (aboutOpen) event.preventDefault();
          }}
        >
          <DropdownMenuLabel>{signedInAs}</DropdownMenuLabel>
          {preferencesInMenu && (
            <>
              <LanguageToggle inMenu />
              <ThemeToggle inMenu />
              <DropdownMenuSeparator />
            </>
          )}
          {!visitor && (session.aiAvailable || session.role === null) && (
            <DropdownMenuItem asChild>
              <Link to="/interviews" className="text-text no-underline hover:text-text">
                <MessageSquareIcon
                  aria-hidden="true"
                  className="size-4 text-text-2"
                  strokeWidth={1.8}
                />
                {t("interview.participant.title")}
              </Link>
            </DropdownMenuItem>
          )}
          {!visitor && session.role !== null && (
            <DropdownMenuItem asChild>
              <Link to="/account/api-tokens" className="text-text no-underline hover:text-text">
                <KeyRoundIcon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
                {t("shell.account.apiTokens")}
              </Link>
            </DropdownMenuItem>
          )}
          {!visitor && session.mail === true && (
            <DropdownMenuItem asChild>
              <Link
                // `/account` needs a role; a participant without one has the page in their shell.
                to={session.role === null ? "/interviews/notifications" : "/account/notifications"}
                className="text-text no-underline hover:text-text"
              >
                <BellIcon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
                {t("shell.account.notifications")}
              </Link>
            </DropdownMenuItem>
          )}
          {!visitor && session.localAccount === true && (
            <DropdownMenuItem asChild>
              <Link
                to={session.role === null ? "/interviews/password" : "/account/password"}
                className="text-text no-underline hover:text-text"
              >
                <LockKeyholeIcon
                  aria-hidden="true"
                  className="size-4 text-text-2"
                  strokeWidth={1.8}
                />
                {t("shell.account.password")}
              </Link>
            </DropdownMenuItem>
          )}
          {!visitor && roleAllows(ROUTES.listRoleMappings.role, session.role) && (
            <DropdownMenuItem asChild>
              <Link to="/admin/role-mappings" className="text-text no-underline hover:text-text">
                <ShieldIcon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
                {t("shell.account.administration")}
              </Link>
            </DropdownMenuItem>
          )}
          {!visitor && (
            <>
              <DropdownMenuItem asChild>
                <a
                  href={help.href}
                  hrefLang={help.language}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-text no-underline hover:text-text"
                >
                  <BookOpenIcon
                    aria-hidden="true"
                    className="size-4 text-text-2"
                    strokeWidth={1.8}
                  />
                  {t("shell.help.label")}
                  {help.fallback ? ` (${t("shell.help.english")})` : ""}
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
            <InfoIcon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
            {t("shell.about.title")}
          </DropdownMenuItem>
          {!visitor && (
            <DropdownMenuItem
              disabled={logout.isPending}
              onSelect={(event) => {
                // Stay open while signing out, so a failure can be shown here.
                event.preventDefault();
                logout.mutate();
              }}
            >
              <LogOutIcon aria-hidden="true" className="size-4 text-text-2" strokeWidth={1.8} />
              {t("shell.account.signOut")}
            </DropdownMenuItem>
          )}
          {!visitor && logout.isError && (
            <DropdownMenuLabel role="alert">{t("shell.account.signOutFailed")}</DropdownMenuLabel>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="font-normal text-text-muted text-xs">
            {t("shell.about.footer", {
              version: session.build?.version ?? t("shell.about.unavailable"),
            })}
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
      <AboutDialog
        open={aboutOpen}
        build={session.build}
        onClose={() => setAboutOpen(false)}
        onReturnFocus={() => avatar.current?.focus()}
      />
    </>
  );
}
