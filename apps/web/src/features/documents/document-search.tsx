/**
 * What the server finds in the texts of documents (#566), for „Anleitungen“ and the command palette: asked for when
 * somebody pauses while typing, so everything found in the browser is there before it.
 */
import { DOCUMENT_SEARCH_LENGTH_MAX, type DocumentSearchPiece } from "@c4visual/api-contract";
import type { DocumentKey, ModelDocument } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSettled } from "../../lib/use-settled";
import type { Compiled } from "../views/compiled";
import { enumLabel, nameOf, usePlainT } from "../views/text";
import { documentPlaces } from "./instructions-data";
import { documentSearchQuery } from "./queries";

/** So long nobody types before the server is asked. */
export const DOCUMENT_SEARCH_DELAY_MS = 250;
/** One letter stands in every text. */
const SHORTEST = 2;

/** The answer to what is typed now, never the one to what was typed before. */
export function useDocumentSearch(
  ref: string,
  typed: string,
  {
    any,
    ...options
  }: {
    /** Whether the version has a document at all: nobody is asked without one. */
    readonly any: boolean;
    readonly documents?: DocumentKey[] | undefined;
    /** Shown already: neither listed nor counted again. */
    readonly without?: DocumentKey[] | undefined;
    readonly limit: number;
  },
) {
  const query = typed.trim().slice(0, DOCUMENT_SEARCH_LENGTH_MAX);
  const settled = useSettled(query, DOCUMENT_SEARCH_DELAY_MS);
  const asked = any && query.length >= SHORTEST;
  const current = asked && settled === query;
  const answer = useQuery({ ...documentSearchQuery(ref, query, options), enabled: current });
  return {
    pending: asked && (!current || answer.isPending || answer.isPlaceholderData),
    failed: current && answer.isError,
    found: current ? answer.data : undefined,
  };
}

/** A name or a passage with the words found marked. */
export function MarkedText({ pieces }: { readonly pieces: readonly DocumentSearchPiece[] }) {
  let at = 0;
  return pieces.map(({ text, found }) => {
    const key = at;
    at += text.length;
    return found ? (
      <mark key={key} className="rounded-sm bg-accent-tint font-semibold text-text">
        {text}
      </mark>
    ) : (
      <span key={key}>{text}</span>
    );
  });
}

/** What a document is and where it belongs: „Arbeitsanweisung · Ware annehmen · Schritt: Lieferschein scannen“. */
export function useDocumentPlace(): (compiled: Compiled, document: ModelDocument) => string {
  const { t } = useTranslation();
  const pt = usePlainT();
  return (compiled, document) => {
    const places = documentPlaces(compiled, document).map(({ name, steps }) =>
      steps.length === 0
        ? name
        : `${name} · ${t("documents.list.steps", { count: steps.length, names: steps.join(", ") })}`,
    );
    const none =
      document.department === undefined
        ? t("documents.page.allSystems")
        : nameOf(compiled.model, document.department);
    return [
      ...(document.documentKind === undefined
        ? []
        : [enumLabel(pt, "documentKind", document.documentKind)]),
      places.length === 0 ? none : places.join("; "),
    ].join(" · ");
  };
}
