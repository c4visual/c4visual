/**
 * „Woher kommt die Zahl?“: a section of the KPI page with one row
 * per hop of the origin chain (`originChain`), in the definition list's look (no connector drawn
 * between the rows: that would be a new shape), each name a link as in the element details, then
 * the findings on the chain as today's finding rows. Management mode reads the system hop in
 * business words („Herkunft: aus dem führenden System ERP“); Experts also see the field's DSL
 * path and the step's id in Plex Mono.
 *
 * „Gespeichert in“ and „Im DWH“ between „Erfasst in“
 * and „Gezeigt in“. Experts read the physical lines: „RECHNUNGSPOS.NETTO · ERP-Datenbank · ERP ·
 * DECIMAL(15,2)“ with the column's DSL path, and per DWH column „FACT_SALES.NET_AMOUNT · DWH ·
 * Berichtsplattform (BI)“, „geladen aus RECHNUNGSPOS.NETTO über <Schnittstelle> · nächtlich“ and
 * the caveats; a column links its table's page, a system or container its element page. Every
 * other mode reads business words, no physical name: „im ERP“, „aus dem DWH der
 * Berichtsplattform (BI), geladen aus dem ERP“.
 */
import type {
  CompanyModel,
  DataKey,
  Diagnostic,
  ElementKey,
  LandscapeKey,
  SemanticMeasure,
  SemanticPhysical,
  Trigger,
  WritingStep,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useMemo } from "react";
import { useContentLocale } from "../../i18n/use-locale";
import { useAudience } from "../../preferences/audience-provider";
import { FindingList } from "../element/element-rail";
import { DataLink } from "../masterdata/fields-panel";
import { dslPath, enumLabel, nameOf, type Translate } from "../views/text";
import { Label } from "../views/ui/panel";
import { KpiLink, KpiLinks } from "./kpi-table";
import { type DwhPlace, type OriginHop, originChain, type PhysicalPlace } from "./origin";

const MONO = "ml-[5px] font-mono text-text-muted text-xs";

