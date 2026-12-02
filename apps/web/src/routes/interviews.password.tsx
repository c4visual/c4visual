import { createFileRoute } from "@tanstack/react-router";
import { PasswordPage } from "../features/account/password-page";

/** Own local password in the identity-only participant shell; no role or interview grant needed. */
export const Route = createFileRoute("/interviews/password")({
  component: PasswordPage,
});
