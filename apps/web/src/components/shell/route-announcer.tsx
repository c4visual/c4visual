import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pageText, useCurrentPage } from "../../theme/page-title";

/**
 * Tells screen readers that the page changed (WCAG 4.1.3): one visually hidden polite live
 * region that reads "Seite: <page>" once the address has changed to another path. It names the
 * page as the browser tab does (`usePageTitle`: the header's name, with the ref when that is not
 * `main`), so a page whose name arrives with its data is announced by that name. The first page
 * is not announced (the browser reads the document's title), and a change of search params alone
 * announces nothing, also when it renames the page (the landscape's level and focus are search
 * params, and a drill-down's header names the focus): the text stays the last path change's.
 * Neither do the tabs of one page (Prüfung, Administration), whose name stays. The focus stays
 * where it is: the skip link leads to the content.
 *
 * It sits in the root route, outside the shells, so it also announces the way from a page at a
 * ref to one without (the account, the interviews) and to the sign-in page.
 */
export function RouteAnnouncer() {
  const { t } = useTranslation();
  const pathname = useRouterState({ select: (state) => state.resolvedLocation?.pathname });
  const resolved = useRouterState({ select: (state) => state.resolvedLocation?.searchStr });
  // The address a navigation is on its way to: it changes before the page renders the new search
  // params (and a new name with them), the resolved one only after.
  const search = useRouterState({ select: (state) => state.location.searchStr });
  const page = useCurrentPage();
  const name = page === undefined ? undefined : pageText(page);
  /**
   * The path last seen and, after a change of path, the search params it arrived with: the page
   * is announced, also by a name that arrives later, until a navigation changes the search params.
   */
  const seen = useRef<{ readonly pathname: string; readonly arrived?: string } | undefined>(
    undefined,
  );
  const [text, setText] = useState("");
  useEffect(() => {
    if (pathname === undefined) return;
    const last = seen.current;
    if (last === undefined) {
      // The first page: the browser reads the document's title.
      seen.current = { pathname };
      return;
    }
    if (pathname !== last.pathname) seen.current = { pathname, arrived: resolved ?? "" };
    const arrived = seen.current?.arrived;
    if (arrived === undefined) return;
    if (search !== arrived || (resolved ?? "") !== arrived) {
      seen.current = { pathname };
      return;
    }
    if (name !== undefined) setText(t("shell.pageAnnouncement", { page: name }));
  }, [pathname, resolved, search, name, t]);
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-slot="route-announcer">
      {text}
    </div>
  );
}
