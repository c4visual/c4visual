/** Private deterministic matching: no language model, locale ordering or greedy fuzzy pairing. */
export const stableOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export function normalizedName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
/**
 * A literal claim (description, usage purpose) as a chat answer can carry it: whitespace runs,
 * including a text block's line breaks, become one space and the ends are trimmed. Case,
 * punctuation and wording stay literal (interview-score/4).
 */
export function literalText(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}
export interface NamedCandidate {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
}
export interface IdentityMatch {
  readonly expected: string;
  readonly actual: string;
  readonly method: "key" | "normalized_name";
}
export interface MatchingAmbiguity {
  readonly kind: string;
  readonly name: string;
  readonly expected: readonly string[];
  readonly actual: readonly string[];
}
export interface IdentityMatching {
  readonly matches: readonly IdentityMatch[];
  readonly ambiguities: readonly MatchingAmbiguity[];
  readonly unmatchedExpected: readonly string[];
  readonly unmatchedActual: readonly string[];
}
export function matchCandidates(
  expected: readonly NamedCandidate[],
  actual: readonly NamedCandidate[],
): IdentityMatching {
  const matches: IdentityMatch[] = [];
  const left = new Map(expected.map((x) => [x.id, x]));
  const right = new Map(actual.map((x) => [x.id, x]));
  if (left.size !== expected.length || right.size !== actual.length)
    throw new Error("Duplicate scoring identity");
  for (const id of [...left.keys()].sort(stableOrder)) {
    if (left.get(id)?.kind !== right.get(id)?.kind) continue;
    matches.push({ expected: id, actual: id, method: "key" });
    left.delete(id);
    right.delete(id);
  }
  const groups = new Map<
    string,
    { kind: string; name: string; expected: string[]; actual: string[] }
  >();
  for (const [side, values] of [
    ["expected", left],
    ["actual", right],
  ] as const) {
    for (const x of values.values()) {
      const name = normalizedName(x.name);
      if (!name) continue;
      const key = JSON.stringify([x.kind, name]);
      const group = groups.get(key) ?? { kind: x.kind, name, expected: [], actual: [] };
      group[side].push(x.id);
      groups.set(key, group);
    }
  }
  const ambiguities: MatchingAmbiguity[] = [];
  for (const key of [...groups.keys()].sort(stableOrder)) {
    const group = groups.get(key);
    if (!group) continue;
    group.expected.sort(stableOrder);
    group.actual.sort(stableOrder);
    if (group.expected.length === 1 && group.actual.length === 1) {
      const e = group.expected[0],
        a = group.actual[0];
      if (e === undefined || a === undefined) continue;
      matches.push({ expected: e, actual: a, method: "normalized_name" });
      left.delete(e);
      right.delete(a);
    } else if (group.expected.length > 1 || group.actual.length > 1) ambiguities.push(group);
  }
  return {
    matches: matches.sort((a, b) => stableOrder(a.expected, b.expected)),
    ambiguities,
    unmatchedExpected: [...left.keys()].sort(stableOrder),
    unmatchedActual: [...right.keys()].sort(stableOrder),
  };
}
export interface ScoreFact {
  readonly id: string;
  readonly signature: string;
}
export interface CategoryScore {
  readonly expected: number;
  readonly actual: number;
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly f1: number | null;
  readonly matches: readonly { readonly expected: string; readonly actual: string }[];
  readonly unmatchedExpected: readonly string[];
  readonly unmatchedActual: readonly string[];
  /** Only with a field layout: the unmatched claims themselves, so a miss can be diagnosed. */
  readonly unmatchedClaims?: UnmatchedClaims;
}
/**
 * Names the positions of a category's signature array. `identity` names the fields that say which
 * thing a claim is about; the others are its attributes.
 */
