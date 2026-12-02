import type { Severity } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useOtherRefSearch } from "../scenarios/ref-search";
import { Chip } from "../views/ui/panel";
import type { SeverityCounts } from "./render";

/**
 * Result chips as on the Expert design: the error count always (green "0 Fehler" when there are
 * none), warnings and info only when present. Used by the diagnostics list, the upload preview,
 * the Stammdaten check result and the Architektur overview. With `linkRef` each chip links to the
 * diagnostics list of that ref, filtered by its severity.
 */
export function SeverityCountChips({
  counts,
  linkRef,
}: {
  readonly counts: SeverityCounts;
  readonly linkRef?: string;
}) {
  const { t } = useTranslation();
  const toRef = useOtherRefSearch();
  const linked = (severity: Severity, chip: ReactNode) =>
    linkRef === undefined ? (
      chip
    ) : (
      <Link
        to="/r/$ref/diagnostics"
        params={{ ref: linkRef }}
        search={{ severity, ...toRef(linkRef) }}
        className="rounded no-underline"
      >
        {chip}
      </Link>
    );
  return (
    <span className="flex flex-wrap items-center gap-2">
      {linked(
        "error",
        <Chip tone={counts.error === 0 ? "ok" : "error"}>
          {t("review.diagnostics.count.error", { count: counts.error })}
        </Chip>,
      )}
      {counts.warning > 0 &&
        linked(
          "warning",
          <Chip tone="warning">
            {t("review.diagnostics.count.warning", { count: counts.warning })}
          </Chip>,
        )}
      {counts.info > 0 &&
        linked(
          "info",
          <Chip tone="info">{t("review.diagnostics.count.info", { count: counts.info })}</Chip>,
        )}
    </span>
  );
}
