import { createFileRoute } from "@tanstack/react-router";
import { NotificationsPage } from "../features/account/notifications-page";

/**
 * Konto → "Benachrichtigungen" for an account without a role (an interview participant, ADR-0036):
 * `/account` needs a role, the participant shell does not, so the mail's "turn it off" link of
 * such a recipient leads here. The page is the one of `/account/notifications`.
 */
export const Route = createFileRoute("/interviews/notifications")({
  component: NotificationsPage,
});
