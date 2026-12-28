import { createFileRoute } from "@tanstack/react-router";

/** One page of a knowledge source: drawn by the route of the source, which reads `page`. */
export const Route = createFileRoute("/r/$ref/e/knowledge/$source/$page")({
  component: () => null,
});
