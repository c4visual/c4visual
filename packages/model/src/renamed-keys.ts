import type { RenamedKeys } from "./diagnostics-delta";
import { compareStrings, type ElementKey, parseElementKey } from "./keys";
import type { CompanyModel, ModelElement } from "./model";

/**
 * Why a `renamedKeys` pair is no genuine rename (`renamedKeysProblem`), in the order the checks
 * run. Stable names: the server answers them in `details.check` and tests pin them.
 */
export const RENAMED_KEY_CHECKS = [
  /** `from` is not declared before the change: nothing was there to rename. */
  "from-not-declared",
  /** `from` is still declared after the change: the old declaration did not go away. */
  "from-still-declared",
  /** `to` is not declared after the change: the rename produced nothing. */
  "to-not-declared",
  /** `to` was declared before the change already: the rename would merge into another element. */
  "to-declared-before",
  /** `from` and `to` differ in namespace or element kind (a system renamed into a module). */
  "kind-changed",
  /** Another `from` renames to the same `to`: the map is not injective. */
  "not-injective",
  /** A part (`x.y`) does not follow its path owner: the owner's pair, or the owner kept. */
  "owner-not-followed",
] as const;

export type RenamedKeyCheck = (typeof RENAMED_KEY_CHECKS)[number];

/** The first pair of a `renamedKeys` map that is no genuine rename, and the check it fails. */
export interface RenamedKeyProblem {
  readonly from: ElementKey;
  readonly to: ElementKey;
  readonly check: RenamedKeyCheck;
}

/**
 * Checks that every pair of `renamedKeys` is a genuine rename from the model `before` a change to
 * the model `after` it (ADR-0021: renamed keys come from the planners and the rename refactoring
 * only), so a map nobody planned cannot make a new finding look inherited in `diagnosticsDelta`.
 * A pair `from → to` holds only when
 *
 * 1. `from` is declared in `before` and not in `after` (the old declaration is gone),
 * 2. `to` is declared in `after` and not in `before` (the new key is new),
 * 3. both are of the same namespace and element kind,
 * 4. no other pair renames to the same `to` (the map is injective), and
 * 5. a part follows its path owner (`ns:a` for `ns:a.b`, when declared on that side): when the
 *    owner of `from` is renamed too, `to` lies under the owner's new key (its last segment may
 *    change: the editor composes an F2 of `erp.x` to `y` and one of `erp` to `sap` into
 *    `erp.x → sap.y`); otherwise `to` has the same owner as `from` (none on both sides for a top-level or
 *    department-scoped element, whose owner is a department in `org`).
 *
 * The F2 rename (`renameDeclaration`, parts included) and `promoteLocal`
 * (`element:<department>.x` → `element:x`, parts included) satisfy all five. `mapLocal`
 * (`{ local → an existing target }`) does not (rule 2) and is no client input: callers run this on
 * client-supplied maps only (the server's editor saves and proposal writes, and the review/merge
 * gate's `renamedKeysOf` on a client's composed trailer chain); a planner's pairs only as
 * owner context there, never refused. A swap (`a → b`, `b → a`) fails rule 1, and
 * deleting `b` while renaming `a` to `b` in one change fails rule 2 (split the change).
 *
 * `undefined` when every pair holds; else the first failing pair by `from` (code-unit order), so
 * the answer is deterministic. Pure.
 */
