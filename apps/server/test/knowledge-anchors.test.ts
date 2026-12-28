// What a knowledge source hangs on (ADR-0053 §8): it follows a rename made in the app, and one whose system is gone waits for the Experts.
import { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { knowledgeRemovedPages, knowledgeSources } from "../src/db/schema.ts";
import { KnowledgeAnchors } from "../src/knowledge/anchors.ts";
import { sessionFor, useTestDatabases, useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL, knowledgeWorld } from "./knowledge-world.ts";

const SYSTEMS = "catalog/systems.c4v";
const system = (id: string, module = "pps") =>
  `system ${id} "ERP" {\n  category erp\n  module ${module} "PPS" { }\n}\n`;

describe("the rules, on versions that only have a list of systems", () => {
  const newDatabase = useTestDatabases();

  async function rules(versions: Record<string, readonly string[]>) {
    const { db } = await newDatabase();
    const looked: string[] = [];
    const broken = new Set<string>();
    /** Versions with a file that is not read to its end. */
    const unread = new Set<string>();
    const anchors = new KnowledgeAnchors({
      db,
      models: {
        listBranchHeads: async () =>
          Object.entries(versions).map(([ref, ids]) => ({ ref, head: `${ref} ${ids}` })),
        compiledAside: async (head: string) => {
          looked.push(head);
          const ref = head.split(" ")[0] as string;
          if (broken.has(ref)) throw new Error("not readable");
          const elements = (versions[ref] ?? []).map((id) => [
            `element:${id}`,
            { key: `element:${id}`, kind: id.includes(".") ? "module" : "system" },
          ]);
          const diagnostics = unread.has(ref) ? [{ code: "C4V-SYN-001", severity: "error" }] : [];
          return { model: { elements: Object.fromEntries(elements) }, diagnostics } as never;
        },
      } as never,
    });
    const add = async (id: string, change: Partial<typeof knowledgeSources.$inferInsert> = {}) => {
      await db.insert(knowledgeSources).values({
        ...{ element: `element:${id}`, name: id, kind: "wiki", publisher: "vendor" },
        ...{ licence: "CC BY 4.0", createdAt: new Date(), ...change },
      });
    };
    const at = async () =>
      Object.fromEntries(
        (await db.select().from(knowledgeSources)).map(({ name, element }) => [name, element]),
      );
    const homeless = async () => (await anchors.look()).homeless.map(({ name }) => name);
    return { db, anchors, looked, broken, unread, versions, add, at, homeless };
  }

  test("a rename on main moves the source, who answers for it and the pages taken out for good, also in a swap", async () => {
    const r = await rules({ main: ["erp", "erp.pps", "mes"] });
    await r.add("erp", { responsible: "org:it" });
    await r.add("erp.pps");
    await r.add("mes");
    await r.db.insert(knowledgeRemovedPages).values({
      ...{ root: "element:erp", reference: "a", wiki: "wiki.example.com", removedAt: new Date() },
    });
    await r.anchors.followOnMain({
      renamedKeys: {
        "element:erp": "element:mes",
        "element:erp.pps": "element:mes.plan",
        "element:mes": "element:erp",
        "org:it": "org:edv",
      },
    });
    expect(await r.at()).toEqual({
      erp: "element:mes",
      "erp.pps": "element:mes.plan",
      mes: "element:erp",
    });
    const [erp] = await r.db.select().from(knowledgeSources).orderBy(knowledgeSources.name);
    expect(erp?.responsible).toBe("org:edv");
    expect((await r.db.select().from(knowledgeRemovedPages))[0]?.root).toBe("element:mes");
  });

  test("a module that alone follows takes along what was taken out below its system", async () => {
    const ref = "scenario/neu";
    const r = await rules({ main: ["erp"], [ref]: ["sap", "sap.pps"] });
    await r.add("erp.pps");
    const row = { reference: "a", wiki: "wiki.example.com", removedAt: new Date() };
    await r.db.insert(knowledgeRemovedPages).values({ ...row, root: "element:erp" });
    const renamedKeys = {
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.pps",
    } as const;
    await r.anchors.followInScenario({ ref, commit: "c", renamedKeys });
    await r.anchors.followInScenario({ ref, commit: "c", renamedKeys });
    expect(await r.at()).toEqual({ "erp.pps": "element:sap.pps" });
    const roots = (await r.db.select().from(knowledgeRemovedPages)).map(({ root }) => root);
    expect(roots.sort()).toEqual(["element:erp", "element:sap"]);
  });

  test("a rename in a scenario is followed only when no other open version has the system", async () => {
    const ref = "scenario/neu";
    const r = await rules({
      main: ["erp"],
      [ref]: ["sap", "kunden", "lager"],
      "scenario/zweites": ["crm"],
      // A proposal does not count.
      "proposal/1": ["wms"],
    });
    for (const id of ["erp", "crm", "wms"]) await r.add(id);
    const renamedKeys = {
      "element:erp": "element:sap",
      "element:crm": "element:kunden",
      "element:wms": "element:lager",
    } as const;
    await r.anchors.followInScenario({ ref, commit: "c", renamedKeys });
    const before = { erp: "element:erp", crm: "element:crm", wms: "element:lager" };
    expect(await r.at()).toEqual(before);
    // With the merge `main` has the new names; the source that followed already stays where it is.
    await r.anchors.followOnMain({ renamedKeys });
    expect(await r.at()).toEqual({ ...before, erp: "element:sap", crm: "element:kunden" });
  });

  test("without a system in main and every scenario a source waits; a version nobody can read says nothing", async () => {
    const r = await rules({ main: ["erp"], "scenario/neu": ["crm"], "proposal/1": ["wms"] });
    expect(await r.homeless()).toEqual([]);
    // An install without a source reads no version for this.
    expect(r.looked).toEqual([]);
    for (const id of ["erp", "crm", "wms"]) await r.add(id);
    await r.add("weg", { deletedAt: new Date() });
    expect(await r.homeless()).toEqual(["wms"]);
    expect(await r.homeless()).toEqual(["wms"]);
    expect(r.looked).toHaveLength(2);
    r.versions["scenario/neu"] = ["mes"];
    r.broken.add("scenario/neu");
    await expect(r.homeless()).rejects.toThrow("not readable");
    r.broken.clear();
    const { homeless: all, versions } = await r.anchors.look();
    expect([...versions]).toEqual([
      ["element:erp", ["main"]],
      ["element:crm", []],
      ["element:wms", []],
    ]);
    expect(all.map(({ name }) => name)).toEqual(["crm", "wms"]);
    // Settled since that look.
    await r.db.delete(knowledgeSources).where(eq(knowledgeSources.name, "crm"));
    expect((await r.anchors.still(all)).map(({ name }) => name)).toEqual(["wms"]);
    // Whatever a broken file declares: nobody is told that it is gone, and nothing follows a rename for it.
    r.versions["scenario/neu"] = ["andere"];
    r.unread.add("scenario/neu");
    expect(await r.homeless()).toEqual([]);
    const renamedKeys = { "element:wms": "element:lager" } as const;
    await r.anchors.followInScenario({ ref: "scenario/zweites", commit: "c", renamedKeys });
    expect((await r.at()).wms).toBe("element:wms");
  });
});

describe("in the app", () => {
  const startServer = useTestServer({ warm: true, compiles: true });

  async function appWorld() {
    const w = await knowledgeWorld(startServer);
    const workspace = await GitWorkspace.open(w.server.repoPath);
    const ok = async (answer: ReturnType<typeof w.call>, status = 200) => {
      const { status: is, json } = await answer;
      expect(is, JSON.stringify(json)).toBe(status);
      return json;
    };
    const parent = async (ref: string) => (await workspace.resolve(ref)) as string;
    const commit = async (ref: string, text: string, renamedKeys: Record<string, string>) =>
      ok(
        w.call(w.expert, "POST", `/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
          expectedParent: await parent(ref),
          changes: { upsert: [{ path: SYSTEMS, content: text }], delete: [] },
          origin: "editor",
          renamedKeys,
        }),
        201,
      );
    /** As a push does it: nobody tells the app that a key has a new name. */
    const push = async (text: string) =>
      workspace.commit({
        ref: "main",
        expectedParent: await parent("main"),
        changes: { upsert: new Map([[SYSTEMS, text]]) },
        author: { name: "Jörg", email: "joerg@example.invalid" },
        message: "x",
      });
    const at = async (element: string) =>
      (await ok(w.call(w.viewer, "GET", `${KNOWLEDGE_URL}?ref=main&element=${element}`))).sources;
    const waiting = () => ok(w.call(w.expert, "GET", "/api/v1/refs/main/waiting?for=experts"));
    return { ...w, ok, commit, push, at, waiting };
  }

  test("a source follows a save on main", async () => {
    const w = await appWorld();
    await w.source("Wiki", "element:erp.pps");
    await w.commit("main", system("sap", "plan"), {
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.plan",
    });
    expect(await w.at("element:sap.plan")).toHaveLength(1);
  });

  test("a dictionary stays behind where the system has one already, everything else goes along; a swap swaps them", async () => {
    const w = await appWorld();
    const mine = await w.source("Meine Liste", "element:erp", "dictionary");
    const wiki = await w.source("Wiki", "element:erp");
    const [other] = await w.server.db
      .insert(knowledgeSources)
      .values({
        ...{ element: "element:sap", kind: "dictionary", name: "Andere", publisher: "own" },
        createdAt: new Date(),
      })
      .returning();
    const places = async () =>
      Object.fromEntries(
        (await w.server.db.select().from(knowledgeSources)).map(({ id, element }) => [id, element]),
      );
    const anchors = new KnowledgeAnchors({ db: w.server.db, models: undefined as never });
    await anchors.followOnMain({ renamedKeys: { "element:erp": "element:sap" } as never });
    expect(await places()).toEqual({
      [mine.id]: "element:erp",
      [wiki.id]: "element:sap",
      [other?.id as string]: "element:sap",
    });
    const renamedKeys = { "element:erp": "element:sap", "element:sap": "element:erp" } as never;
    await anchors.followOnMain({ renamedKeys });
    expect(await places()).toEqual({
      [mine.id]: "element:sap",
      [wiki.id]: "element:erp",
      [other?.id as string]: "element:erp",
    });
  });

  test("a source follows a save in a scenario that alone has the system", async () => {
    const w = await appWorld();
    await w.ok(w.call(w.expert, "POST", "/api/v1/scenarios", { name: "neu", from: "main" }), 201);
    await w.source();
    await w.push('system mes "MES" {\n  category erp\n}\n');
    await w.commit("scenario/neu", system("sap"), {
      "element:erp": "element:sap",
      "element:erp.pps": "element:sap.pps",
    });
    const [row] = await w.server.db.select().from(knowledgeSources);
    expect(row?.element).toBe("element:sap");
  });

  test("after a push that renames, the source waits for the Experts, who move or delete it; the mail says nothing", async () => {
    const w = await appWorld();
    const { id } = await w.source("Altes Wiki");
    await w.ok(w.call(w.expert, "POST", "/api/v1/snapshots", { name: "alt", ref: "main" }), 201);
    await w.push(system("sap"));
    const list = await w.waiting();
    expect(list.entries).toEqual([
      {
        ...{ kind: "knowledge", ref: null, department: null },
        ...{ source: id, name: "Altes Wiki", element: "element:erp", sourceKind: "wiki" },
      },
    ]);
    expect(list.elsewhere).toEqual([]);
    const person = { role: "expert", departments: [], via: "session" } as const;
    const mail = (await w.server.app.waiting.everything())(person);
    expect([mail.counts.size, mail.ids, mail.open]).toEqual([0, [], undefined]);

    const move = (who: typeof w.expert, element: string) =>
      w.call(who, "PUT", `${id}/element`, { ref: "main", from: "element:erp", element });
    expect((await move(w.viewer, "element:sap")).status).toBe(403);
    expect((await move(w.expert, "element:erp")).json.code).toBe("element_not_found");
    await w.ok(move(w.expert, "element:sap.pps"));
    expect(await w.at("element:sap.pps")).toHaveLength(1);
    expect((await w.waiting()).entries).toEqual([]);
    const admin = await sessionFor(w.server, [{ role: "admin" }]);
    const audit = await w.ok(w.call(admin, "GET", "/api/v1/admin/audit?limit=50"));
    expect(JSON.stringify(audit)).toContain('"move"');
  });
});
