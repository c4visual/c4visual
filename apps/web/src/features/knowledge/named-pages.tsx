/** What a report of a state says of some of its pages, with the way to each of them. */
import type { KnowledgeReport } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { useLocale } from "../../i18n/use-locale";
import { LINK_LOOK } from "../documents/document-look";
import { originalText } from "./original";

export function NamedPages(props: {
  readonly currentRef: string;
  readonly source: string;
  readonly text:
    | "knowledge.state.samePlace"
    | "knowledge.state.samePlaceOfWiki"
    | "knowledge.updates.picturesGone";
  /** What the text counts. */
  readonly count: number;
  /** By their title where it may be told, else by where they come from. */
  readonly pages: KnowledgeReport["picturesGoneFrom"];
  /** Pages the report counts and does not name. */
  readonly more?: number;
  /** They stand in the state nobody has decided on. */
  readonly prepared?: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { count, pages, more = 0, prepared = false } = props;
  const number = new Intl.NumberFormat(locale);
  return (
    <DialogNote className="mt-2">
      <p className="m-0">{t(props.text, { count, number: number.format(count) })}</p>
      <ul className="m-0 mt-1 max-h-40 list-disc overflow-y-auto pl-5">
        {pages.map(({ key, original, title }) => (
          <li key={key} className="break-words">
            <Link
              to="/r/$ref/e/knowledge/$source/$page"
              params={{ ref: props.currentRef, source: props.source, page: key }}
              search={prepared ? { prepared: true } : {}}
              className={LINK_LOOK}
            >
              {title ?? originalText(t, original)}
            </Link>
          </li>
        ))}
        {more > 0 && (
          <li>{t("knowledge.place.more", { count: more, number: number.format(more) })}</li>
        )}
      </ul>
    </DialogNote>
  );
}