export function renamedKeysProblem(
  before: CompanyModel,
  after: CompanyModel,
  renamedKeys: RenamedKeys,
): RenamedKeyProblem | undefined {
  const pairs = Object.entries(renamedKeys).sort(([a], [b]) => compareStrings(a, b)) as [
    ElementKey,
    ElementKey,
  ][];
  const declaredBefore = (key: string) => Object.hasOwn(before.elements, key);
  const declaredAfter = (key: string) => Object.hasOwn(after.elements, key);
  const firstFrom = new Map<string, string>();
  for (const [from, to] of pairs) if (!firstFrom.has(to)) firstFrom.set(to, from);

  for (const [from, to] of pairs) {
    const fail = (check: RenamedKeyCheck): RenamedKeyProblem => ({ from, to, check });
    if (!declaredBefore(from)) return fail("from-not-declared");
    if (declaredAfter(from)) return fail("from-still-declared");
    if (!declaredAfter(to)) return fail("to-not-declared");
    if (declaredBefore(to)) return fail("to-declared-before");
    const old = parseElementKey(from);
    const now = parseElementKey(to);
    if (old === undefined || now === undefined) return fail("kind-changed");
    if (
      old.namespace !== now.namespace ||
      before.elements[from]?.kind !== after.elements[to]?.kind
    ) {
      return fail("kind-changed");
    }
    if (firstFrom.get(to) !== from) return fail("not-injective");

    const fromOwner = ownerOf(old.namespace, old.segments, declaredBefore);
    const toOwner = ownerOf(now.namespace, now.segments, declaredAfter);
    if (fromOwner !== undefined && Object.hasOwn(renamedKeys, fromOwner)) {
      const ownerTo = renamedKeys[fromOwner as ElementKey];
      if (ownerTo !== toOwner) return fail("owner-not-followed");
    } else if (fromOwner !== toOwner) {
      return fail("owner-not-followed");
    }
  }
  return undefined;
}

/** The key of a path's owner (the path without its last segment) when `declared` holds it. */
function ownerOf(
  namespace: string,
  segments: readonly string[],
  declared: (key: string) => boolean,
): string | undefined {
  if (segments.length < 2) return undefined;
  const owner = `${namespace}:${segments.slice(0, -1).join(".")}`;
  return declared(owner) ? owner : undefined;
}

/**
 * The git trailer that records a commit's renamed keys, one `<from> -> <to>` per renamed key
 * (ADR-0021): the server writes it on the commits of a save, and a comparison of two refs reads
 * it back (`GitWorkspace.trailersBetween`) for {@link renamedKeysOf}.
 */
export const RENAMED_KEY_TRAILER = "C4visual-Renamed-Key";

/** A `C4visual-Renamed-Key` value: two keys without spaces around one arrow. */
const RENAMED_KEY_VALUE = /^(\S+) -> (\S+)$/;

/** One commit's `C4visual-Renamed-Key` values for {@link renamedKeysOf}. */
export interface RenameCommit {
  /** The trailer values, in message order. */
  readonly values: readonly string[];
  /**
   * Planned from edit operations: the planner's renamed keys (ADR-0022), which may map a local
   * element onto one that exists already (`mapLocal`). Otherwise a change set from files, whose
   * renamed keys a client named.
   */
  readonly planned: boolean;
}

/**
 * The renamed keys of a run of commits, from the values of their `C4visual-Renamed-Key` trailers
 * (`GitWorkspace.trailersBetween`, oldest first, one entry per commit): key before the first
 * commit → key after the last, for the keys `input` declares (the model of the compile the gate
 * maps from). One commit's renames happen at once (one plan); the next commit's apply to the keys
 * the earlier ones produced, so `erp -> sap` then `sap -> s4` is `erp -> s4`. A key renamed back
 * is left out, as is a rename of a key the input does not declare, or one an earlier commit
 * renamed away (a key created meanwhile is no rename of the input). A malformed value (the app
 * never writes one) is skipped. Sorted by the key before (ADR-0021).
 *
 * A trailer is no proof of a rename: a client names the `renamedKeys` of a save. So a
 * composed `from -> to` counts only when the two compiles the gate compares, `input` and `output`,
 * agree with it, by the one rename rule of every save: {@link renamedKeysProblem}
 * (the old key gone, the new key new, one namespace and kind, the map injective, a part
 * following its owner). The composed pairs of a chain with a commit that was not planned (a
 * client named its renamed keys) are checked together, with the planned pairs as context (a
 * part's owner may be renamed by an operation); a pair the checker refuses maps nothing, so the
 * findings on it count as introduced, and the other pairs still map. Every pair sharing the `to`
 * of a pair refused as `not-injective` is refused with it (none of them is a rename of `to`). A
 * chain planned from operations only keeps its own exception: it maps when `from` is gone and
 * `to` declared after.
 *
 * A map (a planned pair onto a key some element has at that commit: a `mapLocal`, which rule 2
 * of the checker refuses) renames nothing: its target keeps its own chain, so a later rename of
 * the target is still a rename of the input key, and the map is neither context nor a competitor
 * in the injectivity check of the client's pairs. From the map on, the mapped chain moves with its
 * target; it maps when `from` is gone and `to` declared after, and either only planned commits
 * moved it or the target's own chain maps onto the same `to`. So a map and a rename of its target
 * both end on the target's new key (`diff` applies the rename, `renamesOf`).
 */
