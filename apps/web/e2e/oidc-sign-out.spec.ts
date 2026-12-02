// Real IdP end-session navigation held briefly to expose a competing sign-in redirect.
import { BASE_URL, oidcUrl } from "./support/env";
import { OIDC_USERS, signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });

for (const [username, path] of [
  ["viewer", "/r/main/landscape"],
  ["invitee", "/interviews"],
] as const) {
  test(`OIDC sign-out finishes at the signed-out page with a delayed IdP (${username})`, async ({
    page,
  }) => {
    await signIn(page, username, path);
    const origin = oidcUrl();
    const logoutPath = "/realms/c4v/logout";
    let endSessionRequests = 0;
    await page.route(
      (url) => url.origin === origin && url.pathname === logoutPath,
      async (route) => {
        endSessionRequests++;
        // A controlled adversarial response delay, not a wait for the app to settle. The
        // assertions wait for the real IdP response and the returned login document below.
        await new Promise((resolve) => setTimeout(resolve, 300));
        await route.continue();
      },
    );
    const automaticSignIns: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.pathname === "/api/v1/auth/oidc/login" ||
        (url.origin === origin && url.pathname === "/realms/c4v/authorize")
      )
        automaticSignIns.push(url.pathname);
    });
    await page
      .getByRole("button", {
        name: t("shell.account.signedInAs", { name: OIDC_USERS[username].name }),
        exact: true,
      })
      .click();
    const [ended, returned] = await Promise.all([
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.origin === origin && url.pathname === logoutPath;
      }),
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          response.request().isNavigationRequest() &&
          url.origin === BASE_URL &&
          url.pathname === "/login" &&
          url.searchParams.get("signedOut") === "true"
        );
      }),
      page.getByRole("menuitem", { name: t("shell.account.signOut"), exact: true }).click(),
    ]);
    expect(ended.status()).toBe(302);
    expect(returned.status()).toBe(200);
    await expect(page).toHaveURL(`${BASE_URL}/login?signedOut=true`);
    // The signed-out notice is already visible while auth methods still show a second status.
    // Wait for the real sign-in entry before checking the settled page/no automatic sign-in.
    await expect(
      page.getByRole("link", { name: t("shell.signIn.oidc.generic"), exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: t("shell.signIn.signedOut") }),
    ).toHaveText(t("shell.signIn.signedOut"));
    expect(endSessionRequests).toBe(1);
    expect(automaticSignIns).toEqual([]);
    expect((await page.request.get("/api/v1/identity")).status()).toBe(401);
  });
}
