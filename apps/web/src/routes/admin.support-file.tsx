import { createFileRoute } from "@tanstack/react-router";
import { SupportFilePage } from "../features/admin/support-file-page";
export const Route = createFileRoute("/admin/support-file")({ component: SupportFilePage });
