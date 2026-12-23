import { compareDiagnostics, type Diagnostic, type DiagnosticParam } from "./diagnostic";
import { compareStrings, type ElementKey } from "./keys";
import type { FileSet } from "./model";

/**
 * Keys a change renames, from the key before to the key after. Every renamed key is listed, parts
 * included (`element:erp` → `element:sap` also needs `element:erp.pps` → `element:sap.pps`). The
 * mapping is one step, not transitive, so a swap (`a` → `b`, `b` → `a`) works.
 */
export type RenamedKeys = Readonly<Record<ElementKey, ElementKey>>;

/** Files a change moves, from the path before to the path after (workspace-relative POSIX). */
export type MovedPaths = Readonly<Record<string, string>>;

export interface DiagnosticsDeltaOptions {
  readonly renamedKeys?: RenamedKeys;
  readonly movedPaths?: MovedPaths;
}

/** What a change does to the findings, both lists sorted with `compareDiagnostics`. */
export interface DiagnosticsDelta {
  /** Findings of `after` without a match in `before` (the very objects of `after`). */
  readonly introduced: readonly Diagnostic[];
  /** Findings of `before` without a match in `after` (the objects of `before`, not mapped). */
  readonly resolved: readonly Diagnostic[];
}

/**
 * The shape of a change set as far as the delta needs it: ADR-0021's `FileChanges`
 * (`{ upsert: [{ path, content }], delete: [path] }`), declared structurally so `model` does not
 * depend on `api-contract`.
 */
export interface FileChangeSet {
  readonly upsert: readonly { readonly path: string; readonly content: string }[];
  readonly delete: readonly string[];
}

/**
 * Which findings a change introduces and which it resolves. Findings are compared as multisets by
 * code, severity, target, params (canonical JSON: params in key order) and file, ignoring ranges
 * (an edit moves lines), the `HINT_PARAMS` and the `cycle` of a cycle finding (C4V-ORG-001,
 * C4V-MD-007, C4V-KPI-005, C4V-PR-010, C4V-SRC-006: the path it shows changes with the rest of the
 * cycle's component, the element is still on a cycle). Before comparing, the findings of `before` are
 * mapped through `renamedKeys` (target, every param value or list item that is a renamed key,
 * the hint param `named` included, and the `reference` text of a finding whose hint param
 * `prefix` is renamed) and `movedPaths` (source file, and every param value or list item that is
 * a moved path), so a rename or a file move alone changes nothing. A finding that concerns a
 * renamed key (its target, or a param value or list item, is a key `renamedKeys` renames to) is
 * compared without its file, on both sides: a rename that also moves the declaration to another
 * file (a promote, spec §14 step 6) takes the element's own findings with it, and they stay
 * inherited. A finding whose hint param `named` is a key `renamedKeys` renames to (C4V-REF-002,
 * a reference of the wrong kind to a renamed, promoted or mapped declaration) is compared by
 * that key instead of its `reference` text, on both sides: the change rewrites the text
 * (`erp.kopf` → `erp_stamm.kopf` for a rename, `einkauf.liste` → `liste` for a promote, → the
 * target's `kunde` for a map), and the finding stays the same one.
 *
 * Independent of the input order: among findings that differ only in their range, the earliest
 * ones (by `compareDiagnostics`) are matched first.
 */
export function diagnosticsDelta(
  before: readonly Diagnostic[],
  after: readonly Diagnostic[],
  options: DiagnosticsDeltaOptions = {},
): DiagnosticsDelta {
  const map = mapper(options);
  const identity = identityOf(new Set(Object.values(options.renamedKeys ?? {})));
  const remaining = new Map<string, Diagnostic[]>();
  const mappedBefore = before.map((original) => ({ original, mapped: map(original) }));
  mappedBefore.sort((a, b) => compareTotal(a.mapped, b.mapped));
  for (const entry of mappedBefore) {
    const id = identity(entry.mapped);
    const list = remaining.get(id);
    if (list === undefined) remaining.set(id, [entry.original]);
    else list.push(entry.original);
  }
  const introduced: Diagnostic[] = [];
  for (const diagnostic of [...after].sort(compareTotal)) {
    const list = remaining.get(identity(diagnostic));
    if (list !== undefined && list.length > 0) list.shift();
    else introduced.push(diagnostic);
  }
  const resolved = [...remaining.values()].flat().sort(compareTotal);
  return { introduced, resolved };
}

/** True when the change introduces at least one error: the "no new errors" gate (ADR-0021). */
export function introducesErrors(delta: DiagnosticsDelta): boolean {
  return delta.introduced.some((diagnostic) => diagnostic.severity === "error");
}

