/**
 * The page of one record (Bewegungsdaten, `/r/$ref/masterdata/$id` of transaction data), laid out
 * like a Stammdaten object page: the header (the name, the other names and the first line of the
 * description; Experts the key), the tabs with Bewegungsdaten active, then the record in the
 * „Betrieb und Portfolio“ definition list (Ursprung, Körnung, Kopf, Positionen, Kennzahlen,
 * Stichtag, Hinweise) beside the rail („Befunde“, the findings on the record and its fields;
 * Experts „Quelle“ with „Im Editor öffnen“), then its „Felder“; the header's button „Im Datenmodell
 * zeigen“ opens its star. A record has no map of its own: the Stammdaten map shows master data.
 */
import type { CompanyModel, Diagnostic, TransactionData } from "@c4visual/model";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ELEMENT_CARD, ElementRail, ElementRow } from "../element/element-rail";
import { Fact, Lines } from "../kpis/kpi-page";
import { KpiLink, KpiLinks } from "../kpis/kpi-table";
import type { Compiled } from "../views/compiled";
import { enumLabel, usePlainT } from "../views/text";
import { Label } from "../views/ui/panel";
import { DataModelLink } from "./data-model-links";
import { DataLink, RecordFields } from "./fields-panel";
import { MasterDataTabs } from "./master-data-tabs";
import type { TransactionRow } from "./transactions";
import { useTransactionRows } from "./transactions-page";

export function RecordPage(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly record: TransactionData;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { compiled, record, currentRef } = props;
  const rows = useTransactionRows(compiled.model);
  const row = rows?.find((candidate) => candidate.data === record.key);
  const facts: string[] = [];
  if (record.aliases.length > 0) {
    facts.push(`${t("explore.kpis.page.aliases")} ${record.aliases.join(", ")}`);
  }
  if (record.description !== undefined) facts.push(record.description.split("\n")[0] ?? "");
  return (
    <>
      <PageHeader
        eyebrow={`${t("nav.masterData")} · ${t("explore.masterData.tabs.transactions")}`}
        documentTitle={record.name}
        title={
          <>
            <span lang={content}>{record.name}</span>
            {technical && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                <span className="sr-only">{" · "}</span>
                {record.key}
              </span>
            )}
          </>
        }
        subtitle={
          facts.length > 0 ? (
            <span lang={content} data-record-facts="">
              {facts.join(" · ")}
            </span>
          ) : undefined
        }
        // Its star in the data model diagram.
        actions={<DataModelLink currentRef={currentRef} record={record.key} button />}
      />
      <div className="flex flex-col gap-4">
        <MasterDataTabs currentRef={currentRef} active="transactions" />
        {row !== undefined && (
          <ElementRow>
            <RecordDetails
              row={row}
              record={record}
              model={compiled.model}
              currentRef={currentRef}
            />
            <RecordRail compiled={compiled} record={record} currentRef={currentRef} />
          </ElementRow>
        )}
        <RecordFields model={compiled.model} record={record.key} currentRef={currentRef} />
      </div>
    </>
  );
}

/** The record as a definition list; an unset Ursprung or Körnung reads „nicht angegeben“. */
function RecordDetails(props: {
  readonly row: TransactionRow;
  readonly record: TransactionData;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const t = usePlainT();
  const { locale } = useLocale();
  const { row, record, model, currentRef } = props;
  const kpis = useAreas(currentRef).isOn("kpis");
  const label = (name: string) => t(`explore.transactions.column.${name}`);
  const kind = enumLabel(t, "elementKind", "transactionData");
  return (
    <section
      lang={locale}
      aria-label={kind}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-5 text-[13px] [--element-label-width:152px]",
        ELEMENT_CARD,
      )}
    >
      <Label>{kind}</Label>
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        <Fact name="origin" label={label("origin")} unset={row.origin === undefined} t={t}>
          {row.origin !== undefined && (
            <KpiLink model={model} currentRef={currentRef} element={row.origin} />
          )}
        </Fact>
        <Fact name="grain" label={label("grain")} workspace unset={row.grain === undefined} t={t}>
          {row.grain}
        </Fact>
        {row.header !== undefined && (
          <Fact name="header" label={label("header")} t={t}>
            <DataLink model={model} currentRef={currentRef} data={row.header} />
          </Fact>
        )}
        {row.lines.length > 0 && (
          <Fact name="lines" label={t("explore.transactions.record.lines")} t={t}>
            {row.lines.map((line, index) => (
              <span key={line}>
                {index > 0 && ", "}
                <DataLink model={model} currentRef={currentRef} data={line} />
              </span>
            ))}
          </Fact>
        )}
        {kpis && (
          <Fact name="measures" label={label("measures")} t={t}>
            {row.measures.length === 0 ? (
              <span className="text-text-muted">{t("explore.transactions.record.noMeasures")}</span>
            ) : (
              <KpiLinks model={model} currentRef={currentRef} elements={row.measures} />
            )}
          </Fact>
        )}
        <Fact name="snapshot" label={label("snapshot")} t={t}>
          {row.snapshot === undefined ? (
            <span className="text-text-muted">{t("explore.transactions.record.events")}</span>
          ) : (
            enumLabel(t, "snapshotKind", row.snapshot)
          )}
        </Fact>
        {record.caveats.length > 0 && (
          <Fact name="caveats" label={t("explore.kpis.page.fact.caveats")} workspace t={t}>
            <Lines items={record.caveats} />
          </Fact>
        )}
      </dl>
    </section>
  );
}

/** The findings about a record: on the record and on its fields. */
export function recordFindings(compiled: Compiled, record: TransactionData): Diagnostic[] {
  return compiled.diagnostics.filter((diagnostic) => {
    if (diagnostic.target === undefined) return false;
    if (diagnostic.target === record.key) return true;
    const target = compiled.model.elements[diagnostic.target];
    return target?.kind === "field" && target.parent === record.key;
  });
}

/** The rail: „Befunde“ on the record and its fields, for Experts „Quelle“. */
function RecordRail(props: {
  readonly compiled: Compiled;
  readonly record: TransactionData;
  readonly currentRef: string;
}) {
  const { compiled, record } = props;
  const findings = useMemo(() => recordFindings(compiled, record), [compiled, record]);
  return (
    <ElementRail
      findings={findings}
      model={compiled.model}
      source={record.provenance}
      currentRef={props.currentRef}
    />
  );
}
