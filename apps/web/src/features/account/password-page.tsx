import { ROUTES, TooManyAttemptsDetails } from "@c4visual/api-contract";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { ApiRequestError, callApi, isOutcomeUnknown, useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { NewPasswordFields } from "./new-password-fields";
import { newPasswordProblems, serverPasswordProblem } from "./password";

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text aria-[invalid=true]:border-error-line";

/** Changes the caller's own password (`changePassword`); the answer is not kept. */
function useChangePassword() {
  return useMutation({
    gcTime: 0,
    mutationFn: (body: { readonly currentPassword: string; readonly newPassword: string }) =>
      callApi(ROUTES.changePassword, { body }),
  });
}

/**
 * `/account/password` or `/interviews/password` without a role: a local account changes its own
 * password with the current one and a new one that follows the rules (`passwordProblem`). The
 * person's other sessions end, this one stays. Anyone else (the company login, the admin from the
 * server's configuration) reads that the password is not managed here; the server answers them
 * 404 anyway.
 */
export function PasswordPage() {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const headingId = useId();
  const name = session?.user.displayName ?? session?.user.id ?? "";
  return (
    <>
      <PageHeader
        eyebrow={t("account.eyebrow", { name })}
        title={t("account.password.title")}
        subtitle={t("account.password.subtitle")}
      />
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("account.password.panel")}
          </h2>
        </div>
        {session?.localAccount === true ? (
          <PasswordForm />
        ) : (
          <p className="px-[18px] py-6 text-sm text-text-3">{t("account.password.notLocal")}</p>
        )}
      </section>
    </>
  );
}

/**
 * The whole minutes a throttled check (429 `too_many_attempts`: the login throttle refused the
 * current password's check, or the hashing queue is full) asks to wait, as the sign-in says it.
 */
function waitMinutes(error: unknown): number {
  const details =
    error instanceof ApiRequestError ? TooManyAttemptsDetails.safeParse(error.details) : undefined;
  return Math.max(1, Math.ceil((details?.success ? details.data.retryAfterSeconds : 60) / 60));
}

function PasswordForm() {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangePassword();
  const currentInput = useRef<HTMLInputElement>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  const repeatInput = useRef<HTMLInputElement>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState(false);

  // The session does not carry the user name: the server checks that rule.
  const problems = newPasswordProblems({ next, repeat, username: "", current });
  const error = change.error;
  const code = error instanceof ApiRequestError ? error.code : undefined;
  const wrongCurrent = code === "invalid_credentials";
  const server = serverPasswordProblem(error);
  const currentMissing = submitted && current === "";
  const note =
    error === null || wrongCurrent || server !== undefined
      ? undefined
      : code === "local_accounts_disabled"
        ? t("account.password.disabled")
        : code === "not_found"
          ? t("account.password.notLocal")
          : code === "too_many_attempts"
            ? t("account.password.tooManyAttempts", { count: waitMinutes(error) })
            : t(isOutcomeUnknown(error) ? "account.password.unknown" : "account.password.failed");

  // An edit answers a refused request: the server's verdict no longer applies.
  const edited = () => {
    if (change.isError) change.reset();
    setDone(false);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (current === "") return currentInput.current?.focus();
    if (problems.next !== undefined) return nextInput.current?.focus();
    if (problems.repeat !== undefined) return repeatInput.current?.focus();
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent("");
          setNext("");
          setRepeat("");
          setSubmitted(false);
          setDone(true);
          statusLine.current?.focus();
        },
        onError: (failure) => {
          if (failure instanceof ApiRequestError && failure.code === "invalid_credentials") {
            currentInput.current?.focus();
          } else if (serverPasswordProblem(failure) !== undefined) nextInput.current?.focus();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex max-w-[520px] flex-col gap-5 px-[18px] py-4">
      <p
        ref={statusLine}
        role="status"
        tabIndex={-1}
        className={cn("text-[13px] text-text-2 outline-none", !done && "sr-only")}
      >
        {done ? t("account.password.changed") : ""}
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-current`} className="font-medium text-[13px]">
          {t("account.password.current")}
        </label>
        <input
          ref={currentInput}
          id={`${id}-current`}
          name="current-password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => {
            edited();
            setCurrent(event.currentTarget.value);
          }}
          aria-invalid={currentMissing || wrongCurrent}
          aria-describedby={currentMissing || wrongCurrent ? `${id}-current-hint` : undefined}
          className={INPUT}
        />
        {(currentMissing || wrongCurrent) && (
          <p id={`${id}-current-hint`} role="alert" className="text-error-text text-xs">
            {wrongCurrent
              ? t("account.password.wrongCurrent")
              : t("account.password.problem.missing")}
          </p>
        )}
      </div>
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
      {note !== undefined && <DialogNote role="alert">{note}</DialogNote>}
      <div>
        <Button type="submit" variant="primary" disabled={change.isPending}>
          {change.isPending ? t("account.password.submitting") : t("account.password.submit")}
        </Button>
      </div>
    </form>
  );
}
