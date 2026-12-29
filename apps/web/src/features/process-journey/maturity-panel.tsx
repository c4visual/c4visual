/**
 * The value stream's maturity on the process map (#396): the badge beside the value stream picker
 * („Reifegrad 6,4 / 10“) and the panel it opens below the map, with a bar per dimension, the
 * counts behind it, the elements that lost points (KeyUser and Expert; Management sees the score
 * and the dimensions only) and „Vergleichen mit …“: a snapshot's or scenario's score of the same
 * value stream beside this one, with the change per dimension. Shown in every audience mode.
 * Below the dimensions the AI review report of the value stream (#397, `value-stream-report.tsx`).
 */

import {
  type CompanyModel,
  type ElementKey,
  type MaturityDimension,
  type MaturityLoss,
  maturityWeightPercent,
  type ValueStreamKey,
  type ValueStreamMaturity,
  valueStreamMaturity,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GaugeIcon, XIcon } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { refDisplayName } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { compiledQuery } from "../views/compiled";
import { dslPath, enumLabel, nameOf, usePlainT } from "../views/text";
import {
  comparedDimension,
  formatChange,
  formatScore,
  lossDetail,
  type MaturityComparison,
  maturityCompareChoices,
  percentOf,
  stepName,
  targetLossParts,
} from "./maturity";
import { ValueStreamReviewSection } from "./value-stream-report";

/** The id of the panel the badge opens (`aria-controls`). */
export const MATURITY_PANEL_ID = "value-stream-maturity";

