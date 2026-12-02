import { createFileRoute, redirect } from "@tanstack/react-router";
import { sessionQuery } from "../lib/api";
import { requireIdentity } from "../lib/auth";
import { DEFAULT_REF } from "../lib/refs";

export const Route = createFileRoute("/")({
  beforeLoad: async ({ context, location }) => {
    await requireIdentity(context.queryClient, location.href);
    const session = context.queryClient.getQueryData(sessionQuery.queryKey);
    if (session?.role === null) throw redirect({ to: "/interviews", replace: true });
    throw redirect({ to: "/r/$ref/landscape", params: { ref: DEFAULT_REF }, replace: true });
  },
});
