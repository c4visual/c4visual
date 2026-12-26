// Where the extension starts language servers and with which options, against the
// `vscode` stand-in (test/vscode-stub.ts): one root per folder with `c4visual.json`, the document
// selector, the file events, the URI converters and the initialization options.
import { afterEach, describe, expect, test } from "vitest";
import * as vscode from "vscode";
import {
  CREATE_DELETE_PATTERN,
  checkoutClientOptions,
  checkoutRoots,
  clientName,
  FILE_EVENT_PATTERNS,
  findCheckoutRoots,
  nestedRoots,
  ROOT_SEARCH,
} from "../src/client-options";
import { LANGUAGE_ID } from "../src/index";
import { readInitOptions } from "../src/protocol";
import { created, type RelativePattern, workspace } from "./vscode-stub";

const ROOT = "file:///c%3A/Users/Anna%20Weber/Firma%20Repo";
const findFiles = workspace.findFiles;

afterEach(() => {
  workspace.findFiles = findFiles;
  created.length = 0;
});

describe("checkout roots", () => {
  test("are the folders of every c4visual.json outside node_modules, unique, sorted", async () => {
    const calls: unknown[][] = [];
    workspace.findFiles = async (...args) => {
      calls.push(args);
      return [
        vscode.Uri.parse(`${ROOT}/examples/zweite/c4visual.json`),
        vscode.Uri.parse(`${ROOT}/c4visual.json`),
        vscode.Uri.parse("file://fileserver/share/repo/c4visual.json"),
        vscode.Uri.parse(`${ROOT}/c4visual.json`),
      ] as never;
    };

    const roots = await findCheckoutRoots();

    expect(calls).toEqual([["**/c4visual.json", "**/node_modules/**"]]);
    expect(ROOT_SEARCH).toEqual({ include: "**/c4visual.json", exclude: "**/node_modules/**" });
    expect(roots.map(String)).toEqual([
      ROOT,
      `${ROOT}/examples/zweite`,
      "file://fileserver/share/repo",
    ]);
    expect(checkoutRoots([])).toEqual([]);
  });

  test("name their clients after the folder", () => {
    expect(clientName(vscode.Uri.parse(ROOT))).toBe("C4visual (Firma Repo)");
    expect(clientName(vscode.Uri.parse("file:///"))).toBe("C4visual");
  });
});

