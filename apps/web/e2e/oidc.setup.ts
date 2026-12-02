// The compose E2E's IdP is the mock OIDC provider (compose.oidc.yaml). This setup registers
// its users (support/oidc.ts) and, as the local admin over the admin API, maps their groups to
// roles, so the specs sign viewers, keyusers, experts and admins in via OIDC. Runs again against
// a kept stack: the IdP's users are replaced, existing mappings answer 409.
import { adminCredentials, oidcUrl } from "./support/env";
import { OIDC_USERS, ROLE_MAPPINGS } from "./support/oidc";
import { expect, test as setup } from "./support/test";

setup("the IdP knows the users and the server maps their groups to roles", async ({ request }) => {
  await setup.step("register the users of the IdP's sign-in page", async () => {
    const response = await request.put(`${oidcUrl()}/mock/users`, { data: { users: OIDC_USERS } });
    expect(response.status(), await response.text()).toBe(204);
  });

  await setup.step("map the groups to roles as the local admin", async () => {
    const login = await request.post("/api/v1/auth/login", { data: adminCredentials() });
    expect(login.status(), await login.text()).toBe(200);
    for (const mapping of ROLE_MAPPINGS) {
      const created = await request.post("/api/v1/admin/role-mappings", { data: mapping });
      expect([201, 409], await created.text()).toContain(created.status());
    }
    const list = await request.get("/api/v1/admin/role-mappings");
    expect(list.status()).toBe(200);
    const { mappings } = (await list.json()) as {
      mappings: { group: string; role: string; department: string | null }[];
    };
    for (const mapping of ROLE_MAPPINGS) {
      expect(mappings).toContainEqual(
        expect.objectContaining({ ...mapping, department: mapping.department ?? null }),
      );
    }
  });
});
