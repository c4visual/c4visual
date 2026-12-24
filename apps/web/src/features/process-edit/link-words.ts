/**
 * A step's links and their changes in words, pure: what the save dialog says under VERKNÜPFUNGEN
 * and the review page under "Änderungen im Ablauf". Both build words (keys, not names) and write
 * them here, so a link reads the same before and after it is sent. The one difference is `via`: the
 * save dialog says the interfaces as they stand now (`viaNow`, `viaNone`), the review what came and
 * went (`viaAdded`, `viaRemoved`). The builders are records over `StepLinkField` and the texts
 * switch over every word: a new link field compiles only once it has its words.
 */
import type { Translate } from "../views/names";
import {
  STEP_LINK_FIELD_NAMES,
  type StepLinkField,
  type StepLinkValue,
  sameLinkField,
} from "./link-options";

/** What a step links, for "verknüpft mit …" and "Verknüpfung mit … entfernt". Keys, not names. */
export type LinkWord =
  | { readonly kind: "system"; readonly key: string }
  | { readonly kind: "manual" }
  | { readonly kind: "reads" | "writes" | "via"; readonly keys: readonly string[] }
  | { readonly kind: "role"; readonly key: string }
  /** The process that describes the step (`calls`, ADR-0048). */
  | { readonly kind: "calls"; readonly key: string };

/** How a kept task's links changed ("liest jetzt auch Kundenstamm"). Keys, not names. */
export type ChangeWord =
  | { readonly kind: "systemNow"; readonly key: string }
  | { readonly kind: "systemNone" }
  | { readonly kind: "manualNow" }
  | {
      readonly kind:
        | "readsAdded"
        | "readsRemoved"
        | "writesAdded"
        | "writesRemoved"
        | "viaAdded"
        | "viaRemoved"
        | "viaNow";
      readonly keys: readonly string[];
    }
  | { readonly kind: "viaNone" }
  | { readonly kind: "roleNow"; readonly key: string }
  | { readonly kind: "roleNone" }
  | { readonly kind: "callsNow"; readonly key: string }
  | { readonly kind: "callsNone" }
  /** A step for the task is new: what it links. */
  | { readonly kind: "linked"; readonly links: readonly LinkWord[] }
  /** The task's step is gone: it is no longer linked. */
  | { readonly kind: "unlinked" };

/** How the words name what they link. */
export interface LinkNames {
  readonly system: (key: string) => string;
  readonly element: (key: string) => string;
}

function listWord(kind: "reads" | "writes" | "via", keys: readonly string[]): LinkWord[] {
  return keys.length === 0 ? [] : [{ kind, keys }];
}

const LINK_WORDS: Readonly<Record<StepLinkField, (links: StepLinkValue) => readonly LinkWord[]>> = {
  system: ({ system }) => (system === undefined ? [] : [{ kind: "system", key: system }]),
  manual: ({ system, manual }) => (system === undefined && manual ? [{ kind: "manual" }] : []),
  reads: ({ reads }) => listWord("reads", reads),
  writes: ({ writes }) => listWord("writes", writes),
  via: ({ via }) => listWord("via", via),
  performer: ({ performer }) => (performer === undefined ? [] : [{ kind: "role", key: performer }]),
  calls: ({ calls }) => (calls === undefined ? [] : [{ kind: "calls", key: calls }]),
};

/** What a step links: system (or "ohne IT"), data, interfaces, role, process. */
export function linkWords(links: StepLinkValue): LinkWord[] {
  return STEP_LINK_FIELD_NAMES.flatMap((field) => LINK_WORDS[field](links));
}

function itemWords(
  more: "readsAdded" | "writesAdded",
  fewer: "readsRemoved" | "writesRemoved",
  before: readonly string[],
  after: readonly string[],
): ChangeWord[] {
  const plus = after.filter((key) => !before.includes(key));
  const minus = before.filter((key) => !after.includes(key));
  return [
    ...(plus.length === 0 ? [] : [{ kind: more, keys: plus }]),
    ...(minus.length === 0 ? [] : [{ kind: fewer, keys: minus }]),
  ];
}

