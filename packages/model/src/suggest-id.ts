// `suggestId` (ADR-0022): the id a planner gives a new declaration that came without one, made
// from its display name the way spec §2 asks people to write ids. Compiler-free (the reserved
// words are `DSL_RESERVED_WORDS`, which a `dsl` test pins to the grammar's keywords), so the
// server's spreadsheet import (ADR-0032) gives a new row's element the id a planner would, without
// loading the compiler. `dsl` re-exports it for its planners.

import { DSL_RESERVED_WORDS } from "./dsl-keywords";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED: ReadonlySet<string> = new Set(DSL_RESERVED_WORDS);

/** The longest id `suggestId` makes from a name (before a `_2`, `_3` suffix). */
export const SUGGESTED_ID_MAX_LENGTH = 64;

/** Letters that Unicode does not decompose into a base letter and a mark, and German umlauts. */
const TRANSLITERATIONS: Readonly<Record<string, string>> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "Ae",
  Ö: "Oe",
  Ü: "Ue",
  ß: "ss",
  ẞ: "SS",
  æ: "ae",
  Æ: "Ae",
  œ: "oe",
  Œ: "Oe",
  ø: "o",
  Ø: "O",
  ł: "l",
  Ł: "L",
  đ: "d",
  Đ: "D",
  þ: "th",
  Þ: "Th",
};

/**
 * `text` with its letters written in ASCII where Unicode or German spelling allows: umlauts and
 * `ß` transliterated, composed or decomposed (`Stückliste` → `Stueckliste`, `Maß` → `Mass`),
 * compatibility forms written plainly (NFKC: the ligature `ﬁ` → `fi`, fullwidth `ＡＧ` → `AG`),
 * other accents dropped (`Café` → `Cafe`). Case and the other characters stay as written, so a
 * letter without an ASCII form (`日`) stays too. C4V-SYN-003 (`dsl`) suggests an id from it,
 * `suggestId` builds on it.
 */
export function transliterate(text: string): string {
  // Composed first: the table holds `ü`, not `u` with a combining diaeresis; compatibility forms
  // (ligatures, fullwidth letters) become their plain letters (NFKC), as in the engine's scaffold.
  return [...text.normalize("NFKC")]
    .map((char) => TRANSLITERATIONS[char] ?? char)
    .join("")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/** Which ids are taken: a set of ids, or a test. */
export type TakenIds = ReadonlySet<string> | ((id: string) => boolean);

/**
 * A free `lower_snake_case` id for a new declaration named `name` (spec §2):
 * - umlauts and `ß` are transliterated (`Einkäufer/in` → `einkaeufer_in`, `Maß` → `mass`), other
 *   accents dropped (`Café` → `cafe`);
 * - every run of other characters becomes one `_`, the result is lowercased and trimmed of `_`
 *   (`ERP-System (alt)` → `erp_system_alt`); camel case is not split (`SharePoint` →
 *   `sharepoint`), since display names are words;
 * - at most `SUGGESTED_ID_MAX_LENGTH` characters, cut at a `_` where one is close;
 * - an id that would start with a digit gets `prefix` in front (`3D-Druck` → `id_3d_druck`, or
 *   `role_3d_druck` with the prefix `role`); a name without letters or digits gives `prefix`;
 * - taken ids and reserved words (`system`, `role`, …) get `_2`, `_3`, … (`einkaeufer_2`).
 *
 * Deterministic: the same name and taken ids give the same id.
 */
export function suggestId(name: string, taken: TakenIds = new Set(), prefix = "id"): string {
  return suggestionCandidates(name, taken, prefix).at(-1) as string;
}

/**
 * The ids `suggestId(name, taken, prefix)` tries, in order, without the reserved words: the taken
 * ones, then the free one it returns (`["kunde", "kunde_2"]` when `kunde` is taken; `["key_2"]`
 * for the name `Key`, a reserved word). A planner that is written idempotent checks them for a
 * declaration an earlier plan of the same operation made: the id it suggested then is among them.
 */
export function suggestionCandidates(
  name: string,
  taken: TakenIds = new Set(),
  prefix = "id",
): string[] {
  if (!IDENTIFIER.test(prefix)) throw new Error(`the prefix ${prefix} is no identifier`);
  const isTaken = typeof taken === "function" ? taken : (id: string) => taken.has(id);
  const base = baseId(name, prefix.toLowerCase());
  const candidates: string[] = [];
  for (let suffix = 1; ; suffix++) {
    const candidate = suffix === 1 ? base : `${base}_${suffix}`;
    if (RESERVED.has(candidate)) continue;
    candidates.push(candidate);
    if (!isTaken(candidate)) return candidates;
  }
}

/** The id before collisions are resolved. */
function baseId(name: string, prefix: string): string {
  const words = transliterate(name)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
  if (words.length === 0) return prefix;
  const id = /^[0-9]/.test(words[0] ?? "") ? [prefix, ...words].join("_") : words.join("_");
  return shorten(id);
}

/** Cuts an id to `SUGGESTED_ID_MAX_LENGTH`, at the last `_` in its second half if there is one. */
function shorten(id: string): string {
  if (id.length <= SUGGESTED_ID_MAX_LENGTH) return id;
  const cut = id.slice(0, SUGGESTED_ID_MAX_LENGTH);
  const boundary = cut.lastIndexOf("_");
  return boundary >= SUGGESTED_ID_MAX_LENGTH / 2 ? cut.slice(0, boundary) : cut.replace(/_+$/, "");
}