export function OriginChainSection(props: {
  readonly measure: SemanticMeasure;
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  /** The model's physical layer: the chain goes on to the column. */
  readonly physical?: SemanticPhysical;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { model, currentRef, t, measure, diagnostics, physical } = props;
  const chain = useMemo(
    () => originChain(model, measure, diagnostics, physical),
    [model, measure, diagnostics, physical],
  );
  const title = t("explore.kpis.page.origin.title");
  return (
    <section className="flex flex-col gap-2" aria-label={title} data-origin={chain.linked}>
      <Label>{title}</Label>
      {chain.linked === "none" && (
        <p className="m-0 text-text-3">{t("explore.kpis.page.origin.notLinked")}</p>
      )}
      <dl className="m-0 grid grid-cols-[var(--element-label-width)_minmax(0,1fr)] gap-x-2.5 gap-y-[7px]">
        {chain.hops.map((hop) => (
          <Hop key={hop.kind} hop={hop} model={model} currentRef={currentRef} t={t} />
        ))}
      </dl>
      {chain.findings.length > 0 && <FindingList diagnostics={chain.findings} model={model} />}
    </section>
  );
}

/** One row: the hop's label, its value; an empty one reads its own „kein …“ in `text-muted`. */
function Row(props: {
  readonly hop: OriginHop["kind"];
  readonly label: string;
  readonly empty?: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="contents" data-hop={props.hop}>
      <dt className="text-text-muted">{props.label}</dt>
      <dd
        className={
          props.empty === undefined
            ? "m-0 min-w-0 hyphens-auto [overflow-wrap:anywhere]"
            : "m-0 min-w-0 text-text-muted"
        }
      >
        {props.empty ?? props.children}
      </dd>
    </div>
  );
}

function Hop(props: {
  readonly hop: OriginHop;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { hop, model, currentRef, t } = props;
  const { audience } = useAudience();
  const management = audience === "management";
  const technical = audience === "expert";
  const label = (name: string) => t(`explore.kpis.page.origin.hop.${name}`);
  const links = { model, currentRef };
  switch (hop.kind) {
    case "field":
      return (
        <Row hop="field" label={label(hop.field === undefined ? "data" : "field")}>
          {hop.field !== undefined && (
            <>
              <KpiLink {...links} element={hop.field} />
              {" · "}
            </>
          )}
          {hop.data !== undefined && <DataLink {...links} data={hop.data} />}
          {hop.group !== undefined && (
            <>
              {" · "}
              <KpiLink {...links} element={hop.group} />
            </>
          )}
          {technical && (hop.field ?? hop.data) !== undefined && (
            <>
              {" "}
              <span className={MONO}>{dslPath((hop.field ?? hop.data) as ElementKey)}</span>
            </>
          )}
        </Row>
      );
    case "system": {
      const empty =
        hop.systems.length === 0
          ? t(
              hop.role === "origin"
                ? "explore.kpis.page.origin.noOrigin"
                : "explore.kpis.page.origin.noSystem",
            )
          : undefined;
      if (management) {
        return (
          <Row hop="system" label={label("source")} {...(empty === undefined ? {} : { empty })}>
            {t("explore.kpis.page.origin.fromLeading")}{" "}
            <KpiLinks {...links} elements={hop.systems} />
          </Row>
        );
      }
      return (
        <Row hop="system" label={label(hop.role)} {...(empty === undefined ? {} : { empty })}>
          <KpiLinks {...links} elements={hop.systems} />
        </Row>
      );
    }
    case "steps":
      return (
        <Row
          hop="steps"
          label={label("steps")}
          {...(hop.steps.length === 0 ? { empty: t("explore.kpis.page.origin.noSteps") } : {})}
        >
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {stepLines(hop.steps).map(({ step, writes }) => (
              <StepItem
                key={`${step.process} ${step.step}`}
                step={step}
                writes={writes}
                data={hop.data}
                {...links}
                management={management}
                technical={technical}
                t={t}
              />
            ))}
          </ul>
        </Row>
      );
    case "stored":
      return (
        <Row
          hop="stored"
          label={label("stored")}
          {...(hop.places.length === 0 ? { empty: t("explore.kpis.page.origin.noStored") } : {})}
        >
          {technical ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {hop.places.map((place) => (
                <li key={place.column ?? place.table} data-place={place.column ?? place.table}>
                  <PlaceLine place={place} {...links} datatype />
                </li>
              ))}
            </ul>
          ) : (
            <>
              {t("explore.kpis.page.origin.inSystem")}{" "}
              <KpiLinks {...links} elements={systemsOf(hop.places)} />
            </>
          )}
        </Row>
      );
    case "dwh": {
      if (technical || hop.places.length === 0) {
        return (
          <Row
            hop="dwh"
            label={label("dwh")}
            {...(hop.places.length === 0 ? { empty: t("explore.kpis.page.origin.noDwh") } : {})}
          >
            <div className="flex flex-col gap-2">
              {hop.places.map((place) => (
                <DwhLines key={place.column ?? place.table} place={place} {...links} t={t} />
              ))}
            </div>
          </Row>
        );
      }
      const into = systemsOf(hop.places);
      const from = systemsOf(hop.places.flatMap((place) => place.from)).filter(
        (system) => !into.includes(system),
      );
      return (
        <Row hop="dwh" label={label("dwh")}>
          {t(from.length > 0 ? "explore.kpis.page.origin.dwhOf" : "explore.kpis.page.origin.dwhIn")}{" "}
          <KpiLinks {...links} elements={into} />
          {from.length > 0 && (
            <>
              {", "}
              {t("explore.kpis.page.origin.loadedFromSystem")}{" "}
              <KpiLinks {...links} elements={from} />
            </>
          )}
        </Row>
      );
    }
    case "operands":
      return (
        <Row hop="operands" label={label("operands")}>
          <KpiLinks {...links} elements={hop.measures} />
        </Row>
      );
    case "reports":
      return (
        <Row
          hop="reports"
          label={label("reports")}
          {...(hop.reports.length === 0 ? { empty: t("explore.kpis.page.noReports") } : {})}
        >
          <KpiLinks {...links} elements={hop.reports} />
        </Row>
      );
  }
}

/** A writing step: its name · its process (to the journey) · the process's department. */
/**
 * One line per step, in the chain's order: `writtenBy` holds one entry per data a step writes
 * (a line and its header, an object and its group), so a step that writes two of them is one
 * line with both.
 */
function stepLines(
  steps: readonly WritingStep[],
): { readonly step: WritingStep; readonly writes: DataKey[] }[] {
  const lines = new Map<string, { readonly step: WritingStep; readonly writes: DataKey[] }>();
  for (const step of steps) {
    const id = `${step.process} ${step.step}`;
    const line = lines.get(id);
    if (line === undefined) lines.set(id, { step, writes: [step.data] });
    else if (!line.writes.includes(step.data)) line.writes.push(step.data);
  }
  return [...lines.values()];
}

function StepItem(props: {
  readonly step: WritingStep;
  /** What the step writes of the chain, in its order. */
  readonly writes: readonly DataKey[];
  /** The KPI's data: a step that writes only other data (its header) says so. */
  readonly data: DataKey | undefined;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly management: boolean;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { step, model, currentRef, t } = props;
  const content = useContentLocale();
  const process = model.elements[step.process];
  const declared = process?.kind === "process" ? process : undefined;
  const name = declared?.steps.find((candidate) => candidate.id === step.step)?.name ?? step.step;
  return (
    <li data-step={step.step}>
      <span lang={content}>{name}</span>
      {" · "}
      {declared === undefined ? (
        <span lang={content}>{nameOf(model, step.process)}</span>
      ) : (
        <Link
          to="/r/$ref/process/$id"
          params={{ ref: currentRef, id: dslPath(step.process) }}
          lang={content}
        >
          {declared.name}
        </Link>
      )}
      {declared !== undefined && (
        <>
          {" · "}
          <KpiLink model={model} currentRef={currentRef} element={declared.department} />
        </>
      )}
      {!props.management && (
        <WritesOther
          writes={props.data !== undefined && props.writes.includes(props.data) ? [] : props.writes}
          model={model}
          currentRef={currentRef}
          t={t}
        />
      )}
      {props.technical && (
        <>
          {" "}
          <span className={MONO}>{step.step}</span>
        </>
      )}
    </li>
  );
}

/**
 * „· schreibt Ausgangsrechnung“: the step writes the header of the KPI's data but not the data
 * itself (a line is created with its header), shown only then; nothing for no data the model has.
 */
function WritesOther(props: {
  readonly writes: readonly DataKey[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { model, currentRef, t } = props;
  const writes = props.writes.filter((data) => model.elements[data] !== undefined);
  if (writes.length === 0) return null;
  return (
    <span className="text-text-muted" data-writes={writes.join(" ")}>
      {" · "}
      {t("explore.kpis.page.origin.writes")}{" "}
      {writes.map((data, index) => (
        <Fragment key={data}>
          {index > 0 && ", "}
          <DataLink model={model} currentRef={currentRef} data={data} />
        </Fragment>
      ))}
    </span>
  );
}

/** The systems of some places, each once, in their order. */
function systemsOf(places: readonly PhysicalPlace[]): LandscapeKey[] {
  return [
    ...new Set(places.flatMap((place) => (place.system === undefined ? [] : [place.system]))),
  ];
}

/** „RECHNUNGSPOS.NETTO“: a link to the table's page, the column after its table (physical names). */
function PlaceName(props: {
  readonly place: PhysicalPlace;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const { place, model, currentRef } = props;
  return (
    <Link to="/r/$ref/e/data-sources/$key" params={{ ref: currentRef, key: place.table }}>
      {nameOf(model, place.table)}
      {place.column !== undefined && (
        <>
          .<wbr />
          {nameOf(model, place.column)}
        </>
      )}
    </Link>
  );
}

/**
 * One place in Expert mode: „RECHNUNGSPOS.NETTO · ERP-Datenbank · ERP“, with `datatype` the
 * column's „· DECIMAL(15,2)“, then the DSL path.
 */
function PlaceLine(props: {
  readonly place: PhysicalPlace;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly datatype?: boolean;
}) {
  const { place, model, currentRef } = props;
  const column = place.column === undefined ? undefined : model.elements[place.column];
  const datatype = props.datatype && column?.kind === "column" ? column.datatype : undefined;
  const links = { model, currentRef };
  return (
    <>
      <PlaceName place={place} {...links} />
      {[place.container, place.system].map(
        (key) =>
          key !== undefined && (
            <Fragment key={key}>
              {" · "}
              <KpiLink {...links} element={key} />
            </Fragment>
          ),
      )}
      {datatype !== undefined && <span className="text-text-muted"> · {datatype}</span>}
      <span className={MONO}>{dslPath(place.column ?? place.table)}</span>
    </>
  );
}

/** A schedule's own words („nächtlich“), else the trigger's label. */
function rhythm(t: Translate, trigger: Trigger): string {
  return trigger.kind === "schedule" ? trigger.schedule : enumLabel(t, "trigger", trigger.kind);
}

/**
 * A DWH place in Expert mode: its line, „geladen aus <Quellspalten> über <Schnittstelle> ·
 * nächtlich“ (muted; „ohne Schnittstelle“ when a load between systems carries data none brings),
 * then the caveats of its table and column.
 */
function DwhLines(props: {
  readonly place: DwhPlace;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { place, model, currentRef, t } = props;
  const content = useContentLocale();
  const links = { model, currentRef };
  const loaded = place.from.length > 0 || place.interfaces.length > 0 || place.withoutInterface;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" data-place={place.column ?? place.table}>
      <li>
        <PlaceLine place={place} {...links} />
      </li>
      {loaded && (
        <li className="text-text-muted" data-loaded="">
          {place.from.length > 0 && (
            <>
              {t("explore.kpis.page.origin.loadedFrom")}{" "}
              {place.from.map((from, index) => (
                <Fragment key={from.column ?? from.table}>
                  {index > 0 && ", "}
                  <PlaceName place={from} {...links} />
                </Fragment>
              ))}
            </>
          )}
          {place.interfaces.length > 0 && (
            <>
              {place.from.length > 0 && " "}
              {t("explore.kpis.page.origin.via")}{" "}
              {place.interfaces.map((entry, index) => (
                <Fragment key={entry.interface}>
                  {index > 0 && ", "}
                  <KpiLink {...links} element={entry.interface} />
                  {entry.trigger !== undefined && (
                    <span {...(entry.trigger.kind === "schedule" ? { lang: content } : {})}>
                      {" · "}
                      {rhythm(t, entry.trigger)}
                    </span>
                  )}
                </Fragment>
              ))}
            </>
          )}
          {place.withoutInterface && (
            <>
              {(place.from.length > 0 || place.interfaces.length > 0) && " · "}
              {t("explore.kpis.page.origin.withoutInterface")}
            </>
          )}
        </li>
      )}
      {place.caveats.map((caveat) => (
        <li key={caveat} lang={content}>
          {caveat}
        </li>
      ))}
    </ul>
  );
}
