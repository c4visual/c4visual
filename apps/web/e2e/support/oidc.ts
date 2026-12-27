/**
 * The users of the compose E2E's identity provider, the mock OIDC provider
 * (apps/server/test/mock-oidc-provider.ts, started by `apps/web/e2e/compose.oidc.yaml`), and the
 * role mappings that turn their groups into roles (ADR-0008). `oidc.setup.ts` registers both;
 * `signIn` signs a user in through the app's login redirect and the IdP's sign-in page.
 */
import type { Page } from "@playwright/test";
import { oidcUrl } from "./env";
import { expect } from "./test";

/** The claims the IdP puts into a user's ID token; `groups` is the server's groups claim. */
export interface OidcUser {
  readonly sub: string;
  readonly name: string;
  readonly email: string;
  readonly groups: readonly string[];
}

/** Sign-in names of the IdP's users, one per role, and a keyuser of a second department. */
export type OidcUsername =
  "invitee" | "viewer" | "keyuser-vertrieb" | "keyuser-einkauf" | "expert" | "admin";

export const OIDC_USERS = {
  invitee: {
    sub: "e2e-roleless-invitee",
    name: "Anna Interview",
    email: "anna.interview@example.com",
    groups: [],
  },
  viewer: {
    sub: "e2e-viewer",
    name: "Vera Viewer",
    email: "vera.viewer@example.com",
    groups: ["c4v-e2e-viewers"],
  },
  "keyuser-vertrieb": {
    sub: "e2e-keyuser-vertrieb",
    name: "Kai Vertrieb",
    email: "kai.vertrieb@example.com",
    groups: ["c4v-e2e-keyusers-vertrieb"],
  },
  "keyuser-einkauf": {
    sub: "e2e-keyuser-einkauf",
    name: "Eva Einkauf",
    email: "eva.einkauf@example.com",
    groups: ["c4v-e2e-keyusers-einkauf"],
  },
  expert: {
    sub: "e2e-expert",
    name: "Erik Expert",
    email: "erik.expert@example.com",
    groups: ["c4v-e2e-experts"],
  },
  admin: {
    sub: "e2e-admin",
    name: "Ada Admin",
    email: "ada.admin@example.com",
    groups: ["c4v-e2e-admins"],
  },
} as const satisfies Record<OidcUsername, OidcUser>;

/** A role mapping as `POST /api/v1/admin/role-mappings` takes it. */
export interface RoleMapping {
  readonly group: string;
  readonly role: "viewer" | "keyuser" | "expert" | "admin";
  readonly department?: string;
}

/** Each user's group to its role; keyusers with their department (the example's ids). */
export const ROLE_MAPPINGS: readonly RoleMapping[] = [
  { group: "c4v-e2e-viewers", role: "viewer" },
  { group: "c4v-e2e-keyusers-vertrieb", role: "keyuser", department: "vertrieb" },
  { group: "c4v-e2e-keyusers-einkauf", role: "keyuser", department: "einkauf" },
  { group: "c4v-e2e-experts", role: "expert" },
  { group: "c4v-e2e-admins", role: "admin" },
];

/** The IdP's sign-in page (plain HTML of the mock, English only, not the app's texts). */
export const MOCK_SIGN_IN = { username: "Username", submit: "Sign in" } as const;

/** `text` as a literal in a regular expression. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Opens `path` without a session and signs `username` in via OIDC: the app sends the browser
 * straight to the IdP (OIDC wins over the local form), the user signs in on its page, and the
 * callback returns to `path`. Waits on the URLs, never on time. `button`: on a stack with local accounts beside
 * the IdP (`--demo`) the sign-in page asks first, and this is its button for the company sign-in.
 */
export async function signIn(
  page: Page,
  username: OidcUsername,
  path = "/r/main/landscape",
  button?: string,
): Promise<void> {
  await page.goto(path);
  if (button !== undefined) {
    const company = page
      .getByRole("link", { name: button })
      .or(page.getByRole("button", { name: button }));
    await company.click();
  }
  await signInAtProvider(page, username);
  await expect(page).toHaveURL(new RegExp(`${literal(path)}$`));
}

/**
 * The IdP's own page of {@link signIn}: waits until the app has sent the browser there and signs `username`
 * in. For an address that leads on by itself (`/d/<key>`): the caller waits for where it ends.
 */
export async function signInAtProvider(page: Page, username: OidcUsername): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`^${literal(oidcUrl())}/realms/c4v/authorize\\?`));
  await page.getByLabel(MOCK_SIGN_IN.username).fill(username);
  await page.getByRole("button", { name: MOCK_SIGN_IN.submit, exact: true }).click();
}