export function renamedKeysOf(
  commits: readonly RenameCommit[],
  input: CompanyModel,
  output: CompanyModel,
): RenamedKeys {
  const declaredBefore = (key: string) => Object.hasOwn(input.elements, key);
  const declaredAfter = (key: string) => Object.hasOwn(output.elements, key);
  /**
   * Key before → key after, whether every commit that renamed it was planned, and whether a
   * planned commit mapped it onto a key that was live at that commit (a `mapLocal`).
   */
  const composed = new Map<
    string,
    { readonly to: string; readonly planned: boolean; readonly mapped: boolean }
  >();
  for (const { values, planned } of commits) {
    const step = new Map<string, string>();
    for (const value of values) {
      const match = RENAMED_KEY_VALUE.exec(value);
      if (match !== null) step.set(match[1] as string, match[2] as string);
    }
    if (step.size === 0) continue;
    const current = new Set([...composed.values()].map((entry) => entry.to));
    /** A key an element has before this commit: an input key not renamed away, or a produced one. */
    const live = (key: string) => current.has(key) || (declaredBefore(key) && !composed.has(key));
    /** A planned pair onto a key that stays live through this commit maps; it renames nothing. */
    const maps = (to: string) => planned && live(to) && !step.has(to);
    // A map's target keeps its own element, so a later commit may still rename it.
    const produced = new Set(
      [...composed.values()].filter((entry) => !entry.mapped).map((entry) => entry.to),
    );
    for (const [from, entry] of composed) {
      const to = step.get(entry.to);
      if (to !== undefined) {
        composed.set(from, {
          to,
          planned: entry.planned && planned,
          mapped: entry.mapped || maps(to),
        });
      }
    }
    for (const [from, to] of step) {
      if (declaredBefore(from) && !composed.has(from) && !produced.has(from)) {
        composed.set(from, { to, planned, mapped: maps(to) });
      }
    }
  }

  /** The planned chains that rename: their own endpoint rule. */
  const planned = new Map<string, string>();
  /** The chains with a client's commit: `renamedKeysProblem`. */
  const named = new Map<string, string>();
  /** The chains a planned commit mapped onto another element. */
  const mapped = new Map<string, { readonly to: string; readonly planned: boolean }>();
  for (const [from, entry] of composed) {
    if (from === entry.to) continue;
    if (entry.mapped) mapped.set(from, entry);
    else if (!entry.planned) named.set(from, entry.to);
    else if (!declaredAfter(from) && declaredAfter(entry.to)) planned.set(from, entry.to);
  }
  const accepted = genuineRenames(input, output, named, planned);
  // After its map a chain moves with its target: it holds when only planned commits moved it, or
  // when the target's own chain is a rename that holds and ends on the same key.
  const renamedTo = new Set([...planned.values(), ...accepted.values()]);
  const maps: [string, string][] = [];
  for (const [from, { to, planned: allPlanned }] of mapped) {
    if (!declaredAfter(from) && declaredAfter(to) && (allPlanned || renamedTo.has(to))) {
      maps.push([from, to]);
    }
  }
  const entries = [...planned, ...accepted, ...maps].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return Object.fromEntries(entries) as RenamedKeys;
}

/**
 * The pairs of `named` that `renamedKeysProblem` accepts from `input` to `output`, checked with
 * the pairs of `planned` as context: refuses the first failing pair (every named pair sharing its
 * `to` for `not-injective`) and checks the rest again, until none fails. A failing planned pair
 * (a `mapLocal`) only leaves the context; it maps by its own rule. Deterministic: the checker
 * answers the first failing pair by `from`.
 */
