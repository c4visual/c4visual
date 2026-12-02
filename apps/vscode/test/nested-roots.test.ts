// A checkout root inside another one: every `.c4v` under the roots reaches exactly one
// client's document selector, the innermost root's, checked with VS Code's own matcher (Monaco's
// `score`, what `languages.match` runs); the selector is the plain `**/*` without nested roots.
// Both ways VS Code matches: on Windows and macOS a pattern's base folder in any case (the
// glob part with case), on Linux everything with case. The matcher reads the platform from
// Monaco's `isLinux`, so each way gets its own copy of the matcher with that flag set; the
// client's patterns are made for the same way (`ignoreCase`). `vscode` is test/vscode-stub.ts
// (vscode-uri, VS Code's own Uri).
import type { score as Score } from "monaco-editor/editor/common/languageSelector";
import { beforeAll, describe, expect, test, vi } from "vitest";
import * as vscode from "vscode";
import { checkoutClientOptions } from "../src/client-options";
import { LANGUAGE_ID } from "../src/index";
import {
  caseVariants,
  otherNames,
  outermostRoots,
  ownedPatterns,
  PATHS_IGNORE_CASE,
} from "../src/nested-roots";

const ROOTS = ["file:///c%3A/Users/Anna%20Weber/Firma%20Repo", "file:///home/architektur/repo"];

/** VS Code's matcher as it runs on Linux (`isLinux`) or on Windows and macOS. */
async function matcher(isLinux: boolean): Promise<typeof Score> {
  vi.resetModules();
  vi.doMock("monaco-editor/base/common/platform", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    isLinux,
  }));
  const { score } = await import("monaco-editor/editor/common/languageSelector");
  vi.doUnmock("monaco-editor/base/common/platform");
  return score;
}

interface LspFilter {
  readonly scheme: string;
  readonly language: string;
  readonly pattern: { readonly baseUri: string; readonly pattern: string };
}

/** The selector of the client for `root` among `roots`, as VS Code's matcher takes it. */
function selectorOf(root: vscode.Uri, roots: readonly vscode.Uri[], ignoreCase: boolean) {
  const { options } = checkoutClientOptions(root, "en", roots, ignoreCase);
  const converters = options.uriConverters;
  if (converters === undefined) throw new Error("no URI converters");
  const filters = options.documentSelector as readonly LspFilter[];
  return filters.map(({ scheme, language, pattern }) => ({
    scheme,
    language,
    // vscode-languageclient takes the base through protocol2Code, VS Code matches its fsPath.
    pattern: { base: converters.protocol2Code(pattern.baseUri).fsPath, pattern: pattern.pattern },
  }));
}

/** `name` with each letter in another case: the last of its other `caseVariants` (`k` → `K`). */
function otherCase(name: string): string {
  return [...name]
    .map(
      (char) =>
        caseVariants(char)
          .filter((variant) => variant !== char)
          .at(-1) ?? char,
    )
    .join("");
}

/**
 * Folder names near `name`: itself, one letter shorter or different, either of these longer by a
 * letter, by one of the characters a class has to spare (`.0]^`) or by `-` and a blank, and the
 * name in other cases (upper case, the first letter's other case, every letter's).
 */
function namesNear(name: string): string[] {
  const chars = [...name];
  const shorter = chars.slice(0, -1).join("");
  const other = `${shorter}${chars.at(-1) === "z" ? "y" : "z"}`;
  const longer = [name, shorter].flatMap((stem) =>
    ["x", ".", "0", "]", "^", "-", " "].map((char) => `${stem}${char}`),
  );
  const cases = [
    name.toUpperCase(),
    `${otherCase(chars[0] ?? "")}${chars.slice(1).join("")}`,
    otherCase(name),
    `${otherCase(name)}x`,
  ];
  return [name, shorter, other, `x${name}`, ".git", "zz", ...longer, ...cases].filter(
    (candidate) => candidate !== "",
  );
}

/** Paths next to and inside every nested root, level by level. */
function candidatePaths(nested: readonly string[]): string[] {
  const paths = new Set(["x.c4v", "zz/x.c4v"]);
  for (const root of nested) {
    const segments = root.split("/");
    for (const [index, segment] of segments.entries()) {
      for (const name of namesNear(segment)) {
        const folder = [...segments.slice(0, index), name].join("/");
        for (const path of [`${folder}.c4v`, `${folder}/x.c4v`, `${folder}/deep/x.c4v`]) {
          paths.add(path);
        }
      }
    }
  }
  return [...paths].sort();
}

/** The innermost of `nested` (and `""`, the outer root) that holds `path`, in any case or not. */
function owner(path: string, nested: readonly string[], ignoreCase: boolean): string {
  const fold = (text: string) => (ignoreCase ? text.toLowerCase() : text);
  return ["", ...nested]
    .filter((root) => root === "" || fold(path).startsWith(`${fold(root)}/`))
    .sort((a, b) => b.length - a.length)[0] as string;
}

