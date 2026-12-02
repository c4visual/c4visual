// The mock OIDC provider (mock-oidc-provider.ts) as a stand-alone server: the IdP of the compose
// E2E (scripts/e2e.mjs, apps/web/e2e/compose.oidc.yaml), run in its container with plain `node`.
// It shows the sign-in page; the E2E setup registers the users over `PUT /mock/users`.
//
//   MOCK_OIDC_PORT=3999 MOCK_OIDC_ORIGIN=http://127.0.0.1:3999 MOCK_OIDC_CLIENT_ID=c4visual \
//   MOCK_OIDC_CLIENT_SECRET=… MOCK_OIDC_POST_LOGOUT_REDIRECT_URIS=http://127.0.0.1:3998/login?signedOut=true \
//   node mock-oidc-server.ts
//
// MOCK_OIDC_HOST (default 0.0.0.0) is the interface to listen on. The post-logout redirect URIs
// are separated by spaces. Exits on SIGTERM and SIGINT.

import { MockOidcProvider, type MockProviderOptions } from "./mock-oidc-provider.ts";

/** The provider's options from the environment; throws naming the variable that is wrong. */
export function mockOidcOptions(env: Readonly<Record<string, string | undefined>>) {
  const required = (name: string): string => {
    const value = env[name];
    if (value === undefined || value === "") throw new Error(`${name} is required`);
    return value;
  };
  const port = Number(required("MOCK_OIDC_PORT"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MOCK_OIDC_PORT must be a port number");
  }
  const origin = new URL(required("MOCK_OIDC_ORIGIN"));
  if (origin.origin !== required("MOCK_OIDC_ORIGIN").replace(/\/+$/, "")) {
    throw new Error("MOCK_OIDC_ORIGIN must be an origin (scheme, host and port only)");
  }
  return {
    host: env.MOCK_OIDC_HOST || "0.0.0.0",
    port,
    origin: origin.origin,
    clientId: required("MOCK_OIDC_CLIENT_ID"),
    clientSecret: required("MOCK_OIDC_CLIENT_SECRET"),
    postLogoutRedirectUris: (env.MOCK_OIDC_POST_LOGOUT_REDIRECT_URIS ?? "")
      .split(" ")
      .filter((uri) => uri !== ""),
    signInForm: true,
  } satisfies MockProviderOptions;
}

if (import.meta.main) {
  const provider = await MockOidcProvider.start(mockOidcOptions(process.env));
  console.log(`mock OIDC provider: issuer ${provider.issuer}`);
  // Nothing to keep: the users and codes live in memory only.
  const stop = () => process.exit(0);
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
