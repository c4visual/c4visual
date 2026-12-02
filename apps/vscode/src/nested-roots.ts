/**
 * A checkout root inside another one: a nested root belongs to its own language client
 * only, so the outer client leaves it out of its document selector, its URI converters and its
 * file events (and the outer server's `FolderWorkspace` skips it). Paths here are POSIX paths
 * relative to the outer root, as `checkoutPath` writes them. Pure: no `vscode`, so the tests check
 * the patterns against VS Code's own glob matcher.
 */

/**
 * Whether the client compares paths without case: on every platform but Linux, as VS Code
 * compares a document selector pattern's base folder with a document (`isLinux` in its glob). The
 * glob part of a pattern is matched with case on every platform, so `ownedPatterns` spells the
 * case variants of a name out.
 */
export const PATHS_IGNORE_CASE = process.platform !== "linux";

/**
 * True when `path` starts with `prefix`, without case when `ignoreCase` (lower-cased, as VS Code's
 * `startsWithIgnoreCase`). Compares the head of `path`, so a letter that lower-cases to two units
 * shifts nothing after it.
 */
export function startsWithPath(path: string, prefix: string, ignoreCase: boolean): boolean {
  const head = path.slice(0, prefix.length);
  return ignoreCase ? head.toLowerCase() === prefix.toLowerCase() : head === prefix;
}

/**
 * True when `path` is one of the `nested` roots or lies inside one, without case when
 * `ignoreCase` (the client passes `PATHS_IGNORE_CASE`).
 */
export function isInNestedRoot(
  path: string,
  nested: readonly string[],
  ignoreCase = false,
): boolean {
  return nested.some(
    (root) =>
      startsWithPath(path, root, ignoreCase) &&
      (path.length === root.length || path[root.length] === "/"),
  );
}

/**
 * The nested roots that no other one contains, unique and sorted; without case when `ignoreCase`
 * (of two spellings of one folder the first in sort order stays).
 */
export function outermostRoots(paths: readonly string[], ignoreCase = false): string[] {
  const unique = new Map<string, string>();
  for (const path of [...paths].sort()) {
    const key = ignoreCase ? path.toLowerCase() : path;
    if (!unique.has(key)) unique.set(key, path);
  }
  const roots = [...unique.values()];
  return roots.filter(
    (path) =>
      !isInNestedRoot(
        path,
        roots.filter((other) => other !== path),
        ignoreCase,
      ),
  );
}

/** A document selector pattern: `pattern` relative to the folder `base` (`""` is the root). */
export interface OwnedPattern {
  readonly base: string;
  readonly pattern: string;
}

/**
 * Glob patterns (VS Code's dialect) that together match every path under the root outside the
 * `nested` roots: `**\/*` without nested roots; otherwise, in each folder on the way to a nested
 * root, its files (`*`) and every subfolder whose name is not on the way (`<name glob>/**`).
 * VS Code's globs know no "not this name", so the names are spelled out by their letters
 * (`otherNames`), with every case variant of a letter when `ignoreCase` (VS Code then
 * gives a document whose folder differs only in case to the nested root's client, by its base, so
 * the outer patterns must not match it either). A nested root with `{` or `}` in its path stays in
 * the patterns: VS Code's glob splits a pattern at `/` by counting braces, even inside a class, so
 * such a name cannot be spelled (the converters and file events still leave it out, and the outer
 * server never reads it).
 */
export function ownedPatterns(nested: readonly string[], ignoreCase = false): OwnedPattern[] {
  const top = folder("");
  for (const path of outermostRoots(nested, ignoreCase)) {
    if (/[{}]/u.test(path)) continue;
    let current = top;
    for (const name of path.split("/")) current = subfolder(current, name, ignoreCase);
    current.nested = true;
  }
  const patterns: OwnedPattern[] = [];
  visit(top, "", patterns, ignoreCase);
  return patterns;
}

interface Folder {
  /** The name as the first nested root below it spells it. */
  readonly name: string;
  nested: boolean;
  /** By name, lower-cased when the patterns ignore case. */
  readonly children: Map<string, Folder>;
}

function folder(name: string): Folder {
  return { name, nested: false, children: new Map() };
}

function subfolder(parent: Folder, name: string, ignoreCase: boolean): Folder {
  const key = ignoreCase ? name.toLowerCase() : name;
  let child = parent.children.get(key);
  if (child === undefined) {
    child = folder(name);
    parent.children.set(key, child);
  }
  return child;
}

function byName(a: Folder, b: Folder): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function visit(node: Folder, base: string, out: OwnedPattern[], ignoreCase: boolean): void {
  if (node.nested) return;
  if (node.children.size === 0) {
    out.push({ base, pattern: "**/*" });
    return;
  }
  out.push({ base, pattern: "*" });
  const children = [...node.children.values()].sort(byName);
  const names = children.map(({ name }) => name);
  for (const glob of otherNames(names, ignoreCase)) out.push({ base, pattern: `${glob}/**` });
  for (const child of children) {
    visit(child, base === "" ? child.name : `${base}/${child.name}`, out, ignoreCase);
  }
}

