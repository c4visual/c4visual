import { createFileRoute } from "@tanstack/react-router";
import { MirrorPage } from "../features/admin/mirror-page";
export const Route = createFileRoute("/admin/mirror")({ component: MirrorPage });
