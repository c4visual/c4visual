// The mock OIDC provider as the compose E2E runs it: the sign-in page, the users registered
// over `PUT /mock/users`, a login through the app with a role mapping created over the admin API,
// and the stand-alone entry (mock-oidc-server.ts) started with plain `node`, as its container does.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { login, useTestServer } from "./helpers.ts";
import { MockOidcProvider } from "./mock-oidc-provider.ts";
import { mockOidcOptions } from "./mock-oidc-server.ts";
import { finishOidcLogin, startOidcLogin } from "./oidc-login.ts";

const startServer = useTestServer();
let provider: MockOidcProvider;

beforeAll(async () => {
  provider = await MockOidcProvider.start({ signInForm: true });
});
afterAll(() => provider.close());
beforeEach(() => provider.reset());

const KEYUSER = {
  sub: "kim-vertrieb",
  name: "Kim Keyuser",
  email: "kim@example.com",
  groups: ["c4v-keyusers-vertrieb"],
};

async function putUsers(body: unknown): Promise<Response> {
  return fetch(new URL("/mock/users", provider.issuer), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const unescapeHtml = (value: string) =>
  value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

interface SignInForm {
  /** Where it posts. */
  readonly action: string;
  /** Its hidden fields. */
  readonly fields: URLSearchParams;
  /** A user's button: the username it posts and its label; `null` for the username field's form. */
  readonly button: { readonly username: string; readonly label: string } | null;
}

/** The sign-in page's forms, in page order: one per registered user, then the username field's. */
function parseForms(page: string): SignInForm[] {
  return [...page.matchAll(/<form method="post" action="([^"]+)">([\s\S]*?)<\/form>/g)].map(
    ([, action, body]) => {
      const fields = new URLSearchParams();
      for (const [, name, value] of (body ?? "").matchAll(
        /<input type="hidden" name="([^"]*)" value="([^"]*)">/g,
      )) {
        fields.append(unescapeHtml(name ?? ""), unescapeHtml(value ?? ""));
      }
      const button = /<button type="submit" name="username" value="([^"]*)">([^<]*)<\/button>/.exec(
        body ?? "",
      );
      return {
        action: unescapeHtml(action ?? ""),
        fields,
        button:
          button === null
            ? null
            : { username: unescapeHtml(button[1] ?? ""), label: unescapeHtml(button[2] ?? "") },
      };
    },
  );
}

/** The sign-in page's username form: where it posts and its hidden fields. */
function parseForm(page: string): { action: string; fields: URLSearchParams } {
  const form = parseForms(page).find((candidate) => candidate.button === null);
  if (form === undefined) throw new Error("no sign-in form");
  expect(page).toContain('<label for="username">Username</label>');
  return form;
}

async function signIn(action: string, fields: URLSearchParams, username: string) {
  const form = new URLSearchParams(fields);
  form.set("username", username);
  return fetch(action, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
    redirect: "manual",
  });
}

