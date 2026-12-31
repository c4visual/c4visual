import type { AdminApiToken } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { relativeTime } from "../../lib/relative-time";
import { cn } from "../../lib/utils";
import { formatDate, formatDateTime, tokenState } from "../account/api-tokens";
import { sortScopes } from "../account/errors";
import { Chip } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  type AllTokensSearch,
  filterAllTokens,
  ownerName,
  revokeAllOffers,
  sortAllTokens,
  tokenCounts,
} from "./all-tokens";
import { allApiTokensQuery, isGone, useRevokeAnyApiToken } from "./queries";
import { type RevokeAllTarget, RevokeAllTokensDialog } from "./revoke-all-tokens-dialog";
import { RevokeAnyTokenDialog } from "./revoke-any-token-dialog";

const TEXT_LINK =
  "cursor-pointer border-0 bg-transparent p-0 text-left text-accent text-xs underline hover:text-accent-hover";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * `/admin/api-tokens` (docs/design/README.md, "Administration · API-Tokens (alle)"): every user's
 * tokens, the admin's own included, sorted by person, then name, with a search (`?q=`). Tokens
 * have no inactivity pause, so "Widerrufen" here is how admins cut off a leaver; it asks first and
 * is recorded in the audit log. An expired token stays listed in `text-3` with "abgelaufen" until
 * it is removed ("Entfernen", without asking: it cuts off no client). A person with two or more
 * tokens gets "Alle Tokens widerrufen" under their name on their first row (offboarding), which
 * asks first and revokes them all at once, each revoke in the audit log. Admins only.
 */
