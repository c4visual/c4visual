import type {
  ApiErrorCode,
  AuthMethods,
  BrandingResponse,
  RefInfo,
  Session,
  UserPreferences,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import { documentFileOf, documentList } from "@c4visual/model";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { i18n } from "i18next";
import { vi } from "vitest";
import { App } from "../src/app";
import { createI18n } from "../src/i18n";
import type { Drafts } from "../src/lib/drafts";
import { createQueryClient } from "../src/lib/query-client";
import { createAppRouter } from "../src/router";
import { documentsOf } from "./workspace-documents";

// --- API -----------------------------------------------------------------------------------------

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

export function refInfo(name: string, kind: RefInfo["kind"]): RefInfo {
  return {
    name,
    kind,
    commit: COMMIT,
    committedAt: "2026-11-04T18:40:53.000Z",
    author: "Anna Weiß",
  };
}

export const REFS: RefInfo[] = [
  refInfo("main", "main"),
  refInfo("scenario/erp-2027", "scenario"),
  refInfo("snapshot/ist-2026-q4", "snapshot"),
];

export function session(overrides: Partial<Session> = {}): Session {
  return {
    user: { id: "u-dirk", displayName: "Dirk Mertens" },
    role: "viewer",
    departments: [],
    aiAvailable: false,
    gitHttp: true,
    ...overrides,
  };
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The server does what a save asks, and a proxy answers in its place: nobody here knows how it ended. */
export function withLostAnswers<A>(
  routes: (request: ApiRequest) => A | undefined,
): (request: ApiRequest) => A | Response | undefined {
  return (request) => {
    const answer = routes(request);
    return answer === undefined || request.method === "GET"
      ? answer
      : new Response("<h1>504 Gateway Time-out</h1>", { status: 504 });
  };
}

export function apiErrorResponse(status: number, code: ApiErrorCode, details?: unknown): Response {
  return json(
    status,
    details === undefined ? { code, message: code } : { code, message: code, details },
  );
}

/** Login methods of an install with the local bootstrap admin only. */
export const LOCAL_ONLY: AuthMethods = { local: true, oidc: null };

/** Login methods of an install with Entra ID only. */
export const OIDC_ONLY: AuthMethods = {
  local: false,
  oidc: { provider: "entra-id", loginUrl: "/api/v1/auth/oidc/login" },
};

/** Login methods of a public demo (ADR-0037) where nobody signs in. */
export const PUBLIC_DEMO: AuthMethods = { local: false, oidc: null, publicDemo: true };

/** The session of a public demo's shared visitor, as `POST /api/v1/auth/demo-session` starts it. */
export const VISITOR_SESSION = session({
  user: { id: "u-visitor", displayName: "Public demo visitor" },
  role: "viewer",
  gitHttp: false,
  visitor: true,
  publicDemo: true,
});

/** Both: Entra ID plus the local bootstrap admin. */
export const OIDC_AND_LOCAL: AuthMethods = { ...OIDC_ONLY, local: true };

export interface ApiFixture {
  /** `null`: no session (401); a number: fail `GET /api/v1/session` with that status. */
  readonly session?: Session | null | number;
  /** A list, or a status to fail `GET /api/v1/refs` with. */
  readonly refs?: readonly RefInfo[] | number;
  /** `GET /api/v1/auth/methods` (default: local admin only), or a status to fail with. */
  readonly methods?: AuthMethods | number;
  /**
   * `GET /api/v1/branding` (default: nothing configured, every field `null`), or a status to fail
   * with. Public: it answers without a session, as the server.
   */
  readonly branding?: BrandingResponse | number;
  /**
   * What `GET /api/v1/me/preferences` answers first (default `{}`: nothing stored), or a status to
   * fail both preference routes with. As the server, `PUT` replaces it with the request's body.
   */
  readonly preferences?: UserPreferences | number;
  /**
   * Holds every `GET /api/v1/me/preferences` back until it settles (default: answers at once):
   * the time in which the app has not read the user's preferences yet.
   */
  readonly preferencesRead?: Promise<void>;
  /**
   * The `defaultLocale` that the session and identity routes add for a caller with a role, as the
   * server does; the login answer goes without it.
   */
  readonly workspaceLocale?: Locale;
  /** Answer of `POST /api/v1/auth/login`; default: a session for admin/secret, else 401. */
  readonly login?: (body: { readonly username: string; readonly password: string }) => Response;
  /**
   * The browser drops the session cookie of a successful login (a `Secure` cookie over plain
   * http): the login answers 200 and the next request still has no session.
   */
  readonly cookieDropped?: boolean;
  /**
   * Answer of `POST /api/v1/auth/login/password` (ADR-0038, "Neues Passwort festlegen"); as the
   * server, a successful one starts the session it answers. Default: 404.
   */
  readonly loginWithNewPassword?: (body: {
    readonly username: string;
    readonly password: string;
    readonly newPassword: string;
  }) => Response;
  /** Answer of `POST /api/v1/auth/logout`; default 204. */
  readonly logout?: () => Response;
  /**
   * The compiled workspace every ref answers with (model, diagnostics, workspace, files), or an
   * API error code to fail the per-ref routes with (`ref_not_found`: `main` is the empty
   * repository). Without it, the per-ref routes answer 404 `not_found`.
   */
  readonly workspace?: MockWorkspace | ApiErrorCode;
  /**
   * Further routes (model, diagnostics, uploads, …): an answer, or `undefined` (also as the
   * promise's value) for the routes above and finally 404 `not_found`.
   */
  readonly routes?: (request: ApiRequest) => Response | Promise<Response | undefined> | undefined;
}

/** A request as `ApiFixture.routes` sees it: `body` is the parsed JSON body, if any. */
export interface ApiRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/** What the per-ref routes serve: a compile result, its files, the commit it is reported at. */
export interface MockWorkspace {
  readonly result: CompileResult;
  readonly files: ReadonlyMap<string, string>;
  readonly commit: string;
  /**
   * The texts of documents (`.md`) by path, `null` for one that is not UTF-8: listed with their content
   * ids, a text answered by the file route only, as the server does. Default: what belongs to `files`
   * (`workspace-documents.ts`), else an empty list. `"before-0.6"`: a server that sends no list.
   */
  readonly documents?: ReadonlyMap<string, string | null> | "before-0.6";
}

const REF_ROUTE =
  /^\/api\/v1\/refs\/([^/?]+)\/(model|diagnostics|workspace|files\/([^/?]+))(?:\?.*)?$/;

const REVIEW_HISTORY_ROUTE = /^\/api\/v1\/refs\/[^/?]+\/elements\/([^/?]+)\/review-history$/;

/**
 * Answers the model, diagnostics, workspace and file routes from `workspace`, like the server.
 * With `ref_not_found`, `main` is the empty repository: its workspace route answers the empty
 * tree (`{ commit: null, files: [] }`).
 */
function workspaceAnswer(
  workspace: MockWorkspace | ApiErrorCode,
  url: string,
): Response | undefined {
  // A process's „Statusverlauf“ (#402): none, unless a test routes its own.
  const history = REVIEW_HISTORY_ROUTE.exec(url);
  if (history !== null && typeof workspace !== "string") {
    return json(200, {
      process: decodeURIComponent(history[1] ?? ""),
      entries: [],
      complete: true,
    });
  }
  const match = REF_ROUTE.exec(url);
  if (match === null) return undefined;
  const [, encodedRef, route, encodedPath] = match;
  if (typeof workspace === "string") {
    if (workspace === "ref_not_found" && route === "workspace" && encodedRef === "main") {
      return json(200, { commit: null, files: [] });
    }
    return apiErrorResponse(workspace === "ref_not_found" ? 404 : 500, workspace);
  }
  const { result, files, commit } = workspace;
  const given = workspace.documents ?? documentsOf(files);
  const documents = given === "before-0.6" ? undefined : given;
  if (route === "workspace") {
    // Sorted by path in UTF-16 code units, as the server (`comparePaths`).
    const sorted = [...files]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, content]) => ({ path, content }));
    if (documents === undefined) return json(200, { commit, files: sorted });
    const listed = documentList(
      [...documents].map(([path, text]) =>
        text === null
          ? { path, id: null, unreadable: "encoding" as const }
          : documentFileOf(path, text),
      ),
    );
    return json(200, { commit, files: sorted, documents: listed });
  }
  if (route === "model") {
    return json(200, {
      commit,
      model: result.model,
      stepSequences: result.stepSequences,
      bpmnCoverage: result.bpmnCoverage,
    });
  }
  if (route === "diagnostics") return json(200, { commit, diagnostics: result.diagnostics });
  const path = decodeURIComponent(encodedPath ?? "");
  const content = files.get(path) ?? documents?.get(path) ?? undefined;
  return content === undefined
    ? apiErrorResponse(404, "file_not_found")
    : json(200, { commit, path, content });
}

