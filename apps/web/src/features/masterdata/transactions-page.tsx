/**
 * "Stammdaten", tab Bewegungsdaten (`/r/$ref/masterdata/transaction-data`): the transaction data of
 * the ref in the Schnittstellen table's look. One row per record: Bewegungsdaten (to its page) ·
 * Ursprung · Körnung („Eine Zeile je …“) · Kopf · Felder · Kennzahlen · Stichtag; Experts also see
 * the DSL path and the source. The rows come from the derived business model (`transactionRows`
 * over `semanticModel`), on the main thread from the compiled model (no layout, so no worker),
 * sorted by name in the page's language. The tab shows in KeyUser and Expert mode; opened by its
 * address in Management mode, the page still shows (a mode is a preset, never a permission).
 */
import { type CompanyModel, semanticModel } from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { SourceLink } from "../editor/source-link";
import { CELL, FIRST, HEAD, KpiLink, KpiLinks, LAST, MIDDLE } from "../kpis/kpi-table";
import { useCompiled } from "../views/compiled";
import { dslPath, enumLabel, type Translate, usePlainT } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { DataLink } from "./fields-panel";
import { MasterDataTabs } from "./master-data-tabs";
import { type TransactionRow, transactionRows } from "./transactions";

/** The derived rows of a compiled model, by name in the page's language. */
export function useTransactionRows(model: CompanyModel | undefined): TransactionRow[] | undefined {
  const { i18n } = useTranslation();
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  return useMemo(
    () =>
      model === undefined
        ? undefined
        : transactionRows(model, semanticModel(model), collator.compare),
    [model, collator],
  );
}

export function TransactionsPage(props: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { currentRef } = props;
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const rows = useTransactionRows(model);

  let body: ReactNode = null;
  if (rows !== undefined && model !== undefined) {
    body =
      rows.length === 0 ? (
        <PanelMessage>{t("explore.transactions.empty")}</PanelMessage>
      ) : (
        <TransactionTable
          rows={rows}
          model={model}
          currentRef={currentRef}
          technical={technical}
          label={t("explore.transactions.title")}
          t={pt}
        />
      );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.masterData")}
        title={t("explore.transactions.title")}
        subtitle={t("explore.transactions.subtitle")}
      />
      <div className="flex flex-col gap-4">
        <MasterDataTabs currentRef={currentRef} active="transactions" />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
        {rows !== undefined && model !== undefined && (
          <section
            aria-labelledby={headingId}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
              <h2 id={headingId} className="font-semibold text-base">
                {t("explore.transactions.title")}
              </h2>
              <span className="text-[13px] text-text-3" data-count={rows.length}>
                {countText(pt, rows)}
              </span>
            </div>
            {body}
          </section>
        )}
      </div>
    </>
  );
}

/** „12 Bewegungsdaten · 3 mit Feldern“. */
function countText(t: Translate, rows: readonly TransactionRow[]): string {
  const count = t("explore.transactions.count", { count: rows.length });
  const withFields = rows.filter((row) => row.fields > 0).length;
  return withFields === 0
    ? count
    : `${count} · ${t("explore.transactions.withFields", { count: withFields })}`;
}

function TransactionTable(props: {
  readonly rows: readonly TransactionRow[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly label: string;
  readonly t: Translate;
}) {
  const { rows, model, currentRef, technical, t } = props;
  const content = useContentLocale();
  const column = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`explore.transactions.column.${name}`)}
    </th>
  );
  const technicalColumn = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.column.${name}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        aria-label={props.label}
        className={cn(
          "w-full border-collapse text-[13px]",
          technical ? "min-w-[1200px]" : "min-w-[880px]",
        )}
      >
        <thead>
          <tr className="border-border border-b">
            {column("data", FIRST)}
            {column("origin", MIDDLE)}
            {column("grain", MIDDLE)}
            {column("header", MIDDLE)}
            {column("fields", MIDDLE)}
            {column("measures", MIDDLE)}
            {column("snapshot", technical ? MIDDLE : LAST)}
            {technical && technicalColumn("path", MIDDLE)}
            {technical && technicalColumn("source", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.data}
              className="border-border border-b last:border-b-0"
              data-transaction={row.data}
            >
              <td className={cn(CELL, FIRST)}>
                <Link
                  to="/r/$ref/masterdata/$id"
                  params={{ ref: currentRef, id: dslPath(row.data) }}
                  lang={content}
                  className="font-semibold text-text no-underline hover:underline"
                >
                  {row.name}
                </Link>
              </td>
              <td className={cn(CELL, MIDDLE)}>
                {row.origin !== undefined && (
                  <KpiLink model={model} currentRef={currentRef} element={row.origin} />
                )}
              </td>
              <td className={cn(CELL, MIDDLE)} lang={content}>
                {row.grain}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                {row.header !== undefined && (
                  <DataLink model={model} currentRef={currentRef} data={row.header} />
                )}
              </td>
              <td className={cn(CELL, MIDDLE, "tabular-nums")}>
                {row.fields === 0 ? "" : row.fields}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                <KpiLinks model={model} currentRef={currentRef} elements={row.measures} />
              </td>
              <td className={cn(CELL, technical ? MIDDLE : LAST)}>
                {row.snapshot === undefined ? "" : enumLabel(t, "snapshotKind", row.snapshot)}
              </td>
              {technical && (
                <td className={cn(CELL, MIDDLE, "whitespace-nowrap font-mono text-xs leading-5")}>
                  {dslPath(row.data)}
                </td>
              )}
              {technical && (
                <td
                  className={cn(
                    CELL,
                    LAST,
                    "whitespace-nowrap font-mono text-text-3 text-xs leading-5",
                  )}
                >
                  <SourceLink
                    source={row.declaredAt}
                    currentRef={currentRef}
                    className="leading-5"
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
