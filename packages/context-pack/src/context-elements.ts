// What the contexts for the AI share (the review of a value stream, the test cases of a process): the systems,
// interfaces and data around the steps as plain entries by key, and the names of every key.

import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type ElementKey,
  type InterfaceKey,
  isElementKey,
  type LandscapeKey,
  type OrgKey,
} from "@c4visual/model";

export interface ReviewSystem {
  readonly key: LandscapeKey;
  readonly name: string;
  readonly kind: string;
  readonly category?: string;
  readonly level?: string;
  readonly owner?: OrgKey;
  readonly local?: true;
  readonly external?: true;
}

export interface ReviewInterface {
  readonly key: InterfaceKey;
  readonly name: string;
  readonly source: LandscapeKey;
  readonly target: LandscapeKey;
  readonly protocol?: string;
  readonly trigger?: string;
  readonly carries?: readonly DataKey[];
  readonly local?: true;
}

export interface ReviewData {
  readonly key: DataKey;
  readonly name: string;
  readonly kind: string;
  /** Master data and groups: the declared leading systems (exactly one is valid). */
  readonly leading?: readonly LandscapeKey[];
  /** Transaction data: the system it originates in. */
  readonly origin?: LandscapeKey;
}

export function sortedKeys<K extends ElementKey>(keys: Iterable<K>): K[] {
  return [...new Set(keys)].sort(compareElementKeys);
}

/** `value` without its empty entries: empty lists and `undefined` are left out. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, item]) => item !== undefined && !(Array.isArray(item) && item.length === 0),
    ),
  ) as T;
}

/** The interfaces of `keys`, by key. Adds their ends to `systems` and what they carry to `data`. */
export function interfaceEntries(
  model: CompanyModel,
  keys: Iterable<InterfaceKey>,
  systems: Set<LandscapeKey>,
  data: Set<DataKey>,
): ReviewInterface[] {
  return sortedKeys(keys).flatMap((key) => {
    const found = model.elements[key];
    if (found?.kind !== "interface") return [];
    systems.add(found.source);
    systems.add(found.target);
    for (const carried of found.carries) data.add(carried);
    return [
      compact<ReviewInterface>({
        key,
        name: found.name,
        source: found.source,
        target: found.target,
        protocol: found.protocol,
        trigger:
          found.trigger === undefined
            ? undefined
            : found.trigger.kind === "schedule"
              ? `schedule ${found.trigger.schedule}`
              : found.trigger.kind,
        carries: [...found.carries],
        local: found.provenance.local ? true : undefined,
      }),
    ];
  });
}

/** The landscape elements of `keys`, by key. */
export function systemEntries(model: CompanyModel, keys: Iterable<LandscapeKey>): ReviewSystem[] {
  return sortedKeys(keys).flatMap((key) => {
    const found = model.elements[key];
    if (found === undefined) return [];
    const kind = found.kind;
    return [
      compact<ReviewSystem>({
        key,
        name: found.name,
        kind,
        category: kind === "system" ? found.category : undefined,
        level: levelOf(found),
        owner: kind === "system" ? found.owner : undefined,
        local: found.provenance.local ? true : undefined,
        external: kind === "system" && found.external ? true : undefined,
      }),
    ];
  });
}

/** The data of `keys`, by key. */
export function dataEntries(model: CompanyModel, keys: Iterable<DataKey>): ReviewData[] {
  return sortedKeys(keys).flatMap((key) => {
    const found = model.elements[key];
    if (found === undefined) return [];
    if (found.kind === "masterData" || found.kind === "attributeGroup") {
      return [
        compact<ReviewData>({
          key,
          name: found.name,
          kind: found.kind,
          leading: [...found.leadingSystems],
        }),
      ];
    }
    if (found.kind === "transactionData") {
      return [
        compact<ReviewData>({ key, name: found.name, kind: found.kind, origin: found.origin }),
      ];
    }
    return [];
  });
}

/** The ISA-95 level of a landscape element that has one, as text. */
function levelOf(element: object): string | undefined {
  const level = (element as { readonly level?: unknown }).level;
  return level === undefined || level === null ? undefined : String(level);
}

/** The display name of every element whose key stands anywhere in `body`, by key. */
export function namesIn(model: CompanyModel, body: unknown): Readonly<Record<string, string>> {
  const keys = new Set<string>();
  collectKeys(body, keys);
  return Object.fromEntries(
    [...keys]
      .filter((key) => model.elements[key as ElementKey] !== undefined)
      .sort((a, b) => compareElementKeys(a as ElementKey, b as ElementKey))
      .map((key) => [key, model.elements[key as ElementKey]?.name ?? key]),
  );
}

/** Every element key in `value`, deep; a finding's `message` and a document's `text` are text, not keys. */
function collectKeys(value: unknown, into: Set<string>): void {
  if (typeof value === "string") {
    if (isElementKey(value)) into.add(value);
  } else if (Array.isArray(value)) for (const item of value) collectKeys(item, into);
  else if (value !== null && typeof value === "object")
    for (const [name, item] of Object.entries(value))
      if (name !== "message" && name !== "text") collectKeys(item, into);
}