describe("client options", () => {
  const root = vscode.Uri.parse(ROOT);

  test("select the .c4v documents on disk under the root", () => {
    const { options } = checkoutClientOptions(root, "en", [root]);
    expect(options.documentSelector).toEqual([
      { scheme: "file", language: LANGUAGE_ID, pattern: { baseUri: ROOT, pattern: "**/*" } },
    ]);
  });

  test("watch the workspace files under the root and hand the watchers back", () => {
    const { options, watchers } = checkoutClientOptions(root, "en", [root]);
    expect(FILE_EVENT_PATTERNS).toEqual([
      "**/*.{c4v,bpmn}",
      "c4visual.json",
      "{catalog,departments}/**/*.md",
    ]);
    expect(CREATE_DELETE_PATTERN).toBe("**/*");
    expect(watchers).toHaveLength(4);
    expect(created).toEqual(watchers);
    expect(options.synchronize?.fileEvents).toEqual(watchers);
    // Only under the root: the workspace files and the texts of documents changed, and every path
    // created or deleted (a folder's event reads the checkout again), so any other changed file
    // sends nothing and each event comes from one watcher.
    expect(
      created.map(({ globPattern, ignored }) => {
        const { baseUri, pattern } = globPattern as RelativePattern;
        return [baseUri.toString(), pattern, ignored];
      }),
    ).toEqual([
      [ROOT, "**/*.{c4v,bpmn}", ["create", "delete"]],
      [ROOT, "c4visual.json", ["create", "delete"]],
      [ROOT, "{catalog,departments}/**/*.md", ["create", "delete"]],
      [ROOT, "**/*", ["change"]],
    ]);
  });

  test("hand no file event inside node_modules or a dot-folder to the server", async () => {
    const { options } = checkoutClientOptions(root, "en", [root]);
    const converters = options.uriConverters;
    const didChangeWatchedFile = options.middleware?.workspace?.didChangeWatchedFile;
    if (converters === undefined || didChangeWatchedFile === undefined) throw new Error("missing");
    const passed: string[] = [];
    const next = async (event: { uri: string }) => {
      passed.push(event.uri);
    };
    for (const path of [
      ".git/index.lock",
      ".git/refs/heads/main",
      "node_modules/x/catalog.c4v",
      "departments/.vscode/settings.json",
      "departments/vertrieb",
      "departments/vertrieb/vertrieb.c4v",
      ".hidden.c4v",
    ]) {
      const uri = converters.code2Protocol(vscode.Uri.joinPath(root, ...path.split("/")));
      await didChangeWatchedFile({ uri, type: 1 }, next);
    }
    expect(passed).toEqual([
      "c4visual:/departments/vertrieb",
      "c4visual:/departments/vertrieb/vertrieb.c4v",
      "c4visual:/.hidden.c4v",
    ]);
  });

  test("convert URIs between the root's files and c4visual:/", () => {
    const { options } = checkoutClientOptions(root, "en", [root]);
    const converters = options.uriConverters;
    const file = vscode.Uri.parse(`${ROOT}/departments/vertrieb/processes/order-to-cash.bpmn`);
    expect(converters?.code2Protocol(file)).toBe(
      "c4visual:/departments/vertrieb/processes/order-to-cash.bpmn",
    );
    expect(converters?.protocol2Code("c4visual:/catalog/systems.c4v").toString()).toBe(
      `${ROOT}/catalog/systems.c4v`,
    );
    // The selector's base folder goes through protocol2Code unchanged.
    expect(converters?.protocol2Code(ROOT).toString()).toBe(ROOT);
  });

  test("pass the root and the UI language of vscode.env.language to the server", () => {
    for (const [language, locale] of [
      ["de", "de"],
      ["de-ch", "de"],
      ["en-us", "en"],
      ["fr", "en"],
    ] as const) {
      const { options } = checkoutClientOptions(root, language, [root]);
      expect(options.initializationOptions).toEqual({ root: root.fsPath, locale });
      expect(readInitOptions(options.initializationOptions)).toEqual({ root: root.fsPath, locale });
    }
  });

  test("know the outermost checkout roots inside the root", () => {
    const roots = [
      root,
      vscode.Uri.parse(`${ROOT}/examples/zweite`),
      vscode.Uri.parse(`${ROOT}/examples/zweite/inner`),
      vscode.Uri.parse(`${ROOT}/qualit%C3%A4t%20und%20test`),
      vscode.Uri.parse(`${ROOT}2/elsewhere`),
      vscode.Uri.parse("file://fileserver/share/repo"),
    ];
    expect(nestedRoots(root, roots)).toEqual(["examples/zweite", "qualität und test"]);
    expect(nestedRoots(roots[1] as vscode.Uri, roots)).toEqual(["inner"]);
    expect(nestedRoots(roots[2] as vscode.Uri, roots)).toEqual([]);
  });

  test("hand no file event of a nested root to the server, and every other one", async () => {
    const roots = [root, vscode.Uri.parse(`${ROOT}/examples/zweite`)];
    const { options } = checkoutClientOptions(root, "en", roots);
    const converters = options.uriConverters;
    const didChangeWatchedFile = options.middleware?.workspace?.didChangeWatchedFile;
    if (converters === undefined || didChangeWatchedFile === undefined) throw new Error("missing");
    const passed: string[] = [];
    const next = async (event: { uri: string }) => {
      passed.push(event.uri);
    };
    for (const path of [
      "catalog/systems.c4v",
      "examples/beside.c4v",
      "examples/zweite2/x.c4v",
      "examples/zweite",
      "examples/zweite/catalog/systems.c4v",
      "examples/zweite/c4visual.json",
    ]) {
      // As vscode-languageclient sends it: the watcher's URI through code2Protocol.
      const uri = converters.code2Protocol(vscode.Uri.joinPath(root, ...path.split("/")));
      await didChangeWatchedFile({ uri, type: 2 }, next);
    }
    expect(passed).toEqual([
      "c4visual:/catalog/systems.c4v",
      "c4visual:/examples/beside.c4v",
      "c4visual:/examples/zweite2/x.c4v",
    ]);
  });

  test("leave a nested root out in any case of its folders but on Linux", async () => {
    const roots = [root, vscode.Uri.parse(`${ROOT}/examples/zweite`)];
    const file = vscode.Uri.parse(`${ROOT}/Examples/Zweite/catalog/systems.c4v`);
    const outcomes = [];
    for (const ignoreCase of [true, false]) {
      const outer = checkoutClientOptions(root, "en", roots, ignoreCase).options;
      const inner = checkoutClientOptions(roots[1] as vscode.Uri, "en", roots, ignoreCase).options;
      const passed: string[] = [];
      await outer.middleware?.workspace?.didChangeWatchedFile?.(
        { uri: outer.uriConverters?.code2Protocol(file) ?? "", type: 2 },
        async (event) => {
          passed.push(event.uri);
        },
      );
      outcomes.push({
        outer: outer.uriConverters?.code2Protocol(file),
        inner: inner.uriConverters?.code2Protocol(file),
        passed,
      });
    }
    expect(outcomes).toEqual([
      { outer: file.toString(), inner: "c4visual:/catalog/systems.c4v", passed: [] },
      {
        outer: "c4visual:/Examples/Zweite/catalog/systems.c4v",
        inner: file.toString(),
        passed: ["c4visual:/Examples/Zweite/catalog/systems.c4v"],
      },
    ]);
    expect(
      nestedRoots(root, [...roots, vscode.Uri.parse(`${ROOT}/EXAMPLES/zweite/x`)], true),
    ).toEqual(["examples/zweite"]);
  });

  test("the server drops initialization options it does not know", () => {
    expect(readInitOptions(undefined)).toEqual({});
    expect(readInitOptions({ root: "", locale: "fr", other: 1 })).toEqual({});
    expect(readInitOptions({ root: 5, locale: "de" })).toEqual({ locale: "de" });
  });
});
