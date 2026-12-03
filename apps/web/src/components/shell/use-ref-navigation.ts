import { useNavigate, useParams } from "@tanstack/react-router";
import { useCallback } from "react";

/**
 * Opens the current page at another ref, keeping the other params (`/r/$ref/process/$id`) and
 * the page's search params (`?view=busMatrix`, the editor's `?file=`). On a page without a ref
 * (`/account/…`) it opens that ref's landscape. A direct comparison (`compare`) names the ref it
 * was picked on, so the other ref opens without it.
 */
export function useRefNavigation(): (ref: string) => void {
  const navigate = useNavigate();
  const atRef = useParams({ strict: false, select: (params) => params.ref !== undefined });
  return useCallback(
    (ref: string) => {
      if (atRef) {
        void navigate({
          to: ".",
          params: (previous) => ({ ...previous, ref }),
          // A function, not an object: an object replaces the whole search (view, file, task,
          // filters), while the page's own params should stay.
          search: (previous) => ({ ...previous, compare: undefined }),
        });
      } else void navigate({ to: "/r/$ref/landscape", params: { ref } });
    },
    [navigate, atRef],
  );
}
