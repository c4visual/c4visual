import { InterviewParams } from "@c4visual/api-contract";
import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";
export const Route = createFileRoute("/interviews/$id")({
  beforeLoad: ({ params }) => {
    if (!InterviewParams.safeParse(params).success) throw notFound();
  },
  component: Outlet,
});
