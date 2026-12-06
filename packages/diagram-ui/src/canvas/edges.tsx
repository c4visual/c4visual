/**
 * The edge component: a line along the layout's orthogonal route, styled by its kind
 * (`edge-styles.ts`), status and findings, with label, journey step numbers and badges. A label
 * the audience shows on demand (`edge.labelOnDemand`, Management) appears only while the
 * pointer is on the edge, it has the keyboard focus or it is selected, at the route's midpoint.
 * A line with the keyboard focus (`edgesFocusable`) gets a focus ring (`EDGE_FOCUS_RING`; React
 * Flow's own focus styles need selectable edges, the canvas's are not). The ghost
 * of a removed edge (`edge.change`, the change overlay) is a dashed `connector` line with a
 * `text-3` label, as neutral as the ghost cards it may connect. A bundled edge (`edge.bundle`,
 * The edges between a collapsed group and another item; since 2026-11-16 also several
 * edges of one look between the same two boxes, @c4visual/views `bundleEdges`) is drawn in its
 * kind's line without heads, its count as the label.
 */
import { EDGE_LABEL_TEXT_MAX_WIDTH, type ViewPoint } from "@c4visual/views";
import { EdgeLabelRenderer, type EdgeProps } from "@xyflow/react";
import { createContext, memo, type ReactNode, useContext } from "react";
import { Badges } from "./badges";
import {
  DASH,
  type EdgeTone,
  edgeArrows,
  edgeKindStyle,
  edgeTone,
  isDashed,
  STROKE,
  type Stroke,
} from "./edge-styles";
import type { CanvasFlowEdge } from "./to-flow";
import { useTranslate } from "./use-translate";
import { cx, edgeSteps, labelText } from "./vocabulary";

/** Two lines of an edge label's text (`leading-4`): a box this high or higher holds both. */
const TWO_LINES = 32;

const LABEL_TEXT: Readonly<Record<EdgeTone, string>> = {
  connector: "text-text-muted",
  info: "text-info-text",
  warning: "font-semibold text-warning-text",
  error: "font-semibold text-error-text",
};

/**
 * The focus ring of a line with the keyboard focus, as cards have theirs (a 2px `accent` outline
 * 3px off the card): two solid 2px `accent` bands along the line, a `surface` gap between them
 * and the line. `test/canvas-edge-keyboard.test.tsx` checks `accent` against every background a
 * line crosses, in both themes, at 3:1 at least (WCAG 1.4.11).
 */
export const EDGE_FOCUS_RING = {
  ring: "accent",
  gap: "surface",
  /** The whole ring's width: 2px band, 2px gap, the line, 2px gap, 2px band. */
  width: 10,
  /** The gap's width, the line drawn on it. */
  gapWidth: 6,
} as const;

/** Prefix of the arrowhead marker ids, unique per canvas. */
export const MarkerPrefix = createContext("c4v");

function markerUrl(prefix: string, stroke: Stroke): string {
  return `url(#${prefix}-arrow-${stroke})`;
}

