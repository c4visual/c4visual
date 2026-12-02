import { readLoginPageSearch } from "@c4visual/api-contract";
import { createFileRoute } from "@tanstack/react-router";
import { SignInPage, type SignInSearch } from "../components/auth/sign-in-page";

/**
 * The sign-in page. Pages that need a session send users here with `?returnTo=<their href>`; the
 * server's OIDC routes send failed logins here with `?error=<code>` (and the login's `returnTo`);
 * logout and, after its own logout, the IdP (the server's default post-logout URL) add
 * `?signedOut=true`. `?method=local` shows the local admin form even when OIDC is configured
 * (first setup, break-glass access).
 */
export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): SignInSearch => readLoginPageSearch(search),
  component: LoginRoute,
});

function LoginRoute() {
  return <SignInPage search={Route.useSearch()} />;
}
