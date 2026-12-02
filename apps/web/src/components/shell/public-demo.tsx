import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { authMethodsQuery, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";

/** The project's repository, where the public demo's banner leads. */
export const REPOSITORY_URL = "https://github.com/c4visual/c4visual";

/**
 * Whether this install is a public demo (`C4V_PUBLIC_DEMO`, ADR-0037): every session of one says
 * so (`Session.publicDemo`), and before there is one, the login methods do (the sign-in page
 * reads them; here they are only observed, never fetched).
 */
export function usePublicDemo(): boolean {
  const session = useSession();
  const methods = useQuery({ ...authMethodsQuery, enabled: false });
  return session.data?.publicDemo === true || methods.data?.publicDemo === true;
}

/**
 * The public demo's banner, on every page: „Öffentliche Demo: Beispielunternehmen, nur lesen“ and
 * a link to the repository. The read-only note's neutral look across the page's top
 * (`surface-subtle`, 1px `border`, `text-2`, a bold lead-in): a note, never a finding colour.
 */
export function PublicDemoBanner() {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("shell.publicDemo.label")}
      data-public-demo=""
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b bg-surface-subtle px-4 py-2.5 font-sans text-[13px] text-text-2 leading-[19px] sm:px-8"
    >
      <span>
        <strong className="font-semibold">{t("shell.publicDemo.lead")}</strong>{" "}
        {t("shell.publicDemo.text")}
      </span>
      <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">
        {t("shell.publicDemo.repository")}
      </a>
    </aside>
  );
}

/**
 * The outermost box of a page: at least the window's height. In a public demo the banner sits
 * above it and the page takes the rest, so the banner adds no scrolling; in every other install
 * this is the one `min-h-screen` box the pages always had. A page that fills the window (`fill`,
 * the matrix pages) gets exactly the window's height instead, never below 720px:
 * in a shorter window the page scrolls rather than squeeze the matrix to nothing.
 */
export function ScreenFrame(props: {
  readonly className?: string;
  readonly fill?: boolean;
  readonly children: ReactNode;
}) {
  const demo = usePublicDemo();
  const height = props.fill === true ? "h-dvh min-h-[720px]" : "min-h-screen";
  if (!demo) return <div className={cn(height, props.className)}>{props.children}</div>;
  return (
    <div className={cn("flex flex-col", height)}>
      <PublicDemoBanner />
      <div className={cn("grow", props.fill === true && "min-h-0", props.className)}>
        {props.children}
      </div>
    </div>
  );
}