/** Arrowhead markers, one per line colour. Rendered once per canvas. */
export function EdgeMarkers({ prefix }: { readonly prefix: string }): ReactNode {
  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" className="absolute">
      <defs>
        {(Object.keys(STROKE) as Stroke[]).map((stroke) => (
          <marker
            key={stroke}
            id={`${prefix}-arrow-${stroke}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M0 1 L9 5 L0 9 Z" style={{ fill: STROKE[stroke], stroke: "none" }} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

export function pathOf(points: readonly ViewPoint[]): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
}

/** The point halfway along a polyline. */
export function midpoint(points: readonly ViewPoint[]): ViewPoint {
  const segments = points.slice(1).map((end, index) => {
    const start = points[index] as ViewPoint;
    return { start, end, length: Math.hypot(end.x - start.x, end.y - start.y) };
  });
  let rest = segments.reduce((sum, segment) => sum + segment.length, 0) / 2;
  for (const { start, end, length } of segments) {
    if (rest <= length && length > 0) {
      const ratio = rest / length;
      return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
    }
    rest -= length;
  }
  return points[0] ?? { x: 0, y: 0 };
}

/** Overlapping pointer targets should select the closest drawn line. Keep paint order for ties. */
export function nearestEdgeAt(
  target: EventTarget | null,
  x: number,
  y: number,
  fallback: string,
): string {
  if (!(target instanceof SVGElement) || !target.matches(".react-flow__edge-interaction"))
    return fallback;
  const canvas = target.closest(".react-flow");
  let nearest = fallback;
  let distance = Infinity;
  for (const hit of target.ownerDocument.elementsFromPoint(x, y)) {
    if (
      !(hit instanceof SVGPolylineElement) ||
      !hit.matches(".react-flow__edge-interaction") ||
      hit.closest(".react-flow") !== canvas
    )
      continue;
    const id = hit.closest(".react-flow__edge")?.getAttribute("data-id");
    const matrix = hit.getScreenCTM();
    if (!id || !matrix) continue;
    for (let i = 1; i < hit.points.numberOfItems; i++) {
      const start = hit.points.getItem(i - 1).matrixTransform(matrix);
      const end = hit.points.getItem(i).matrixTransform(matrix);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthSquared = dx * dx + dy * dy;
      const fraction =
        lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / lengthSquared));
      const d = Math.hypot(x - start.x - fraction * dx, y - start.y - fraction * dy);
      if (d < distance) {
        nearest = id;
        distance = d;
      }
    }
  }
  return nearest;
}

/** Every edge kind; the look comes from the kind's entry in `EDGE_KIND_STYLES`. */
export const CanvasEdge = memo(function CanvasEdge({
  data,
  selected,
  sourceX,
  sourceY,
  targetX,
  targetY,
}: EdgeProps<CanvasFlowEdge>): ReactNode {
  const prefix = useContext(MarkerPrefix);
  const t = useTranslate();
  if (!data) return null;
  const { edge, badges, hovered, focused } = data;
  const kindStyle = edgeKindStyle(edge.kind);
  const routed = edge.layout && edge.layout.points.length >= 2 ? edge.layout.points : undefined;
  const points = routed ?? [
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  ];
  const path = pathOf(points);
  const ghost = edge.change === "removed";
  // A ghost is neutral whatever its kind: a removed handover (a fixed Medienbruch) is no risk.
  const tone: EdgeTone = ghost ? "connector" : edgeTone(edge, kindStyle);
  const stroke: Stroke = selected ? "selected" : tone;
  const arrows = edgeArrows(edge, kindStyle);
  // A label on demand has no room in the layout: it shows on hover, focus or selection only.
  const shown =
    edge.labelOnDemand !== true || selected === true || hovered === true || focused === true;
  const label = edge.label && shown ? labelText(edge.label, t) : undefined;
  const steps = edgeSteps(edge);
  // The row fits into the box the layout reserved for it (text, chips, badges; @c4visual/views
  // `edgeLabelSize`), centred. The text is at most `EDGE_LABEL_TEXT_MAX_WIDTH` wide. In a box
  // the layout made two lines high it wraps to two lines at most; in a one-line box it
  // stays on one line. Either way a text longer than estimated ends in an ellipsis instead of
  // leaving the box and covering others. Without a box (not laid out) it may take two lines.
  const box = edge.layout?.label;
  const wraps = box === undefined || box.height >= TWO_LINES;
  const at = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : midpoint(points);
  return (
    <>
      {focused === true && (
        <g data-edge-focus="" style={{ pointerEvents: "none" }}>
          <path
            d={path}
            fill="none"
            data-focus-ring=""
            style={{
              stroke: `var(--c4v-${EDGE_FOCUS_RING.ring})`,
              strokeWidth: EDGE_FOCUS_RING.width,
              strokeLinejoin: "round",
              strokeLinecap: "round",
            }}
          />
          <path
            d={path}
            fill="none"
            data-focus-gap=""
            style={{
              stroke: `var(--c4v-${EDGE_FOCUS_RING.gap})`,
              strokeWidth: EDGE_FOCUS_RING.gapWidth,
              strokeLinejoin: "round",
              strokeLinecap: "round",
            }}
          />
        </g>
      )}
      <path
        d={path}
        fill="none"
        className="react-flow__edge-path"
        style={{
          stroke: STROKE[stroke],
          strokeWidth: selected ? 2 : 1.5,
          strokeDasharray: ghost || isDashed(tone) ? DASH : undefined,
          strokeLinejoin: "round",
        }}
        markerStart={arrows.start ? markerUrl(prefix, stroke) : undefined}
        markerEnd={arrows.end ? markerUrl(prefix, stroke) : undefined}
        data-tone={tone}
        data-change={edge.change}
        data-bundle={edge.bundle?.count}
      />
      <polyline
        points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
        fill="none"
        className="react-flow__edge-interaction"
        stroke="transparent"
        pointerEvents="stroke"
        vectorEffect="non-scaling-stroke"
        strokeWidth={16}
      />
      {(label !== undefined || steps.length > 0 || badges.length > 0) && (
        <EdgeLabelRenderer>
          <div
            aria-hidden="true"
            className="nodrag nopan pointer-events-none absolute flex items-center justify-center gap-1 font-sans"
            style={{
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
              ...(box ? { width: box.width, height: box.height } : {}),
            }}
            data-edge-label={edge.id}
            data-on-demand={edge.labelOnDemand}
          >
            {label !== undefined && (
              <span
                className={cx(
                  "min-w-0 rounded bg-surface px-1 text-center text-xs leading-4",
                  wraps ? "line-clamp-2 break-words" : "truncate",
                  ghost ? "text-text-3" : LABEL_TEXT[tone],
                )}
                style={{ maxWidth: EDGE_LABEL_TEXT_MAX_WIDTH }}
              >
                {label}
              </span>
            )}
            {steps.map((step) => (
              <span
                key={step}
                className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-border-control bg-surface px-1 font-semibold text-text-2 text-xs tabular-nums"
                data-step={step}
              >
                {step}
              </span>
            ))}
            <Badges badges={badges} className="shrink-0" />
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

/** A short line in an edge's style, for the legend. */
export function EdgeSwatch({
  tone,
  arrow,
}: {
  readonly tone: EdgeTone;
  readonly arrow: boolean;
}): ReactNode {
  return (
    <svg
      viewBox="0 0 28 8"
      aria-hidden="true"
      focusable="false"
      className="h-2 w-7 shrink-0 overflow-visible"
      data-swatch-tone={tone}
    >
      <path
        d={arrow ? "M 1 4 L 21 4" : "M 1 4 L 27 4"}
        fill="none"
        style={{
          stroke: STROKE[tone],
          strokeWidth: 1.5,
          strokeDasharray: isDashed(tone) ? DASH : undefined,
        }}
      />
      {arrow && <path d="M 20 0.5 L 27 4 L 20 7.5 Z" style={{ fill: STROKE[tone] }} />}
    </svg>
  );
}