const CASES: Record<string, readonly string[]> = {
  "one nested root": ["b"],
  "deeper and doubly nested roots": ["examples/zweite", "examples/zweite/inner", "tools/alt repo"],
  "names that start with another's": ["b", "b2", "dept", "dept-alt", "de/x", "d"],
  "spaces, umlauts and glob characters": [
    "qualität und test/prüfung",
    "a.b",
    "0x",
    "^up",
    "x]y",
    "[z]",
    " lead",
    "-dash",
    "c!d",
    "e*f?",
    // After `k` a class spares only `^`, after `m` nothing.
    "k.",
    "k0",
    "k]",
    "m.",
    "m0",
    "m]",
    "m^",
  ],
  // `k` is also the Kelvin sign's lower case, `ß` the capital sharp s's.
  "letters in other cases": ["Kraft/straße", "Abc", "aBd", "Ärger"],
};

const MODES = [
  { title: "on Windows and macOS", isLinux: false },
  { title: "on Linux", isLinux: true },
] as const;

describe("nested checkout roots", () => {
  const scores = new Map<boolean, typeof Score>();

  beforeAll(async () => {
    for (const { isLinux } of MODES) scores.set(isLinux, await matcher(isLinux));
  });

  test("a root without nested roots selects **/* under it", () => {
    expect(ownedPatterns([])).toEqual([{ base: "", pattern: "**/*" }]);
    expect(ownedPatterns([], true)).toEqual([{ base: "", pattern: "**/*" }]);
    const root = vscode.Uri.parse(ROOTS[0] as string);
    for (const roots of [[], [root], [root, vscode.Uri.parse(ROOTS[1] as string)]]) {
      expect(checkoutClientOptions(root, "en", roots).options.documentSelector).toEqual([
        {
          scheme: "file",
          language: LANGUAGE_ID,
          pattern: { baseUri: ROOTS[0], pattern: "**/*" },
        },
      ]);
    }
  });

  test("only the outermost nested roots count", () => {
    expect(outermostRoots(["b/c", "b", "a/b", "b", "bc"])).toEqual(["a/b", "b", "bc"]);
    expect(outermostRoots(["B/c", "b", "A/b", "a/B"])).toEqual(["A/b", "B/c", "a/B", "b"]);
    expect(outermostRoots(["B/c", "b", "A/b", "a/B"], true)).toEqual(["A/b", "b"]);
  });

  test("the client ignores case everywhere but on Linux, as VS Code matches a base folder", () => {
    expect(PATHS_IGNORE_CASE).toBe(process.platform !== "linux");
  });

  for (const { title: mode, isLinux } of MODES) {
    for (const [title, nested] of Object.entries(CASES)) {
      test(`a .c4v reaches the selector of the innermost root only ${mode}: ${title}`, () => {
        const score = scores.get(isLinux) as typeof Score;
        const ignoreCase = !isLinux;
        for (const rootUri of ROOTS) {
          const outer = vscode.Uri.parse(rootUri);
          const roots = [
            outer,
            ...nested.map((path) => vscode.Uri.joinPath(outer, ...path.split("/"))),
          ];
          const selectors = new Map(
            ["", ...nested].map((path, index) => [
              path,
              selectorOf(roots[index] as vscode.Uri, roots, ignoreCase),
            ]),
          );
          const wrong: string[] = [];
          for (const path of candidatePaths(nested)) {
            const document = vscode.Uri.joinPath(outer, ...path.split("/"));
            const reached = [...selectors]
              .filter(
                ([, selector]) =>
                  score(selector, document, LANGUAGE_ID, true, undefined, undefined) > 0,
              )
              .map(([root]) => root);
            const expected = [owner(path, nested, ignoreCase)];
            if (JSON.stringify(reached) !== JSON.stringify(expected)) {
              wrong.push(`${path}: ${JSON.stringify(reached)}, not ${JSON.stringify(expected)}`);
            }
          }
          expect(wrong, rootUri).toEqual([]);
        }
      });
    }
  }

  test("other names: every folder name but the given ones, in any case or not", () => {
    expect(otherNames(["b", "b2"])).toEqual([
      "[!b.-0\\-^]*",
      "[].0^]*",
      "b[!2.-0\\-^]*",
      "b[].0^]*",
      "b2?*",
    ]);
    expect(otherNames(["b", "b2"], true)).toEqual([
      "[!Bb.-0\\-^]*",
      "[].0^]*",
      "[Bb][!2.-0\\-^]*",
      "[Bb][].0^]*",
      "[Bb]2?*",
    ]);
    expect(caseVariants("k")).toEqual(["K", "k", "K"]);
    expect(caseVariants("ß")).toEqual(["ß", "ẞ"]);
    expect(caseVariants("2")).toEqual(["2"]);
  });

  test("a nested root with a brace in its path stays in the outer selector", () => {
    // VS Code splits a glob at `/` by counting braces, even inside a class: no glob says "not {b}".
    expect(ownedPatterns(["{b}"])).toEqual([{ base: "", pattern: "**/*" }]);
  });
});
