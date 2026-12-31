import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useOtherRefSearch } from "../../features/scenarios/ref-search";
import { isOutcomeUnknown, useSession } from "../../lib/api";
import { useLogout } from "../../lib/auth";
import { DEFAULT_REF } from "../../lib/refs";
import { usePageTitle } from "../../theme/page-title";
import { Button } from "../ui/button";
import { Brand } from "./brand";
import { LanguageToggle } from "./language-toggle";
import { ScreenFrame } from "./public-demo";
import { ThemeToggle } from "./theme-toggle";

/**
 * A page without the shell: one panel with an h1, a description and the content (actions, the
 * sign-in form). `brand` puts the logo and name above the title. DE/EN and the light/dark toggle
 * sit at the top right in the top bar's order, as on the interview participant's page, so
 * the language and theme can change before sign-in. No bar: the page stays without the shell, and
 * the panel keeps its place 15vh from the top (the 64px toggle row included). The title also names
 * the page in the browser tab (`usePageTitle`).
 */
export function StatusPanel(props: {
  readonly title: string;
  readonly description?: string;
  readonly brand?: boolean;
  readonly children?: ReactNode;
}) {
  usePageTitle(props.title);
  return (
    <ScreenFrame className="bg-page font-sans text-text">
      <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3 sm:px-8">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <main
        id="content"
        className="flex items-start justify-center px-4 pt-[max(16px,calc(15vh_-_64px))]"
      >
        <section className="w-full max-w-[520px] rounded-xl border border-border bg-surface p-6">
          {props.brand === true && <Brand className="px-0 pt-0 pb-5" />}
          <h1 className="font-semibold text-[28px] leading-9 tracking-[-0.01em]">{props.title}</h1>
          {props.description !== undefined && (
            <p className="mt-1.5 text-sm text-text-3">{props.description}</p>
          )}
          {props.children !== undefined && (
            <div className="mt-5 flex flex-col items-start gap-4">{props.children}</div>
          )}
        </section>
      </main>
    </ScreenFrame>
  );
}

/** Unknown address or invalid ref: a way back to the landscape. */
export function NotFoundPage() {
  const { t } = useTranslation();
  const roleless = useSession().data?.role === null;
  const toRef = useOtherRefSearch();
  return (
    <StatusPanel title={t("shell.notFound.title")} description={t("shell.notFound.description")}>
      <Button asChild>
        {roleless ? (
          <Link to="/interviews" className="no-underline">
            {t("interview.participant.title")}
          </Link>
        ) : (
          <Link
            to="/r/$ref/landscape"
            params={{ ref: DEFAULT_REF }}
            search={toRef(DEFAULT_REF)}
            className="no-underline"
          >
            {t("shell.notFound.action")}
          </Link>
        )}
      </Button>
    </StatusPanel>
  );
}

/** Unexpected error while rendering a route. */
export function ErrorPage() {
  const { t } = useTranslation();
  return (
    <StatusPanel title={t("shell.error.title")} description={t("shell.error.description")}>
      <Button onClick={() => window.location.reload()}>{t("shell.error.reload")}</Button>
    </StatusPanel>
  );
}

/**
 * Signed in without a workspace role: the permitted My Interviews destination and sign-out.
 * The `/r/$ref` layout renders it when its strict role guard reports `forbidden`.
 */
export function NoAccessPage() {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <StatusPanel title={t("shell.noAccess.title")} description={t("shell.noAccess.description")}>
      <Button asChild>
        <Link to="/interviews">{t("interview.participant.title")}</Link>
      </Button>
      <Button disabled={logout.isPending} onClick={() => logout.mutate()}>
        {t("shell.account.signOut")}
      </Button>
      {logout.isError && (
        <p role="alert" className="text-[13px] text-text-2">
          {t(
            isOutcomeUnknown(logout.error)
              ? "shell.account.signOutUnknown"
              : "shell.account.signOutFailed",
          )}
        </p>
      )}
    </StatusPanel>
  );
}
