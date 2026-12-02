import type { ApiToken } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { relativeTime } from "../../lib/relative-time";
import { cn } from "../../lib/utils";
import { Chip } from "../views/ui/panel";
import { formatDateTime, type TokenState, tokenState } from "./api-tokens";
import { CreateTokenDialog } from "./create-token-dialog";
import { sortScopes } from "./errors";
import { useProblemText } from "./problem-text";
import { apiTokensQuery, isGone, useRevokeApiToken } from "./queries";
import { RevokeTokenDialog } from "./revoke-token-dialog";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * `/account/api-tokens` (docs/design/README.md, "API-Tokens"): the caller's own tokens for MCP
 * clients and git, for every role. "Token anlegen" opens the create dialog, which shows the new
 * token once; "Widerrufen" asks first; an expired token is only removed. The session role decides
 * which scopes a token may get, never the audience mode, and the server checks it anyway.
 */
export function ApiTokensPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const tokens = useQuery(apiTokensQuery);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiToken>();
  const [status, setStatus] = useState("");
  const headingId = useId();
  const statusLine = useRef<HTMLParagraphElement>(null);
  const remove = useRevokeApiToken();
  const problemText = useProblemText();
  const name = session?.user.displayName ?? session?.user.id ?? "";
  const role = session?.role ?? null;
  // The clock of this render: token states and "zuletzt genutzt" (no ticking while open).
  const now = Date.now();

  // An expired token cuts off no client: it is removed without asking. The mutation lives here,
  // not in the row: the row leaves the list before the reload settles, and the promise of
  // `mutateAsync` settles also then (a `mutate` callback would be dropped with the row).
  const removeExpired = (token: ApiToken) =>
    remove.mutateAsync(token.id).then(
      () => setStatus(t("account.apiTokens.removed", { name: token.name })),
      (error: unknown) =>
        setStatus(
          isGone(error)
            ? t("account.apiTokens.alreadyRemoved", { name: token.name })
            : problemText(error),
        ),
    );

  let body: ReactNode;
  if (tokens.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("account.apiTokens.loading")}
      </p>
    );
  } else if (tokens.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("account.apiTokens.loadError")}
        </p>
        <Button onClick={() => void tokens.refetch()}>{t("account.apiTokens.retry")}</Button>
      </div>
    );
  } else if (tokens.data.tokens.length === 0) {
    body = <p className="px-[18px] py-6 text-sm text-text-3">{t("account.apiTokens.empty")}</p>;
  } else {
    body = (
      <TokenTable
        tokens={tokens.data.tokens}
        now={now}
        removing={remove.isPending ? remove.variables : undefined}
        onRevoke={setRevoking}
        onRemove={(token) => void removeExpired(token)}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("account.eyebrow", { name })}
        title={t("account.apiTokens.title")}
        subtitle={t("account.apiTokens.subtitle")}
        actions={
          role !== null && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t("account.apiTokens.create")}
            </Button>
          )
        }
      />
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("account.apiTokens.panel")}
          </h2>
          {tokens.isSuccess && (
            <span className="text-[13px] text-text-3">
              {t("account.apiTokens.count", { count: tokens.data.tokens.length })}
            </span>
          )}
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
      {role !== null && (
        <CreateTokenDialog
          open={creating}
          role={role}
          gitHttp={session?.gitHttp ?? false}
          mcpOAuth={session?.mcpOAuth === true}
          onClose={() => setCreating(false)}
        />
      )}
      <RevokeTokenDialog
        token={revoking}
        onFocusLost={() => statusLine.current?.focus()}
        onClose={() => setRevoking(undefined)}
        onRevoked={(token, gone) => {
          setRevoking(undefined);
          setStatus(
            t(gone ? "account.apiTokens.alreadyRevoked" : "account.apiTokens.revoked", {
              name: token.name,
            }),
          );
        }}
      />
    </>
  );
}

function TokenTable(props: {
  readonly tokens: readonly ApiToken[];
  readonly now: number;
  readonly removing: string | undefined;
  readonly onRevoke: (token: ApiToken) => void;
  readonly onRemove: (token: ApiToken) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[760px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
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
              state={tokenState(token, props.now)}
              now={props.now}
              removing={props.removing === token.id}
              onRevoke={props.onRevoke}
              onRemove={props.onRemove}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TokenRow(props: {
  readonly token: ApiToken;
  readonly state: TokenState;
  readonly now: number;
  readonly removing: boolean;
  readonly onRevoke: (token: ApiToken) => void;
  readonly onRemove: (token: ApiToken) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { token, state } = props;
  const expired = state === "expired";
  const used =
    token.lastUsedAt === null
      ? undefined
      : relativeTime(new Date(token.lastUsedAt), new Date(props.now), locale);
  const lastUsed = used === undefined || used.key === "date" ? used?.date : t(used.key, used);

  return (
    <tr
      className={cn("border-border border-b last:border-b-0", expired && "text-text-3")}
      data-state={state}
    >
      <td className={cn(CELL, "px-[18px] font-semibold")}>{token.name}</td>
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
            aria-label={t("account.apiTokens.removeNamed", { name: token.name })}
            disabled={props.removing}
            onClick={() => props.onRemove(token)}
          >
            {t("account.apiTokens.remove")}
          </Button>
        ) : (
          <Button
            className="min-h-9"
            aria-label={t("account.apiTokens.revokeNamed", { name: token.name })}
            onClick={() => props.onRevoke(token)}
          >
            {t("account.apiTokens.revoke")}
          </Button>
        )}
      </td>
    </tr>
  );
}