/**
 * The file moves in a change set: a deleted path of `before` paired with an upserted path that is
 * new (not in `before`) and has identical content. Several candidates with the same content pair
 * up in path order. An upsert that overwrites an existing file is an edit of that file, never the
 * target of a move. `before` is the base the change applies to, since a deletion carries no
 * content.
 */
export function movedPathsOf(changes: FileChangeSet, before: FileSet): MovedPaths {
  const deleted = new Map<string, string[]>();
  for (const path of [...changes.delete].sort(compareStrings)) {
    const content = before.get(path);
    if (content === undefined) continue;
    const paths = deleted.get(content);
    if (paths === undefined) deleted.set(content, [path]);
    else paths.push(path);
  }
  const moves: [string, string][] = [];
  const created = changes.upsert
    .filter((file) => !before.has(file.path))
    .sort((a, b) => compareStrings(a.path, b.path));
  for (const file of created) {
    const from = deleted.get(file.content)?.shift();
    if (from !== undefined) moves.push([from, file.path]);
  }
  moves.sort(([a], [b]) => compareStrings(a, b));
  return Object.fromEntries(moves);
}

function mapper(options: DiagnosticsDeltaOptions): (diagnostic: Diagnostic) => Diagnostic {
  const renamed: Readonly<Record<string, string>> = options.renamedKeys ?? {};
  const moved = options.movedPaths ?? {};
  if (Object.keys(renamed).length === 0 && Object.keys(moved).length === 0) {
    return (diagnostic) => diagnostic;
  }
  // Keys and paths never look alike, so one lookup serves both.
  const rename = (value: string): string =>
    (Object.hasOwn(renamed, value) ? renamed[value] : undefined) ??
    (Object.hasOwn(moved, value) ? moved[value] : undefined) ??
    value;
  const mapValue = (value: DiagnosticParam): DiagnosticParam => {
    if (typeof value === "number") return value;
    if (typeof value === "string") return rename(value);
    const items = value.map(rename);
    if (items.every((item, index) => item === value[index])) return value;
    // A sorted list (rules sort their key lists) stays sorted under the new names.
    return isSorted(value) ? items.sort(compareStrings) : items;
  };
  return ({ code, severity, params, target, source }) => ({
    code,
    severity,
    params: Object.fromEntries(
      Object.entries(params).map(([name, value]) => [
        name,
        name === "reference" ? renamedReference(params, renamed) : mapValue(value),
      ]),
    ),
    ...(target === undefined ? {} : { target: rename(target) as ElementKey }),
    ...(source === undefined ? {} : { source: { file: rename(source.file), range: source.range } }),
  });
}

/**
 * The `reference` param (the text as written) of a finding whose hint param `prefix` (the key the
 * reference's longest resolving prefix names, C4V-REF-001) a rename renames: the rename rewrites
 * the segment of that prefix too, so `erp.fehlt` with `prefix` `element:erp` becomes
 * `sap.fehlt` under `element:erp` → `element:sap`, and the relative `app.fehlt` under
 * `element:erp.app` → `element:erp.server` becomes `server.fehlt`. The leading segments of the
 * text that spell the end of the old path become the same number of segments of the new path.
 * Only for a rename, which keeps the number of segments: a promote or map (`element:einkauf.x` →
 * `element:x`) leaves an unresolved reference as written. A reference of the wrong kind
 * (C4V-REF-002) needs no mapped text: `identityOf` compares it by the key it names.
 */
function renamedReference(
  params: Diagnostic["params"],
  renamed: Readonly<Record<string, string>>,
): DiagnosticParam {
  const reference = params.reference as DiagnosticParam;
  const prefix = params.prefix;
  if (typeof reference !== "string" || typeof prefix !== "string") return reference;
  const renamedTo = Object.hasOwn(renamed, prefix) ? renamed[prefix] : undefined;
  if (renamedTo === undefined) return reference;
  const oldPath = pathSegments(prefix);
  const newPath = pathSegments(renamedTo);
  if (oldPath.length !== newPath.length) return reference;
  const segments = reference.split(".");
  for (let length = Math.min(segments.length - 1, oldPath.length); length > 0; length--) {
    const written = segments.slice(0, length);
    const end = oldPath.slice(oldPath.length - length);
    if (written.every((segment, index) => segment === end[index])) {
      return [...newPath.slice(newPath.length - length), ...segments.slice(length)].join(".");
    }
  }
  return reference;
}

