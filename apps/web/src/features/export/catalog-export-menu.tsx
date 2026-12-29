import { IMPORT_SHEET_KINDS, ROUTES, roleAllows, routeUrl } from "@c4visual/api-contract";
import { ChevronDownIcon, DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { currentLocale } from "../../i18n";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { templateUrl } from "../import/templates";

/**
 * The catalog's content kinds: the Kennzahlenhandbuch (`measures`) holds the departments' KPIs,
 * not the catalog, and the KPI catalogue offers it (ADR-0032 update 2026-11-28). The physical
 * tables (`tables`) are the BI partner's handover, which the Datenquellen tab offers;
 * until that look is approved the menu keeps its items (the workbook holds the sheet).
 */
const CATALOG_SHEET_KINDS = IMPORT_SHEET_KINDS.filter(
  (kind) => kind !== "measures" && kind !== "tables",
);

/** Read-only catalog output, offered to every reader; the import dialog retains its own links. */
export function CatalogExportMenu(props: {
  readonly currentRef: string;
  readonly disabled?: boolean;
  /** The version has texts of documents: an Expert may take them out with their pictures (#557). */
  readonly documents?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = currentLocale(i18n);
  const { data: session } = useSession();
  const areas = useAreas(props.currentRef);
  const documents =
    props.documents === true && roleAllows(ROUTES.documentArchive.role, session?.role);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={props.disabled}>
          <DownloadIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          {t("export.catalog")}
          <ChevronDownIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <a href={templateUrl(props.currentRef, "xlsx", "systems", locale)}>{t("export.xlsx")}</a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {CATALOG_SHEET_KINDS.filter(
          (kind) => kind !== "capabilities" || areas.isOn("capabilities"),
        ).map((kind) => (
          <DropdownMenuItem asChild key={kind}>
            <a href={templateUrl(props.currentRef, "csv", kind, locale)}>
              {t("export.csv")} · {t(`import.sheet.${kind}`)}
            </a>
          </DropdownMenuItem>
        ))}
        {documents && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a
                href={routeUrl(ROUTES.documentArchive, {
                  params: { ref: props.currentRef },
                  query: { locale },
                })}
              >
                {t("export.documents")}
              </a>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
