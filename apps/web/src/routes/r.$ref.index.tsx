import { createFileRoute, redirect } from "@tanstack/react-router";

/** A ref without a view opens its landscape. */
export const Route = createFileRoute("/r/$ref/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/r/$ref/landscape", params: { ref: params.ref }, replace: true });
  },
});
