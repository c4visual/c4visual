import { createFileRoute } from "@tanstack/react-router";
import { ReaderReportsPage } from "../features/admin/reader-reports-page";

export const Route = createFileRoute("/admin/reader-reports")({
  component: ReaderReportsPage,
});
