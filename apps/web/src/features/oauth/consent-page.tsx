import {
  decodeAuthorizationRequest,
  type OAuthAuthorizationQuery,
  type OAuthConsent,
  OAuthRefusedDetails,
  type OAuthScope,
  ROUTES,
} from "@c4visual/api-contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { StatusPanel } from "../../components/shell/status-page";
import { Button } from "../../components/ui/button";
import { ApiRequestError, callApi, orUnknown, useSession } from "../../lib/api";
import { browserNavigation } from "../../lib/auth";

/** Search params of `/oauth/consent` (validated in `routes/oauth.consent.tsx`). */
export interface ConsentSearch {
  /** The authorization request, as the server's `/oauth/authorize` encoded it. */
  readonly request?: string;
  /** The server's `/oauth/authorize` refused the request: one of `OAUTH_REFUSALS`. */
  readonly error?: string;
}

const SCOPE_TEXTS = {
  read: "shell.oauth.scope.read",
  propose: "shell.oauth.scope.propose",
} as const satisfies Record<OAuthScope, string>;

/**
 * The client's name is the client's own text: escaped into the sentence and shown unescaped, so
 * markup in it stays text (as the audit page does with company data).
 */
const ESCAPED = { interpolation: { escapeValue: true } } as const;

/** A neutral inner note (`surface-subtle`), as on the sign-in page: messages here are no findings. */
function Note(props: { readonly role: "alert" | "status"; readonly children: ReactNode }) {
  return (
    <p
      role={props.role}
      className="self-stretch rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2"
    >
      {props.children}
    </p>
  );
}

function Progress({ children }: { readonly children: ReactNode }) {
  return (
    <p role="status" className="text-sm text-text-3">
      {children}
    </p>
  );
}

/** An API failure that says the request itself is no good (not a passing problem). */
function isRefused(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "bad_request";
}

/**
 * The text of a refused request: the user's role allows none of the requested scopes (starting
 * again would not help), or the request is no good and the client has to start again.
 */
function refusalText(error: unknown): "shell.oauth.refused.scope" | "shell.oauth.invalid" {
  const details =
    error instanceof ApiRequestError ? OAuthRefusedDetails.safeParse(error.details) : undefined;
  return details?.success && details.data.reason === "invalid_scope"
    ? "shell.oauth.refused.scope"
    : "shell.oauth.invalid";
}

/**
 * MCP sign-in (ADR-0034): the consent page of C4visual's OAuth 2.1 server, the sign-in page's
 * panel without the shell (the `Access` design). It names the client (by its own, unverified name),
 * the signed-in user, what the connection may do and where the browser goes next, and asks to
 * allow or deny. The browser leaves for the client's redirect URI only with that decision:
 * a request the server refuses is an error text here, never a redirect, because
 * anyone may register a client and its redirect URI.
 */
export function ConsentPage({ search }: { readonly search: ConsentSearch }) {
  const { t } = useTranslation();
  const request = decodeAuthorizationRequest(search.request);
  const check = useQuery({
    queryKey: ["oauth", "authorization", search.request],
    queryFn: ({ signal }) =>
      callApi(ROUTES.oauthAuthorization, {
        query: request as OAuthAuthorizationQuery,
        signal,
      }),
    enabled: request !== null && search.error === undefined,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });

  let content: ReactNode;
  if (request === null || search.error !== undefined) {
    content = <Note role="alert">{t("shell.oauth.invalid")}</Note>;
  } else if (isRefused(check.error)) {
    content = <Note role="alert">{t(refusalText(check.error))}</Note>;
  } else if (check.isError) {
    const off = check.error instanceof ApiRequestError && check.error.code === "not_found";
    content = (
      <>
        <Note role="alert">{t(off ? "shell.oauth.unavailable" : "shell.oauth.failed")}</Note>
        {!off && <Button onClick={() => check.refetch()}>{t("shell.error.reload")}</Button>}
      </>
    );
  } else if (check.data === undefined) {
    content = <Progress>{t("shell.oauth.loading")}</Progress>;
  } else {
    content = <Decision request={request} consent={check.data} />;
  }

  return (
    <StatusPanel brand title={t("shell.oauth.title")} description={t("shell.oauth.description")}>
      {content}
    </StatusPanel>
  );
}

/** What the user decides on: the client, the scopes, where it goes next, and the two buttons. */
function Decision(props: {
  readonly request: OAuthAuthorizationQuery;
  readonly consent: OAuthConsent;
}) {
  const { t } = useTranslation();
  const session = useSession();
  const user = session.data?.user.displayName ?? session.data?.user.id ?? "";
  const decide = useMutation({
    mutationFn: (decision: "allow" | "deny") =>
      callApi(ROUTES.decideOAuthAuthorization, { body: { ...props.request, decision } }),
    onSuccess: (answer) => browserNavigation.replace(answer.redirectTo),
  });
  const { client, scopes } = props.consent;
  const name = client.name ?? t("shell.oauth.unnamed");

  return (
    <>
      <p className="text-sm text-text">
        <Trans
          i18nKey="shell.oauth.client"
          values={{ name, user }}
          components={{ b: <b className="font-semibold" /> }}
          tOptions={ESCAPED}
        />
      </p>
      <section className="flex flex-col gap-2 self-stretch">
        <h2 className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
          {t("shell.oauth.scopes")}
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text-2">
          {scopes.map((scope) => (
            <li key={scope}>{t(SCOPE_TEXTS[scope])}</li>
          ))}
        </ul>
      </section>
      <p className="text-sm text-text-2">
        <Trans
          i18nKey="shell.oauth.redirect"
          values={{ target: client.redirectTarget }}
          components={{ b: <b className="font-semibold text-text" /> }}
          tOptions={ESCAPED}
        />
      </p>
      <Note role="status">{t("shell.oauth.note")}</Note>
      {decide.isError && (
        <Note role="alert">
          {t(
            isRefused(decide.error)
              ? refusalText(decide.error)
              : orUnknown(decide.error, "shell.oauth.failed"),
          )}
        </Note>
      )}
      {decide.isSuccess ? (
        <Progress>{t("shell.oauth.redirecting")}</Progress>
      ) : (
        <div className="flex flex-wrap gap-3">
          <Button
            variant="primary"
            disabled={decide.isPending}
            onClick={() => decide.mutate("allow")}
          >
            {t("shell.oauth.allow")}
          </Button>
          <Button disabled={decide.isPending} onClick={() => decide.mutate("deny")}>
            {t("shell.oauth.deny")}
          </Button>
        </div>
      )}
    </>
  );
}
