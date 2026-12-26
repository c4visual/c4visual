import {
  diagnosticEnumParams,
  diagnosticKeyParams,
  getResources,
  type Locale,
} from "@c4visual/i18n";
import { type Diagnostic, type DiagnosticParam, parseElementKey } from "@c4visual/model";

/**
 * The text a reader sees for an element key: its display name (Management, KeyUser) or its DSL
 * path (Expert, CLI). Called for every key in a `diagnosticKeyParams` param, also for keys that
 * do not resolve (REF errors), so it needs a fallback, typically `dslPath`.
 */
export type ResolveKey = (key: string) => string;

/**
 * The text of a step id (`step`, `fromStep`, `toStep`): steps have no key, but their process does.
 * `process` is the diagnostic's `process` param, else its target.
 */
export type ResolveStep = (process: string | undefined, step: string) => string;

export interface RenderDiagnosticOptions {
  /** Default: the step id as it is. */
  readonly resolveStep?: ResolveStep;
}

/** What rendering reads of a diagnostic; severity and source do not change the text. */
export type RenderableDiagnostic = Pick<Diagnostic, "code" | "params" | "target">;

/** Params holding step ids (`packages/i18n` `diagnostic-params.ts`, "Step params"). */
export const STEP_PARAMS: readonly string[] = ["fromStep", "step", "toStep"];

const KEY_PARAMS: ReadonlySet<string> = new Set(diagnosticKeyParams);

/** What ends a `cycle` path that is cut at the cap (the same in every locale). */
const CUT = "…";
const STEPS: ReadonlySet<string> = new Set(STEP_PARAMS);

/** The DSL path of an element key (`element:erp.pps` → `erp.pps`); other text as it is. */
export function dslPath(key: string): string {
  return parseElementKey(key)?.path ?? key;
}

/**
 * The interpolation values of a diagnostic, every param as text: element keys resolved with
 * `resolveKey`, step ids with `resolveStep`, lists joined with `", "` (`cycle` with `" → "`, and
 * a final `" → …"` when the path is cut: it does not end with the key it starts with, or holds
 * one key only, spec §15),
 * numbers and other text as they are. `id` is the identifier as written: C4V-ID-001 passes the
 * duplicate declaration's key, which becomes its DSL path for every reader (`element:erp` →
 * `erp`), never a display name. The hint params (`suggestion`, `manualInterfaces`) are
 * included, for the texts `renderDiagnostic` appends; `prefix` (C4V-REF-001) and `named`
 * (C4V-REF-002) are passed through as written, since nothing renders them. Enum params
 * (`diagnosticEnumParams`) keep their value here: their label is in `DiagnosticTexts`, so
 * `renderDiagnosticWith` puts it in.
 */
export function messageParams(
  diagnostic: RenderableDiagnostic,
  resolveKey: ResolveKey,
  options: RenderDiagnosticOptions = {},
): Record<string, string> {
  const params = diagnostic.params;
  const process = typeof params.process === "string" ? params.process : diagnostic.target;
  const text = (name: string, item: string | number): string => {
    if (typeof item === "number") return String(item);
    if (KEY_PARAMS.has(name)) return resolveKey(item);
    if (STEPS.has(name)) return options.resolveStep?.(process, item) ?? item;
    if (name === "id") return dslPath(item);
    return item;
  };
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(params) as [string, DiagnosticParam][]) {
    if (typeof value === "string" || typeof value === "number") {
      values[name] = text(name, value);
    } else if (name === "cycle") {
      // A whole cycle has two keys or more and ends where it starts; one cut at the cap does not
      // (spec §15): "a → b → …".
      const whole = value.length >= 2 && value.at(-1) === value[0];
      values[name] = [...value.map((item) => text(name, item)), ...(whole ? [] : [CUT])].join(
        " → ",
      );
    } else {
      values[name] = value.map((item) => text(name, item)).join(", ");
    }
  }
  return values;
}

/**
 * What a message is made of in one locale: the `diagnostics` namespace (code → template) and the
 * hint texts. `diagnosticTexts(locale)` reads them from `packages/i18n`; a browser worker gets
 * them from its page instead, so its bundle carries no resources (`renderDiagnosticWith`).
 * Plain data: it survives a structured clone.
 */