export interface ClaimLayout {
  readonly fields: readonly string[];
  readonly identity: readonly string[];
}
export interface UnmatchedClaim {
  readonly id: string;
  /** The scored signature by field name; actual references are already aliased to expected keys. */
  readonly claim: Readonly<Record<string, unknown>>;
}
export interface ClaimDifference {
  readonly expected: string;
  readonly actual: string;
  /** Attribute fields whose values differ; the identity fields are equal. */
  readonly fields: readonly string[];
}
export interface UnmatchedClaims {
  readonly expected: readonly UnmatchedClaim[];
  readonly actual: readonly UnmatchedClaim[];
  /** One expected and one actual unmatched claim with the same identity and no other candidate. */
  readonly differences: readonly ClaimDifference[];
}
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort(stableOrder)
      .map((k) => `${JSON.stringify(k)}:${canonical(Reflect.get(value, k))}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
};
function unmatchedClaims(
  layout: ClaimLayout,
  expected: readonly ScoreFact[],
  actual: readonly ScoreFact[],
): UnmatchedClaims {
  if (layout.identity.some((field) => !layout.fields.includes(field)))
    throw new Error("Invalid claim layout");
  const claim = (fact: ScoreFact): UnmatchedClaim => {
    const values: unknown = JSON.parse(fact.signature);
    if (!Array.isArray(values) || values.length !== layout.fields.length)
      throw new Error("Signature does not match its claim layout");
    return {
      id: fact.id,
      claim: Object.fromEntries(layout.fields.map((field, index) => [field, values[index]])),
    };
  };
  const left = expected.map(claim),
    right = actual.map(claim);
  const identity = (c: UnmatchedClaim) => canonical(layout.identity.map((f) => c.claim[f]));
  const byIdentity = (claims: readonly UnmatchedClaim[]) => {
    const groups = new Map<string, UnmatchedClaim[]>();
    for (const c of claims) groups.set(identity(c), [...(groups.get(identity(c)) ?? []), c]);
    return groups;
  };
  const rightGroups = byIdentity(right);
  const differences: ClaimDifference[] = [];
  for (const [key, group] of byIdentity(left)) {
    const e = group[0],
      a = rightGroups.get(key);
    // Several candidates on one side stay unpaired: no arbitrary pairing (as in matchCandidates).
    if (group.length !== 1 || a?.length !== 1 || !e || !a[0]) continue;
    const other = a[0];
    differences.push({
      expected: e.id,
      actual: other.id,
      fields: layout.fields.filter(
        (f) => !layout.identity.includes(f) && canonical(e.claim[f]) !== canonical(other.claim[f]),
      ),
    });
  }
  const byId = (a: UnmatchedClaim, b: UnmatchedClaim) => stableOrder(a.id, b.id);
  return {
    expected: left.sort(byId),
    actual: right.sort(byId),
    differences: differences.sort((a, b) => stableOrder(a.expected, b.expected)),
  };
}
/** Repeated statement IDs collapse; distinct claims retain multiplicity even if semantically equal. */
export function scoreFacts(
  expected: readonly ScoreFact[],
  actual: readonly ScoreFact[],
  layout?: ClaimLayout,
): CategoryScore {
  const group = (facts: readonly ScoreFact[]) => {
    const ids = new Map<string, ScoreFact>();
    for (const fact of facts) {
      const previous = ids.get(fact.id);
      if (previous && previous.signature !== fact.signature)
        throw new Error("Conflicting scoring fact identity");
      ids.set(fact.id, fact);
    }
    const groups = new Map<string, ScoreFact[]>();
    for (const fact of [...ids.values()].sort((a, b) => stableOrder(a.id, b.id))) {
      const list = groups.get(fact.signature) ?? [];
      list.push(fact);
      groups.set(fact.signature, list);
    }
    return groups;
  };
  const left = group(expected),
    right = group(actual);
  const matches: { expected: string; actual: string }[] = [],
    unmatchedExpected: ScoreFact[] = [],
    unmatchedActual: ScoreFact[] = [];
  for (const signature of [...new Set([...left.keys(), ...right.keys()])].sort(stableOrder)) {
    const e = left.get(signature) ?? [],
      a = right.get(signature) ?? [],
      count = Math.min(e.length, a.length);
    for (let index = 0; index < count; index++) {
      const expected = e[index],
        actual = a[index];
      if (expected && actual) matches.push({ expected: expected.id, actual: actual.id });
    }
    unmatchedExpected.push(...e.slice(count));
    unmatchedActual.push(...a.slice(count));
  }
  const tp = matches.length,
    fp = unmatchedActual.length,
    fn = unmatchedExpected.length;
  return {
    expected: tp + fn,
    actual: tp + fp,
    tp,
    fp,
    fn,
    precision: tp + fp === 0 ? null : tp / (tp + fp),
    recall: tp + fn === 0 ? null : tp / (tp + fn),
    f1: 2 * tp + fp + fn === 0 ? null : (2 * tp) / (2 * tp + fp + fn),
    matches: matches.sort((a, b) => stableOrder(a.expected, b.expected)),
    unmatchedExpected: unmatchedExpected.map((x) => x.id).sort(stableOrder),
    unmatchedActual: unmatchedActual.map((x) => x.id).sort(stableOrder),
    ...(layout
      ? { unmatchedClaims: unmatchedClaims(layout, unmatchedExpected, unmatchedActual) }
      : {}),
  };
}
