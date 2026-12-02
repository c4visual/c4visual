/**
 * Line icons for element kinds. They inherit `currentColor` and are decorative (`aria-hidden`):
 * the meaning is always in the text next to them. Severity icons: `src/shared/severity.tsx`.
 */
import type { ElementKind } from "@c4visual/model";
import type { ReactNode } from "react";
import { cx } from "./vocabulary";

const BUILDING = (
  <>
    <path d="M3 21h18M5 21V8l7-5 7 5v13" />
    <path d="M10 21v-6h4v6" />
  </>
);
const DATABASE = (
  <>
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
    <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
  </>
);
const PERSON = (
  <>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
  </>
);

const TABLE = (
  <>
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M4 10h16M10 10v10" />
  </>
);

/** Icon paths (24 × 24) per element kind. Kinds missing here get the generic dot. */
const KIND_PATHS: Readonly<Partial<Record<ElementKind, ReactNode>>> = {
  company: BUILDING,
  legalEntity: BUILDING,
  site: BUILDING,
  department: BUILDING,
  actor: PERSON,
  role: PERSON,
  system: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
    </>
  ),
  module: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1" />
      <rect x="13" y="4" width="7" height="7" rx="1" />
      <rect x="4" y="13" width="7" height="7" rx="1" />
    </>
  ),
  container: (
    <>
      <path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3z" />
      <path d="M3 7.5 12 12l9-4.5M12 12v9" />
    </>
  ),
  component: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="1" />
      <path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" />
    </>
  ),
  zone: <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3z" />,
  asset: (
    <>
      <path d="M3 21V10l6 4v-4l6 4V6h6v15z" />
      <path d="M7 17h2M12 17h2" />
    </>
  ),
  masterData: DATABASE,
  attributeGroup: TABLE,
  // A physical table (the lineage diagram): the attribute group's table glyph.
  table: TABLE,
  transactionData: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 13h6M9 17h6" />
    </>
  ),
  interface: <path d="m8 8-4 4 4 4M16 8l4 4-4 4" />,
  capability: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  process: (
    <>
      <rect x="3" y="4" width="7" height="6" rx="1" />
      <rect x="14" y="14" width="7" height="6" rx="1" />
      <path d="M10 7h4a2 2 0 0 1 2 2v5" />
    </>
  ),
};

const GENERIC = <circle cx="12" cy="12" r="4" />;

export function KindIcon({
  kind,
  className,
}: {
  readonly kind: string;
  readonly className?: string;
}): ReactNode {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={cx("size-4 shrink-0", className)}
      data-kind-icon={kind}
    >
      {KIND_PATHS[kind as ElementKind] ?? GENERIC}
    </svg>
  );
}