describe("sign-in page", () => {
  test("a registered user signs in and gets the role of the mapped group", async () => {
    const server = await startServer({ config: { oidc: provider.config() } });
    expect((await putUsers({ users: { kim: KEYUSER } })).status).toBe(204);
    const admin = await login(server.app);
    const mapping = await server.app.inject({
      method: "POST",
      url: "/api/v1/admin/role-mappings",
      headers: { cookie: admin },
      payload: { group: "c4v-keyusers-vertrieb", role: "keyuser", department: "vertrieb" },
    });
    expect(mapping.statusCode, mapping.body).toBe(201);

    const { authorizationUrl, stateCookie } = await startOidcLogin(server.app, {
      returnTo: "/r/main/my-area",
    });
    const page = await fetch(authorizationUrl);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    const { action, fields } = parseForm(await page.text());
    expect(action).toBe(`${provider.issuer}/authorize`);
    expect(Object.fromEntries(fields)).toEqual(
      Object.fromEntries(new URL(authorizationUrl).searchParams),
    );

    const back = await signIn(action, fields, "kim");
    expect(back.status).toBe(302);
    const result = await finishOidcLogin(server.app, new URL(back.headers.get("location") ?? ""), [
      stateCookie,
    ]);
    expect(result.response.headers.location).toBe("http://localhost:3000/r/main/my-area");
    const session = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie: result.cookie ?? "" },
    });
    expect(session.json()).toMatchObject({
      user: { displayName: "Kim Keyuser" },
      role: "keyuser",
      departments: ["org:vertrieb"],
    });
  });

  test("an unknown username gets the page again with an error, and no code", async () => {
    await putUsers({ users: { kim: KEYUSER } });
    const authorize = new URL(`${provider.issuer}/authorize`);
    for (const [name, value] of Object.entries({
      client_id: provider.clientId,
      redirect_uri: "http://localhost:3000/api/v1/auth/oidc/callback",
      response_type: "code",
      scope: "openid",
      code_challenge: "x".repeat(43),
      code_challenge_method: "S256",
      state: 'a"<b>&c',
    })) {
      authorize.searchParams.set(name, value);
    }
    const page = await (await fetch(authorize)).text();
    // Parameters are escaped into the hidden fields.
    expect(page).toContain('name="state" value="a&quot;&lt;b&gt;&amp;c"');
    const { action, fields } = parseForm(page);

    const unknown = await signIn(action, fields, "mallory");
    expect(unknown.status).toBe(200);
    expect(await unknown.text()).toContain("Unknown user “mallory”.");

    const known = await signIn(action, fields, "kim");
    const location = new URL(known.headers.get("location") ?? "");
    expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("lists the registered users as buttons, and a button signs in as its user", async () => {
    const server = await startServer({ config: { oidc: provider.config() } });
    const users = {
      kim: KEYUSER,
      "ex<pert>": { sub: "expert-1", name: "Thomas & Co", groups: [] },
      bare: { sub: "bare-1" },
    };
    expect((await putUsers({ users })).status).toBe(204);
    const admin = await login(server.app);
    const mapping = await server.app.inject({
      method: "POST",
      url: "/api/v1/admin/role-mappings",
      headers: { cookie: admin },
      payload: { group: "c4v-keyusers-vertrieb", role: "keyuser", department: "vertrieb" },
    });
    expect(mapping.statusCode, mapping.body).toBe(201);

    const { authorizationUrl, stateCookie } = await startOidcLogin(server.app);
    const page = await (await fetch(authorizationUrl)).text();
    const forms = parseForms(page);
    // One button per user of PUT /mock/users, in its order, with the display name and the
    // username (escaped); then the username field, which the E2E specs fill in.
    expect(forms.map((form) => form.button)).toEqual([
      { username: "kim", label: "Kim Keyuser (kim)" },
      { username: "ex<pert>", label: "Thomas & Co (ex<pert>)" },
      { username: "bare", label: "bare" },
      null,
    ]);
    expect(page).toContain("Thomas &amp; Co (ex&lt;pert&gt;)");
    const request = Object.fromEntries(new URL(authorizationUrl).searchParams);
    for (const form of forms) {
      expect(form.action).toBe(`${provider.issuer}/authorize`);
      expect(Object.fromEntries(form.fields)).toEqual(request);
    }

    // The button posts its form: the hidden fields and the button's username.
    const kim = forms[0];
    if (kim?.button == null) throw new Error("no button for kim");
    const back = await signIn(kim.action, kim.fields, kim.button.username);
    expect(back.status).toBe(302);
    const result = await finishOidcLogin(server.app, new URL(back.headers.get("location") ?? ""), [
      stateCookie,
    ]);
    const session = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie: result.cookie ?? "" },
    });
    expect(session.json()).toMatchObject({
      user: { displayName: "Kim Keyuser" },
      role: "keyuser",
      departments: ["org:vertrieb"],
    });
  });

  test("without registered users the page shows only the username field", async () => {
    const authorize = new URL(`${provider.issuer}/authorize`);
    authorize.searchParams.set("client_id", provider.clientId);
    authorize.searchParams.set("redirect_uri", "http://localhost:3000/api/v1/auth/oidc/callback");
    const page = await (await fetch(authorize)).text();
    expect(parseForms(page).map((form) => form.button)).toEqual([null]);
    expect(page).not.toContain("Registered users");
  });

  test("PUT /mock/users refuses users without a subject", async () => {
    expect((await putUsers({ users: { kim: { name: "Kim" } } })).status).toBe(400);
    expect((await putUsers({ users: [] })).status).toBe(400);
    expect((await putUsers("nope")).status).toBe(400);
  });
});

describe("the stand-alone server (mock-oidc-server.ts)", () => {
  const env = {
    MOCK_OIDC_PORT: "3999",
    MOCK_OIDC_ORIGIN: "http://127.0.0.1:3999",
    MOCK_OIDC_CLIENT_ID: "c4visual-e2e",
    MOCK_OIDC_CLIENT_SECRET: "secret",
    MOCK_OIDC_POST_LOGOUT_REDIRECT_URIS: "http://127.0.0.1:3998/login?signedOut=true",
  };

  test("takes its options from the environment", () => {
    expect(mockOidcOptions(env)).toEqual({
      host: "0.0.0.0",
      port: 3999,
      origin: "http://127.0.0.1:3999",
      clientId: "c4visual-e2e",
      clientSecret: "secret",
      postLogoutRedirectUris: ["http://127.0.0.1:3998/login?signedOut=true"],
      signInForm: true,
    });
    expect(() => mockOidcOptions({ ...env, MOCK_OIDC_PORT: "0" })).toThrow(/MOCK_OIDC_PORT/);
    expect(() => mockOidcOptions({ ...env, MOCK_OIDC_ORIGIN: "http://x/realms" })).toThrow(
      /MOCK_OIDC_ORIGIN/,
    );
    expect(() => mockOidcOptions({ ...env, MOCK_OIDC_CLIENT_SECRET: "" })).toThrow(
      /MOCK_OIDC_CLIENT_SECRET is required/,
    );
  });

  test("runs with plain node and serves the discovery document", async () => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./mock-oidc-server.ts", import.meta.url))],
      {
        env: {
          PATH: process.env.PATH,
          ...env,
          MOCK_OIDC_HOST: "127.0.0.1",
          MOCK_OIDC_PORT: String(port),
          MOCK_OIDC_ORIGIN: origin,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const stderr: Buffer[] = [];
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    try {
      // A start that fails (e.g. syntax node cannot strip) ends the wait with its stderr.
      const exited = once(child, "exit").then(([code]) => {
        throw new Error(`exited with ${code}: ${Buffer.concat(stderr).toString("utf8")}`);
      });
      exited.catch(() => {});
      const [line] = (await Promise.race([once(child.stdout, "data"), exited])) as [Buffer];
      expect(line.toString("utf8")).toContain(`issuer ${origin}/realms/c4v`);
      const discovery = await fetch(`${origin}/realms/c4v/.well-known/openid-configuration`);
      expect(await discovery.json()).toMatchObject({
        issuer: `${origin}/realms/c4v`,
        authorization_endpoint: `${origin}/realms/c4v/authorize`,
      });
    } finally {
      child.kill();
    }
  });
});

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}
