import {
  type PictureListKind,
  PicturesQuery,
  type RemovePicturesRequest,
  ROUTES,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { callApi } from "../../lib/api";
import { AUDIT_QUERY_KEY } from "./queries";

// Administration · Bilder (ADR-0049 §6): the pictures of documents and those of knowledge sources (#660), which lie in the database.

/** The search of `/admin/pictures`: whose pictures, the list and its page. A value it does not know is left out. */
const PicturesSearch = z.object({
  list: PicturesQuery.shape.list.optional().catch(undefined),
  /** Without it the pictures of documents. */
  purpose: z.literal("knowledge").optional().catch(undefined),
  page: z.int().min(2).max(999_999).optional().catch(undefined),
});

export type PicturesSearch = z.infer<typeof PicturesSearch>;

export function parsePicturesSearch(search: Record<string, unknown>): PicturesSearch {
  return PicturesSearch.parse(search);
}

/** Where the texts lie that say what a picture belongs to. */
export const textsOf = (purpose: PicturesSearch["purpose"]) =>
  purpose === undefined ? "admin.pictures" : "admin.pictures.knowledge";

/** The list the page opens with: what an admin has to do something about. */
export const DEFAULT_PICTURE_LIST: PictureListKind = "unused";

const PICTURES_KEY = ["admin", "pictures"] as const;

export function picturesQuery(search: PicturesSearch) {
  const query = {
    list: search.list ?? DEFAULT_PICTURE_LIST,
    page: search.page ?? 1,
    ...(search.purpose === undefined ? {} : { purpose: search.purpose }),
  };
  return queryOptions({
    queryKey: [...PICTURES_KEY, query.list, query.page, search.purpose],
    queryFn: ({ signal }) => callApi(ROUTES.listPictures, { query, signal }),
    // The page before stays until the next one is there; another list never stands under this one's title.
    placeholderData: (previous, before) =>
      before?.queryKey[2] === query.list && before.queryKey[4] === search.purpose
        ? previous
        : undefined,
  });
}

/**
 * After a change the lists and the audit log load again. A change is done once the open list is there again, so
 * its rows and buttons are gone before a dialog gives the focus back.
 */
function useReload() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    return client.invalidateQueries({ queryKey: PICTURES_KEY });
  };
}

export function useRemovePictures() {
  const reload = useReload();
  return useMutation({
    mutationFn: (body: RemovePicturesRequest) => callApi(ROUTES.removePictures, { body }),
    onSettled: reload,
  });
}

export function useAllowPicture() {
  const reload = useReload();
  return useMutation({
    mutationFn: (input: { readonly hash: string; readonly purpose: PicturesSearch["purpose"] }) =>
      callApi(ROUTES.allowPicture, {
        params: { hash: input.hash },
        query: input.purpose === undefined ? {} : { purpose: input.purpose },
      }),
    onSettled: reload,
  });
}

/** `3,4 MB`, in English `3.4 MB`; below one megabyte in KB, never 0. */
export function pictureSize(locale: Locale, bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  const small = megabytes < 1;
  const value = small ? (bytes === 0 ? 0 : Math.max(1, Math.round(bytes / 1024))) : megabytes;
  const number = new Intl.NumberFormat(locale === "en" ? "en-GB" : "de-DE", {
    maximumFractionDigits: small || value >= 100 ? 0 : 1,
  });
  return `${number.format(value)} ${small ? "KB" : "MB"}`;
}
