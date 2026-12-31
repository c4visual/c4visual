// The demo company in English (#1027): the German one with other texts, and otherwise the same.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type CompileResult, compile, exchangeTexts } from "@c4visual/engine";
import { documentFileOf, documentList, isDocumentPath } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { hashOf, type TranslatedDemo, translateDemo } from "../src/demo/demo-exchange.ts";
import { type DemoCommit, type DemoStep, readDemoLayer } from "../src/demo/demo-layer.ts";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import { type DemoTranslation, missingFiles, readDemoTranslation } from "../src/demo/demo-texts.ts";
import { CompilePool } from "../src/model/compile-pool.ts";

const LAYER = fileURLToPath(new URL("../../../examples/demo-company-layer/", import.meta.url));
const TRANSLATIONS = join(LAYER, "translations", "en");

let german: readonly DemoStep[];
let translation: DemoTranslation;
let english: TranslatedDemo;
let todo: readonly string[];
beforeAll(async () => {
  german = await readDemoLayer(LAYER);
  translation = (await readDemoTranslation(LAYER, "en")) as DemoTranslation;
  english = await translateDemo(german, translation);
  todo = JSON.parse(await readFile(join(TRANSLATIONS, "todo.json"), "utf8"));
});

const commits = (steps: readonly DemoStep[]) =>
  steps.filter((step): step is DemoCommit => step.kind === "commit");

