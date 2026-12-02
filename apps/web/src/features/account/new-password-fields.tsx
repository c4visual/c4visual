import { LOCAL_PASSWORD_MIN, type PasswordProblem } from "@c4visual/api-contract";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";
import { type NewPasswordProblems, passwordProblemText } from "./password";

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text aria-[invalid=true]:border-error-line";

/**
 * "Neues Passwort" and "Neues Passwort wiederholen" (ADR-0038), for the sign-in page's "Neues
 * Passwort festlegen" and Konto · Passwort ändern: the rule in one line below the first field
 * (length only: no composition rules), a broken rule in its place once the form was submitted or
 * the server refused the password (`server`). The form owns the state.
 */
export function NewPasswordFields(props: {
  /** The form's `useId()`, the prefix of the fields' ids. */
  readonly id: string;
  readonly next: string;
  readonly repeat: string;
  readonly setNext: (value: string) => void;
  readonly setRepeat: (value: string) => void;
  /** The form's own problems (`newPasswordProblems`); shown once `submitted`. */
  readonly problems: NewPasswordProblems;
  readonly submitted: boolean;
  /** The rule the server says the password broke. */
  readonly server: PasswordProblem | undefined;
  readonly nextInput: RefObject<HTMLInputElement | null>;
  readonly repeatInput: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();
  const { id } = props;
  const nextProblem = (props.submitted ? props.problems.next : undefined) ?? props.server;
  const repeatProblem = props.submitted ? props.problems.repeat : undefined;
  const text = (problem: PasswordProblem | "missing" | "mismatch") => {
    const { key, values } = passwordProblemText(problem);
    return t(key, values);
  };
  return (
    <>
      <div className="flex flex-col gap-1.5 self-stretch">
        <label htmlFor={`${id}-new`} className="font-medium text-[13px]">
          {t("account.password.new")}
        </label>
        <input
          ref={props.nextInput}
          id={`${id}-new`}
          name="new-password"
          type="password"
          autoComplete="new-password"
          value={props.next}
          onChange={(event) => props.setNext(event.currentTarget.value)}
          aria-invalid={nextProblem !== undefined}
          aria-describedby={`${id}-new-hint`}
          className={INPUT}
        />
        <p
          id={`${id}-new-hint`}
          role={nextProblem !== undefined ? "alert" : undefined}
          className={cn("text-xs", nextProblem !== undefined ? "text-error-text" : "text-text-3")}
        >
          {nextProblem !== undefined
            ? text(nextProblem)
            : t("account.password.hint", { min: LOCAL_PASSWORD_MIN })}
        </p>
      </div>
      <div className="flex flex-col gap-1.5 self-stretch">
        <label htmlFor={`${id}-repeat`} className="font-medium text-[13px]">
          {t("account.password.repeat")}
        </label>
        <input
          ref={props.repeatInput}
          id={`${id}-repeat`}
          name="repeat-password"
          type="password"
          autoComplete="new-password"
          value={props.repeat}
          onChange={(event) => props.setRepeat(event.currentTarget.value)}
          aria-invalid={repeatProblem !== undefined}
          aria-describedby={repeatProblem !== undefined ? `${id}-repeat-hint` : undefined}
          className={INPUT}
        />
        {repeatProblem !== undefined && (
          <p id={`${id}-repeat-hint`} role="alert" className="text-error-text text-xs">
            {text(repeatProblem)}
          </p>
        )}
      </div>
    </>
  );
}
