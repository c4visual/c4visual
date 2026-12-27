import { ROUTES as API, type RouteTokenScope, type TokenScope } from "@c4visual/api-contract";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { roleAssignments, sessions, users } from "../db/schema.ts";
import type { Transport } from "./permissions.ts";

// The public demo's visitor (ADR-0037): anonymous visitors of a public demo (`C4V_PUBLIC_DEMO`)
// are one shared user with a real `viewer` role assignment and real, short-lived sessions. The
// central access hook (auth/access.ts) authorizes them like any viewer, by role and scope, and
// narrows them further: the scope `read` alone, and only the routes of `visitorMayCall`.

/** `users.provider` of the shared visitor; no sign-in method creates users of it. */
export const PUBLIC_DEMO_PROVIDER = "public-demo";
/** `users.subject` of the shared visitor: one user for every visitor, so no person is stored. */
export const PUBLIC_DEMO_SUBJECT = "visitor";
/** The visitor's name in the admin's user lists; the app shows its own text to the visitor. */
export const PUBLIC_DEMO_DISPLAY_NAME = "Public demo visitor";

/** A visitor session's lifetime in hours: one hour, then the app asks for a new one. */
export const PUBLIC_DEMO_SESSION_TTL_HOURS = 1;

/** A visitor's scopes: `read` alone, where every other session carries all of them (ADR-0024). */
export const VISITOR_SCOPES: readonly TokenScope[] = ["read"];

/** New visitor sessions one address (IPv6: one /64, `clientKey`) may start in a minute. */
export const VISITOR_SESSIONS_PER_MINUTE = 10;
/** New visitor sessions all addresses together may start in a minute: bounds the session rows. */
export const VISITOR_SESSIONS_PER_MINUTE_TOTAL = 240;
/** Requests the visitor sessions of one address may make in a minute. */
export const VISITOR_REQUESTS_PER_MINUTE = 600;
/**
 * Sign-in attempts of the local admin one address may make in a minute, while
 * `C4V_PUBLIC_DEMO_ADMIN_LOGIN` opens the sign-in of an install that anyone can reach.
 */
export const ADMIN_LOGINS_PER_MINUTE = 5;
/** Sign-in attempts of the local admin all addresses together may make in a minute. */
export const ADMIN_LOGINS_PER_MINUTE_TOTAL = 30;

/**
 * Creates or finds the shared visitor and its unscoped `viewer` grant; returns the user id. Runs
 * when a public demo starts.
 */
export async function upsertPublicDemoVisitor(db: Database): Promise<string> {
  const [user] = await db
    .insert(users)
    .values({
      provider: PUBLIC_DEMO_PROVIDER,
      subject: PUBLIC_DEMO_SUBJECT,
      displayName: PUBLIC_DEMO_DISPLAY_NAME,
    })
    .onConflictDoUpdate({
      target: [users.provider, users.subject],
      set: { displayName: PUBLIC_DEMO_DISPLAY_NAME },
    })
    .returning({ id: users.id });
  if (!user) throw new Error("upsert of the public demo visitor returned no row");
  await db
    .insert(roleAssignments)
    .values({ userId: user.id, role: "viewer", department: null })
    .onConflictDoNothing();
  // A role an admin gave the visitor by mistake would be every visitor's: only `viewer` stays.
  await db
    .delete(roleAssignments)
    .where(
      and(
        eq(roleAssignments.userId, user.id),
        inArray(roleAssignments.role, ["keyuser", "expert", "admin"]),
      ),
    );
  return user.id;
}

/**
 * An install that is no public demo (any more): the visitor of an earlier one loses its sessions
 * and its role, so nothing of the mode stays in force. The user row stays (the audit log may name
 * it). Runs at every start without the mode.
 */
export async function retirePublicDemoVisitor(db: Database): Promise<void> {
  const visitors = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.provider, PUBLIC_DEMO_PROVIDER));
  await db.delete(sessions).where(inArray(sessions.userId, visitors));
  await db.delete(roleAssignments).where(inArray(roleAssignments.userId, visitors));
}

/** What {@link visitorMayCall} reads of a route: its descriptor's access settings. */
export interface VisitorRoute {
  readonly method: string;
  /** The route's path pattern (`/api/v1/refs/:ref/model`). */
  readonly url: string;
  readonly tokenScope: RouteTokenScope;
  /** Absent: `rest`. */
  readonly transport?: Transport | undefined;
}

/**
 * The session-only reads a visitor needs besides the `read` routes: its own identity, which the
 * app reads first on every page.
 */
const VISITOR_SESSION_READS: ReadonlySet<string> = new Set([API.identitySession.path]);

/**
 * The one route a visitor may call that is no `GET` (ADR-0037, update of 2026-12-27): the search in documents. It only
 * reads; its words travel in the body so that they stand in no logged address.
 */
const VISITOR_SEARCH = API.searchDocuments;

/**
 * Whether the public demo's visitor may call `route` at all (ADR-0037), on top of the role and
 * scope checks every caller gets: only reads over REST, that is `GET` (and `HEAD`) routes with
 * the token scope `read`, its own identity, and {@link VISITOR_SEARCH}. Everything else is refused by rule, not by a
 * list, so a new route is refused unless it is such a read: every write (`POST`, `PUT`, `PATCH`,
 * `DELETE`, whatever its scope), every session-only route (API tokens, preferences, the
 * interview, the MCP consent, the admin pages), the MCP endpoint and git.
 */
