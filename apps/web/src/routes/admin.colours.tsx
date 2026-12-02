import { createFileRoute } from "@tanstack/react-router";
import { ColoursPage } from "../features/admin/colours-page";
export const Route = createFileRoute("/admin/colours")({ component: ColoursPage });
