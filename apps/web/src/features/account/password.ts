/**
 * The rules of a new password as the forms show them (ADR-0038): the contract's `passwordProblem`
 * (length, not the user name, not a common one, not the old one) plus the form's own two, an empty
 * field and a repeat that differs. The server checks again; its verdict (`invalid_password`) reads
 * with `serverPasswordProblem`. Pure functions; no React.
 */
import {
  InvalidPasswordDetails,
  LOCAL_PASSWORD_MAX,
  LOCAL_PASSWORD_MIN,
  type PasswordProblem,
  passwordProblem,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

/** What the new-password fields hold, with what the rules compare against. */
export interface NewPasswordForm {
  readonly next: string;
  readonly repeat: string;
  /** The account's user name; empty when the form does not know it (the server checks). */
  readonly username: string;
  /** The password being replaced, when the form holds it. */
  readonly current?: string;
}

export interface NewPasswordProblems {
  readonly next: PasswordProblem | "missing" | undefined;
  readonly repeat: "mismatch" | "missing" | undefined;
}

/** The problems of the two new-password fields; both `undefined` when the form may be sent. */
export function newPasswordProblems(form: NewPasswordForm): NewPasswordProblems {
  const next =
    form.next === "" ? "missing" : passwordProblem(form.next, form.username, form.current);
  const repeat =
    form.repeat === "" ? "missing" : form.repeat === form.next ? undefined : "mismatch";
  return { next, repeat };
}

/** The rule a refused password broke (`invalid_password`), or `undefined` for any other error. */
export function serverPasswordProblem(error: unknown): PasswordProblem | undefined {
  if (!(error instanceof ApiRequestError) || error.code !== "invalid_password") return undefined;
  const details = InvalidPasswordDetails.safeParse(error.details);
  return details.success ? details.data.reason : undefined;
}

/** The i18n key and values of a field problem's sentence. */
export function passwordProblemText(problem: PasswordProblem | "missing" | "mismatch") {
  return {
    key: `account.password.problem.${problem}`,
    values: { min: LOCAL_PASSWORD_MIN, max: LOCAL_PASSWORD_MAX },
  } as const;
}
