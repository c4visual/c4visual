/**
 * Where the suite runs: `scripts/e2e.mjs` (`pnpm e2e`) starts the compose stack and sets these
 * variables. To run against another server, set them yourself (its repository must be empty: the
 * setup uploads the example to `main`; its IdP must be the mock OIDC provider).
 */
import { fileURLToPath } from "node:url";

/** Origin of the server (SPA, `/api`, `/mcp`); the server's `C4V_PUBLIC_URL`. */
export const BASE_URL = process.env.C4V_E2E_BASE_URL ?? "http://127.0.0.1:3000";

/** The local bootstrap admin of the server under test (`C4V_ADMIN_*`). */
export function adminCredentials(): { readonly username: string; readonly password: string } {
  const username = process.env.C4V_E2E_ADMIN_USERNAME;
  const password = process.env.C4V_E2E_ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error(
      "C4V_E2E_ADMIN_USERNAME and C4V_E2E_ADMIN_PASSWORD are not set: run the suite with `pnpm e2e`",
    );
  }
  return { username, password };
}

/**
 * Origin of the mock OIDC provider, the server's IdP (`apps/web/e2e/compose.oidc.yaml`): its issuer
 * is `<origin>/realms/c4v`, and the setup registers the users of its sign-in page there.
 */
export function oidcUrl(): string {
  const url = process.env.C4V_E2E_OIDC_URL;
  if (!url) {
    throw new Error("C4V_E2E_OIDC_URL is not set: run the suite with `pnpm e2e`");
  }
  return url.replace(/\/+$/, "");
}

/**
 * The admin's signed-in browser state, written by the setup project, used by the specs. Outside
 * test-results/ (emptied by every run), so specs can run again with `--no-deps` against a kept
 * stack. Git- and docker-ignored.
 */
export const ADMIN_STATE = fileURLToPath(new URL("../.auth/admin.json", import.meta.url));