describe("the lists", () => {
  test("every text has an English one or stays on purpose, but for the pieces that are still open", async () => {
    const open = new Set<string>(english.missing.map(({ piece }) => piece));
    for (const file of await missingFiles(LAYER, "en")) open.add(file.split("/")[0] as string);
    // `todo.json` names what is open, and the language is offered once it is empty: an English company with one German text in it is refused when somebody loads it.
    expect([...open].sort()).toEqual([...todo].sort());
    expect(todo).toEqual([]);
  });

  test("a document names only English pictures", async () => {
    const own = new Set((await readDemoPictures(LAYER, "en")).map(({ hash }) => hash));
    const named = [...translation.documents.values()].flatMap(({ text }) =>
      [...text.matchAll(/picture:([\w-]+)/g)].map(([, hash]) => hash as string),
    );
    expect(named.filter((hash) => !own.has(hash))).toEqual([]);
  });

  test("none is left over, and none stands twice", async () => {
    expect(english.unused).toEqual([]);
    const lists = (await readdir(TRANSLATIONS)).filter((name) => name.endsWith(".json"));
    for (const list of lists.filter((name) => name !== "todo.json")) {
      const text = await readFile(join(TRANSLATIONS, list), "utf8");
      // Of two entries with one key a JSON file keeps the last without a word.
      expect(`${JSON.stringify(JSON.parse(text), null, 2)}\n`, list).toBe(text);
    }
  });

  test("a text and its English one name the same figures", () => {
    const figures = (text: string) =>
      (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((one) => one.replace(/[.,]/g, "")).sort();
    for (const [text, { text: other }] of translation.texts)
      expect([text, figures(other)]).toEqual([text, figures(text.split(" @")[0] as string)]);
    const files = commits(german).at(-1)?.files;
    // A picture's address is no figure of the text, and each language has its own pictures.
    const read = (text = "") => figures(text.replace(/picture:[0-9a-f]{64}/g, ""));
    for (const [path, { text }] of translation.documents)
      expect([path, read(text)]).toEqual([path, read(files?.get(path))]);
  });

  test("no German is left in what was translated", () => {
    const GERMAN =
      /[äöüßÄÖÜ]|\b(?:und|oder|der|das|den|dem|des|ein|eine|einen|einer|für|mit|nicht|wird|werden|ist|sind|auf|aus|bei|beim|nach|von|vom|zu|zum|zur|im|je|ab|über|ohne|durch|wenn|noch|nur|auch|Sie)\b/;
    const all = [
      ...[...translation.texts.values()].map(({ text }) => text),
      ...translation.kept,
      ...[...translation.documents.values()].map(({ text }) => text),
    ];
    // Comments that quote a word of the German company, as an example of what a finding calls it, are English around it.
    const comments = new Set<string>();
    for (const { files } of commits(english.steps)) {
      exchangeTexts(files, (text, _, place) => {
        if (place === "comment") comments.add(text);
        return undefined;
      });
      // Such a comment is handed over to nobody.
      for (const [path, text] of files) if (path.endsWith(".c4v")) expect(text).not.toContain("/*");
    }
    // Of the drawings, too: they begin with the name of their process.
    expect(comments).toContain(
      "Issue an invoice, Muster Antriebstechnik GmbH (fictional example).",
    );
    const names = [...translation.texts.keys()].filter((text) => / /.test(text));
    const isGerman = (text: string) =>
      GERMAN.test(text) || names.some((name) => text.startsWith(`${name}, `));
    expect([...all, ...comments].filter(isGerman)).toEqual([]);
  });
});

describe("the English demo company is the same model", () => {
  const documentsOf = (files: FileSet) =>
    documentList(
      [...files]
        .filter(([path]) => isDocumentPath(path))
        .map(([path, text]) => documentFileOf(path, text)),
    );
  const both = async (index: number): Promise<readonly [CompileResult, CompileResult]> => {
    const [de, en] = [commits(german)[index], commits(english.steps)[index]];
    if (de === undefined || en === undefined) throw new Error("no such step");
    expect([...en.files.keys()]).toEqual([...de.files.keys()]);
    return [
      await compile(de.files, documentsOf(de.files)),
      await compile(en.files, documentsOf(en.files)),
    ];
  };

  test.each([
    [0, "the snapshot"],
    [1, "main"],
    [2, "the scenario"],
  ])("step %i, %s: the same elements, links and findings", async (index) => {
    const [de, en] = await both(index);
    // Everything but the words: what a text is stays in its place.
    const shape = (value: unknown): unknown => {
      if (typeof value === "string") return translation.texts.has(value) ? "a text" : value;
      if (Array.isArray(value)) return value.map(shape);
      if (value === null || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !["provenance", "description", "content"].includes(key))
          .map(([key, one]) => [key, shape(one)]),
      );
    };
    const words = new Set([...translation.texts.values()].map(({ text }) => text));
    const plain = (value: unknown) =>
      JSON.stringify(shape(value), (_, one) =>
        typeof one === "string" && words.has(one) ? "a text" : one,
      );
    expect(Object.keys(en.model.elements)).toEqual(Object.keys(de.model.elements));
    for (const [key, element] of Object.entries(de.model.elements))
      expect(plain(en.model.elements[key as never])).toBe(plain(element));
    const found = ({ diagnostics }: CompileResult) =>
      diagnostics.map(({ code, severity, target, source }) =>
        [code, severity, target ?? "", source?.file ?? ""].join(" "),
      );
    expect(found(en)).toEqual(found(de));
    expect(en.stepSequences).toEqual(de.stepSequences);
  });

  test("it says that it is English, and its snapshot and scenario have the names they had", () => {
    for (const { files } of commits(english.steps))
      expect(JSON.parse(files.get("c4visual.json") ?? "")).toEqual({
        ...{ dslVersion: "0", defaultLocale: "en" },
      });
    const names = (steps: readonly DemoStep[]) =>
      steps.map((step) => (step.kind === "commit" ? step.ref : step.name));
    expect(names(english.steps)).toEqual(names(german));
  });
});

