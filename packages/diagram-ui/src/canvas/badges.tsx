/** Finding and collapsed-children badges (`graph.badges`) on nodes, groups and edges. */
import type { ViewBadge } from "@c4visual/views";
import { type CSSProperties, memo, type ReactNode } from "react";
import { SEVERITY_CHIP, SeverityIcon } from "../shared/severity";
import { useTranslate } from "./use-translate";
import { cx, labelText, type Translate } from "./vocabulary";

function BadgeChip({ badge, t }: { readonly badge: ViewBadge; readonly t: Translate }): ReactNode {
  const text = labelText(badge.label, t);
  // Counts that are not findings: a zone's hidden assets, the changes inside a collapsed group.
  if (badge.kind === "collapsed" || badge.kind === "changes") {
    return (
      <span
        className="inline-flex h-5 items-center whitespace-nowrap rounded border border-border-control bg-track px-1.5 font-semibold text-text-2 text-xs"
        data-badge={badge.kind}
      >
        {text}
      </span>
    );
  }
  return (
    <span
      className={cx(
        "inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border px-1.5 font-semibold text-xs",
        SEVERITY_CHIP[badge.severity],
        // Edge label rows ignore pointer hits so the canvas still pans; only a real tooltip
        // badge opts back in, using the existing React Flow no-drag/no-pan policy.
        badge.title && "nodrag nopan pointer-events-auto",
      )}
      title={badge.title}
      data-badge={badge.kind}
      data-severity={badge.severity}
    >
      <SeverityIcon severity={badge.severity} />
      <span className="sr-only">{t(`diagnostics.severity.${badge.severity}`)}: </span>
      {text}
    </span>
  );
}

/** The badges of one item, in graph order. Renders nothing without badges. */
export const Badges = memo(function Badges({
  badges,
  className,
  style,
}: {
  readonly badges: readonly ViewBadge[];
  readonly className?: string;
  readonly style?: CSSProperties;
}): ReactNode {
  const t = useTranslate();
  if (badges.length === 0) return null;
  return (
    <span className={cx("flex items-center gap-1", className)} style={style}>
      {badges.map((badge) => (
        <BadgeChip key={badge.id} badge={badge} t={t} />
      ))}
    </span>
  );
});
