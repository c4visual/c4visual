// The demo company is loaded in the language that was asked for (#1027), with a small one that exists in two.
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { documentConfirmations, knowledgeSources, pictures } from "../src/db/schema.ts";
import { hashOf, translateDemo } from "../src/demo/demo-exchange.ts";
import { type DemoCommit, inLanguage, readDemoLayer } from "../src/demo/demo-layer.ts";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import { publicDemoContent } from "../src/demo/public-demo-content.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { DEMO_DIR } from "./demo-company.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { login, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });
const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });

const GUIDE = "departments/laden/kasse.md";
const COMPANY = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  "catalog/organization.c4v": 'company muster "Muster" {\n}\n',
  "catalog/systems.c4v": 'system kasse "Kasse" {\n  category erp\n}\n',
  "departments/laden/laden.c4v":
    'department laden "Laden" {\n  process abrechnen "Kassieren" { }\n  document kassieren "Kassieren" { kind work_instruction  file "kasse.md"  describes abrechnen }\n}\n',
  [GUIDE]: "Die Kasse öffnen.\n",
};
const source = (language: string, name: string, description: string) => ({
  element: "element:kasse",
  facts: {
    ...{ name, kind: "dictionary", publisher: "own", version: "1", language, licence: null },
    ...{ rightsHolder: "Muster", responsible: null, ended: false, outdatedMonths: 24 },
  },
  basis: { basis: "own-database", text: name },
  ai: true,
  tables: [
    {
      ...{ database: "KASSE", schema: "dbo", name: "BON" },
      columns: [{ name: "NR", type: "INT", key: true, description }],
    },
  ],
});
const EN = "layer/translations/en";
const FILES: Readonly<Record<string, unknown>> = {
  "layer/demo.json": {
    example: "../company",
    steps: [
      { kind: "commit", ref: "main", message: "Laden" },
      { kind: "snapshot", name: "alt", ref: "main" },
    ],
  },
  "layer/approvals.json": [
    { document: "document:laden.kassieren", file: GUIDE, department: "Laden" },
  ],
  "layer/knowledge/kasse.json": source("de", "Kassendatenbank", "Nummer"),
  [`${EN}/texts.json`]: { Laden: "Shop", Kasse: "Till", Kassieren: "Take the money" },
  [`${EN}/kept.json`]: ["Muster"],
  [`${EN}/todo.json`]: [],
  [`${EN}/documents.json`]: { [GUIDE]: hashOf(COMPANY[GUIDE] as string) },
  [`${EN}/documents/${GUIDE}`]: "Open the till.\n",
  [`${EN}/knowledge/kasse.json`]: source("en", "Till database", "Number"),
};

let dir: string;
/** A layer that is changed in one file, beside the complete one. */
const layers = { both: "", open: "", missing: "", german: "", broken: "", noPicture: "" };
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4v-demo-language-"));
  const layer = async (name: string, change: Readonly<Record<string, unknown>> = {}) => {
    const company = Object.entries(COMPANY).map(([path, text]) => [`company/${path}`, text]);
    const files = { ...Object.fromEntries(company), ...FILES, ...change };
    for (const [path, content] of Object.entries(files)) {
      const file = join(dir, name, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, typeof content === "string" ? content : JSON.stringify(content));
    }
    for (const [to, picture] of [
      ["layer", "erp-neuteil.png"],
      [EN, "freigabeblatt.png"],
    ] as const)
      await cp(join(DEMO_DIR, "pictures", picture), join(dir, name, to, "pictures", "a.png"));
    return join(dir, name, "layer");
  };
  layers.both = await layer("both");
  layers.open = await layer("open", { [`${EN}/todo.json`]: ["pictures"] });
  layers.missing = await layer("missing", { [`${EN}/texts.json`]: { Laden: "Shop" } });
  layers.broken = await layer("broken", { [`${EN}/todo.json`]: "[" });
  layers.noPicture = await layer("noPicture");
  await rm(join(layers.noPicture, "translations", "en", "pictures"), { recursive: true });
  layers.german = await layer("german");
  await rm(join(layers.german, "translations"), { recursive: true });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function serverWith(demoDir: string) {
  const { repoPath, workspace } = await empty().copy();
  const { app, db } = await startServer({ config: { repoPath, demoDir }, deps: { workspace } });
  return { app, db, repoPath, workspace, cookie: await login(app) };
}

const post = (app: FastifyInstance, cookie: string, url: string, language?: string) =>
  app.inject({
    ...{ method: "POST", url, headers: { cookie } },
    ...(language === undefined ? {} : { payload: { language } }),
  });