function genuineRenames(
  input: CompanyModel,
  output: CompanyModel,
  named: ReadonlyMap<string, string>,
  planned: ReadonlyMap<string, string>,
): Map<string, string> {
  const accepted = new Map(named);
  const context = new Map(planned);
  while (accepted.size > 0) {
    const pairs = Object.fromEntries([...context, ...accepted]) as RenamedKeys;
    const problem = renamedKeysProblem(input, output, pairs);
    if (problem === undefined) break;
    const { from, to, check } = problem;
    if (check === "not-injective") {
      for (const [key, target] of [...accepted]) if (target === to) accepted.delete(key);
      for (const [key, target] of [...context]) if (target === to) context.delete(key);
    } else if (accepted.get(from) === to) {
      accepted.delete(from);
    } else {
      context.delete(from);
    }
  }
  return accepted;
}

/**
 * The renames from `before` to `after` when `backward` renamed merge-base keys into `before` and
 * `forward` renamed merge-base keys into `after`: each `before` key back to its merge-base key,
 * then forward. A pair counts only when it applies as `diff` applies it (`applyingRenames`): its
 * old key declared in `before`, its new key in `after` and not in `before`, unless an applying
 * pair renames that key away. Sorted by the old key.
 *
 * A backward pair whose `before` key the merge base declared already is a map (`mapLocal`) and
 * cannot be undone: it is no rename of that key, so it is left out (else the catalog element it
 * maps onto would read as renamed back into the local). Several backward pairs onto one `before`
 * key are a map onto an element renamed too (a local mapped onto `erp`, then `erp` renamed to
 * `sap`): only the rename is undone, the pair whose merge-base element is as `local` as the
 * `before` one (`diff`'s rule for one new key); when that does not single one out, none is.
 */
export function composeRenames(
  backward: RenamedKeys,
  forward: RenamedKeys,
  before: CompanyModel,
  after: CompanyModel,
  mergeBase: CompanyModel,
): RenamedKeys {
  const declared = (model: CompanyModel, key: string) => Object.hasOwn(model.elements, key);
  const pairs = new Map<string, string>();
  const renamedBack = new Set<string>();
  /** `before` key → the merge-base keys renamed or mapped into it. */
  const origins = new Map<string, string[]>();
  for (const [origin, inBefore] of Object.entries(backward) as [string, string][]) {
    renamedBack.add(origin);
    if (declared(mergeBase, inBefore)) continue;
    const list = origins.get(inBefore);
    if (list === undefined) origins.set(inBefore, [origin]);
    else list.push(origin);
  }
  const local = (model: CompanyModel, key: string) =>
    (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key]?.provenance.local;
  for (const [inBefore, list] of origins) {
    const renamed =
      list.length === 1
        ? list
        : list.filter((origin) => local(mergeBase, origin) === local(before, inBefore));
    if (renamed.length !== 1) continue;
    const origin = renamed[0] as string;
    pairs.set(inBefore, (forward as Record<string, string>)[origin] ?? origin);
  }
  for (const [origin, inAfter] of Object.entries(forward) as [string, string][]) {
    if (!renamedBack.has(origin) && !pairs.has(origin)) pairs.set(origin, inAfter);
  }
  const candidates = [...pairs].filter(
    ([old, next]) => old !== next && declared(before, old) && declared(after, next),
  );
  const applying = applyingRenames(candidates, (key) => declared(before, key));
  return Object.fromEntries(
    [...applying].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ) as RenamedKeys;
}

/**
 * The pairs of `candidates` that apply as renames: those whose new key `before` lacks, then, until
 * none is added, those whose new key `before` declares but an applying pair renames away (its old
 * key is consumed). So two histories that converge on one key both apply: `a → x` on one side and
 * `b → x` on the other compose to `x → a` and `b → x`, and the element `after` has under `x` is
 * the one `before` has under `b`, not a new one. A swap without such an anchor (`a → b`, `b → a`)
 * applies nothing. `diff` applies renames by the same rule (`renamesOf`).
 */
function applyingRenames(
  candidates: Iterable<readonly [string, string]>,
  declaredBefore: (key: string) => boolean,
): Map<string, string> {
  const pending = [...candidates];
  const applying = new Map<string, string>();
  const consumed = new Set<string>();
  let added = true;
  while (added) {
    added = false;
    for (const [old, next] of pending) {
      if (applying.has(old) || (declaredBefore(next) && !consumed.has(next))) continue;
      applying.set(old, next);
      consumed.add(old);
      added = true;
    }
  }
  return applying;
}
