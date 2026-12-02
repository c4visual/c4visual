import { createFileRoute } from "@tanstack/react-router";
import { AiSettingsPage } from "../features/admin/ai-settings-page";
export const Route = createFileRoute("/admin/ai-settings")({ component: AiSettingsPage });
