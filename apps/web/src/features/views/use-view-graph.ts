/**
 * A laid-out view graph for a request, derived in the view worker. Cached per commit, request and
 * UI language (TanStack Query, never stale: a graph is a pure function of them; the layout sizes
 * generated labels by their text in the language), and the previous graph stays on screen
 * while the next one is computed, also while a language switch lays the view out again. A page
 * that reads only the graph's data asks without the layout (`deriveOnly`). A view nobody
 * shows any more is given up: the query's signal stops its computation in the worker.
 */
import type { Audience as UserAudience } from "@c4visual/api-contract";
import type { Audience, ViewChanges, ViewRequest } from "@c4visual/views";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { currentLocale } from "../../i18n";
import type { Compiled } from "./compiled";
import { viewWorker } from "./worker/client";

/** The views' spelling of an audience mode (`keyuser` → `keyUser`). */
export function viewAudience(audience: UserAudience): Audience {
  return audience === "keyuser" ? "keyUser" : audience;
}

/**
 * A comparison for the change overlay (landscape, process journey, Stammdaten map;
 * `ViewChanges`: a diff, its base model and the base's step order), with the key that names it in
 * the cache:
 * the commits it compares (`from..head`), since its diff and base model follow from them.
 */
export interface KeyedChanges {
  readonly key: string;
  readonly changes: ViewChanges;
}

/**
 * `gcTime`: how long a graph nobody shows stays cached (default five minutes); the editor's live
 * preview, which derives one per compile of the working copy, keeps them briefly. `changes`: the
 * view with the change overlay ("Änderungen zeigen": landscape, process journey, Stammdaten map).
 * `deriveOnly`: the graph without its layout (no ELK run, no positions), for a page that reads
 * only the view-specific data and draws no diagram, such as the process editor's journey.
 * It is cached apart from the laid-out graph, and not per language: only the layout depends on it.
 * `width`, `height`: the canvas the diagram is drawn in (the capability map fills it), part of
 * the cache key.
 */
export function useViewGraph(
  compiled: Compiled | undefined,
  request: ViewRequest | undefined,
  options: {
    readonly gcTime?: number;
    readonly changes?: KeyedChanges;
    readonly deriveOnly?: boolean;
    readonly width?: number;
    readonly height?: number;
  } = {},
) {
  const { changes, width, height } = options;
  const deriveOnly = options.deriveOnly === true;
  const { i18n } = useTranslation();
  const locale = currentLocale(i18n);
  return useQuery({
    queryKey: [
      "view",
      compiled?.commit,
      request,
      changes?.key ?? null,
      deriveOnly ? "data" : locale,
      deriveOnly ? null : (width ?? null),
      deriveOnly ? null : (height ?? null),
    ],
    // The query's signal: TanStack Query fires it when nobody shows this view any more
    // (the page left, the request changed), and the worker then drops or stops its computation.
    queryFn: ({ signal }) => {
      if (compiled === undefined || request === undefined) throw new Error("no request");
      return viewWorker().derive(
        compiled,
        request,
        {
          ...(changes === undefined ? {} : { changes: changes.changes }),
          ...(deriveOnly ? { deriveOnly } : { locale }),
          ...(deriveOnly || width === undefined ? {} : { width }),
          ...(deriveOnly || height === undefined ? {} : { height }),
        },
        signal,
      );
    },
    enabled: compiled !== undefined && request !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: options.gcTime ?? 5 * 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
}
