import type { OrgKey } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

/** „Betroffene Dokumente“ of the version shown (#574): what is compared stays (`compare` of `/r/$ref`). */
export function AffectedDocumentsLink(props: {
  readonly currentRef: string;
  readonly department?: OrgKey;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/r/$ref/instructions/changes"
      params={{ ref: props.currentRef }}
      search={{ department: props.department }}
      className={props.className}
    >
      {t("documents.affected.title")}
    </Link>
  );
}
