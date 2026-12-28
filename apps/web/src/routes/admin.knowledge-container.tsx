import { createFileRoute } from "@tanstack/react-router";
import { KnowledgeContainerPage } from "../features/admin/knowledge-page";
export const Route = createFileRoute("/admin/knowledge-container")({
  component: KnowledgeContainerPage,
});