export function visitorMayCall(route: VisitorRoute): boolean {
  if ((route.transport ?? "rest") !== "rest") return false;
  if (route.method === VISITOR_SEARCH.method && route.url === VISITOR_SEARCH.path) {
    return route.tokenScope === "read";
  }
  if (route.method !== "GET" && route.method !== "HEAD") return false;
  return route.tokenScope === "read" || VISITOR_SESSION_READS.has(route.url);
}

/**
 * A fixed-window request limit per key, in memory: at most `limit` takes per key within
 * `windowMs`. Bounded: with more than `maxKeys` keys in a window, further new keys are refused
 * until it ends, so a flood of addresses cannot grow the map. Per server process; a restart
 * forgets it.
 */
export class RateLimit {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #maxKeys: number;
  readonly #now: () => number;
  readonly #aligned: boolean;
  #windowStart = 0;
  readonly #counts = new Map<string, number>();

  constructor(options: {
    readonly limit: number;
    readonly windowMs?: number;
    readonly maxKeys?: number;
    readonly now?: () => number;
    /**
     * The windows follow the clock (every full hour) instead of starting with the first take: {@link retryAfterSeconds} would tell everyone when
     * that was, and with one take by whom (ADR-0052 §3).
     */
    readonly aligned?: boolean;
  }) {
    this.#limit = options.limit;
    this.#windowMs = options.windowMs ?? 60_000;
    this.#maxKeys = options.maxKeys ?? 10_000;
    this.#now = options.now ?? Date.now;
    this.#aligned = options.aligned ?? false;
  }

  /** Counts one request of `key`; `false` when the key is over its limit for this window. */
  take(key: string): boolean {
    const now = this.#now();
    if (now - this.#windowStart >= this.#windowMs) {
      this.#windowStart = this.#aligned ? now - (now % this.#windowMs) : now;
      this.#counts.clear();
    }
    const count = this.#counts.get(key);
    if (count === undefined && this.#counts.size >= this.#maxKeys) return false;
    if ((count ?? 0) >= this.#limit) return false;
    this.#counts.set(key, (count ?? 0) + 1);
    return true;
  }

  /** Whole seconds until the current window ends, at least 1: the `Retry-After` of a refusal. */
  retryAfterSeconds(): number {
    const left = this.#windowStart + this.#windowMs - this.#now();
    return Math.max(1, Math.ceil(left / 1000));
  }
}

/** The public demo as the access hook and the session route share it. */
export interface PublicDemoAccess {
  /** The shared visitor's user id; `null` until the server is ready. */
  visitorId(): string | null;
  /** Requests of visitor sessions, by client address ({@link VISITOR_REQUESTS_PER_MINUTE}). */
  readonly requests: RateLimit;
  /** New visitor sessions, by client address ({@link VISITOR_SESSIONS_PER_MINUTE}). */
  readonly sessions: RateLimit;
  /** New visitor sessions of all addresses ({@link VISITOR_SESSIONS_PER_MINUTE_TOTAL}). */
  readonly sessionsTotal: RateLimit;
  /** The local admin's sign-in attempts, by client address ({@link ADMIN_LOGINS_PER_MINUTE}). */
  readonly logins: RateLimit;
  /** The local admin's sign-in attempts of all addresses ({@link ADMIN_LOGINS_PER_MINUTE_TOTAL}). */
  readonly loginsTotal: RateLimit;
}

/** The running public demo: {@link PublicDemoAccess}, and where startup names the visitor. */
export interface PublicDemo extends PublicDemoAccess {
  setVisitor(userId: string): void;
}

/** The limits of a public demo, each per minute; the defaults are the constants above. */
export interface PublicDemoLimits {
  readonly requests?: number;
  readonly sessions?: number;
  readonly sessionsTotal?: number;
  readonly logins?: number;
  readonly loginsTotal?: number;
}

/**
 * The public demo's state of one server process. `now` is the limits' clock in milliseconds and
 * `limits` replaces the limits: both for tests, never a setting.
 */
export function createPublicDemo(
  options: { readonly now?: () => number; readonly limits?: PublicDemoLimits } = {},
): PublicDemo {
  const now = options.now ?? Date.now;
  const { limits = {} } = options;
  let visitor: string | null = null;
  return {
    visitorId: () => visitor,
    setVisitor(userId) {
      visitor = userId;
    },
    requests: new RateLimit({ limit: limits.requests ?? VISITOR_REQUESTS_PER_MINUTE, now }),
    sessions: new RateLimit({ limit: limits.sessions ?? VISITOR_SESSIONS_PER_MINUTE, now }),
    sessionsTotal: new RateLimit({
      limit: limits.sessionsTotal ?? VISITOR_SESSIONS_PER_MINUTE_TOTAL,
      now,
    }),
    logins: new RateLimit({ limit: limits.logins ?? ADMIN_LOGINS_PER_MINUTE, now }),
    loginsTotal: new RateLimit({
      limit: limits.loginsTotal ?? ADMIN_LOGINS_PER_MINUTE_TOTAL,
      now,
    }),
  };
}
