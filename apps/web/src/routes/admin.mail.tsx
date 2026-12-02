import { createFileRoute } from "@tanstack/react-router";
import { MailPage } from "../features/admin/mail-page";
export const Route = createFileRoute("/admin/mail")({ component: MailPage });
