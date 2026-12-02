// An in-process OpenID Connect provider for tests: discovery, authorization (Authorization Code +
// PKCE S256), token endpoint (client_secret_post/basic), userinfo, JWKS and RP-initiated logout,
// with ID tokens signed RS256 by node:crypto. Deliberately independent of openid-client (the code under test).
//
// The server tests drive it in-process (`MockOidcProvider.start()`, the `user` knob). With
// `signInForm` it is the IdP of the compose E2E (mock-oidc-server.ts): a sign-in page where the
// browser picks a user registered over `PUT /mock/users`. Node built-ins and erasable TypeScript
// only, so the E2E container runs this file with plain `node`.

import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
  timingSafeEqual,
} from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { OidcConfig } from "../src/config.ts";

const REALM = "/realms/c4v";
const KID = "test-key-1";

interface IssuedCode {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly nonce: string | null;
  readonly claims: Readonly<Record<string, unknown>>;
}

export interface MockProviderOptions {
  readonly clientId?: string;
  /** `null` for a public client (no client authentication). */
  readonly clientSecret?: string | null;
  /** Advertise an end_session_endpoint (default true). */
  readonly endSession?: boolean;
  /** The advertised end_session_endpoint (default: the provider's own `/logout`). */
  readonly endSessionEndpoint?: string;
  /**
   * Post-logout redirect URIs registered for the client, compared exactly like Entra ID does.
   * Default: the server's default, `http://localhost:3000/login?signedOut=true`.
   */
  readonly postLogoutRedirectUris?: readonly string[];
  /** Interface to listen on (default 127.0.0.1). */
  readonly host?: string;
  /** Port to listen on (default 0: any free port). */
  readonly port?: number;
  /**
   * Origin of the issuer URL (default `http://127.0.0.1:<port>`): where the relying party and the
   * browser reach this provider, e.g. a published container port.
   */
  readonly origin?: string;
  /**
   * Show a sign-in page at the authorization endpoint instead of logging in
   * {@link MockOidcProvider.user} at once: the browser picks one of
   * {@link MockOidcProvider.users}, by its button or by typing its username (default false).
   */
  readonly signInForm?: boolean;
}

/** The claims of a user who signs in on the sign-in page; `sub` is required. */
export type MockUserClaims = Readonly<Record<string, unknown>> & { readonly sub: string };

/** Body of `PUT /mock/users`: the users of the sign-in page by username (replaces them all). */
export interface MockUsersRequest {
  readonly users: Readonly<Record<string, MockUserClaims>>;
}

/** The server's default post-logout redirect URL for `C4V_PUBLIC_URL=http://localhost:3000`. */
export const SIGNED_OUT_URL = "http://localhost:3000/login?signedOut=true";

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

function signJwt(payload: object, key: KeyObject): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: KID }));
  const body = base64url(JSON.stringify(payload));
  const signature = sign("sha256", Buffer.from(`${header}.${body}`), key);
  return `${header}.${body}.${base64url(signature)}`;
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(302, { location });
  response.end();
}

function html(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(body);
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** The sign-in page's username field, next to the authorization request's parameters. */
const USERNAME_FIELD = "username";

/** The authorization request's parameters as hidden fields of a sign-in form. */
function hiddenFields(parameters: URLSearchParams): string {
  return [...parameters]
    .filter(([name]) => name !== USERNAME_FIELD)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
    )
    .join("\n");
}

/** A user's label on the sign-in page: the display name (`name` claim) and the username. */
function userLabel(username: string, claims: MockUserClaims): string {
  const name = typeof claims.name === "string" && claims.name.trim() !== "" ? claims.name : null;
  return name === null ? username : `${name} (${username})`;
}

/**
 * The sign-in page: one button per registered user, in the order `PUT /mock/users` gave
 * them, each in a form of its own that posts the authorization request's parameters (hidden
 * fields) and the user's username back to the authorization endpoint; below them the username
 * field the E2E specs fill in. Plain HTML, no scripts.
 */
