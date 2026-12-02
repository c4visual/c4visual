import { Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AppShell } from "../../components/shell/app-shell";
import { Brand } from "../../components/shell/brand";
import { LanguageToggle } from "../../components/shell/language-toggle";
import { useLastRef } from "../../components/shell/last-ref";
import { ScreenFrame } from "../../components/shell/public-demo";
import { useSignInWhenSessionEnds } from "../../components/shell/signed-in";
import { ThemeToggle } from "../../components/shell/theme-toggle";
import { UserAvatar } from "../../components/shell/user-avatar";
import { useSession } from "../../lib/api";

/** A roleless identity never mounts company navigation, refs, search, modes or the palette. */
export function ParticipantShell() {
  useSignInWhenSessionEnds();
  const session = useSession();
  const ref = useLastRef();
  const { t } = useTranslation();
  if (session.isError || !session.data) return null;
  if (session.data.role !== null)
    return (
      <AppShell currentRef={ref}>
        <Outlet />
      </AppShell>
    );
  return (
    <ScreenFrame className="bg-page font-sans text-text">
      <a className="sr-only focus:not-sr-only" href="#content">
        {t("shell.skipToContent")}
      </a>
      <header className="flex flex-wrap items-center gap-3 border-border border-b bg-surface px-4 py-3 sm:px-8">
        <Brand className="mr-auto p-0" />
        <LanguageToggle />
        <ThemeToggle />
        <UserAvatar />
      </header>
      <main id="content" className="mx-auto flex max-w-[1120px] flex-col gap-6 p-4 sm:p-8">
        <Outlet />
      </main>
    </ScreenFrame>
  );
}