const ERROR_CODES: Readonly<Record<number, ApiErrorCode>> = {
  401: "unauthenticated",
  403: "forbidden",
};

function failure(status: number): Response {
  return apiErrorResponse(status, ERROR_CODES[status] ?? "internal_error");
}

/** The branding route's answer without any `C4V_BRAND_*` setting. */
export const NO_BRANDING: BrandingResponse = { name: null, logoUrl: null, accent: null };

/** The session a successful default login starts. */
export const ADMIN_SESSION = session({
  user: { id: "u-admin", displayName: "Admin" },
  role: "admin",
});

/**
 * Stubs `fetch` with the routes the shell and the sign-in call; returns the mock to inspect the
 * calls. Like the server, a successful login starts the session and logout ends it; `endSession`
 * ends it from outside (expired, revoked), and `startSession` starts one from outside (a sign-in
 * in another tab of the browser).
 */
export function mockApi(fixture: ApiFixture = {}) {
  let current = fixture.session === undefined ? session() : fixture.session;
  let preferences = fixture.preferences ?? {};
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if ((method === "GET" || method === "PUT") && url === "/api/v1/me/preferences") {
      if (current === null) return apiErrorResponse(401, "unauthenticated");
      if (method === "GET" && fixture.preferencesRead !== undefined) await fixture.preferencesRead;
      if (typeof preferences === "number") return failure(preferences);
      if (method === "PUT") preferences = JSON.parse(String(init?.body)) as UserPreferences;
      return json(200, preferences);
    }
    if (method === "GET" && (url === "/api/v1/session" || url === "/api/v1/identity")) {
      if (current === null) return apiErrorResponse(401, "unauthenticated");
      if (typeof current === "number") return failure(current);
      const { workspaceLocale } = fixture;
      return json(
        200,
        workspaceLocale === undefined || current.role === null
          ? current
          : { ...current, defaultLocale: workspaceLocale },
      );
    }
    if (method === "GET" && url === "/api/v1/refs") {
      if (current === null) return apiErrorResponse(401, "unauthenticated");
      const refs = fixture.refs ?? REFS;
      return typeof refs === "number" ? failure(refs) : json(200, { refs });
    }
    if (method === "GET" && url === "/api/v1/auth/methods") {
      const methods = fixture.methods ?? LOCAL_ONLY;
      return typeof methods === "number" ? failure(methods) : json(200, methods);
    }
    if (method === "GET" && url === "/api/v1/branding") {
      const branding = fixture.branding ?? NO_BRANDING;
      return typeof branding === "number" ? failure(branding) : json(200, branding);
    }
    if (method === "POST" && url === "/api/v1/auth/login") {
      const body = JSON.parse(String(init?.body)) as { username: string; password: string };
      const answer =
        fixture.login?.(body) ??
        (body.username === "admin" && body.password === "secret"
          ? json(200, ADMIN_SESSION)
          : apiErrorResponse(401, "invalid_credentials"));
      if (answer.ok && fixture.cookieDropped !== true) {
        current = (await answer.clone().json()) as Session;
      }
      return answer;
    }
    // A public demo (the login methods say so) starts the visitor's session, as the server.
    if (method === "POST" && url === "/api/v1/auth/demo-session") {
      const methods = fixture.methods ?? LOCAL_ONLY;
      if (typeof methods === "number" || methods.publicDemo !== true) {
        return apiErrorResponse(404, "not_found");
      }
      if (current === null || typeof current === "number") current = VISITOR_SESSION;
      return json(200, current);
    }
    if (
      method === "POST" &&
      url === "/api/v1/auth/login/password" &&
      fixture.loginWithNewPassword !== undefined
    ) {
      const answer = fixture.loginWithNewPassword(
        JSON.parse(String(init?.body)) as {
          username: string;
          password: string;
          newPassword: string;
        },
      );
      if (answer.ok && fixture.cookieDropped !== true)
        current = (await answer.clone().json()) as Session;
      return answer;
    }
    if (method === "POST" && url === "/api/v1/auth/logout") {
      const answer = fixture.logout?.() ?? new Response(null, { status: 204 });
      if (answer.ok) current = null;
      return answer;
    }
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const answer = await fixture.routes?.({ method, url, body });
    if (answer !== undefined) return answer;
    // A demo company in German only, unless a test brings another one.
    if (method === "GET" && url === "/api/v1/admin/demo") return json(200, { languages: ["de"] });
    // No knowledge source, unless a test brings some (`routes` answers first).
    if (method === "GET" && url.startsWith("/api/v1/knowledge/sources?")) {
      return current === null
        ? apiErrorResponse(401, "unauthenticated")
        : json(200, { sources: [] });
    }
    if (method === "GET" && url === "/api/v1/scenarios/archived")
      return json(200, { archives: [] });
    if (method === "GET" && fixture.workspace !== undefined) {
      if (current === null) return apiErrorResponse(401, "unauthenticated");
      const workspaceResponse = workspaceAnswer(fixture.workspace, url);
      if (workspaceResponse !== undefined) return workspaceResponse;
    }
    return apiErrorResponse(404, "not_found");
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    endSession: () => {
      current = null;
    },
    startSession: (next: Session) => {
      current = next;
    },
    /** The user's preferences as the mocked server stores them now. */
    storedPreferences: () => preferences,
  };
}