export function AllTokensPage(props: {
  readonly search: AllTokensSearch;
  readonly onSearchChange: (search: AllTokensSearch) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const admin = useIsAdmin();
  const tokens = useQuery({ ...allApiTokensQuery, enabled: admin });
  const forbidden = isForbidden(tokens.error);
  useReloadSessionWhenForbidden(forbidden);
  const [revoking, setRevoking] = useState<AdminApiToken>();
  const [revokingAll, setRevokingAll] = useState<RevokeAllTarget>();
  const [status, setStatus] = useState("");
  const headingId = useId();
  const searchId = useId();
  const statusLine = useRef<HTMLParagraphElement>(null);
  const remove = useRevokeAnyApiToken();
  // The field keeps its own text: the URL follows each keystroke, but only after the router's
  // navigation settles, and a field bound to it would drop what was typed meanwhile.
  const [query, setQuery] = useState(props.search.q ?? "");
  // The clock of this render: token states and "zuletzt genutzt" (no ticking while open).
  const now = Date.now();
  const named = (token: AdminApiToken) => ({ name: token.name, owner: ownerName(token.owner) });

  // As on the own page: the mutation lives here, so its promise settles after the row is gone.
  const removeExpired = (token: AdminApiToken, control: HTMLElement) => {
    // Only when the row's „Entfernen“ had the focus: it leaves with the row (or lost the focus
    // while disabled), as the revoke dialogs' openers do, so the status line takes the focus then
    // (`onFocusLost`). Focus elsewhere (the filter, a click without focus) stays where it is.
    const had = document.activeElement === control;
    const settled = (text: string, rowGone: boolean) => {
      setStatus(text);
      if (!had) return;
      const active = document.activeElement;
      const lost = active === null || active === document.body || !active.isConnected;
      if (active === control ? rowGone : lost) statusLine.current?.focus();
    };
    return remove.mutateAsync(token.id).then(
      () => settled(t("admin.allTokens.removed", named(token)), true),
      (error: unknown) =>
        isGone(error)
          ? settled(t("admin.allTokens.alreadyRemoved", named(token)), true)
          : settled(t(orUnknown(error, "admin.errors.failed")), false),
    );
  };

  let body: ReactNode;
  if (tokens.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("admin.allTokens.loading")}
      </p>
    );
  } else if (tokens.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("admin.allTokens.loadError")}
        </p>
        <Button onClick={() => void tokens.refetch()}>{t("admin.allTokens.retry")}</Button>
      </div>
    );
  } else {
    const shown = sortAllTokens(filterAllTokens(tokens.data.tokens, query, locale), locale);
    body =
      shown.length === 0 ? (
        <p className="px-[18px] py-6 text-sm text-text-3">
          {query.trim() === ""
            ? t("admin.allTokens.empty")
            : t("admin.allTokens.noMatch", { query: query.trim() })}
        </p>
      ) : (
        <TokenTable
          tokens={shown}
          revokeAll={revokeAllOffers(shown, tokens.data.tokens)}
          now={now}
          removing={remove.isPending ? remove.variables : undefined}
          onRevoke={setRevoking}
          onRevokeAll={setRevokingAll}
          onRemove={(token, control) => void removeExpired(token, control)}
        />
      );
  }
  const counts = tokens.isSuccess ? tokenCounts(tokens.data.tokens) : undefined;

  return (
    <AdminPage
      title={t("admin.allTokens.title")}
      subtitle={t("admin.allTokens.subtitle")}
      forbidden={forbidden}
    >
      <AdminNote role="note">
        <Trans i18nKey="admin.allTokens.risk" components={{ b: <b className="text-text" /> }} />
      </AdminNote>
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("admin.allTokens.panel")}
          </h2>
          {counts !== undefined && (
            <span className="text-[13px] text-text-3">
              {t("admin.allTokens.count", { count: counts.tokens })}
              {" · "}
              {t("admin.allTokens.people", { count: counts.people })}
            </span>
          )}
          <span className="flex-1" />
          <label htmlFor={searchId} className="sr-only">
            {t("admin.allTokens.search")}
          </label>
          <input
            id={searchId}
            type="search"
            value={query}
            placeholder={t("admin.allTokens.search")}
            onChange={(event) => {
              const q = event.currentTarget.value;
              setQuery(q);
              props.onSearchChange(q === "" ? {} : { q });
            }}
            className="min-h-10 w-full max-w-[280px] rounded-lg border border-border-input bg-surface px-3 text-sm text-text placeholder:text-text-muted"
          />
        </div>
        {/* Revocations and removals are announced here, above the table. */}
        <p
          ref={statusLine}
          role="status"
          tabIndex={-1}
          className={cn("px-[18px] text-[13px] text-text-2 outline-none", status !== "" && "pt-3")}
        >
          {status}
        </p>
        {body}
      </section>
      <RevokeAnyTokenDialog
        token={revoking}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRevoking(undefined)}
        onRevoked={(token, gone) => {
          setRevoking(undefined);
          setStatus(
            t(gone ? "admin.allTokens.alreadyRevoked" : "admin.allTokens.revoked", named(token)),
          );
        }}
      />
      <RevokeAllTokensDialog
        target={revokingAll}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRevokingAll(undefined)}
        onRevoked={(target, revoked) => {
          setRevokingAll(undefined);
          const owner = ownerName(target.owner);
          setStatus(
            revoked === 0
              ? t("admin.allTokens.alreadyRevokedAll", { owner })
              : t("admin.allTokens.revokedAll", { count: revoked, owner }),
          );
        }}
      />
    </AdminPage>
  );
}

/**
 * The table of "API-Tokens (alle)": PERSON, NAME, BERECHTIGUNGEN, ANGELEGT, LÄUFT AB, ZULETZT
 * GENUTZT and "Widerrufen" (an expired token: "Entfernen"). A person's access view ("Personen")
 * shows it for one person, without the PERSON column (`person: false`).
 */
