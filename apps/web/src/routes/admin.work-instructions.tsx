import { createFileRoute } from "@tanstack/react-router";
import { WorkInstructionsPage } from "../features/admin/work-instructions-page";
export const Route = createFileRoute("/admin/work-instructions")({
  component: WorkInstructionsPage,
});
