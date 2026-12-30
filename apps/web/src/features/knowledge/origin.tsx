/**
 * Whose word a text from outside is (#825, ADR-0053 §7): „Vom Hersteller · Version 7.2“. In every list of hits and on every page the same words, never by colour
 * alone. Only an approved document of the company has a mark that says that it applies (`documents/approval-mark.tsx`).
 */
import type { KnowledgePageHit, KnowledgeSourceFacts } from "@c4visual/api-contract";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Chip } from "../views/ui/panel";

type Facts = Pick<KnowledgeSourceFacts, "kind" | "publisher" | "version">;

/** A list of tables says no more, whoever has brought it in: the day of its upload stands beside it. */
export const OF_DICTIONARY = { kind: "dictionary" } as const;

export type Origin = Facts | typeof OF_DICTIONARY;

export const originOfHit = ({ original, publisher, version }: KnowledgePageHit): Origin => ({
  ...{ kind: original.kind === "file" ? "files" : "wiki", publisher, version },
});

export function originText(t: TFunction, of: Origin): string {
  if (of.kind === "dictionary") return t("knowledge.origin.dictionary");
  const { kind, publisher, version } = of as Facts & { readonly kind: "files" | "wiki" };
  const origin = t(
    publisher === "other" ? `knowledge.origin.other.${kind}` : `knowledge.origin.${publisher}`,
  );
  // Nobody knows it: only the origin stands there.
  return version === null ? origin : t("knowledge.origin.withVersion", { origin, version });
}

export function OriginMark(props: {
  readonly of: Origin;
  /** Cuts off a long version, where it stands in full elsewhere. */
  readonly isOneLine?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <span data-origin="" className="inline-flex min-w-0 max-w-full">
      <Chip className={props.isOneLine === true ? "truncate" : "[overflow-wrap:anywhere]"}>
        {originText(t, props.of)}
      </Chip>
    </span>
  );
}

/** The sentence at the top of a page: whose text it is, and that the company's own instruction applies where there is one. */
export function originSentence(
  t: TFunction,
  {
    kind,
    publisher,
    rightsHolder,
  }: Pick<KnowledgeSourceFacts, "kind" | "publisher" | "rightsHolder">,
): string {
  const what = kind === "wiki" ? "wiki" : "files";
  if (publisher === "own")
    return `${t(`knowledge.origin.about.${what}.own`)} ${t("knowledge.origin.approvedFirst")}`;
  const about =
    rightsHolder === null
      ? t(`knowledge.origin.about.${what}.${publisher}Unnamed`)
      : t(`knowledge.origin.about.${what}.${publisher}`, { holder: rightsHolder });
  return `${about} ${t("knowledge.origin.ownFirst")}`;
}