export function TokenTable(props: {
  readonly tokens: readonly AdminApiToken[];
  /** Whether the PERSON column shows; default yes. */
  readonly person?: boolean;
  /** The rows with "Alle Tokens widerrufen": token id → the person's token count. */
  readonly revokeAll: ReadonlyMap<string, number>;
  readonly now: number;
  readonly removing: string | undefined;
  readonly onRevoke: (token: AdminApiToken) => void;
  readonly onRevokeAll: (target: RevokeAllTarget) => void;
  readonly onRemove: (token: AdminApiToken, control: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[900px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            {props.person !== false && (
              <th scope="col" className={cn(HEAD, "px-[18px]")}>
                {t("admin.allTokens.column.person")}
              </th>
            )}
            <th scope="col" className={cn(HEAD, props.person === false ? "px-[18px]" : "px-2")}>
              {t("account.apiTokens.column.name")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("account.apiTokens.column.scopes")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("account.apiTokens.column.created")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("account.apiTokens.column.expires")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("account.apiTokens.column.lastUsed")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              <span className="sr-only">{t("account.apiTokens.column.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.tokens.map((token) => (
            <TokenRow
              key={token.id}
              token={token}
              person={props.person !== false}
              revokeAll={props.revokeAll.get(token.id)}
              now={props.now}
              removing={props.removing === token.id}
              onRevoke={props.onRevoke}
              onRevokeAll={props.onRevokeAll}
              onRemove={props.onRemove}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TokenRow(props: {
  readonly token: AdminApiToken;
  readonly person: boolean;
  /** The person's token count on the row with "Alle Tokens widerrufen"; else `undefined`. */
  readonly revokeAll: number | undefined;
  readonly now: number;
  readonly removing: boolean;
  readonly onRevoke: (token: AdminApiToken) => void;
  readonly onRevokeAll: (target: RevokeAllTarget) => void;
  readonly onRemove: (token: AdminApiToken, control: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { token, revokeAll } = props;
  const state = tokenState(token, props.now);
  const expired = state === "expired";
  const owner = ownerName(token.owner);
  const named = { name: token.name, owner };
  const used =
    token.lastUsedAt === null
      ? undefined
      : relativeTime(new Date(token.lastUsedAt), new Date(props.now), locale);
  const lastUsed = used === undefined || used.key === "date" ? used?.date : t(used.key, used);
  const lastLogin = token.owner.lastLoginAt;

  return (
    <tr
      className={cn("border-border border-b last:border-b-0", expired && "text-text-3")}
      data-state={state}
    >
      {props.person && (
        <td className={cn(CELL, "px-[18px]")}>
          <span className="flex flex-col">
            <span className="font-semibold">{owner}</span>
            <span className="text-text-3 text-xs">
              {lastLogin === null ? (
                t("admin.allTokens.neverSignedIn")
              ) : (
                <Trans
                  i18nKey="admin.allTokens.lastSignIn"
                  values={{ date: formatDate(locale, lastLogin) }}
                  components={{ time: <time dateTime={lastLogin} /> }}
                />
              )}
            </span>
            {revokeAll !== undefined && (
              <button
                type="button"
                className={cn(TEXT_LINK, "mt-1 self-start")}
                aria-label={t("admin.allTokens.revokeAllNamed", { owner })}
                onClick={() => props.onRevokeAll({ owner: token.owner, count: revokeAll })}
              >
                {t("admin.allTokens.revokeAll")}
              </button>
            )}
          </span>
        </td>
      )}
      <td className={cn(CELL, props.person ? "px-2" : "px-[18px]")}>{token.name}</td>
      <td className={cn(CELL, "px-2")}>
        <span className="flex flex-wrap gap-1.5">
          {sortScopes(token.scopes).map((scope) => (
            <Chip key={scope}>{t(`scope.${scope}`)}</Chip>
          ))}
        </span>
      </td>
      <td className={cn(CELL, "whitespace-nowrap px-2")}>
        <time dateTime={token.createdAt}>{formatDateTime(locale, token.createdAt)}</time>
      </td>
      <td className={cn(CELL, "px-2")}>
        <span className="flex flex-wrap items-center gap-1.5">
          {token.expiresAt === null ? (
            "–"
          ) : (
            <time dateTime={token.expiresAt} className="whitespace-nowrap">
              {formatDateTime(locale, token.expiresAt)}
            </time>
          )}
          {state === "expiresSoon" && <Chip>{t("account.apiTokens.expiresSoon")}</Chip>}
          {expired && <Chip>{t("account.apiTokens.expired")}</Chip>}
        </span>
      </td>
      <td className={cn(CELL, "whitespace-nowrap px-2")}>
        {token.lastUsedAt === null ? (
          t("account.apiTokens.never")
        ) : (
          <time dateTime={token.lastUsedAt} title={formatDateTime(locale, token.lastUsedAt)}>
            {lastUsed}
          </time>
        )}
      </td>
      <td className={cn(CELL, "px-[18px] text-right")}>
        {expired ? (
          <Button
            className="min-h-9"
            aria-label={t("admin.allTokens.removeNamed", named)}
            disabled={props.removing}
            onClick={(event) => props.onRemove(token, event.currentTarget)}
          >
            {t("account.apiTokens.remove")}
          </Button>
        ) : (
          <Button
            className="min-h-9"
            aria-label={t("admin.allTokens.revokeNamed", named)}
            onClick={() => props.onRevoke(token)}
          >
            {t("account.apiTokens.revoke")}
          </Button>
        )}
      </td>
    </tr>
  );
}