/** The dot path of an element key as segments (`element:erp.app` → `erp`, `app`). */
function pathSegments(key: string): string[] {
  return key.slice(key.indexOf(":") + 1).split(".");
}

function isSorted(values: readonly string[]): boolean {
  return values.every(
    (value, index) => index === 0 || compareStrings(values[index - 1] as string, value) <= 0,
  );
}

/** `compareDiagnostics`, then severity, so even findings equal but for severity sort stably. */
function compareTotal(a: Diagnostic, b: Diagnostic): number {
  return compareDiagnostics(a, b) || compareStrings(a.severity, b.severity);
}

/**
 * Optional params that only add a hint to a finding and that no message interpolates (the app
 * appends a `ui:diagnostics` text). They never make a finding new or resolve one, sorted:
 * - `manualInterfaces` (C4V-PR-003): the `protocol manual` interfaces that document a
 *   Medienbruch. Documenting the handover keeps the finding.
 * - `named` (C4V-REF-002): the key of the declaration that a reference of the wrong kind names
 *   (`data:erp.kopf` for `uses erp.kopf`). The identity is the text, as for C4V-REF-001, except
 *   under a change that renames to that key (a rename, promote or map of the declaration, which
 *   rewrites the text): then it is the key (`identityOf`).
 * - `prefix` (C4V-REF-001): the key that the longest resolving prefix of an unknown dot path
 *   names (`element:erp` for `erp.fehlt`), which an added or removed element shifts. A rename of
 *   that key maps the finding's `reference` (`renamedReference`).
 * - `suggestion` ("did you mean …?"): the closest name in scope, which a rename or an added
 *   element shifts.
 */
export const HINT_PARAMS: readonly string[] = ["manualInterfaces", "named", "prefix", "suggestion"];

const HINTS: ReadonlySet<string> = new Set(HINT_PARAMS);

/**
 * The cycle findings (C4V-ORG-001, C4V-MD-007, C4V-KPI-005, C4V-PR-010, C4V-SRC-006): one per
 * element on a cycle, at that element. Their `cycle` param shows one path through it, which a
 * change elsewhere on the cycle's component (another cycle fixed, a member renamed, a key order
 * shifted) can make another path. The finding is the same one as long as the element is on a
 * cycle, so it is compared by code, severity, target and file, without `cycle`.
 */
const CYCLE_CODES: ReadonlySet<string> = new Set([
  "C4V-KPI-005",
  "C4V-MD-007",
  "C4V-ORG-001",
  "C4V-PR-010",
  "C4V-SRC-006",
]);

/**
 * What makes two findings the same: everything but the range, the hint params and a cycle
 * finding's `cycle` (`CYCLE_CODES`), and but the file for a finding that concerns one of
 * `renamedTo` (the keys a change renames to). A finding whose
 * hint param `named` is one of `renamedTo` (a C4V-REF-002 on the declaration a rename, promote or
 * map gives that key; the mapper has renamed `named` on the `before` side) has the key in place
 * of its `reference` text: the change rewrote the text (`erp.kopf` →
 * `erp_stamm.kopf` for a rename, `einkauf.liste` → `liste` for a promote, → `kunde` for a map,
 * which the delta cannot derive), and the finding is the same wrong-kind reference to the same
 * declaration at the same place.
 */
function identityOf(renamedTo: ReadonlySet<string>): (diagnostic: Diagnostic) => string {
  const concernsRenamed = (diagnostic: Diagnostic, params: readonly DiagnosticParam[]): boolean =>
    renamedTo.size > 0 &&
    ((diagnostic.target !== undefined && renamedTo.has(diagnostic.target)) ||
      params.some((value) =>
        typeof value === "string"
          ? renamedTo.has(value)
          : typeof value !== "number" && value.some((item) => renamedTo.has(item)),
      ));
  return (diagnostic) => {
    const cycleFinding = CYCLE_CODES.has(diagnostic.code);
    const names = Object.keys(diagnostic.params)
      .filter((name) => !HINTS.has(name) && !(cycleFinding && name === "cycle"))
      .sort(compareStrings);
    const values = names.map((name) => diagnostic.params[name] as DiagnosticParam);
    const file = concernsRenamed(diagnostic, values) ? null : (diagnostic.source?.file ?? null);
    const named = diagnostic.params.named;
    const byKey = typeof named === "string" && renamedTo.has(named) ? named : undefined;
    return JSON.stringify([
      diagnostic.code,
      diagnostic.severity,
      diagnostic.target ?? null,
      file,
      names.map((name, index) => [
        name,
        name === "reference" && byKey !== undefined ? { named: byKey } : values[index],
      ]),
    ]);
  };
}