function signInPage(
  action: string,
  parameters: URLSearchParams,
  users: ReadonlyMap<string, MockUserClaims>,
  error: string | null,
): string {
  const hidden = hiddenFields(parameters);
  const buttons = [...users].map(([username, claims]) => {
    const value = escapeHtml(username);
    const label = escapeHtml(userLabel(username, claims));
    return `<li><form method="post" action="${escapeHtml(action)}">
${hidden}
<button type="submit" name="${USERNAME_FIELD}" value="${value}">${label}</button>
</form></li>`;
  });
  const list =
    buttons.length === 0
      ? ""
      : `<h2>Registered users</h2>
    <ul>
${buttons.join("\n")}
    </ul>
    <h2>Other user</h2>`;
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Mock IdP: sign in</title></head>
  <body>
    <h1>Mock IdP</h1>
    ${error === null ? "" : `<p role="alert">${escapeHtml(error)}</p>`}
    ${list}
    <form method="post" action="${escapeHtml(action)}">
${hidden}
      <label for="username">Username</label>
      <input id="username" name="${USERNAME_FIELD}" autocomplete="username" required>
      <button type="submit">Sign in</button>
    </form>
  </body>
</html>
`;
}

function isUsersRequest(value: unknown): value is MockUsersRequest {
  if (typeof value !== "object" || value === null) return false;
  const users = (value as { users?: unknown }).users;
  if (typeof users !== "object" || users === null || Array.isArray(users)) return false;
  return Object.values(users).every(
    (claims) =>
      typeof claims === "object" &&
      claims !== null &&
      typeof (claims as { sub?: unknown }).sub === "string",
  );
}

export class MockOidcProvider {
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string | null;

  /** Claims of the user who "logs in" at the next authorization request (`sub` required). */
  user: Record<string, unknown> = { sub: "user-1", name: "Erika Mustermann" };
  /** Extra claims only the userinfo endpoint returns. */
  userinfo: Record<string, unknown> = {};
  /** Merged into issued ID tokens, e.g. a wrong nonce or audience. */
  idTokenOverrides: Record<string, unknown> = {};
  /** Sign ID tokens with a key that is not in the JWKS (same kid). */
  signWithForeignKey = false;
  /** Answer the next authorization request with this OAuth error code. */
  authorizationError: string | null = null;
  /** The users of the sign-in page by username (`signInForm`); `PUT /mock/users` replaces them. */
  users: ReadonlyMap<string, MockUserClaims> = new Map();

  /** Bodies of all token requests, for assertions. */
  readonly tokenRequests: URLSearchParams[] = [];
  userinfoRequests = 0;

  readonly #server: Server;
  readonly #key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  readonly #foreignKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  readonly #endSession: boolean;
  readonly #endSessionEndpoint: string | undefined;
  readonly #postLogoutRedirectUris: readonly string[];
  readonly #signInForm: boolean;
  readonly #codes = new Map<string, IssuedCode>();
  readonly #accessTokens = new Map<string, Readonly<Record<string, unknown>>>();

  private constructor(server: Server, origin: string, options: MockProviderOptions) {
    this.#server = server;
    this.issuer = `${origin}${REALM}`;
    this.clientId = options.clientId ?? "c4visual";
    this.clientSecret =
      options.clientSecret === undefined ? "test-client-secret" : options.clientSecret;
    this.#endSession = options.endSession ?? true;
    this.#endSessionEndpoint = options.endSessionEndpoint;
    this.#postLogoutRedirectUris = options.postLogoutRedirectUris ?? [SIGNED_OUT_URL];
    this.#signInForm = options.signInForm ?? false;
  }

  static async start(options: MockProviderOptions = {}): Promise<MockOidcProvider> {
    let provider: MockOidcProvider | undefined;
    const server = createServer((request, response) => {
      if (!provider) throw new Error("provider not ready");
      provider.#handle(request, response).catch((error: unknown) => {
        json(response, 500, { error: "server_error", error_description: String(error) });
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    const origin = (options.origin ?? `http://127.0.0.1:${port}`).replace(/\/+$/, "");
    provider = new MockOidcProvider(server, origin, options);
    return provider;
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }

  /** The server's OIDC configuration for this provider. */
  config(overrides: Partial<OidcConfig> = {}): OidcConfig {
    return {
      provider: "generic",
      issuer: this.issuer,
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      redirectUrl: "http://localhost:3000/api/v1/auth/oidc/callback",
      postLogoutRedirectUrl: SIGNED_OUT_URL,
      scopes: ["openid", "profile", "email"],
      groupsClaim: "groups",
      ...overrides,
    };
  }

  /** Resets the per-test knobs. */
  reset(): void {
    this.user = { sub: "user-1", name: "Erika Mustermann" };
    this.userinfo = {};
    this.idTokenOverrides = {};
    this.signWithForeignKey = false;
    this.authorizationError = null;
    this.users = new Map();
    this.tokenRequests.length = 0;
    this.userinfoRequests = 0;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.issuer);
    const path = url.pathname.startsWith(REALM) ? url.pathname.slice(REALM.length) : "";
    if (request.method === "GET" && path === "/.well-known/openid-configuration") {
      return json(response, 200, this.#metadata());
    }
    if (request.method === "GET" && path === "/authorize") {
      return this.#authorize(url.searchParams, response);
    }
    if (request.method === "POST" && path === "/authorize" && this.#signInForm) {
      return this.#signIn(new URLSearchParams(await readBody(request)), response);
    }
    if (request.method === "PUT" && url.pathname === "/mock/users") {
      return this.#putUsers(request, response);
    }
    if (request.method === "POST" && path === "/token") return this.#token(request, response);
    if (request.method === "GET" && path === "/userinfo") return this.#userinfo(request, response);
    if (request.method === "GET" && path === "/logout" && this.#endSession) {
      return this.#logout(url, response);
    }
    if (request.method === "GET" && path === "/jwks") {
      const jwk = this.#key.publicKey.export({ format: "jwk" });
      return json(response, 200, { keys: [{ ...jwk, kid: KID, alg: "RS256", use: "sig" }] });
    }
    json(response, 404, { error: "not_found" });
  }

  #metadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      userinfo_endpoint: `${this.issuer}/userinfo`,
      jwks_uri: `${this.issuer}/jwks`,
      ...(this.#endSession
        ? { end_session_endpoint: this.#endSessionEndpoint ?? `${this.issuer}/logout` }
        : {}),
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic", "none"],
      scopes_supported: ["openid", "profile", "email"],
    };
  }

  /** `GET /authorize`: the sign-in page (`signInForm`), else {@link user} signs in at once. */
  #authorize(query: URLSearchParams, response: ServerResponse): void {
    if (!this.#validClient(query, response)) return;
    if (this.#signInForm) {
      html(response, 200, signInPage(`${this.issuer}/authorize`, query, this.users, null));
      return;
    }
    this.#issueCode(query, this.user, response);
  }

  /**
   * `POST /authorize` from the sign-in page: the request's parameters (hidden fields) plus the
   * username of a registered user; an unknown one gets the page again with an error.
   */
  #signIn(form: URLSearchParams, response: ServerResponse): void {
    if (!this.#validClient(form, response)) return;
    const username = form.get(USERNAME_FIELD) ?? "";
    const claims = this.users.get(username);
    if (claims === undefined) {
      const page = signInPage(
        `${this.issuer}/authorize`,
        form,
        this.users,
        `Unknown user “${username}”.`,
      );
      html(response, 200, page);
      return;
    }
    const query = new URLSearchParams(form);
    query.delete(USERNAME_FIELD);
    this.#issueCode(query, claims, response);
  }

  /** `PUT /mock/users` ({@link MockUsersRequest}): replaces the users of the sign-in page. */
  async #putUsers(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(await readBody(request));
    } catch {
      body = undefined;
    }
    if (!isUsersRequest(body)) {
      json(response, 400, { error: "invalid_request", error_description: "Expected { users }" });
      return;
    }
    this.users = new Map(Object.entries(body.users));
    response.writeHead(204);
    response.end();
  }

  /** False (answered with 400) unless the request names this client and a redirect URI. */
  #validClient(query: URLSearchParams, response: ServerResponse): boolean {
    if (query.get("client_id") === this.clientId && query.get("redirect_uri")) return true;
    json(response, 400, { error: "invalid_request" });
    return false;
  }

  /** Redirects back with a code for `claims`, or with an OAuth error. */
  #issueCode(
    query: URLSearchParams,
    claims: Readonly<Record<string, unknown>>,
    response: ServerResponse,
  ): void {
    const redirectUri = query.get("redirect_uri") ?? "";
    const back = new URL(redirectUri);
    const state = query.get("state");
    if (state !== null) back.searchParams.set("state", state);
    const challenge = query.get("code_challenge");
    let error = this.authorizationError;
    this.authorizationError = null;
    if (
      query.get("response_type") !== "code" ||
      query.get("code_challenge_method") !== "S256" ||
      !challenge ||
      !query.get("scope")?.split(" ").includes("openid")
    ) {
      error = "invalid_request";
    }
    if (error !== null || !challenge) {
      back.searchParams.set("error", error ?? "invalid_request");
      redirect(response, back.href);
      return;
    }
    const code = randomBytes(16).toString("base64url");
    this.#codes.set(code, {
      clientId: this.clientId,
      redirectUri,
      codeChallenge: challenge,
      nonce: query.get("nonce"),
      claims: { ...claims },
    });
    back.searchParams.set("code", code);
    redirect(response, back.href);
  }

  #clientAuthenticated(request: IncomingMessage, body: URLSearchParams): boolean {
    let clientId = body.get("client_id");
    let secret = body.get("client_secret");
    const header = request.headers.authorization;
    if (header?.startsWith("Basic ")) {
      const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      clientId = decodeURIComponent(decoded.slice(0, separator));
      secret = decodeURIComponent(decoded.slice(separator + 1));
    }
    if (clientId !== this.clientId) return false;
    return this.clientSecret === null || (secret !== null && equal(secret, this.clientSecret));
  }

  async #token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = new URLSearchParams(await readBody(request));
    this.tokenRequests.push(body);
    if (!this.#clientAuthenticated(request, body)) {
      return json(response, 401, { error: "invalid_client" });
    }
    const code = body.get("code") ?? "";
    const issued = this.#codes.get(code);
    this.#codes.delete(code); // single use
    const verifier = body.get("code_verifier") ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    if (
      body.get("grant_type") !== "authorization_code" ||
      !issued ||
      issued.redirectUri !== body.get("redirect_uri") ||
      !equal(challenge, issued.codeChallenge)
    ) {
      return json(response, 400, { error: "invalid_grant" });
    }
    const now = Math.floor(Date.now() / 1000);
    const idToken = signJwt(
      {
        iss: this.issuer,
        aud: issued.clientId,
        iat: now,
        exp: now + 300,
        ...(issued.nonce === null ? {} : { nonce: issued.nonce }),
        ...issued.claims,
        ...this.idTokenOverrides,
      },
      this.signWithForeignKey ? this.#foreignKey : this.#key.privateKey,
    );
    const accessToken = randomBytes(16).toString("base64url");
    this.#accessTokens.set(accessToken, issued.claims);
    json(response, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 300,
      id_token: idToken,
      scope: "openid profile email",
    });
  }

  /**
   * RP-initiated logout: back to `post_logout_redirect_uri` (with `state`, if given) when it is
   * registered exactly, else an error page; without one, the provider's own signed-out page.
   */
  #logout(url: URL, response: ServerResponse): void {
    const back = url.searchParams.get("post_logout_redirect_uri");
    if (back === null) {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("signed out");
      return;
    }
    if (url.searchParams.get("client_id") !== this.clientId) {
      json(response, 400, { error: "invalid_client" });
      return;
    }
    if (!this.#postLogoutRedirectUris.includes(back)) {
      json(response, 400, { error: "invalid_request" });
      return;
    }
    const target = new URL(back);
    const state = url.searchParams.get("state");
    if (state !== null) target.searchParams.set("state", state);
    redirect(response, target.href);
  }

  #userinfo(request: IncomingMessage, response: ServerResponse): void {
    this.userinfoRequests += 1;
    const token = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const claims = this.#accessTokens.get(token);
    if (claims) json(response, 200, { sub: claims.sub, ...this.userinfo });
    else json(response, 401, { error: "invalid_token" });
  }
}
