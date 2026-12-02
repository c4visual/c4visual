import { createFileRoute } from "@tanstack/react-router";
import { NotificationsPage } from "../features/account/notifications-page";

/** The caller's own mail switches: every signed-in user (ADR-0036). */
export const Route = createFileRoute("/account/notifications")({
  component: NotificationsPage,
});
