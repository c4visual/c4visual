import {
  type AuthMethods,
  isOidcLoginError,
  type LoginPageSearch,
  type OidcLoginError,
  type OidcProvider,
  safeReturnTo,
  TooManyAttemptsDetails,
} from "@c4visual/api-contract";
import type { ResourceKey } from "@c4visual/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NewPasswordFields } from "../../features/account/new-password-fields";
import { newPasswordProblems, serverPasswordProblem } from "../../features/account/password";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import {
  browserNavigation,
  isUsedPage,
  leaveForGood,
  loadSignIn,
  oidcLoginUrl,
  SessionNotKeptError,
  useAuthMethods,
  useLocalLogin,
  useLoginWithNewPassword,
} from "../../lib/auth";
import { useDrafts } from "../../lib/drafts-context";
import { StatusPanel } from "../shell/status-page";
import { Button } from "../ui/button";

/**
 * Search params of `/login` (read in `routes/login.tsx` with the contract's
 * `readLoginPageSearch`): `returnTo`, `error` (an OIDC error code from the server's redirect),
 * `method=local` and `signedOut=true`.
 */
export type SignInSearch = LoginPageSearch;

/** What the sign-in page offers. */
export interface SignInPlan {
  /** OIDC button, unless the local form was asked for. */
  readonly oidc: AuthMethods["oidc"];
  /** The user name and password form: the local admin's, and the local accounts'. */
  readonly local: boolean;
  /** Go to the IdP at once instead of showing a page. */
  readonly redirect: boolean;
  /** Local accounts are on (ADR-0038): the form is for everyone, not the admin's alone. */
  readonly accounts: boolean;
}

/**
 * OIDC wins when it is configured: the browser goes straight to the IdP. The page stays (with the
 * OIDC button) after a failed login or a sign-out, so it does not loop or sign in again at once.
 * The local admin form shows when it is the only method, on `?method=local` (first setup), and
 * after a failed login (break-glass access while the IdP is down). With local accounts on
 * (ADR-0038) the user name and password form always shows, beside the company sign-in button when
 * OIDC is configured too: people of both kinds sign in here, so nothing redirects.
 */
export function signInPlan(methods: AuthMethods, search: SignInSearch): SignInPlan {
  const accounts = methods.localAccounts === true;
  const localOnly = search.method === "local" && (methods.local || accounts);
  const oidc = localOnly ? null : methods.oidc;
  const local =
    accounts ||
    (methods.local && (methods.oidc === null || localOnly || search.error !== undefined));
  const redirect =
    oidc !== null && !local && search.error === undefined && search.signedOut !== true;
  return { oidc, local, redirect, accounts };
}

const OIDC_BUTTONS = {
  "entra-id": "shell.signIn.oidc.entraId",
  generic: "shell.signIn.oidc.generic",
} as const satisfies Record<OidcProvider, ResourceKey<"ui">>;

const OIDC_ERRORS = {
  oidc_unavailable: "shell.signIn.errors.oidcUnavailable",
  oidc_state: "shell.signIn.errors.oidcState",
  oidc_denied: "shell.signIn.errors.oidcDenied",
  oidc_failed: "shell.signIn.errors.failed",
} as const satisfies Record<OidcLoginError, ResourceKey<"ui">>;

/** A neutral inner note (`surface-subtle`): messages here are not findings. */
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

/**
 * Sign-in without the shell: starts the server's OIDC flow or shows the local admin form, and
 * returns to the page the user wanted (`returnTo`). A page somebody was signed in on is loaded anew before it shows a form (`isUsedPage`); after a sign-out `useLogout` does that itself, once
 * the user's drafts are gone.
 */