const STEP_CHANGE_WORDS: Readonly<
  Record<StepLinkField, (before: StepLinkValue, after: StepLinkValue) => readonly ChangeWord[]>
> = {
  // The system and "ohne IT" are one sentence.
  system: (before, after) => {
    if (sameLinkField("system", before, after) && sameLinkField("manual", before, after)) return [];
    if (after.system !== undefined) return [{ kind: "systemNow", key: after.system }];
    return [{ kind: after.manual ? "manualNow" : "systemNone" }];
  },
  manual: () => [],
  reads: (before, after) => itemWords("readsAdded", "readsRemoved", before.reads, after.reads),
  writes: (before, after) => itemWords("writesAdded", "writesRemoved", before.writes, after.writes),
  via: (before, after) => {
    if (JSON.stringify(before.via) === JSON.stringify(after.via)) return [];
    return [after.via.length > 0 ? { kind: "viaNow", keys: after.via } : { kind: "viaNone" }];
  },
  performer: (before, after) => {
    if (before.performer === after.performer) return [];
    return [
      after.performer === undefined
        ? { kind: "roleNone" }
        : { kind: "roleNow", key: after.performer },
    ];
  },
  calls: (before, after) => {
    if (before.calls === after.calls) return [];
    return [
      after.calls === undefined ? { kind: "callsNone" } : { kind: "callsNow", key: after.calls },
    ];
  },
};

/** How the links of a step changed from `before` to `after`, as the save dialog lists it. */
export function stepChangeWords(before: StepLinkValue, after: StepLinkValue): ChangeWord[] {
  return STEP_LINK_FIELD_NAMES.flatMap((field) => STEP_CHANGE_WORDS[field](before, after));
}

function namesOf(keys: readonly string[], names: LinkNames): string {
  return keys.map(names.element).join(", ");
}

/** One link of a step in words: the system, "ohne IT (von Hand)", "liest …", "Rolle …". */
export function linkText(word: LinkWord, names: LinkNames, t: Translate): string {
  switch (word.kind) {
    case "system":
      return names.system(word.key);
    case "manual":
      return t("processEdit.link.manual");
    case "reads":
    case "writes":
    case "via":
      return t(`processEdit.saveDialog.${word.kind}`, { names: namesOf(word.keys, names) });
    case "role":
    case "calls":
      return t(`processEdit.saveDialog.${word.kind}`, { name: names.element(word.key) });
  }
}

/** "ERP · Vertrieb (liest Kundenauftrag)": the system, the rest in parentheses. */
export function linkPhrase(links: readonly LinkWord[], names: LinkNames, t: Translate): string {
  const words = links.map((word) => linkText(word, names, t));
  const [first, ...rest] = words;
  if (first === undefined) return "";
  const head = links[0]?.kind === "system" || links[0]?.kind === "manual";
  if (!head) return words.join(", ");
  return rest.length === 0 ? first : `${first} (${rest.join(", ")})`;
}

/** One link change in words ("liest jetzt auch Kundenstamm"). */
export function changeText(word: ChangeWord, names: LinkNames, t: Translate): string {
  switch (word.kind) {
    case "systemNow":
      return t("processEdit.saveDialog.systemNow", { system: names.system(word.key) });
    case "systemNone":
    case "manualNow":
    case "viaNone":
    case "roleNone":
    case "callsNone":
      return t(`processEdit.saveDialog.${word.kind}`);
    case "readsAdded":
    case "readsRemoved":
    case "writesAdded":
    case "writesRemoved":
    case "viaNow":
      return t(`processEdit.saveDialog.${word.kind}`, { names: namesOf(word.keys, names) });
    case "viaAdded":
    case "viaRemoved":
      return t(`proposals.review.process.${word.kind}`, { names: namesOf(word.keys, names) });
    case "roleNow":
    case "callsNow":
      return t(`processEdit.saveDialog.${word.kind}`, { name: names.element(word.key) });
    case "linked":
      return t("proposals.review.process.linked", { links: linkPhrase(word.links, names, t) });
    case "unlinked":
      return t("proposals.review.process.unlinked");
  }
}
