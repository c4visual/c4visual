import { createFileRoute } from "@tanstack/react-router";

/** One table of a dictionary: drawn by the route of the source, which reads `table`. Its key is made of its names, so the address survives a new upload. */
export const Route = createFileRoute("/r/$ref/e/knowledge/$source/tables/$table")({
  component: () => null,
});