/** The calls of a mocked `fetch` as `METHOD url`. */
export function apiCalls(fetchMock: ReturnType<typeof mockApi>["fetchMock"]): string[] {
  return fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);
}

// --- app -----------------------------------------------------------------------------------------

export interface RenderAppOptions extends ApiFixture {
  readonly url?: string;
  readonly locale?: Locale;
  readonly i18n?: i18n;
  /** The editor drafts (default: this browser's, which jsdom does not have: none are kept). */
  readonly drafts?: Drafts;
  /**
   * The reference date of the date-relative findings (`YYYY-MM-DD`). Default
   * `TEST_TODAY`, so no test depends on the day it runs.
   */
  readonly today?: string;
}

/** The day the app's tests run on unless they say otherwise. */
export const TEST_TODAY = "2026-11-14";

/** Renders the whole SPA at `url` with a memory history and a mocked API. */
export async function renderApp(options: RenderAppOptions = {}) {
  const { fetchMock, endSession, startSession, storedPreferences } = mockApi(options);
  const i18n = options.i18n ?? createI18n(options.locale ?? "de");
  // The query client of the app, with its 401 handling, but without retries.
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, retry: false } });
  const history = createMemoryHistory({ initialEntries: [options.url ?? "/r/main/landscape"] });
  const router = createAppRouter({ queryClient, history });
  // Every event of a key or click as usual, without a timer turn between them: by default each
  // typed character waits for a timer and a React flush (about 8 ms here, far more on a busy CI
  // runner), most of what the upload dialog tests spent.
  const user = userEvent.setup({ delay: null });
  await act(() => router.load());
  const view = render(
    <App
      router={router}
      queryClient={queryClient}
      i18n={i18n}
      drafts={options.drafts}
      today={options.today ?? TEST_TODAY}
    />,
  );
  await screen.findByRole("heading", { level: 1 });
  return {
    ...view,
    user,
    router,
    i18n,
    queryClient,
    fetchMock,
    endSession,
    startSession,
    storedPreferences,
  };
}

