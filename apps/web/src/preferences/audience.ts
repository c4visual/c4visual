/**
 * The audience mode (Management / Key user / Expert) per user. A presentation preset, never a
 * permission (ADR-0008): the server decides what a user may see.
 *
 * Stored on the server with the user's preferences (`GET`/`PUT /api/v1/me/preferences`), so
 * the mode chosen in one browser is the user's in every other, and in this browser's
 * `localStorage`, keyed by user id, as the fallback while the server cannot answer (and for the
 * browser without a session). This module is the only place that knows where the mode lives.
 */
import {
  AUDIENCES,
  type Audience,
  ROUTES,
  type UserPreferences,
  type UserRole,
} from "@c4visual/api-contract";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { callApi } from "../lib/api";
import { readPreference, writePreference } from "./storage";

/** Key for the mode of a browser without a session (not signed in, or the API is unreachable). */
export const ANONYMOUS_USER = "anonymous";

function storageKey(userId: string): string {
  return `audience.${userId}`;
}

export function isAudience(value: unknown): value is Audience {
  return typeof value === "string" && (AUDIENCES as readonly string[]).includes(value);
}

/** The mode a user starts in, by role (docs/product/views.md): viewer and admin see Management. */
export function defaultAudience(role: UserRole | null | undefined): Audience {
  if (role === "keyuser" || role === "expert") return role;
  return "management";
}

/**
 * Whether `audience` shows the edit entries: the edit panel "Änderung vorschlagen" and the section
 * edit modes of Mein Bereich, the process editor's entries ("BPMN bearbeiten", "Verknüpfung
 * bearbeiten", "Diagramm anlegen", "Neuer Prozess"), "Meine Vorschläge" and the upload
 * ("Hochladen", the palette's "Dateien hochladen"). Management mode carries no actions
 * besides comments, whatever the role, as in "Prüfung" (docs/design/README.md); Key-User
 * and Expert mode show them to the roles that may use them. Every entry checks its role rule as
 * well: this is a presentation preset, the server decides (invariant 8).
 */
export function showsEditEntries(audience: Audience): boolean {
  return audience !== "management";
}

/** The mode the user picked last in this browser, if any. */
export function loadAudience(userId: string): Audience | undefined {
  const stored = readPreference(storageKey(userId));
  return isAudience(stored) ? stored : undefined;
}

export function saveAudience(userId: string, audience: Audience): void {
  writePreference(storageKey(userId), audience);
}

/** The signed-in user's preferences as the server stores them (`{}`: none chosen yet). */
export function userPreferencesQuery(userId: string) {
  return queryOptions({
    queryKey: ["preferences", userId],
    queryFn: ({ signal }) => callApi(ROUTES.userPreferences, { signal }),
    staleTime: 5 * 60_000,
  });
}

/**
 * The user's preferences as the server stores them now, the start of every preference write.
 * The route replaces the whole set, so a write never starts from a cached read, however young:
 * another tab or device may have changed a field since (a mail switch turned off), and that change
 * would be overwritten. A read still under way is shared. Fails without an answer, so nothing is
 * written then.
 */
export function readUserPreferencesForWrite(
  client: QueryClient,
  userId: string,
): Promise<UserPreferences> {
  return client.query({ ...userPreferencesQuery(userId), staleTime: 0 });
}

/** Stores `preferences` as the user's whole set (the route replaces it); answers them as stored. */
export function saveUserPreferences(preferences: UserPreferences): Promise<UserPreferences> {
  return callApi(ROUTES.updateUserPreferences, { body: preferences });
}

/**
 * The mode a user is in: the one stored with their preferences on the server, else the one picked
 * last in this browser (the server not reachable, or a choice stored only in the browser), else
 * their role's.
 */
export function resolveAudience(input: {
  readonly stored: Audience | undefined;
  readonly local: Audience | undefined;
  readonly role: UserRole | null | undefined;
}): Audience {
  return input.stored ?? input.local ?? defaultAudience(input.role);
}
