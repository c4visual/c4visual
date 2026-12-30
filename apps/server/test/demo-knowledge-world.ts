import type { CompanyModel } from "@c4visual/model";
import { type DemoSource, loadDemoKnowledge } from "../src/demo/demo-knowledge.ts";
import { KnowledgeFiles } from "../src/knowledge/files.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import type { useTestServer } from "./helpers.ts";
import { knowledgeWorld } from "./knowledge-world.ts";

/** An install into which the demo's load brings these sources (#668), without the company: only their systems are there. */
export async function demoKnowledgeWorld(
  startServer: ReturnType<typeof useTestServer>,
  toLoad: readonly DemoSource[],
  { dictionaryColumns = 5000, tokenId = null as string | null } = {},
) {
  const w = await knowledgeWorld(startServer, {
    limits: { dictionaryColumns },
    files: {
      "catalog/more.c4v": 'system mes "MES" { category mes }\nsystem crm "CRM" { category crm }\n',
    },
  });
  const { db } = w.server;
  const system = { kind: "system" };
  const elements = Object.fromEntries(toLoad.map(({ element }) => [element, system]));
  const sources = new KnowledgeSourceService({
    ...{ db, recordAudit: async () => {}, hasRef: async () => true },
    model: async () => ({ elements }) as unknown as CompanyModel,
    pictures: { drop: async () => {} } as never,
  });
  const files = new KnowledgeFiles({
    ...{ db, entrance: w.entrance, held: async () => new Set<string>() },
    ...{
      pictures: { drop: async () => {} },
      recordAudit: async () => {},
      limits: {
        files: 200,
        fileBytes: 1024 * 1024,
        textBytes: 1024 * 1024,
        pictureBytes: 1024 * 1024,
      },
    },
  });
  const failed: unknown[] = [];
  const log = { info: () => {}, error: (one: object) => failed.push(one) };
  const principal = { userId: w.expert.userId, role: "admin", tokenId } as never;
  await loadDemoKnowledge(
    { sources, files, entrance: w.entrance },
    principal,
    toLoad,
    log as never,
  );
  return { ...w, db, failed };
}
