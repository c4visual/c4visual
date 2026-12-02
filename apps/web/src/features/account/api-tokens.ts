/**
 * What the API token page derives from a token and the clock (docs/design/README.md,
 * "API-Tokens"): its state, the dates as the page shows them, and the setup lines of the
 * shown-once dialog. No React, so tests call it directly.
 */
import {
  API_TOKEN_MAX_DAYS,
  type ApiToken,
  type TokenScope,
  type UserRole,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A token that expires within this many days gets the chip "läuft bald ab". */
export const EXPIRES_SOON_DAYS = 14;

/** The validity presets of the create dialog ("30 Tage | 90 Tage | 365 Tage | Andere"). */
export const EXPIRY_PRESETS = [30, 90, 365] as const;

/** `expired`: listed in `text-3` with "abgelaufen" and "Entfernen" until it is removed. */
export type TokenState = "active" | "expiresSoon" | "expired";

export function tokenState(token: Pick<ApiToken, "expiresAt">, now: number): TokenState {
  if (token.expiresAt === null) return "active";
  const expires = Date.parse(token.expiresAt);
  if (expires <= now) return "expired";
  return expires - now <= EXPIRES_SOON_DAYS * DAY_MS ? "expiresSoon" : "active";
}

/** The expiry a new token gets: `days` whole days from `now`, as the server counts them. */
export function expiryDate(now: number, days: number): Date {
  return new Date(now + days * DAY_MS);
}

/** Why a typed validity is refused, or `undefined` when it is 1 to `API_TOKEN_MAX_DAYS` days. */
export type DaysProblem = "tooFew" | "tooMany" | "whole";

export function daysProblem(days: number): DaysProblem | undefined {
  if (!Number.isFinite(days) || days < 1) return "tooFew";
  if (!Number.isInteger(days)) return "whole";
  return days > API_TOKEN_MAX_DAYS ? "tooMany" : undefined;
}

/** The Intl locale of the UI language: German dates, British English (`5 Nov 2026`). */
function intlLocale(locale: Locale): string {
  return locale === "en" ? "en-GB" : "de-DE";
}

/** `05.11.2026, 14:20`, in English `5 Nov 2026, 14:20`, in the browser's time zone. */
export function formatDateTime(locale: Locale, value: string | Date): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: locale === "en" ? "numeric" : "2-digit",
    month: locale === "en" ? "short" : "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

/** `03.02.2027`, in English `3 Feb 2027`. */
export function formatDate(locale: Locale, value: string | Date): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: locale === "en" ? "numeric" : "2-digit",
    month: locale === "en" ? "short" : "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

/**
 * `22. November 2026`, in English `22 November 2026`: the long date the InterviewAccess design
 * draws for an interview invitation's expiry.
 */
export function formatLongDate(locale: Locale, value: string | Date): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(value));
}

/** Git over smart HTTP serves the repository here (ADR-0024). */
export const GIT_PATH = "/git/c4visual.git";

/** Where MCP clients connect (`apps/server`, Streamable HTTP). */
export const MCP_PATH = "/mcp";

/** The setup blocks of the shown-once dialog, with the token filled in. */
export interface SetupLines {
  /** `claude mcp add …` for Claude Code. */
  readonly claudeCode: string;
  /** The two values any other MCP client needs. */
  readonly mcpUrl: string;
  readonly mcpHeader: string;
  /** Git, only for experts and admins while the git endpoint is on. */
  readonly git?: {
    readonly clone: string;
    /** With the scope `propose`: a push to a proposal ref. */
    readonly propose?: string;
    /** With the scope `commit`: pushes to main and to a scenario. */
    readonly commit?: readonly [string, string];
  };
}

/**
 * The setup lines for a new token. `origin` is `C4V_PUBLIC_URL`: the SPA is served from it, so
 * the page passes `window.location.origin`. Git is cloned by experts and admins (ADR-0024); the
 * token is never put into a URL, because git would keep it in `.git/config`.
 */
export function setupLines(options: {
  readonly origin: string;
  readonly token: string;
  readonly scopes: readonly TokenScope[];
  readonly role: UserRole;
  readonly gitHttp: boolean;
}): SetupLines {
  const { origin, token, scopes, role } = options;
  const mcpUrl = `${origin}${MCP_PATH}`;
  const mcpHeader = `Authorization: Bearer ${token}`;
  const gitAllowed = gitSetup(role, options.gitHttp);
  return {
    claudeCode: `claude mcp add --transport http c4visual ${mcpUrl} --header "${mcpHeader}"`,
    mcpUrl,
    mcpHeader,
    git: gitAllowed
      ? {
          clone: `git clone ${origin}${GIT_PATH}`,
          propose: scopes.includes("propose") ? "git push origin HEAD:proposal/<name>" : undefined,
          commit: scopes.includes("commit")
            ? ["git push origin main", "git push origin HEAD:scenario/<name>"]
            : undefined,
        }
      : undefined,
  };
}

/**
 * Whether a token of `role` gets git setup lines and git scope hints: git over HTTP is on (the
 * session's `gitHttp`, `C4V_GIT_HTTP`) and the role clones (experts and admins, ADR-0024).
 */
export function gitSetup(role: UserRole, gitHttp: boolean): boolean {
  return gitHttp && (role === "expert" || role === "admin");
}
