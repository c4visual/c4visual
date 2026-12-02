import { compareStrings, type ElementKey } from "./keys";
import { compareSourceLocations, type SourceLocation } from "./source";

export const SEVERITIES = ["error", "warning", "info"] as const;

export type Severity = (typeof SEVERITIES)[number];

/**
 * Stable code `C4V-<AREA>-<NNN>`, registered in
 * [spec §15](../../../docs/reference/language-specification.md#15-diagnostics) and in `packages/i18n` as
 * `diagnostics.<code>`. Never reused or renumbered.
 */
export type DiagnosticCode = `C4V-${string}`;

/** Interpolation value for the localized message. Keys are passed as they are (`element:erp`). */
export type DiagnosticParam = string | number | readonly string[];

export type DiagnosticParams = Readonly<Record<string, DiagnosticParam>>;

/**
 * A finding. Carries no message text: `packages/i18n` renders `diagnostics.<code>` with `params`
 * in the viewer's language.
 */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: Severity;
  readonly params: DiagnosticParams;
  /** The element the finding is about, if any. Drives filtering by department and audience. */
  readonly target?: ElementKey;
  /**
   * Where to show it. Absent only for workspace-level findings that have no place in a file,
   * e.g. C4V-ORG-002 when no `company` is declared at all.
   */
  readonly source?: SourceLocation;
}

/**
 * Total order for diagnostics, for `Array.prototype.sort`: by source (findings without a source
 * first, then file and range), code, target (none first) and finally params. Rules and the
 * engine sort their output with it, so results are deterministic.
 */
export function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  return (
    compareOptional(a.source, b.source, compareSourceLocations) ||
    compareStrings(a.code, b.code) ||
    compareOptional(a.target, b.target, compareStrings) ||
    compareParams(a.params, b.params)
  );
}

/** Param by param in key order (independent of property order); fewer params first. */
function compareParams(a: DiagnosticParams, b: DiagnosticParams): number {
  const aKeys = Object.keys(a).sort(compareStrings);
  const bKeys = Object.keys(b).sort(compareStrings);
  for (let i = 0; i < aKeys.length && i < bKeys.length; i++) {
    const aKey = aKeys[i] as string;
    const bKey = bKeys[i] as string;
    const order =
      compareStrings(aKey, bKey) ||
      compareStrings(JSON.stringify(a[aKey]), JSON.stringify(b[bKey]));
    if (order !== 0) return order;
  }
  return aKeys.length - bKeys.length;
}

function compareOptional<T>(
  a: T | undefined,
  b: T | undefined,
  compare: (a: T, b: T) => number,
): number {
  if (a === undefined) return b === undefined ? 0 : -1;
  if (b === undefined) return 1;
  return compare(a, b);
}
