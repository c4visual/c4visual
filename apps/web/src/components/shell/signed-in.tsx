import { LOGIN_PAGE_PATH, safeReturnTo } from "@c4visual/api-contract";
import { Outlet, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useSession } from "../../lib/api";
import { isUnauthenticated, type SessionAccess } from "../../lib/auth";
import { AppShell } from "./app-shell";
import { useLastRef } from "./last-ref";
import { NoAccessPage } from "./status-page";

/** A session that ends while the page is open (a 401 anywhere, see lib/query-client.ts). */
export function useSignInWhenSessionEnds(): void {
  const router = useRouter();
  const { error } = useSession();
  const ended = isUnauthenticated(error);
  useEffect(() => {
    if (!ended) return;
    const { pathname, href } = router.state.location;
    if (pathname === LOGIN_PAGE_PATH) return;
    void router.navigate({
      to: LOGIN_PAGE_PATH,
      search: { returnTo: safeReturnTo(href) },
      replace: true,
    });
  }, [ended, router]);
}

/**
 * The layout of the pages without a ref (`/account/…`, docs/design/README.md "Pages without a
 * ref"): the usual shell at the last ref opened in this tab, whose navigation entries lead there
 * with none active. The guards are those of `/r/$ref` (`requireSession` in `beforeLoad`): without
 * a session the sign-in opens, without a role the no-access page shows.
 */
export function RefFreeLayout(props: { readonly access: SessionAccess }) {
  const session = useSession();
  if (props.access === "forbidden" || session.data?.role === null) return <NoAccessPage />;
  return <RefFreeShell />;
}

function RefFreeShell() {
  useSignInWhenSessionEnds();
  const lastRef = useLastRef();
  return (
    <AppShell currentRef={lastRef}>
      <Outlet />
    </AppShell>
  );
}