export interface DiagnosticTexts {
  /** `diagnostics:<code>` templates. */
  readonly diagnostics: Readonly<Record<string, string>>;
  /** `ui:diagnostics.didYouMean`, appended when a `suggestion` is present. */
  readonly didYouMean: string;
  /** `ui:diagnostics.manualHandover`, appended when `manualInterfaces` lists one interface. */
  readonly manualHandover: string;
  /**
   * `ui:diagnostics.manualHandoverMany`, appended instead when `manualInterfaces` lists several;
   * its `{{manualInterfaces}}` is each name in `manualHandoverName`, joined with `", "`.
   */
  readonly manualHandoverMany: string;
  /** `ui:diagnostics.manualHandoverName`: one interface name in the locale's quotation marks. */
  readonly manualHandoverName: string;
  /**
   * The `enums` sets the enum params name (`diagnosticEnumParams`), set → value → label: the
   * labels interpolated for those params (`bpmnParseError` for the `reason` of C4V-PR-007).
   */
  readonly enums: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** The `enums` sets the enum params name, sorted and without duplicates. */
const ENUM_SETS: readonly string[] = [...new Set(Object.values(diagnosticEnumParams))].sort();

/** The texts of `locale` from the `packages/i18n` resources. */
export function diagnosticTexts(locale: Locale): DiagnosticTexts {
  const hints = getResources(locale, "ui").diagnostics;
  const enums: Readonly<Record<string, Readonly<Record<string, string>>>> = getResources(
    locale,
    "enums",
  );
  return {
    diagnostics: getResources(locale, "diagnostics"),
    didYouMean: hints.didYouMean,
    manualHandover: hints.manualHandover,
    manualHandoverMany: hints.manualHandoverMany,
    manualHandoverName: hints.manualHandoverName,
    enums: Object.fromEntries(ENUM_SETS.map((set) => [set, enums[set] ?? {}])),
  };
}

/**
 * The message of a diagnostic in `locale`, as `packages/i18n` describes it: interpolate
 * `diagnostics:<code>` with `messageParams` (enum params as their `enums:<set>.<value>` label),
 * then append `ui:diagnostics.didYouMean` when a `suggestion` is present and
 * `ui:diagnostics.manualHandover` when `manualInterfaces` lists one interface (C4V-PR-003),
 * `ui:diagnostics.manualHandoverMany` with each name quoted when it lists several. An
 * unknown code renders as the code, an unknown enum value as it is; a placeholder without its
 * param stays as written.
 */
export function renderDiagnostic(
  diagnostic: RenderableDiagnostic,
  locale: Locale,
  resolveKey: ResolveKey,
  options: RenderDiagnosticOptions = {},
): string {
  return renderDiagnosticWith(diagnostic, diagnosticTexts(locale), resolveKey, options);
}

/**
 * `renderDiagnostic` over texts the caller holds (`diagnosticTexts(locale)`, sent by a page to its
 * worker). It reads no resources itself, so a bundle that calls only this function and not
 * `renderDiagnostic` or `diagnosticTexts` leaves the `packages/i18n` resources out.
 */
export function renderDiagnosticWith(
  diagnostic: RenderableDiagnostic,
  texts: DiagnosticTexts,
  resolveKey: ResolveKey,
  options: RenderDiagnosticOptions = {},
): string {
  const params = messageParams(diagnostic, resolveKey, options);
  const values = { ...params };
  for (const [name, set] of Object.entries(diagnosticEnumParams)) {
    const value = params[name];
    const labels = Object.hasOwn(texts.enums, set) ? texts.enums[set] : undefined;
    if (value !== undefined && labels !== undefined && Object.hasOwn(labels, value)) {
      // A label may name another param (the `file` of C4V-DOC-001).
      values[name] = interpolate(labels[value] as string, params);
    }
  }
  const messages = texts.diagnostics;
  const template = Object.hasOwn(messages, diagnostic.code)
    ? (messages[diagnostic.code] as string)
    : diagnostic.code;
  const parts = [interpolate(template, values)];
  if (typeof diagnostic.params.suggestion === "string") {
    parts.push(interpolate(texts.didYouMean, values));
  }
  // Present only when a manual interface carries the data; an empty list documents nothing.
  const manual = diagnostic.params.manualInterfaces;
  if (Array.isArray(manual) && manual.length > 1) {
    const names = manual.map((item) =>
      interpolate(texts.manualHandoverName, {
        manualInterface: typeof item === "number" ? String(item) : resolveKey(item),
      }),
    );
    parts.push(interpolate(texts.manualHandoverMany, { manualInterfaces: names.join(", ") }));
  } else if (values.manualInterfaces !== undefined && values.manualInterfaces !== "") {
    parts.push(interpolate(texts.manualHandover, values));
  }
  return parts.join(" ");
}

function interpolate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? (values[name] as string) : placeholder,
  );
}