/** The badge: the score, or that the stream is not assessable yet; it opens the panel. */
export function MaturityBadge(props: {
  readonly maturity: ValueStreamMaturity;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { maturity } = props;
  return (
    <Button
      aria-expanded={props.open}
      aria-controls={props.open ? MATURITY_PANEL_ID : undefined}
      onClick={props.onToggle}
      data-maturity-badge={maturity.assessable ? maturity.score : "none"}
    >
      <GaugeIcon aria-hidden="true" className="size-4" />
      {maturity.assessable
        ? t("explore.processMap.maturity.badge", { score: formatScore(maturity.score, locale) })
        : t("explore.processMap.maturity.badgeNone")}
    </Button>
  );
}

/** The panel below the map. */
export function MaturityPanel(props: {
  readonly model: CompanyModel;
  readonly maturity: ValueStreamMaturity;
  readonly currentRef: string;
  /** KeyUser and Expert: the elements that lost points too. */
  readonly details: boolean;
  /** Expert: element keys beside their names. */
  readonly technical: boolean;
  /** The AI review report the address names (`?report=`, #399). */
  readonly report?: string | undefined;
  /** „Was hilft als Nächstes?“ (#727), above the dimensions and also where there is no score yet. */
  readonly nextSteps: ReactNode;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { model, maturity, currentRef } = props;
  const stream = nameOf(model, maturity.valueStream);
  const [chosenCompare, setCompare] = useState<string | undefined>(undefined);
  // The ref shown is never compared with itself: a switch to the compared ref ends it (#422).
  const compare = chosenCompare === currentRef ? undefined : chosenCompare;
  const comparison = useComparedMaturity(compare, maturity.valueStream);
  const before = comparison?.state === "ready" ? comparison.maturity : undefined;
  return (
    <section
      id={MATURITY_PANEL_ID}
      aria-label={t("explore.processMap.maturity.title", { stream })}
      className="flex flex-col gap-3 border-border border-t bg-surface-subtle px-[18px] py-3.5"
      data-maturity-panel=""
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="m-0 font-semibold text-base">
          {t("explore.processMap.maturity.title", { stream })}
        </h3>
        {maturity.assessable && (
          <span className="font-semibold text-[20px] tabular-nums" data-maturity-score="">
            {formatScore(maturity.score, locale)}
            <span className="font-normal text-[14px] text-text-3"> / 10</span>
          </span>
        )}
        <span className="flex-1" />
        <CompareSelect currentRef={currentRef} value={compare} onChange={setCompare} />
        <Button
          aria-label={t("explore.processMap.maturity.close")}
          title={t("explore.processMap.maturity.close")}
          onClick={props.onClose}
          className="px-2"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {compare !== undefined && (
        <ComparisonLine
          compare={compare}
          comparison={comparison}
          maturity={maturity}
          stream={stream}
        />
      )}
      {props.nextSteps}
      {!maturity.assessable ? (
        <p className="m-0 text-[14px] text-text-2">
          {t(`explore.processMap.maturity.notAssessable.${maturity.reason}`, { stream })}
        </p>
      ) : (
        <>
          <p className="m-0 max-w-[720px] text-[13px] text-text-3">
            {t("explore.processMap.maturity.intro")}
          </p>
          <ol className="m-0 flex list-none flex-col gap-3 p-0" lang={locale}>
            {maturity.dimensions.map((dimension) => (
              <DimensionRow
                key={dimension.dimension}
                model={model}
                dimension={dimension}
                weight={maturityWeightPercent(maturity.dimensions, dimension)}
                before={
                  before === undefined
                    ? undefined
                    : comparedDimension(comparison, dimension.dimension)
                }
                compared={before !== undefined}
                details={props.details}
                technical={props.technical}
                currentRef={currentRef}
                content={content}
              />
            ))}
            {before?.assessable === true &&
              before.dimensions
                .filter(
                  (entry) =>
                    !maturity.dimensions.some((shown) => shown.dimension === entry.dimension),
                )
                .map((entry) => (
                  <ComparedOnlyRow
                    key={entry.dimension}
                    dimension={entry}
                    weight={maturityWeightPercent(before.dimensions, entry)}
                  />
                ))}
          </ol>
        </>
      )}
      <ValueStreamReviewSection
        // A report, its start and its schedule belong to one value stream (#422).
        key={maturity.valueStream}
        model={model}
        valueStream={maturity.valueStream}
        currentRef={currentRef}
        details={props.details}
        technical={props.technical}
        report={props.report}
      />
    </section>
  );
}

/** The maturity of the same value stream at the compared ref, from the server's compile of it. */
function useComparedMaturity(
  ref: string | undefined,
  stream: ValueStreamKey,
): MaturityComparison | undefined {
  const compiled = useQuery({ ...compiledQuery(ref ?? ""), enabled: ref !== undefined });
  const data = ref === undefined ? undefined : compiled.data;
  return useMemo((): MaturityComparison | undefined => {
    if (ref === undefined) return undefined;
    if (compiled.isError) return { state: "failed" };
    if (data === undefined) return { state: "loading" };
    const maturity = valueStreamMaturity(data.model, stream, data);
    return maturity === undefined ? { state: "missing" } : { state: "ready", maturity };
  }, [ref, compiled.isError, data, stream]);
}

/** „Vergleichen mit …“: no comparison, main, the snapshots, the scenarios (and the demo's refs). */
function CompareSelect(props: {
  readonly currentRef: string;
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const refs = useRefs();
  const choices = maturityCompareChoices(props.currentRef, refs.data?.refs ?? []);
  const groups = [
    { label: undefined, refs: choices.main },
    { label: t("scenarios.switcher.groups.snapshot"), refs: choices.snapshots },
    { label: t("scenarios.switcher.groups.scenario"), refs: choices.scenarios },
    { label: t("scenarios.switcher.groups.demo"), refs: choices.demo },
  ].filter((group) => group.refs.length > 0);
  if (groups.length === 0) return null;
  const none = "";
  return (
    <select
      aria-label={t("explore.processMap.maturity.compare.label")}
      value={props.value ?? none}
      onChange={(event) => {
        const value = event.currentTarget.value;
        props.onChange(value === none ? undefined : value);
      }}
      className="h-8 min-w-0 max-w-[280px] cursor-pointer truncate rounded-lg border border-border-input bg-surface px-2 text-[13px] text-text"
      data-maturity-compare=""
    >
      <option value={none}>{t("explore.processMap.maturity.compare.label")}</option>
      {groups.map((group) =>
        group.label === undefined ? (
          group.refs.map((ref) => (
            <option key={ref} value={ref}>
              {refDisplayName(ref)}
            </option>
          ))
        ) : (
          <optgroup key={group.label} label={group.label}>
            {group.refs.map((ref) => (
              <option key={ref} value={ref}>
                {refDisplayName(ref)}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </select>
  );
}

/** Both scores side by side, or why the compared ref gives none. */
function ComparisonLine(props: {
  readonly compare: string;
  readonly comparison: MaturityComparison | undefined;
  readonly maturity: ValueStreamMaturity;
  readonly stream: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const ref = refDisplayName(props.compare);
  const state = props.comparison?.state ?? "loading";
  const text = (() => {
    if (props.comparison?.state !== "ready") {
      return t(`explore.processMap.maturity.compare.${state as "loading" | "failed" | "missing"}`, {
        ref,
      });
    }
    const before = props.comparison.maturity;
    if (!before.assessable) return t("explore.processMap.maturity.compare.notAssessable", { ref });
    const after = props.maturity.assessable ? formatScore(props.maturity.score, locale) : "–";
    const change = props.maturity.assessable
      ? ` (${formatChange(props.maturity.score - before.score, locale, 1)})`
      : "";
    return `${t("explore.processMap.maturity.compare.summary", {
      base: ref,
      before: formatScore(before.score, locale),
      after,
    })}${change}`;
  })();
  return (
    <p className="m-0 text-[14px] text-text-2" data-maturity-comparison={state}>
      {text}
    </p>
  );
}

/**
 * A dimension only the compared ref weighs (its Zielbild, spec 1.4): its share there and its
 * percent, so a changed total is never read without the dimension that moved it (#422).
 */
function ComparedOnlyRow(props: {
  readonly dimension: MaturityDimension;
  readonly weight: number;
}) {
  const { t } = useTranslation();
  const { dimension } = props;
  return (
    <li
      className="grid grid-cols-[minmax(140px,200px)_minmax(80px,1fr)_auto] items-center gap-x-3 text-[14px]"
      data-maturity-dimension={dimension.dimension}
      data-maturity-compared-only=""
    >
      <span className="font-semibold">
        {t(`explore.processMap.maturity.dimension.${dimension.dimension}`)}{" "}
        <span className="font-normal text-[12px] text-text-3">
          {t("explore.processMap.maturity.weight", { weight: props.weight })}
        </span>
      </span>
      <span className="text-[13px] text-text-3">
        {t("explore.processMap.maturity.comparedOnly")}
      </span>
      <span className="text-right text-[13px] text-text-3 tabular-nums" data-maturity-change="">
        {percentOf(dimension)} % → –
      </span>
    </li>
  );
}

/** One dimension: its name and weight, its bar, its counts and (with details) its losses. */
function DimensionRow(props: {
  readonly model: CompanyModel;
  readonly dimension: MaturityDimension;
  /** Its share of the weights present, in percent (`maturityWeightPercent`). */
  readonly weight: number;
  readonly before: MaturityDimension | undefined;
  readonly compared: boolean;
  readonly details: boolean;
  readonly technical: boolean;
  readonly currentRef: string;
  readonly content: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const headingId = useId();
  const areas = useAreas(props.currentRef);
  const { dimension, before } = props;
  const percent = percentOf(dimension);
  const name = t(`explore.processMap.maturity.dimension.${dimension.dimension}`);
  return (
    <li
      aria-labelledby={headingId}
      className="flex flex-col gap-1.5"
      data-maturity-dimension={dimension.dimension}
    >
      <div className="grid grid-cols-[minmax(140px,200px)_minmax(80px,1fr)_auto] items-center gap-x-3 gap-y-1">
        <h4 id={headingId} className="m-0 font-semibold text-[14px]">
          {name}{" "}
          <span className="font-normal text-[12px] text-text-3">
            {t("explore.processMap.maturity.weight", { weight: props.weight })}
          </span>
        </h4>
        <span aria-hidden="true" className="relative h-2 overflow-hidden rounded-full bg-track">
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-accent-fill"
            style={{ width: `${percent}%` }}
          />
        </span>
        <span className="text-right text-[14px] tabular-nums" data-maturity-percent={percent}>
          {percent} %
          {props.compared && (
            <span className="ml-2 text-[13px] text-text-3" data-maturity-change="">
              {before === undefined
                ? "–"
                : `${percentOf(before)} % → ${percent} % (${formatChange(percent - percentOf(before), locale, 0)})`}
            </span>
          )}
        </span>
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-0.5 p-0 text-[13px] text-text-2">
        {dimension.criteria.map((criterion) => (
          <li key={criterion.criterion} data-maturity-criterion={criterion.criterion}>
            {t(`explore.processMap.maturity.criterion.${criterion.criterion}`)}:{" "}
            <span className="tabular-nums">
              {criterion.total === 0
                ? t("explore.processMap.maturity.nothing")
                : t("explore.processMap.maturity.count", {
                    met: criterion.met,
                    total: criterion.total,
                  })}
            </span>
            {/* The number is that of the command line and of AI clients, whatever is switched off here. */}
            {criterion.criterion === "dataWithMeasure" && !areas.isOn("kpis") && (
              <> ({t("explore.processMap.maturity.kpisOff")})</>
            )}
          </li>
        ))}
      </ul>
      {dimension.empty && (
        <p className="m-0 text-[13px] text-text-3">{t("explore.processMap.maturity.empty")}</p>
      )}
      {props.details && dimension.lossCount > 0 && (
        <details className="text-[13px]" data-maturity-losses={dimension.lossCount}>
          <summary className="cursor-pointer text-text-2">
            {t("explore.processMap.maturity.lossesTitle")} ({dimension.lossCount})
          </summary>
          <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0 pl-4">
            {dimension.losses.map((loss, index) => (
              <LossItem
                // A key and reason can repeat (two steps of one process): the position tells them apart.
                // biome-ignore lint/suspicious/noArrayIndexKey: losses are a fixed, sorted list.
                key={`${loss.reason} ${loss.key} ${index}`}
                model={props.model}
                loss={loss}
                currentRef={props.currentRef}
                technical={props.technical}
                content={props.content}
              />
            ))}
            {dimension.lossCount > dimension.losses.length && (
              <li className="text-text-3">
                {t("explore.processMap.maturity.more", {
                  count: dimension.lossCount - dimension.losses.length,
                })}
              </li>
            )}
          </ul>
        </details>
      )}
    </li>
  );
}

/** One element that lost points: its name linked to its page, the reason and what it names. */
function LossItem(props: {
  readonly model: CompanyModel;
  readonly loss: MaturityLoss;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly content: string;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { model, loss, currentRef } = props;
  const name = (key: ElementKey) => nameOf(model, key);
  const step = stepName(model, loss);
  const target = targetLossParts(loss, name, (value) => enumLabel(pt, "systemCategory", value));
  const detail =
    target === undefined
      ? lossDetail(loss, name)
      : t(`explore.processMap.maturity.${target.kind}`, {
          system: target.system,
          targets: target.targets,
        });
  const reason =
    loss.reason === "finding"
      ? t("explore.processMap.maturity.reason.finding", { code: loss.code ?? "" })
      : t(`explore.processMap.maturity.reason.${loss.reason}`);
  return (
    <li data-maturity-loss={loss.reason}>
      <ElementName
        model={model}
        element={loss.key}
        currentRef={currentRef}
        content={props.content}
      />
      {props.technical && (
        <code className="ml-1.5 font-mono text-[12px] text-text-muted">{loss.key}</code>
      )}
      <span className="text-text-3">
        {" · "}
        {reason}
        {step === undefined ? "" : ` · ${t("explore.processMap.maturity.step", { step })}`}
      </span>
      {detail !== undefined && (
        <span className={cn("text-text-3")} lang={props.content}>
          {" · "}
          {detail}
        </span>
      )}
    </li>
  );
}

/** An element's name, linked to its page: a process to its journey, anything else its element page. */
function ElementName(props: {
  readonly model: CompanyModel;
  readonly element: ElementKey;
  readonly currentRef: string;
  readonly content: string;
}) {
  const name = nameOf(props.model, props.element);
  if (props.model.elements[props.element] === undefined) {
    return <span lang={props.content}>{name}</span>;
  }
  if (props.element.startsWith("process:")) {
    return (
      <Link
        to="/r/$ref/process/$id"
        params={{ ref: props.currentRef, id: dslPath(props.element) }}
        lang={props.content}
        className="font-semibold"
      >
        {name}
      </Link>
    );
  }
  return (
    <Link
      to="/r/$ref/e/$key"
      params={{ ref: props.currentRef, key: props.element }}
      lang={props.content}
      className="font-semibold"
    >
      {name}
    </Link>
  );
}