/**
 * Enters `text` at the end of `field` as one paste: one input event and one render of the page,
 * not one per character as `user.type`. For flows where the typing itself is not under
 * test; the preview's debounce is `edit-plumbing.test.tsx`'s.
 */
export async function pasteInto(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  field: HTMLElement,
  text: string,
): Promise<void> {
  await user.click(field);
  await user.paste(text);
}

/**
 * Mein Bereich's "Änderung vorschlagen": the header's button opens the panel at the
 * top of the rail; returns the panel. `name` is the button's and the panel's name (English or
 * marked resources).
 */
export async function openEditPanel(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
  name = "Änderung vorschlagen",
): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("region", { name });
}

/** The decoded path of the router's current location. */
export function currentPath(router: { state: { location: { pathname: string } } }): string {
  return router.state.location.pathname;
}

// --- warm-up -------------------------------------------------------------------------------------

/**
 * Renders the app once and opens the command palette, then leaves nothing behind (what
 * test/setup.ts resets after each test). The first render in a test worker is several times
 * slower than the next ones, because React, the router, i18next, zod and jsdom's style engine run
 * cold; on a busy CI runner that start-up pushed the first test of a worker past its timeout.
 * Test files share their worker (vitest.config.ts) and this module, so it runs once per
 * worker, while the first test file that renders the app loads.
 */
async function warmUp(): Promise<void> {
  const app = await renderApp({ url: "/r/main/diagnostics", session: session({ role: "expert" }) });
  await app.user.keyboard("{Control>}k{/Control}");
  await screen.findByRole("dialog");
  leaveWarmUp(app);
}

/**
 * Unmounts an app a warm-up rendered and resets what test/setup.ts resets after each test, so a
 * warm-up outside a test (at module level: no test's timeout, no `afterEach`) leaves nothing
 * behind.
 */
export function leaveWarmUp(app: { readonly queryClient: { clear(): void } }): void {
  cleanup();
  app.queryClient.clear();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.className = "";
  document.documentElement.lang = "";
}

await warmUp();