describe("loading", () => {
  test.each([
    ["en", "en", "Shop", "Shop (demo company)", "Till database"],
    ["de", "de", "Laden", "Laden (Beispielunternehmen)", "Kassendatenbank"],
  ] as const)(
    "%s: texts, pictures, approvals and knowledge of one language",
    async (asked, language, name, word, knowledge) => {
      const { app, db, workspace, cookie } = await serverWith(layers.both);
      const answer = await post(app, cookie, "/api/v1/admin/demo", asked);
      expect(answer.statusCode).toBe(201);
      const files = await workspace.readFiles("main");
      expect(JSON.parse(files.get("c4visual.json") ?? "").defaultLocale).toBe(language);
      expect(files.get("departments/laden/laden.c4v")).toContain(`department laden "${name}"`);
      const [main] = (await workspace.listAllRefs()).filter(({ ref }) => ref === "refs/heads/main");
      expect((await workspace.readCommit(main?.commit ?? ""))?.message).toContain(name);
      const [approval, ...others] = await db.select().from(documentConfirmations);
      expect([approval?.personName, others]).toEqual([word, []]);
      const own = (await readDemoPictures(layers.both, language)).map(({ hash }) => hash);
      expect((await db.select().from(pictures)).map(({ hash }) => hash)).toEqual(own);
      const sources = await db.select().from(knowledgeSources);
      expect(sources.map((one) => [one.name, one.language])).toEqual([[knowledge, language]]);
    },
  );

  test("beside real data in the same way", async () => {
    const { app, workspace, repoPath, cookie } = await serverWith(layers.both);
    await writeCommits(repoPath, [
      { ref: "main", parent: null, files: { "c4visual.json": COMPANY["c4visual.json"] } },
    ]);
    expect((await post(app, cookie, "/api/v1/admin/demo-refs", "en")).statusCode).toBe(201);
    const files = await workspace.readFiles("refs/demo/main");
    expect(files.get("departments/laden/laden.c4v")).toContain('department laden "Shop"');
    expect((await workspace.readFiles("main")).get("c4visual.json")).toBe(COMPANY["c4visual.json"]);
  });

  test("an install that holds the German one keeps it after an upgrade, and gets the English one only beside it, when an admin loads it", async () => {
    // As before there was a choice: the German demo company on `main`, of an image without English.
    const { repoPath, workspace } = await empty().copy();
    const old = await startServer({
      config: { repoPath, demoDir: layers.german },
      deps: { workspace },
    });
    const url = "/api/v1/admin/demo";
    expect((await post(old.app, await login(old.app), url)).statusCode).toBe(201);
    const rows = async () => [
      ...(await old.db.select().from(documentConfirmations)),
      ...(await old.db.select().from(knowledgeSources)),
      ...(await old.db.select({ hash: pictures.hash }).from(pictures)),
    ];
    const before = { refs: await workspace.listAllRefs(), rows: await rows() };

    const { app } = await startServer({
      config: { repoPath, demoDir: layers.both },
      database: old,
      deps: { workspace },
    });
    await app.ready();
    const cookie = await login(app);
    expect((await app.inject({ method: "GET", url, headers: { cookie } })).json()).toEqual({
      languages: ["de", "en"],
    });
    // Not over it, whatever is asked for.
    for (const language of [undefined, "de", "en"]) {
      const refused = await post(app, cookie, url, language);
      expect([refused.statusCode, refused.json().details]).toEqual([409, { reason: "not-empty" }]);
    }
    expect({ refs: await workspace.listAllRefs(), rows: await rows() }).toEqual(before);

    expect((await post(app, cookie, "/api/v1/admin/demo-refs", "en")).statusCode).toBe(201);
    const refs = await workspace.listAllRefs();
    expect(refs.filter(({ ref }) => !ref.startsWith("refs/demo/"))).toEqual(before.refs);
    const beside = await workspace.readFiles("refs/demo/main");
    expect(beside.get("departments/laden/laden.c4v")).toContain('department laden "Shop"');
    // The one beside stays as well, in the language it has.
    const again = await post(app, cookie, "/api/v1/admin/demo-refs", "de");
    expect([again.statusCode, again.json().details]).toEqual([409, { reason: "demo-present" }]);
    expect(await workspace.listAllRefs()).toEqual(refs);
  });

  test.each([
    ["a layer of somebody's own without translations", "german", ["de"]],
    ["a piece is not translated yet", "open", ["de"]],
    // Its list says that all is there, and one text is not: an old list beside a changed company.
    ["a text has no translation", "missing", ["de", "en"]],
    ["a picture is missing", "noPicture", ["de", "en"]],
    ["the list of what is missing cannot be read", "broken", ["de"]],
  ] as const)("%s: refused before anything is written", async (_, name, offered) => {
    const { app, db, workspace, cookie } = await serverWith(layers[name]);
    const url = "/api/v1/admin/demo";
    const languages = await app.inject({ method: "GET", url, headers: { cookie } });
    expect(languages.json()).toEqual({ languages: offered });
    const refused = await post(app, cookie, url, "en");
    expect([refused.statusCode, refused.json().details]).toEqual([409, { reason: "language" }]);
    expect(await workspace.hasRefs()).toBe(false);
    expect(await db.select().from(pictures)).toEqual([]);
    expect((await post(app, cookie, url)).statusCode).toBe(201);
  });
});