describe("a layer that does not have a language completely", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "c4v-demo-texts-"));
    const file = async (path: string, text: string) => {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text);
    };
    await file("company/c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n');
    await file("company/catalog/a.c4v", 'system erp "Kasse" {\n  category erp // "Kasse"\n}\n');
    await file(
      "company/departments/x/x.c4v",
      'department x "Laden" {\n  document kasse "Kasse" { kind work_instruction  file "kasse.md"  describes erp }\n}\n',
    );
    await file("company/departments/x/kasse.md", "Kasse öffnen.\n");
    const steps = [{ kind: "commit", ref: "main", message: "Laden" }];
    await file("layer/demo.json", JSON.stringify({ example: "../company", steps }));
  });
  // As on the server: the texts are exchanged in the compile worker.
  const pool = new CompilePool({ size: 1 });
  const english = { language: "en", translate: pool.translateDemo } as const;
  afterAll(async () => {
    await pool.close();
    await rm(dir, { recursive: true, force: true });
  });
  const layer = () => join(dir, "layer");
  const write = async (name: string, value: unknown) => {
    const path = join(layer(), "translations", "en", name);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, typeof value === "string" ? value : JSON.stringify(value));
  };

  test("is refused as a whole, with what is missing, and German stays as it is", async () => {
    await expect(readDemoLayer(layer(), english)).rejects.toThrow(
      'This demo company has no texts in "en"',
    );
    await write("a.json", { Laden: "Shop" });
    await expect(readDemoLayer(layer(), english)).rejects.toThrow(
      'No text in "en" for "Kasse" (catalog/a.c4v), and 1 more',
    );
    expect(commits(await readDemoLayer(layer()))[0]?.message).toBe("Laden");
  });

  test("is read once all is there; a document counts only for the German text it was made from", async () => {
    await write("a.json", {
      Laden: "Shop",
      Kasse: "Till",
      "Kasse @departments/x/x.c4v": "Counter",
    });
    await write("documents/departments/x/kasse.md", "Open the till.\n");
    await write("documents.json", { "departments/x/kasse.md": hashOf("Kasse öffnen.\n") });
    const [step] = commits(await readDemoLayer(layer(), english));
    expect(step?.message).toBe("Shop");
    expect(Object.fromEntries(step?.files ?? [])).toEqual({
      "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "en" }\n',
      "catalog/a.c4v": 'system erp "Till" {\n  category erp // "Kasse"\n}\n',
      "departments/x/x.c4v":
        'department x "Shop" {\n  document kasse "Counter" { kind work_instruction  file "kasse.md"  describes erp }\n}\n',
      "departments/x/kasse.md": "Open the till.\n",
    });
    await write("documents.json", { "departments/x/kasse.md": hashOf("Kasse schließen.\n") });
    const old = (await readDemoTranslation(layer(), "en")) as DemoTranslation;
    const { missing } = await translateDemo(await readDemoLayer(layer()), old);
    expect(missing).toEqual([
      expect.objectContaining({
        file: "departments/x/kasse.md",
        piece: "documents",
        changed: true,
      }),
    ]);
  });

  test("a text that stays may have another one in one file", async () => {
    await write("a.json", { Laden: "Shop", "Kasse @catalog/a.c4v": "Till" });
    await write("kept.json", ["Kasse"]);
    const lists = (await readDemoTranslation(layer(), "en")) as DemoTranslation;
    const { steps, unused } = await translateDemo(await readDemoLayer(layer()), lists);
    const files = commits(steps)[0]?.files;
    expect(files?.get("catalog/a.c4v")).toContain('system erp "Till"');
    expect(files?.get("departments/x/x.c4v")).toContain('document kasse "Kasse"');
    expect(unused).toEqual([]);
  });

  test("a number that German writes in its own way needs a text as well, one that reads the same everywhere does not", async () => {
    const texts = ["≤ 1,5 %", "≥ 92 %", "≥ 35", "36000", "2027-09-30"];
    const tags = texts.map((text) => `"${text}"`).join(", ");
    const files = new Map([
      ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
      ["catalog/a.c4v", `system a "A" {\n  tags ${tags}\n}\n`],
    ]);
    const steps = [{ kind: "commit", ref: "main", message: "1", files }] as const;
    const lists = {
      ...{
        language: "en" as const,
        kept: new Set(["A"]),
        documents: new Map(),
        comments: new Map(),
      },
      texts: new Map([["≤ 1,5 %", { text: "≤ 1.5%", list: "a.json" }]]),
    } as const;
    const { steps: translated, missing, unused } = await translateDemo(steps, lists);
    expect(missing.map(({ text }) => text)).toEqual(["≥ 92 %"]);
    expect(unused).toEqual([]);
    expect(commits(translated)[0]?.files.get("catalog/a.c4v")).toContain(
      'tags "≤ 1.5%", "≥ 92 %", "≥ 35"',
    );
  });

  test("two lists with one text are a mistake", async () => {
    await write("b.json", { Laden: "Store" });
    await expect(readDemoTranslation(layer(), "en")).rejects.toThrow(
      '"Laden" stands in a.json and in b.json',
    );
  });
});
