/**
 * The page of one KPI or one report (`/r/$ref/kpis/$key`):
 * the element page's layout (the header, then one panel) with the other names under the title
 * („auch: Umsatz, Net sales“) and the „Betrieb und Portfolio“ definition list (152px label
 * column, values that wrap). A KPI reads Definition, Einheit, Richtung, Ziel, Verantwortlich and
 * Berichte, then Hinweise and Beispielfragen when it has them; a report reads Verantwortlich,
 * Werkzeug (with „lokal“), Kennzahlen, Empfänger and Rhythmus. Zeitbezug, Aufgliederung and
 * Filter show when the KPI has them, after Verantwortlich; „Formel“ when it has
 * one, each operand a link to its page. Under the list a KPI's „Woher kommt die Zahl?“
 * (`origin-chain.tsx`). Beside the card the rail holds the findings
 * („Befunde“) and, for Experts, the source and „Im Editor öffnen“ („Quelle“). The header's buttons
 * open „Im Datenmodell zeigen“ and, on a ref with physical tables, „Herkunft als Diagramm“
 * (the lineage diagram).
 */
import {
  type CompanyModel,
  type DataKey,
  type DataPath,
  type Diagnostic,
  type ElementKey,
  elementsOfKind,
  fieldPathText,
  formulaText,
  type Measure,
  type MeasureFilter,
  measureFilterText,
  parseElementKey,
  type Report,
  semanticModel,
} from "@c4visual/model";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ELEMENT_CARD, ElementRail, ElementRow } from "../element/element-rail";
import { DataModelLink } from "../masterdata/data-model-links";
import { useCompiled } from "../views/compiled";
import { enumLabel, findElement, nameOf, type Translate, usePlainT } from "../views/text";
import { Chip, Label, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { KpiLink, KpiLinks } from "./kpi-table";
import { hasLineage, LineageLink } from "./lineage-link";
import { OriginChainSection } from "./origin-chain";
import { rhythmText } from "./reports-page";

/**
 * The record whose star „Im Datenmodell zeigen“ opens: the KPI's own record (`from`), else, for a
 * formula, the first record its number comes from (by key); none for a KPI without data.
 */
export function measureRecord(model: CompanyModel, measure: ElementKey): DataKey | undefined {
  const semantic = semanticModel(model).measures.find((entry) => entry.measure === measure);
  return semantic?.fact ?? semantic?.facts[0];
}

/** The kind of the page's key before the model has loaded: a report key reads „Bericht“. */
function kindOfKey(key: string): "measure" | "report" {
  return parseElementKey(key)?.namespace === "report" ? "report" : "measure";
}

export function KpiPage(props: { readonly currentRef: string; readonly elementKey: string }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { audience } = useAudience();
  const compiled = useCompiled(props.currentRef);
  const found =
    compiled.data === undefined ? undefined : findElement(compiled.data.model, props.elementKey);
  const element = found?.kind === "measure" || found?.kind === "report" ? found : undefined;
  const kind = element?.kind ?? kindOfKey(props.elementKey);
  const fallback = enumLabel(pt, "elementKind", kind);
  // „Im Datenmodell zeigen“: the star of the KPI's record, in every mode.
  const record = useMemo(
    () =>
      element?.kind === "measure" && compiled.data !== undefined
        ? measureRecord(compiled.data.model, element.key)
        : undefined,
    [element, compiled.data],
  );
  // „Herkunft als Diagramm“ beside it, for a KPI and a report, in every mode.
  const lineage = useMemo(
    () => element !== undefined && compiled.data !== undefined && hasLineage(compiled.data.model),
    [element, compiled.data],
  );
  return (
    <>
      <PageHeader
        eyebrow={`${t("nav.kpis")} · ${fallback}`}
        documentTitle={element?.name ?? fallback}
        title={
          <>
            <span lang={element === undefined ? undefined : content}>
              {element?.name ?? fallback}
            </span>
            {audience === "expert" && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                <span className="sr-only">{" · "}</span>
                {props.elementKey}
              </span>
            )}
          </>
        }
        subtitle={
          element !== undefined && element.aliases.length > 0 ? (
            <span data-aliases="">
              {t("explore.kpis.page.aliases")}{" "}
              <span lang={content}>{element.aliases.join(", ")}</span>
            </span>
          ) : undefined
        }
        actions={
          record === undefined && !lineage ? undefined : (
            <>
              {record !== undefined && (
                <DataModelLink currentRef={props.currentRef} record={record} button />
              )}
              {lineage && element !== undefined && (
                <LineageLink currentRef={props.currentRef} focus={element.key} />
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
      {compiled.data !== undefined &&
        (element === undefined ? (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.state.notFound")}</PanelMessage>
          </div>
        ) : (
          <KpiDetails
            element={element}
            model={compiled.data.model}
            diagnostics={compiled.data.diagnostics}
            currentRef={props.currentRef}
          />
        ))}
    </>
  );
}

/** The card (the kind as the section label, the definition list, the origin) and the rail. */
function KpiDetails(props: {
  readonly element: Measure | Report;
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly currentRef: string;
}) {
  const t = usePlainT();
  const { locale } = useLocale();
  const { element, model, currentRef } = props;
  const findings = useMemo(
    () => props.diagnostics.filter((diagnostic) => diagnostic.target === element.key),
    [props.diagnostics, element],
  );
  const links = { model, currentRef };
  // The derived business model holds the KPI's origin („Woher kommt die Zahl?“).
  // Its physical layer takes the chain on to the column.
  const { semantic, physical } = useMemo(() => {
    if (element.kind !== "measure") return { semantic: undefined, physical: undefined };
    const derived = semanticModel(model);
    return {
      semantic: derived.measures.find((measure) => measure.measure === element.key),
      physical: derived.physical,
    };
  }, [model, element]);
  return (
    <ElementRow>
      <div
        lang={locale}
        className={cn(
          "flex min-w-0 flex-col gap-3.5 rounded-xl border border-border bg-surface p-5 text-[13px] [--element-label-width:152px]",
          ELEMENT_CARD,
        )}
      >
        <section
          className="flex flex-col gap-2"
          aria-label={enumLabel(t, "elementKind", element.kind)}
        >
          <Label>{enumLabel(t, "elementKind", element.kind)}</Label>
          <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
            {element.kind === "measure" ? (
              <MeasureFacts measure={element} {...links} t={t} />
            ) : (
              <ReportFacts report={element} {...links} t={t} />
            )}
          </dl>
        </section>
        {semantic !== undefined && (
          <OriginChainSection
            measure={semantic}
            model={model}
            diagnostics={props.diagnostics}
            {...(physical === undefined ? {} : { physical })}
            currentRef={currentRef}
            t={t}
          />
        )}
      </div>
      <ElementRail
        findings={findings}
        model={model}
        source={element.provenance}
        currentRef={currentRef}
      />
    </ElementRow>
  );
}

/** One row of the definition list; an unset value reads „nicht angegeben“ in `text-muted`. */
export function Fact(props: {
  readonly name: string;
  readonly label: string;
  /** The value is the workspace's text (a name, a definition), in its language. */
  readonly workspace?: boolean;
  readonly children: ReactNode;
  readonly unset?: boolean;
  readonly t: Translate;
}) {
  const content = useContentLocale();
  return (
    <div className="contents" data-fact={props.name}>
      <dt className="text-text-muted">{props.label}</dt>
      <dd
        lang={props.workspace === true && props.unset !== true ? content : undefined}
        className={
          props.unset === true
            ? "m-0 min-w-0 text-text-muted"
            : "m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]"
        }
      >
        {props.unset === true ? props.t("explore.kpis.page.unset") : props.children}
      </dd>
    </div>
  );
}

/** A list value (Hinweise, Beispielfragen): one item per line. */
export function Lines(props: { readonly items: readonly string[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {props.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** A formula as the DSL writes it, each measure id replaced by a link to that KPI's page. */
function FormulaText(props: {
  readonly formula: NonNullable<Measure["formula"]>;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const parts = formulaText(props.formula).split(/([A-Za-z_][A-Za-z0-9_]*)/);
  return (
    <span>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <KpiLink
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts are fixed text and operands
            key={index}
            model={props.model}
            currentRef={props.currentRef}
            element={`measure:${part}` as ElementKey}
          />
        ) : (
          part
        ),
      )}
    </span>
  );
}

/**
 * A field path (Einheit, Zeitbezug, Aufgliederung): its fields' names joined by „→“
 * („Rechnungsempfänger → Branche“), as the proposal review reads it; Experts read the DSL text in
 * Plex Mono.
 */
function PathText(props: {
  readonly path: DataPath;
  readonly model: CompanyModel;
  readonly technical: boolean;
}) {
  if (props.technical)
    return <span className="font-mono text-xs">{fieldPathText(props.path)}</span>;
  return <>{props.path.map((field) => nameOf(props.model, field)).join(" → ")}</>;
}

/** A `where` filter: the path, the operator's words and the values („Branche ist keiner von SO“). */
function FilterText(props: {
  readonly filter: MeasureFilter;
  readonly model: CompanyModel;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { filter } = props;
  if (props.technical) {
    return <span className="font-mono text-xs">{measureFilterText(filter)}</span>;
  }
  return (
    <>
      <PathText path={filter.path} model={props.model} technical={false} />{" "}
      {enumLabel(props.t, "filterOperator", filter.operator)} {filter.values.join(", ")}
    </>
  );
}

function MeasureFacts(props: {
  readonly measure: Measure;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { measure, model, currentRef, t } = props;
  const { audience } = useAudience();
  const technical = audience === "expert";
  const label = (name: string) => t(`explore.kpis.page.fact.${name}`);
  // The reports whose `measures` name it, in the report inventory's order (by name in the page's
  // language, then key).
  const { locale } = useLocale();
  const compare = new Intl.Collator(locale).compare;
  const reports: ElementKey[] = [...elementsOfKind(model, "report")]
    .filter((report) => report.measures.includes(measure.key))
    .sort((a, b) => compare(a.name, b.name) || (a.key < b.key ? -1 : 1))
    .map((report) => report.key);
  return (
    <>
      <Fact
        name="definition"
        label={label("definition")}
        workspace
        unset={measure.description === undefined}
        t={t}
      >
        <span className="whitespace-pre-line">{measure.description}</span>
      </Fact>
      <Fact
        name="unit"
        label={label("unit")}
        workspace
        unset={measure.unit === undefined && measure.unitPath === undefined}
        t={t}
      >
        {measure.unitPath === undefined ? (
          measure.unit
        ) : (
          <PathText path={measure.unitPath} model={model} technical={technical} />
        )}
      </Fact>
      <Fact
        name="direction"
        label={label("direction")}
        unset={measure.direction === undefined}
        t={t}
      >
        {measure.direction === undefined ? "" : enumLabel(t, "measureDirection", measure.direction)}
      </Fact>
      <Fact
        name="target"
        label={label("target")}
        workspace
        unset={measure.targetValue === undefined}
        t={t}
      >
        {measure.targetValue}
      </Fact>
      <Fact name="owner" label={label("owner")} t={t}>
        <KpiLink model={model} currentRef={currentRef} element={measure.department} />
      </Fact>
      {measure.time !== undefined && (
        <Fact name="time" label={label("time")} workspace t={t}>
          <PathText path={measure.time} model={model} technical={technical} />
        </Fact>
      )}
      {measure.by.length > 0 && (
        <Fact name="breakdowns" label={label("breakdowns")} workspace t={t}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {measure.by.map((path) => (
              <li key={path.join(" ")}>
                <PathText path={path} model={model} technical={technical} />
              </li>
            ))}
          </ul>
        </Fact>
      )}
      {measure.where.length > 0 && (
        <Fact name="filters" label={label("filters")} workspace t={t}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {measure.where.map((filter) => (
              <li key={measureFilterText(filter)}>
                <FilterText filter={filter} model={model} technical={technical} t={t} />
              </li>
            ))}
          </ul>
        </Fact>
      )}
      {measure.formula !== undefined && (
        <Fact name="formula" label={label("formula")} t={t}>
          <FormulaText formula={measure.formula} model={model} currentRef={currentRef} />
        </Fact>
      )}
      <Fact name="reports" label={label("reports")} t={t}>
        {reports.length === 0 ? (
          <span className="text-text-muted">{t("explore.kpis.page.noReports")}</span>
        ) : (
          <KpiLinks model={model} currentRef={currentRef} elements={reports} />
        )}
      </Fact>
      {measure.caveats.length > 0 && (
        <Fact name="caveats" label={label("caveats")} workspace t={t}>
          <Lines items={measure.caveats} />
        </Fact>
      )}
      {measure.questions.length > 0 && (
        <Fact name="questions" label={label("questions")} workspace t={t}>
          <Lines items={measure.questions} />
        </Fact>
      )}
    </>
  );
}

function ReportFacts(props: {
  readonly report: Report;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { report, model, currentRef, t } = props;
  const label = (name: string) => t(`explore.kpis.page.fact.${name}`);
  const tool = report.system === undefined ? undefined : model.elements[report.system];
  return (
    <>
      {report.description !== undefined && (
        <Fact name="description" label={label("description")} workspace t={t}>
          <span className="whitespace-pre-line">{report.description}</span>
        </Fact>
      )}
      <Fact name="owner" label={label("owner")} t={t}>
        <KpiLink model={model} currentRef={currentRef} element={report.department} />
      </Fact>
      <Fact name="tool" label={label("tool")} unset={report.system === undefined} t={t}>
        {report.system !== undefined && (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <KpiLink model={model} currentRef={currentRef} element={report.system} />
            {tool?.provenance.local === true && (
              <Chip tone="warning" className="whitespace-nowrap py-0.5">
                {t("explore.kpis.reports.local")}
              </Chip>
            )}
          </span>
        )}
      </Fact>
      <Fact name="measures" label={label("measures")} unset={report.measures.length === 0} t={t}>
        <KpiLinks model={model} currentRef={currentRef} elements={report.measures} />
      </Fact>
      <Fact
        name="recipients"
        label={label("recipients")}
        unset={report.recipients.length === 0}
        t={t}
      >
        <KpiLinks model={model} currentRef={currentRef} elements={report.recipients} />
      </Fact>
      <Fact
        name="rhythm"
        label={label("rhythm")}
        workspace={report.trigger?.kind === "schedule"}
        unset={report.trigger === undefined}
        t={t}
      >
        {rhythmText(t, report.trigger)}
      </Fact>
    </>
  );
}