/**
 * Characters a negated class leaves out besides the given ones, because VS Code copies a class
 * into its regular expression as it is: a class there also matches `/` and `\`, and a `/` cannot
 * be named in a glob class (VS Code drops it), nor can `]` after `!`. So every negated class ends
 * with the ranges `.-0` (`.`, `/`, `0`) and `\-^` (`\`, `]`, `^`), and the names that go on with
 * one of these characters (except the separators) get a class of their own.
 */
const SEPARATOR_RANGES = ".-0\\-^";
const SPARED = ["]", ".", "0", "^"] as const;

/** Characters that mean something in a glob outside a class (and blanks, which VS Code trims). */
const GLOB_SYNTAX = /[*?[\]{}\s]/u;

/** A glob matching exactly the character `char`. */
function literalChar(char: string): string {
  return GLOB_SYNTAX.test(char) ? `[${char}]` : char;
}

/**
 * A character's key without case: its lower case when that is one UTF-16 unit (VS Code compares
 * lower-cased paths), else the character itself (`İ`, a character outside the BMP).
 */
function caseKey(char: string): string {
  if (char.length !== 1) return char;
  const lower = char.toLowerCase();
  return lower.length === 1 ? lower : char;
}

/** Lower-case key → the other UTF-16 units with that key (`k` → `K` and the Kelvin sign). */
let caseTable: Map<string, string[]> | undefined;

/**
 * Every character VS Code takes for `char` when it ignores case, `char` included, sorted: the
 * units whose lower case is `char`'s (`b` → `B`, `b`; `ß` → `ß`, `ẞ`; `k` → `K`, `k`, `K`).
 */
export function caseVariants(char: string): string[] {
  if (caseTable === undefined) {
    caseTable = new Map();
    for (let code = 0; code <= 0xffff; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const unit = String.fromCharCode(code);
      const key = caseKey(unit);
      if (key === unit) continue;
      const units = caseTable.get(key);
      if (units === undefined) caseTable.set(key, [unit]);
      else units.push(unit);
    }
  }
  const key = caseKey(char);
  return [...new Set([char, key, ...(caseTable.get(key) ?? [])])].sort();
}

interface Letters {
  end: boolean;
  /** The characters this letter stands for: one, or its case variants. */
  readonly chars: readonly string[];
  readonly next: Map<string, Letters>;
}

/** A glob matching exactly one of `chars` (letters only when there are several). */
function charGlob(chars: readonly string[]): string {
  return chars.length === 1 ? literalChar(chars[0] as string) : `[${chars.join("")}]`;
}

/**
 * Glob patterns for one path segment that together match every folder name except `names`: by
 * the letters the names share, "the next letter is none of the names' next letters" (a negated
 * class), "the name ends here" where no name does, and "the name goes on" after a full name. With
 * `ignoreCase`, a letter stands for every one of its `caseVariants`, so neither a class nor the
 * shared letters match a name that differs from one of `names` only in case.
 */
export function otherNames(names: readonly string[], ignoreCase = false): string[] {
  const top: Letters = { end: false, chars: [], next: new Map() };
  for (const name of names) {
    let current = top;
    for (const char of name) {
      const key = ignoreCase ? caseKey(char) : char;
      let next = current.next.get(key);
      if (next === undefined) {
        next = { end: false, chars: ignoreCase ? caseVariants(char) : [char], next: new Map() };
        current.next.set(key, next);
      }
      current = next;
    }
    current.end = true;
  }
  const globs: string[] = [];
  spell(top, "", globs);
  return globs;
}

function spell(node: Letters, start: string, out: string[]): void {
  if (start !== "" && !node.end) out.push(start);
  const keys = [...node.next.keys()].sort();
  if (keys.length === 0) {
    out.push(`${start}?*`);
    return;
  }
  const chars = keys.flatMap((key) => (node.next.get(key) as Letters).chars);
  // `]` would close the class (the range `\-^` has it); `-` goes last, so it spans no range.
  const listed = chars.filter((char) => char !== "-" && char !== "]").join("");
  out.push(`${start}[!${listed}${SEPARATOR_RANGES}${chars.includes("-") ? "-" : ""}]*`);
  const spared = SPARED.filter((char) => !chars.includes(char));
  if (spared.length === 1) out.push(`${start}${literalChar(spared[0] as string)}*`);
  // `]` can open a class only as its first character, `^` must not be first (negation).
  else if (spared.length > 1) out.push(`${start}[${spared.join("")}]*`);
  for (const key of keys) {
    const next = node.next.get(key) as Letters;
    spell(next, `${start}${charGlob(next.chars)}`, out);
  }
}