export function SignInPage({ search }: { readonly search: SignInSearch }) {
  const { t } = useTranslation();
  const methods = useAuthMethods();
  const returnTo = safeReturnTo(search.returnTo);
  const plan = methods.data === undefined ? undefined : signInPlan(methods.data, search);
  const oidcUrl = plan?.oidc == null ? undefined : oidcLoginUrl(plan.oidc, returnTo);
  const redirect = plan?.redirect === true && oidcUrl !== undefined ? oidcUrl : undefined;

  const router = useRouter();
  const drafts = useDrafts();
  const queryClient = useQueryClient();
  // As the page was entered: whoever signs in here has not used it before, though it is still on the screen while the next one is loaded.
  const [isUsed] = useState(() => isUsedPage(queryClient));
  useEffect(() => {
    if (redirect === undefined) return;
    const leave = () => browserNavigation.replace(redirect);
    if (isUsed) leaveForGood(leave);
    else leave();
  }, [redirect, isUsed]);
  const loads = isUsed && plan !== undefined && redirect === undefined && search.signedOut !== true;
  useEffect(() => {
    if (!loads) return;
    const stay = new AbortController();
    void loadSignIn(drafts, router.state.location.href, stay.signal);
    return () => stay.abort();
  }, [loads, drafts, router]);

  let content: ReactNode;
  if (methods.isPending || loads) {
    content = <Progress>{t("shell.signIn.loading")}</Progress>;
  } else if (methods.isError || plan === undefined) {
    content = (
      <>
        <Note role="alert">{t("shell.signIn.unavailable")}</Note>
        <Button onClick={() => window.location.reload()}>{t("shell.error.reload")}</Button>
      </>
    );
  } else if (redirect !== undefined) {
    content = <Progress>{t("shell.signIn.redirecting")}</Progress>;
  } else if (plan.oidc === null && !plan.local) {
    content = <Note role="status">{t("shell.signIn.noMethod")}</Note>;
  } else {
    content = (
      <>
        {plan.oidc !== null && oidcUrl !== undefined && (
          <Button asChild variant="primary">
            <a href={oidcUrl} className="no-underline">
              {t(OIDC_BUTTONS[plan.oidc.provider])}
            </a>
          </Button>
        )}
        {/* After a sign-out the page goes by itself. When it does not, since the provider's page never came, this is the way to the form: no timer, which could cut a slow one off. */}
        {plan.local && isUsed && (
          <Button onClick={() => void loadSignIn(drafts, router.state.location.href)}>
            {t("shell.error.reload")}
          </Button>
        )}
        {plan.local &&
          !isUsed &&
          (plan.oidc === null ? (
            <LocalLoginForm returnTo={returnTo} primary />
          ) : (
            <section className="flex flex-col gap-4 self-stretch border-border border-t pt-5">
              <h2 className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
                {t(plan.accounts ? "shell.signIn.local.accountsTitle" : "shell.signIn.local.title")}
              </h2>
              <LocalLoginForm returnTo={returnTo} primary={false} />
            </section>
          ))}
      </>
    );
  }

  return (
    <StatusPanel brand title={t("shell.signIn.title")} description={t("shell.signIn.description")}>
      {search.signedOut === true && <Note role="status">{t("shell.signIn.signedOut")}</Note>}
      {search.error !== undefined && (
        <Note role="alert">
          {t(
            isOidcLoginError(search.error)
              ? OIDC_ERRORS[search.error]
              : "shell.signIn.errors.failed",
          )}
        </Note>
      )}
      {content}
    </StatusPanel>
  );
}

const INPUT = "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text";

/**
 * Why the local login failed, in the form's error slot: wrong credentials, too many attempts (the
 * server's throttle, with the wait in whole minutes; the public demo's limit, a minute), a
 * session the browser did not keep (with
 * the https hint when the page is not a secure context: the cookie is `Secure`), or anything else.
 */
function loginFailure(t: TFunction, error: unknown): string {
  if (error instanceof SessionNotKeptError) {
    const kept = t("shell.signIn.errors.sessionNotKept");
    return window.isSecureContext
      ? kept
      : `${kept} ${t("shell.signIn.errors.sessionNotKeptHttps")}`;
  }
  if (error instanceof ApiRequestError && error.code === "invalid_credentials") {
    return t("shell.signIn.errors.invalidCredentials");
  }
  if (error instanceof ApiRequestError && error.code === "too_many_attempts") {
    const details = TooManyAttemptsDetails.safeParse(error.details);
    const seconds = details.success ? details.data.retryAfterSeconds : 60;
    return t("shell.signIn.errors.tooManyAttempts", { count: Math.ceil(seconds / 60) });
  }
  // The public demo's limit of sign-in attempts per minute (ADR-0037).
  if (error instanceof ApiRequestError && error.code === "rate_limited") {
    return t("shell.signIn.errors.tooManyAttempts", { count: 1 });
  }
  return t("shell.signIn.errors.failed");
}

/** A user name with the one-time password that signed it in as far as "set a new password". */
interface OneTimeLogin {
  readonly username: string;
  readonly password: string;
}

/**
 * The user name and password login (`POST /api/v1/auth/login`: the local bootstrap admin or a
 * local account), field style as in the designs. A one-time password (`password_change_required`,
 * ADR-0038) leads to "Neues Passwort festlegen" before anything else; the typed credentials stay
 * in this component's state only until then.
 */
