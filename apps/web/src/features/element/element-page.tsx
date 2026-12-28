/**
 * One element by key (`/r/$ref/e/$key`): the element panel's content as a page, with links to the
 * views that show the element. In Expert mode the catalog tree of the Expert design stands beside
 * it and marks the element, so Experts move between elements without the catalog page. A KPI or a
 * report has its own page under "Kennzahlen", a physical table its page under
 * "Datenquellen": their element page sends there. A system's page adds „Was
 * hängt an diesem System?“ below the element card and its rail. The element's view and, on a
 * system's page in Expert mode, „In Datenquellen zeigen“ are the header's buttons.
 */
import type { DocumentTarget } from "@c4visual/model";
import { Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useAudience } from "../../preferences/audience-provider";
import { CatalogTreePanel } from "../catalog/catalog-tree-panel";
import { SystemDataSourcesButton } from "../catalog/system-tables";
import { AiDraftLink } from "../documents/ai-draft-links";
import { SystemStepDocuments } from "../documents/system-step-documents";
import { WriteDocumentButton } from "../documents/write-document-button";
import { KnowledgeSourcesPanel } from "../knowledge/knowledge-sources-panel";
import { OpenReportsLine } from "../reader-reports/open-reports";
import { ReportButton } from "../reader-reports/report-button";
import { ReportsPanel } from "../reader-reports/report-cards";
import type { ReportPlace } from "../reader-reports/reports-data";
import { useCompiled } from "../views/compiled";
import { enumLabel, findElement, usePlainT } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { ElementHeaderActions } from "./element-links";
import { ElementDetails } from "./element-panel";
import { SystemDependentsPanel } from "./system-dependents-panel";

export function ElementPage(props: { readonly currentRef: string; readonly elementKey: string }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const compiled = useCompiled(props.currentRef);
  const element =
    compiled.data === undefined ? undefined : findElement(compiled.data.model, props.elementKey);
  if (element?.kind === "measure" || element?.kind === "report") {
    return (
      <Navigate
        to="/r/$ref/kpis/$key"
        params={{ ref: props.currentRef, key: element.key }}
        replace
      />
    );
  }
  if (element?.kind === "table") {
    return (
      <Navigate
        to="/r/$ref/e/data-sources/$key"
        params={{ ref: props.currentRef, key: element.key }}
        replace
      />
    );
  }
  if (element?.kind === "document") {
    return (
      <Navigate
        to="/r/$ref/e/documents/$key"
        params={{ ref: props.currentRef, key: element.key }}
        search={{ scenario: undefined }}
        replace
      />
    );
  }
  // Whom to tell about a system, a module or an interface: here. Other elements get the button with a page that needs it.
  const reportable =
    element?.kind === "system" || element?.kind === "module" || element?.kind === "interface";
  const here = (place: ReportPlace) => place.element === element?.key;
  return (
    <>
      <PageHeader
        eyebrow={
          element === undefined
            ? t("nav.architecture")
            : `${t("nav.architecture")} · ${enumLabel(pt, "elementKind", element.kind)}`
        }
        documentTitle={element?.name ?? t("shell.pages.element")}
        title={
          <>
            {element?.name ?? t("shell.pages.element")}
            {audience === "expert" && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                <span className="sr-only">{" · "}</span>
                {props.elementKey}
              </span>
            )}
          </>
        }
        actions={
          element === undefined || compiled.data === undefined ? undefined : (
            <>
              {reportable && (
                <WriteDocumentButton
                  currentRef={props.currentRef}
                  compiled={compiled.data}
                  about={element.key as DocumentTarget["target"]}
                />
              )}
              {reportable && (
                <AiDraftLink
                  currentRef={props.currentRef}
                  compiled={compiled.data}
                  about={element.key as DocumentTarget["target"]}
                />
              )}
              <ElementHeaderActions
                element={element}
                currentRef={props.currentRef}
                dataSources={
                  element.kind === "system" && audience === "expert" ? (
                    <SystemDataSourcesButton
                      model={compiled.data.model}
                      system={element.key}
                      currentRef={props.currentRef}
                    />
                  ) : undefined
                }
              />
              {reportable && (
                <ReportButton
                  currentRef={props.currentRef}
                  commit={compiled.data.commit}
                  places={[{ element: element.key, label: element.name }]}
                />
              )}
            </>
          )
        }
      />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={props.currentRef}
      />
      {compiled.data !== undefined && (
        <BesideTree
          tree={
            audience === "expert" ? (
              <CatalogTreePanel
                model={compiled.data.model}
                currentRef={props.currentRef}
                currentKey={props.elementKey}
              />
            ) : undefined
          }
        >
          {element === undefined ? (
            <div className="rounded-xl border border-border bg-surface">
              <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
            </div>
          ) : (
            <>
              {reportable && <OpenReportsLine currentRef={props.currentRef} matches={here} />}
              {reportable && <ReportsPanel currentRef={props.currentRef} matches={here} />}
              <ElementDetails
                elementKey={element.key}
                stepSequences={compiled.data.stepSequences}
                model={compiled.data.model}
                diagnostics={compiled.data.diagnostics}
                currentRef={props.currentRef}
              />
              {(element.kind === "system" || element.kind === "module") && (
                <SystemStepDocuments
                  compiled={compiled.data}
                  system={element.key}
                  currentRef={props.currentRef}
                />
              )}
              {(element.kind === "system" || element.kind === "module") && (
                <KnowledgeSourcesPanel
                  key={element.key}
                  currentRef={props.currentRef}
                  model={compiled.data.model}
                  element={element.key}
                />
              )}
              {element.kind === "system" && (
                <SystemDependentsPanel
                  model={compiled.data.model}
                  stepSequences={compiled.data.stepSequences}
                  system={element.key}
                  currentRef={props.currentRef}
                />
              )}
            </>
          )}
        </BesideTree>
      )}
    </>
  );
}

/** The Expert design's columns: the tree (220–260px) and the page's content beside it. */
function BesideTree(props: { readonly tree: ReactNode | undefined; readonly children: ReactNode }) {
  if (props.tree === undefined) {
    return <div className="flex min-w-0 flex-col gap-4">{props.children}</div>;
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      {props.tree}
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">{props.children}</div>
    </div>
  );
}
