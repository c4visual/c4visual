/**
 * The maturity score per AI review as a small line chart over time (#398): one series, so no
 * legend; the chart's title says what is plotted. A 2px line in the accent, 8px markers with a
 * surface ring, hairline gridlines at 0, 5 and 10, the newest score labelled at the line's end,
 * the first and last date on the time axis. Hover snaps a crosshair to the nearest review and
 * shows its date, commit and score; the arrow keys do the same once the chart has focus, and the
 * list of reviews below is the table view. Colours are design tokens only.
 */
import type { ValueStreamReportSummary } from "@c4visual/api-contract";
import { type KeyboardEvent, type PointerEvent, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { formatDate, formatDateTime } from "../account/api-tokens";
import { formatScore } from "./maturity";

const WIDTH = 480;
const HEIGHT = 128;
const LEFT = 28;
const RIGHT = 40;
const TOP = 10;
const BOTTOM = 24;
const TICKS = [0, 5, 10] as const;

/** One review with a score, in time order. */
export interface TrendPoint {
  readonly id: string;
  readonly at: number;
  readonly createdAt: string;
  readonly commit: string;
  readonly score: number;
}

/** The reviews with a score, oldest first: the chart's points. */
export function trendPoints(reports: readonly ValueStreamReportSummary[]): TrendPoint[] {
  return reports
    .flatMap((report) =>
      report.score === null
        ? []
        : [
            {
              id: report.id,
              at: Date.parse(report.createdAt),
              createdAt: report.createdAt,
              commit: report.commit,
              score: report.score,
            },
          ],
    )
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** Where each point stands in the chart: time proportional; one instant spreads evenly. */
export function trendLayout(points: readonly TrendPoint[]): { x: number; y: number }[] {
  const first = points[0]?.at ?? 0;
  const span = (points.at(-1)?.at ?? 0) - first;
  const plotWidth = WIDTH - LEFT - RIGHT;
  const plotHeight = HEIGHT - TOP - BOTTOM;
  return points.map((point, index) => ({
    x:
      LEFT +
      (span > 0
        ? ((point.at - first) / span) * plotWidth
        : points.length === 1
          ? plotWidth
          : (index / (points.length - 1)) * plotWidth),
    y: TOP + (1 - point.score / 10) * plotHeight,
  }));
}

export function ScoreTrend(props: { readonly reports: readonly ValueStreamReportSummary[] }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const points = useMemo(() => trendPoints(props.reports), [props.reports]);
  const layout = useMemo(() => trendLayout(points), [points]);
  const [active, setActive] = useState<number | undefined>(undefined);
  const titleId = useId();
  const liveId = useId();
  if (points.length < 2) return null;
  const last = points.at(-1) as TrendPoint;
  const lastAt = layout.at(-1) as { x: number; y: number };
  const describe = (point: TrendPoint) =>
    t("explore.processMap.report.trend.point", {
      date: formatDateTime(locale, point.createdAt),
      commit: point.commit.slice(0, 7),
      score: formatScore(point.score, locale),
    });
  const nearest = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.width === 0 ? 0 : ((event.clientX - box.left) / box.width) * WIDTH;
    let best = 0;
    for (let index = 1; index < layout.length; index++)
      if (Math.abs((layout[index]?.x ?? 0) - x) < Math.abs((layout[best]?.x ?? 0) - x))
        best = index;
    setActive(best);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // Alt+Left and Alt+Right (Cmd on macOS) are the browser's Back and Forward (#422).
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const end = points.length - 1;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(0, (active ?? end + 1) - 1)
        : event.key === "ArrowRight"
          ? Math.min(end, (active ?? -1) + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? end
              : event.key === "Escape"
                ? undefined
                : null;
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  };
  const shown = active === undefined ? undefined : points[active];
  const shownAt = active === undefined ? undefined : layout[active];
  const plotBottom = HEIGHT - BOTTOM;
  const yOf = (score: number) => TOP + (1 - score / 10) * (HEIGHT - TOP - BOTTOM);
  return (
    <figure className="m-0 flex max-w-[480px] flex-col gap-1" data-report-trend="">
      <figcaption id={titleId} className="font-semibold text-[13px]">
        {t("explore.processMap.report.trend.title")}
      </figcaption>
      {/* biome-ignore lint/a11y/useSemanticElements: a chart's focus stop, not a form fieldset */}
      <div
        role="group"
        aria-labelledby={titleId}
        aria-describedby={liveId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move through the reviews
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setActive(undefined)}
        className="relative rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          width="100%"
          role="img"
          aria-label={t("explore.processMap.report.trend.label", {
            count: points.length,
            first: formatDate(locale, (points[0] as TrendPoint).createdAt),
            last: formatDate(locale, last.createdAt),
            score: formatScore(last.score, locale),
          })}
          className="block overflow-visible font-sans"
          onPointerMove={nearest}
          onPointerLeave={() => setActive(undefined)}
        >
          {TICKS.map((tick) => (
            <g key={tick}>
              <line
                x1={LEFT}
                x2={WIDTH - RIGHT}
                y1={yOf(tick)}
                y2={yOf(tick)}
                stroke="var(--c4v-border)"
                strokeWidth={1}
              />
              <text
                x={LEFT - 6}
                y={yOf(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={11}
                fill="var(--c4v-text-3)"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {tick}
              </text>
            </g>
          ))}
          <text x={LEFT} y={HEIGHT - 6} fontSize={11} fill="var(--c4v-text-3)">
            {formatDate(locale, (points[0] as TrendPoint).createdAt)}
          </text>
          <text
            x={WIDTH - RIGHT}
            y={HEIGHT - 6}
            fontSize={11}
            textAnchor="end"
            fill="var(--c4v-text-3)"
          >
            {formatDate(locale, last.createdAt)}
          </text>
          {shownAt !== undefined && (
            <line
              x1={shownAt.x}
              x2={shownAt.x}
              y1={TOP}
              y2={plotBottom}
              stroke="var(--c4v-text-3)"
              strokeWidth={1}
              data-trend-crosshair=""
            />
          )}
          <polyline
            points={layout.map((point) => `${point.x},${point.y}`).join(" ")}
            fill="none"
            stroke="var(--c4v-accent)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {layout.map((point, index) => (
            <circle
              key={points[index]?.id}
              cx={point.x}
              cy={point.y}
              r={index === active ? 5 : 4}
              fill="var(--c4v-accent)"
              stroke="var(--c4v-surface)"
              strokeWidth={2}
              data-trend-point={points[index]?.id}
            />
          ))}
          <text
            x={lastAt.x + 8}
            y={lastAt.y}
            dominantBaseline="middle"
            fontSize={12}
            fontWeight={600}
            fill="var(--c4v-text)"
          >
            {formatScore(last.score, locale)}
          </text>
        </svg>
        {shown !== undefined && shownAt !== undefined && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-sm border border-border bg-surface px-2 py-1 text-[12px] text-text shadow-sm"
            style={{
              left: `${(shownAt.x / WIDTH) * 100}%`,
              transform:
                shownAt.x > WIDTH / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)",
            }}
            data-trend-tooltip=""
          >
            {describe(shown)}
          </div>
        )}
      </div>
      <p id={liveId} className="sr-only" aria-live="polite">
        {shown === undefined ? "" : describe(shown)}
      </p>
    </figure>
  );
}