function LocalLoginForm(props: { readonly returnTo: string; readonly primary: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const login = useLocalLogin();
  const id = useId();
  const [oneTime, setOneTime] = useState<OneTimeLogin>();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const username = String(data.get("username") ?? "");
    const password = String(data.get("password") ?? "");
    if (username === "" || password === "") return;
    login.mutate(
      { username, password },
      {
        onSuccess: () => router.navigate({ href: props.returnTo, replace: true }),
        onError: (error) => {
          if (error instanceof ApiRequestError && error.code === "password_change_required") {
            login.reset();
            setOneTime({ username, password });
          }
        },
      },
    );
  };

  if (oneTime !== undefined) {
    return (
      <NewPasswordForm
        login={oneTime}
        returnTo={props.returnTo}
        primary={props.primary}
        onBack={() => setOneTime(undefined)}
      />
    );
  }

  const failed =
    login.error === null ||
    (login.error instanceof ApiRequestError && login.error.code === "password_change_required")
      ? undefined
      : loginFailure(t, login.error);

  return (
    <form onSubmit={submit} className="flex flex-col items-start gap-4 self-stretch">
      <div className="flex flex-col gap-1.5 self-stretch">
        <label htmlFor={`${id}-username`} className="font-medium text-[13px]">
          {t("shell.signIn.local.username")}
        </label>
        <input
          id={`${id}-username`}
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          className={INPUT}
        />
      </div>
      <div className="flex flex-col gap-1.5 self-stretch">
        <label htmlFor={`${id}-password`} className="font-medium text-[13px]">
          {t("shell.signIn.local.password")}
        </label>
        <input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={INPUT}
        />
      </div>
      {failed !== undefined && <Note role="alert">{failed}</Note>}
      <Button
        type="submit"
        variant={props.primary ? "primary" : "secondary"}
        disabled={login.isPending}
      >
        {login.isPending ? t("shell.signIn.local.submitting") : t("shell.signIn.local.submit")}
      </Button>
    </form>
  );
}

/**
 * "Neues Passwort festlegen" (ADR-0038): the first sign-in of a local account, or the one after
 * an admin's reset. The new password twice, checked against the rules (`passwordProblem`) here
 * and by the server; on success the person is signed in. A one-time password the server no longer
 * takes (replaced just now by a request whose answer got lost, reset or disabled) says so and offers the way back to the
 * sign-in form. Nobody can tell these apart here: the browser may have sent the same request twice (#1020).
 */
function NewPasswordForm(props: {
  readonly login: OneTimeLogin;
  readonly returnTo: string;
  readonly primary: boolean;
  readonly onBack: () => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const id = useId();
  const change = useLoginWithNewPassword();
  const heading = useRef<HTMLHeadingElement>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  const repeatInput = useRef<HTMLInputElement>(null);
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [submitted, setSubmitted] = useState(false);
  // The sign-in form that had the focus is gone: start reading at the new step.
  useEffect(() => heading.current?.focus(), []);

  const { username, password } = props.login;
  const problems = newPasswordProblems({
    next,
    repeat,
    username: username.trim().toLowerCase(),
    current: password,
  });
  const server = serverPasswordProblem(change.error);
  const note =
    change.error === null || server !== undefined
      ? undefined
      : change.error instanceof ApiRequestError && change.error.code === "invalid_credentials"
        ? t("shell.signIn.newPassword.expired")
        : isOutcomeUnknown(change.error)
          ? t("shell.signIn.newPassword.unknown")
          : loginFailure(t, change.error);

  const edited = () => {
    if (change.isError) change.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (problems.next !== undefined) return nextInput.current?.focus();
    if (problems.repeat !== undefined) return repeatInput.current?.focus();
    change.mutate(
      { username, password, newPassword: next },
      {
        onSuccess: () => router.navigate({ href: props.returnTo, replace: true }),
        onError: (error) => {
          if (serverPasswordProblem(error) !== undefined) nextInput.current?.focus();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col items-start gap-4 self-stretch">
      <div className="flex flex-col gap-1.5 self-stretch">
        <h2 ref={heading} tabIndex={-1} className="font-semibold text-base outline-none">
          {t("shell.signIn.newPassword.title")}
        </h2>
        <p className="text-[13px] text-text-2">{t("shell.signIn.newPassword.description")}</p>
      </div>
      {/* For password managers: the account the new password belongs to. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <NewPasswordFields
        id={id}
        next={next}
        repeat={repeat}
        setNext={(value) => {
          edited();
          setNext(value);
        }}
        setRepeat={(value) => {
          edited();
          setRepeat(value);
        }}
        problems={problems}
        submitted={submitted}
        server={server}
        nextInput={nextInput}
        repeatInput={repeatInput}
      />
      {note !== undefined && <Note role="alert">{note}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={props.primary ? "primary" : "secondary"}
          disabled={change.isPending}
        >
          {change.isPending
            ? t("shell.signIn.newPassword.submitting")
            : t("shell.signIn.newPassword.submit")}
        </Button>
        <Button onClick={props.onBack}>{t("shell.signIn.newPassword.back")}</Button>
      </div>
    </form>
  );
}
