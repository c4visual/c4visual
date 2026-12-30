import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { enumLabel, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { ApprovalMark } from "./approval-mark";
import { StandingMark, useDocumentStates } from "./document-standing";
import type { GroupedDocument } from "./instructions-data";

/** Documents as links to their pages, each with the steps it is about. */
export function DocumentLinks(props: {
  readonly documents: readonly GroupedDocument[];
  readonly currentRef: string;
  /** Names the kind too, where instructions and test cases stand together. */
  readonly kinds?: boolean;
  /** Side by side where there is room, read down each column. */
  readonly columns?: boolean;
  /** Whether each says if it applies: where texts of others stand near. */
  readonly approval?: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { states } = useDocumentStates(
    props.currentRef,
    props.documents.some(({ document }) => document.file !== undefined),
  );
  return (
    <ul
      className={cn(
        "m-0 list-none p-0",
        props.columns === true ? "columns-[320px] gap-6" : "flex flex-col gap-2.5",
      )}
    >
      {props.documents.map(({ document, steps }) => {
        const facts = [
          ...(props.kinds === true && document.documentKind !== undefined
            ? [enumLabel(pt, "documentKind", document.documentKind)]
            : []),
          ...(steps.length === 0
            ? []
            : [t("documents.list.steps", { count: steps.length, names: steps.join(", ") })]),
        ];
        return (
          <li
            key={document.key}
            data-document={document.key}
            className={cn(
              "min-w-0 text-sm",
              props.columns === true && "break-inside-avoid not-first:mt-2.5",
            )}
          >
            <Link
              to="/r/$ref/e/documents/$key"
              params={{ ref: props.currentRef, key: document.key }}
              search={{ scenario: undefined }}
              className="break-words font-semibold"
              lang={content}
            >
              {document.name}
            </Link>
            {document.url !== undefined && (
              <Chip className="ml-2">{t("documents.page.external")}</Chip>
            )}
            {facts.length > 0 && (
              <span className="block break-words text-[13px] text-text-muted">
                {facts.join(" · ")}
              </span>
            )}
            {props.approval === true && (
              <ApprovalMark currentRef={props.currentRef} document={document} states={states} />
            )}
            <StandingMark document={document} states={states} />
          </li>
        );
      })}
    </ul>
  );
}