describe("a public demo", () => {
  const PUBLIC = {
    ...{ adminLogin: true, noindex: true, imprintUrl: null, privacyUrl: null },
    otherLanguageUrl: "https://demo-other.example.com/",
  };
  const linksOf = async (app: FastifyInstance) =>
    (await app.inject({ method: "GET", url: "/api/v1/auth/methods" })).json().publicDemoLinks;

  test("loads English with one use of the compile worker, links the German one, and starts again", async () => {
    const { repoPath, workspace } = await empty().copy();
    // Busy from the second time on, when the commits are written already.
    let asked = 0;
    const pool = new CompilePool({ size: 1 });
    onTestFinished(() => pool.close());
    Object.assign(pool, {
      translateDemo: async (...args: Parameters<typeof translateDemo>) => {
        asked += 1;
        if (asked > 1) throw new Error("overloaded");
        return translateDemo(...args);
      },
    });
    const config = { repoPath, demoDir: layers.both, publicDemo: PUBLIC };
    const first = await startServer({ config, deps: { workspace, interviewPool: pool } });
    await first.app.ready();
    expect(await linksOf(first.app)).toBeUndefined();
    const loaded = await post(first.app, await login(first.app), "/api/v1/admin/demo", "en");
    expect(loaded.statusCode).toBe(201);
    expect(asked).toBe(1);
    const approvals = await first.db.select().from(documentConfirmations);
    expect(approvals.map(({ personName }) => personName)).toEqual(["Shop (demo company)"]);
    const other = { url: PUBLIC.otherLanguageUrl, language: "de" };
    expect(await linksOf(first.app)).toEqual({ other });
    const second = await startServer({ config, database: first, deps: { workspace } });
    await second.app.ready();
    expect(await linksOf(second.app)).toEqual({ other });
    // The word of the other demo company is no word of this one.
    await first.db.update(documentConfirmations).set({ personName: "Laden (Beispielunternehmen)" });
    const third = await startServer({ config, database: first, deps: { workspace } });
    await expect(third.app.ready()).rejects.toThrow("confirmations of documents");
  });

  test("starts with pictures that a load in the other language left behind", async () => {
    const { repoPath, workspace } = await empty().copy();
    const config = { repoPath, demoDir: layers.both, publicDemo: PUBLIC };
    const first = await startServer({ config, deps: { workspace } });
    await first.app.ready();
    const [picture] = await readDemoPictures(layers.both, "en");
    if (picture === undefined) throw new Error("no picture");
    await first.db.insert(pictures).values({
      ...picture,
      purpose: "document",
      bytes: picture.content.length,
      createdAt: new Date(),
      uploadedAt: new Date(),
    });
    const second = await startServer({ config, database: first, deps: { workspace } });
    await second.app.ready();
    await first.db.update(pictures).set({ hash: "0".repeat(64) });
    const third = await startServer({ config, database: first, deps: { workspace } });
    await expect(third.app.ready()).rejects.toThrow("pictures of documents");
  });

  /** A repository with the files of a language on `main` and in the snapshot, and what a check of it against `demoDir` says. */
  const contentOf = async (
    language: "de" | "en",
    demoDir: string,
    change: (files: Record<string, string>) => void = () => {},
  ) => {
    const [step] = (await readDemoLayer(
      layers.both,
      inLanguage(language, translateDemo),
    )) as DemoCommit[];
    const files = Object.fromEntries(step?.files ?? []);
    change(files);
    const { repoPath, workspace } = await empty().copy();
    await writeCommits(repoPath, [
      { ref: "main", parent: null, files },
      { tag: "snapshot/alt", at: 0 },
    ]);
    return publicDemoContent(workspace, demoDir, translateDemo);
  };
  const saying = (locale: string) => (files: Record<string, string>) => {
    files["c4visual.json"] = COMPANY["c4visual.json"].replace('"de"', `"${locale}"`);
  };
  const DIFFERS = {
    kind: "other",
    reason: "refs/heads/main differs from the demo company of this version",
  };

  test("holds one of the two languages, and says which", async () => {
    for (const language of ["de", "en"] as const)
      expect(await contentOf(language, layers.both)).toMatchObject({ kind: "demo", language });
  });

  test("what a repository says of itself only chooses between the two of the image", async () => {
    // Files of one language that say they are the other.
    expect(await contentOf("de", layers.both, saying("en"))).toEqual(DIFFERS);
    expect(await contentOf("en", layers.both, saying("de"))).toEqual(DIFFERS);
    expect(await contentOf("de", layers.both, saying("fr"))).toEqual(DIFFERS);
    const foreign = (files: Record<string, string>) => {
      files["catalog/systems.c4v"] = 'system secret "Secret" {\n}\n';
    };
    expect(await contentOf("en", layers.both, foreign)).toEqual(DIFFERS);
    // An image without English texts, as one from before they were there.
    expect(await contentOf("en", layers.german)).toEqual(DIFFERS);
    expect(await contentOf("en", layers.open)).toEqual(DIFFERS);
  });
});
