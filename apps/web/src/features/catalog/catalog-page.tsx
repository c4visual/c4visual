/**
 * "Architektur" (`/r/$ref/e/`): the tabs "Überblick | Schnittstellen | Prozesse × Systeme",
 * then the catalog tree of the Expert design beside the "Überblick" panel. Each element
 * opens its element page (`/r/$ref/e/$key`), which keeps the Architektur entry active.
 */
import { elementsOfKind } from "@c4visual/model";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { CatalogExportMenu } from "../export/catalog-export-menu";
import { useCompiled } from "../views/compiled";
import { StateMessage } from "../views/view-frame";
import { ArchitectureTabs } from "./architecture-tabs";
import { CatalogOverviewPanel } from "./catalog-overview-panel";
import { CatalogTreePanel } from "./catalog-tree-panel";

export function CatalogPage({ currentRef }: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const compiled = useCompiled(currentRef);
  // A new object per click, so revealing the same entry again focuses it again.
  const [reveal, setReveal] = useState<{ readonly entry: string }>();
  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        title={t("shell.pages.catalog")}
        subtitle={t("explore.catalog.subtitle")}
        actions={
          <CatalogExportMenu
            currentRef={currentRef}
            disabled={compiled.isPending || compiled.error !== null}
            documents={
              compiled.data !== undefined &&
              elementsOfKind(compiled.data.model, "document").some(({ file }) => file !== undefined)
            }
          />
        }
      />
      <div className="flex flex-col gap-4">
        <ArchitectureTabs currentRef={currentRef} active="overview" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {compiled.data !== undefined && (
          <div className="flex flex-wrap items-start gap-4">
            <CatalogTreePanel
              model={compiled.data.model}
              currentRef={currentRef}
              {...(reveal === undefined ? {} : { reveal })}
            />
            <CatalogOverviewPanel
              model={compiled.data.model}
              diagnostics={compiled.data.diagnostics}
              currentRef={currentRef}
              onReveal={(entry) => setReveal({ entry })}
            />
          </div>
        )}
      </div>
    </>
  );
}
