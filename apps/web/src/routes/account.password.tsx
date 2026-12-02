import { createFileRoute } from "@tanstack/react-router";
import { PasswordPage } from "../features/account/password-page";

/** Konto · Passwort ändern: a local account's own password (ADR-0038). */
export const Route = createFileRoute("/account/password")({
  component: PasswordPage,
});
