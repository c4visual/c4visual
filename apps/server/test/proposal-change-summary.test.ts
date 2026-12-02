import type { FileChanges, ProposalListItem } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth, type Transport } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { proposalChangeSummaries } from "../src/db/schema.ts";
import type { ProposalService } from "../src/proposals/proposal-service.ts";
import { useSeededRepository, writeCommit } from "./git-seed.ts";
import { type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The change line of a proposal with a commit of files, on real git and PGlite: every
// write that moves a proposal head to content from files stores the lines of the model diff from
// the proposal's base to its head (`proposal_change_summaries`), and the list reads them as it
// reads the operation summaries, without a compile.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const system = (id: string, name: string) => `system ${id} "${name}" {\n  category erp\n}\n`;
const department = (id: string, name: string) => `department ${id} "${name}" {\n  uses erp\n}\n`;

const SYSTEMS = "catalog/systems.c4v";
const CRM = "catalog/crm.c4v";
const MES = "catalog/mes.c4v";
const PLM = "catalog/plm.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const SCALES = "catalog/scales.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const CRM_ERP = 'interface crm_erp crm -> erp "CRM → ERP" {\n  protocol rest\n}\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS]: system("erp", "ERP"),
  [EINKAUF]: department("einkauf", "Einkauf"),
  [VERTRIEB]: department("vertrieb", "Vertrieb"),
};

const AUTHOR = { name: "Erika Expertin", email: "erika@example.invalid" };

// main: c0 (BASE). `scenario/mes` forks from it and adds the MES.
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE, author: AUTHOR },
    { ref: "scenario/mes", parent: 0, files: { [MES]: system("mes", "MES") }, author: AUTHOR },
  ],
  { answerRepeats: true },
);

const ADDED_CRM = { change: "added", key: "element:crm", kind: "system", name: "CRM" };
const ADDED_MES = { change: "added", key: "element:mes", kind: "system", name: "MES" };
const ADDED_INTERFACE = {
  change: "added",
  key: "interface:crm_erp",
  kind: "interface",
  name: "CRM → ERP",
};
const changed = (key: string, kind: string, name: string) => ({
  change: "changed",
  key,
  kind,
  name,
});

function upsert(files: Record<string, string>, remove: readonly string[] = []): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [...remove],
  };
}

interface Fixture {
  readonly server: TestServer;
  readonly service: ProposalService;
  readonly repoPath: string;
  /** The head of `main` after the seed, and of `scenario/mes`. */
  readonly main: string;
  readonly scenario: string;
  person(
    grants: ReadonlyArray<{ role: Role; department?: string }>,
    transport?: Transport,
  ): Promise<Principal>;
  /** What the list says proposal `number` changes. */
  summary(number: number): Promise<ProposalListItem["changeSummary"]>;
  /** Whether proposal `number` has a stored summary of files. */
  stored(number: number): Promise<boolean>;
}

async function setup(): Promise<Fixture> {
  const { repoPath, workspace } = await seeded().copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const [main, scenario] = seeded().commits as [string, string];
  const service = server.app.proposals;
  return {
    server,
    service,
    repoPath,
    main,
    scenario,
    person: async (grants, transport = "rest") => {
      const userId = await userWith(server, grants);
      return principalFromAuth(await loadAuthContext(server.db, userId, "session"), transport);
    },
    summary: async (number) =>
      (await service.list()).proposals.find((proposal) => proposal.number === number)
        ?.changeSummary,
    stored: async (number) =>
      (
        await server.db
          .select({ number: proposalChangeSummaries.number })
          .from(proposalChangeSummaries)
          .where(eq(proposalChangeSummaries.number, number))
      ).length > 0,
  };
}

describe("a change set of files", () => {
  test("stores the lines of the diff from the base to the head; the next commit replaces them", async () => {
    const fixture = await setup();
    const { service, server, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Angebote per REST ins ERP",
      origin: "editor",
      changes: upsert({
        [CRM]: system("crm", "CRM"),
        [INTERFACES]: CRM_ERP,
        [VERTRIEB]: department("vertrieb", "Vertrieb und Service"),
      }),
    });
    // The first lines and the count of all, added before changed.
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, ADDED_INTERFACE],
      count: 3,
    });

    // A second save of the same system and one removal: the whole change again, the system once.
    const appended = await service.append({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      number: created.number,
      expectedHead: created.head,
      origin: "bpmn",
      changes: upsert({ [CRM]: system("crm", "Vertriebs-CRM") }, [INTERFACES]),
    });
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [
        { ...ADDED_CRM, name: "Vertriebs-CRM" },
        changed("org:vertrieb", "department", "Vertrieb und Service"),
      ],
      count: 2,
    });
    const [row] = await server.db
      .select()
      .from(proposalChangeSummaries)
      .where(eq(proposalChangeSummaries.number, created.number));
    expect(row).toMatchObject({ commit: appended.head, count: 2 });

    // The list reads what is stored: no compile, whatever the row says.
    await server.db
      .update(proposalChangeSummaries)
      .set({ count: 40 })
      .where(eq(proposalChangeSummaries.number, created.number));
    const compiles = server.app.models.cacheStats.compiles;
    expect((await fixture.summary(created.number))?.count).toBe(40);
    expect(server.app.models.cacheStats.compiles).toBe(compiles);
  });

  test("stored for a commit that is not the proposal's head gives no line, and no operation summaries", async () => {
    const fixture = await setup();
    const { service, server, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Vertrieb nutzt das ERP",
      origin: "form",
      changes: upsert({ [VERTRIEB]: department("vertrieb", "Vertrieb und Service") }),
      operations: {
        operations: [],
        summaries: [{ op: "addUsage", params: { target: "element:erp" } }] as const,
        extraPaths: [],
      },
    });
    await service.append({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      number: created.number,
      expectedHead: created.head,
      origin: "editor",
      changes: upsert({ [CRM]: system("crm", "CRM") }),
    });
    expect((await fixture.summary(created.number))?.count).toBe(2);

    // As a write leaves it whose summary could not be stored: the row of an older head.
    await server.db
      .update(proposalChangeSummaries)
      .set({ commit: created.head })
      .where(eq(proposalChangeSummaries.number, created.number));
    expect(await fixture.stored(created.number)).toBe(true);
    expect(await fixture.summary(created.number)).toBeUndefined();
  });

  test("that changes no element stores an empty summary: no line", async () => {
    const fixture = await setup();
    const { service, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Kommentar",
      origin: "upload",
      changes: upsert({ [SYSTEMS]: `// Das führende System\n${system("erp", "ERP")}` }),
    });
    expect(await fixture.stored(created.number)).toBe(true);
    expect(await fixture.summary(created.number)).toBeUndefined();
  });

  test("that changes a value scale has a line for it, after the elements", async () => {
    const fixture = await setup();
    const { service, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const scale = (values: string) => `propertyScale criticality ${values}
`;
    // Only a scale: no element changes, and the row still says what the proposal does.
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Kritikalität in Stufen",
      origin: "editor",
      changes: upsert({ [SCALES]: scale('"niedrig", "hoch"') }),
    });
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [{ change: "scaleAdded", property: "criticality" }],
      count: 1,
    });

    // With elements: they come first, the scale is counted with them.
    await service.append({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      number: created.number,
      expectedHead: created.head,
      origin: "editor",
      changes: upsert({
        [CRM]: system("crm", "CRM"),
        [INTERFACES]: CRM_ERP,
        [SCALES]: scale('"niedrig", "mittel", "hoch"'),
      }),
    });
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, ADDED_INTERFACE],
      count: 3,
    });
  });

  test("with a renamed key reads the rename as one changed element", async () => {
    const fixture = await setup();
    const { service, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const uses = (id: string, name: string) => `department ${id} "${name}" {\n  uses sap\n}\n`;
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "ERP heißt SAP",
      origin: "editor",
      changes: upsert({
        [SYSTEMS]: system("sap", "ERP"),
        [CRM]: system("crm", "CRM"),
        [EINKAUF]: uses("einkauf", "Einkauf"),
        [VERTRIEB]: uses("vertrieb", "Vertrieb"),
      }),
      renamedKeys: { "element:erp": "element:sap" },
    });
    // Not "ERP entfernen" and "ERP hinzufügen"; the departments only follow the rename.
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, changed("element:sap", "system", "ERP")],
      count: 2,
    });
  });
});

describe("operations", () => {
  const usage = (target: string) => ({ op: "addUsage", params: { target } }) as const;
  const operations = (...targets: string[]) => ({
    operations: [],
    summaries: targets.map(usage),
    extraPaths: [],
  });

  test("alone keep their summaries; after a commit of files the diff's lines stand for them too", async () => {
    const fixture = await setup();
    const { service, main } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Vertrieb und Service",
      origin: "form",
      changes: upsert({ [VERTRIEB]: department("vertrieb", "Vertrieb und Service") }),
      operations: operations("element:erp"),
    });
    expect(await fixture.stored(created.number)).toBe(false);
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [usage("element:erp")],
      count: 1,
    });

    const append = (head: string, changes: FileChanges, stored?: ReturnType<typeof operations>) =>
      service.append({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        number: created.number,
        expectedHead: head,
        origin: stored === undefined ? "editor" : "form",
        changes,
        ...(stored === undefined ? {} : { operations: stored }),
      });
    // More operations: still the operation summaries, oldest batch first.
    const second = await append(
      created.head,
      upsert({ [EINKAUF]: department("einkauf", "Einkauf und Logistik") }),
      operations("element:crm"),
    );
    expect(await fixture.stored(created.number)).toBe(false);
    expect((await fixture.summary(created.number))?.count).toBe(2);

    // An Expert edits the proposal's files: from here on its row reads the model diff.
    const third = await append(second.head, upsert({ [CRM]: system("crm", "CRM") }));
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, changed("org:einkauf", "department", "Einkauf und Logistik")],
      count: 3,
    });

    // Operations after it are in the diff as well.
    await append(third.head, upsert({ [MES]: system("mes", "MES") }), operations("element:mes"));
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, ADDED_MES],
      count: 4,
    });
  });
});

describe("a refresh", () => {
  test("keeps what the proposal changes: what the target brought in is no line", async () => {
    const fixture = await setup();
    const { service, server, main, repoPath } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const create = (title: string, files: Record<string, string>, stored: boolean) =>
      service.create({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        target: "main",
        baseCommit: main,
        title,
        origin: stored ? "form" : "upload",
        changes: upsert(files),
        ...(stored
          ? {
              operations: {
                operations: [],
                summaries: [{ op: "addUsage", params: { target: "element:erp" } }] as const,
                extraPaths: [],
              },
            }
          : {}),
      });
    const files = await create("CRM", { [CRM]: system("crm", "CRM") }, false);
    const form = await create(
      "Einkauf",
      { [EINKAUF]: department("einkauf", "Einkauf und Logistik") },
      true,
    );
    // main gains the PLM.
    const moved = await writeCommit(repoPath, {
      ref: "main",
      parent: main,
      files: { [PLM]: system("plm", "PLM") },
      author: AUTHOR,
      message: "PLM",
    });
    for (const proposal of [files, form]) {
      await service.refresh({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        number: proposal.number,
        expectedHead: proposal.head,
        expectedTargetHead: moved,
      });
    }
    expect(await fixture.summary(files.number)).toEqual({ summaries: [ADDED_CRM], count: 1 });
    const [row] = await server.db
      .select({ commit: proposalChangeSummaries.commit })
      .from(proposalChangeSummaries)
      .where(eq(proposalChangeSummaries.number, files.number));
    expect(row?.commit).toBe(await server.app.models.resolve(`proposal/${files.number}`));
    // A proposal of operations only stays one.
    expect(await fixture.stored(form.number)).toBe(false);
    expect((await fixture.summary(form.number))?.summaries[0]).toHaveProperty("op", "addUsage");
  });
});

describe("a git push", () => {
  test("stores the summary of the pushed head when it registers a proposal and when it adds commits", async () => {
    const fixture = await setup();
    const { service, main, repoPath } = fixture;
    const expert = await fixture.person([{ role: "expert" }], "git");
    const first = await writeCommit(repoPath, {
      ref: "proposal/crm",
      parent: main,
      files: { [CRM]: system("crm", "CRM") },
      author: AUTHOR,
      message: "CRM",
    });
    const plan = {
      branch: "proposal/crm",
      target: "main",
      base: main,
      title: "CRM einführen",
      description: "",
    };
    const { number } = await service.recordPush({
      principal: expert,
      transport: "git",
      plan: { ...plan, old: null, head: first, kind: "create", number: null, paths: [CRM] },
    });
    expect(await fixture.summary(number)).toEqual({ summaries: [ADDED_CRM], count: 1 });

    const second = await writeCommit(repoPath, {
      ref: "proposal/crm",
      parent: first,
      files: { [INTERFACES]: CRM_ERP, [MES]: system("mes", "MES") },
      author: AUTHOR,
      message: "Schnittstelle und MES",
    });
    await service.recordPush({
      principal: expert,
      transport: "git",
      plan: {
        ...plan,
        old: first,
        head: second,
        kind: "commit",
        number,
        paths: [CRM, INTERFACES, MES],
      },
    });
    expect(await fixture.summary(number)).toEqual({ summaries: [ADDED_CRM, ADDED_MES], count: 3 });
  });

  test("whose summary cannot be stored is recorded all the same; its row has no line of the old head", async () => {
    const fixture = await setup();
    const { service, server, main, repoPath } = fixture;
    const expert = await fixture.person([{ role: "expert" }], "git");
    const first = await writeCommit(repoPath, {
      ref: "proposal/crm",
      parent: main,
      files: { [CRM]: system("crm", "CRM") },
      author: AUTHOR,
      message: "CRM",
    });
    const plan = {
      branch: "proposal/crm",
      target: "main",
      base: main,
      title: "CRM einführen",
      description: "",
    };
    const { number } = await service.recordPush({
      principal: expert,
      transport: "git",
      plan: { ...plan, old: null, head: first, kind: "create", number: null, paths: [CRM] },
    });
    expect(await fixture.summary(number)).toEqual({ summaries: [ADDED_CRM], count: 1 });

    // The pushed head is not gated: its compile is this write's, and a busy pool refuses it.
    const second = await writeCommit(repoPath, {
      ref: "proposal/crm",
      parent: first,
      files: { [MES]: system("mes", "MES") },
      author: AUTHOR,
      message: "MES",
    });
    const compiledCommit = vi
      .spyOn(server.app.models, "compiledCommit")
      .mockRejectedValue(new Error("compile pool overloaded"));
    const recorded = await service.recordPush({
      principal: expert,
      transport: "git",
      plan: { ...plan, old: first, head: second, kind: "commit", number, paths: [CRM, MES] },
    });
    expect(compiledCommit).toHaveBeenCalledWith(second);
    compiledCommit.mockRestore();

    // The push stands: the row holds the new head and its `committed` event.
    expect(recorded).toEqual({ number, target: "main", kind: "commit" });
    const detail = await service.get(number);
    expect(detail?.head).toBe(second);
    expect(detail?.events.at(-1)).toMatchObject({ type: "committed", commit: second });
    // The stored summary is still the first head's, so the row says nothing (not "CRM" alone).
    const [row] = await server.db
      .select({ commit: proposalChangeSummaries.commit })
      .from(proposalChangeSummaries)
      .where(eq(proposalChangeSummaries.number, number));
    expect(row?.commit).toBe(first);
    expect(await fixture.summary(number)).toBeUndefined();

    // The next push stores the whole change again.
    const third = await writeCommit(repoPath, {
      ref: "proposal/crm",
      parent: second,
      files: { [INTERFACES]: CRM_ERP },
      author: AUTHOR,
      message: "Schnittstelle",
    });
    await service.recordPush({
      principal: expert,
      transport: "git",
      plan: {
        ...plan,
        old: second,
        head: third,
        kind: "commit",
        number,
        paths: [CRM, INTERFACES, MES],
      },
    });
    expect(await fixture.summary(number)).toEqual({ summaries: [ADDED_CRM, ADDED_MES], count: 3 });
  });
});

describe("a scenario's proposal", () => {
  test("stores what the scenario changes against main, and again when it follows the scenario", async () => {
    const fixture = await setup();
    const { service, scenario, repoPath } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await service.createFromScenario({
      principal: expert,
      transport: "rest",
      slug: "mes",
      title: "Soll MES",
      expectedHead: scenario,
    });
    expect(created.origin).toBe("scenario");
    expect(await fixture.summary(created.number)).toEqual({ summaries: [ADDED_MES], count: 1 });

    const next = await writeCommit(repoPath, {
      ref: "scenario/mes",
      parent: scenario,
      files: { [CRM]: system("crm", "CRM"), [INTERFACES]: CRM_ERP },
      author: AUTHOR,
      message: "CRM im Soll",
    });
    await service.followScenario({
      principal: expert,
      transport: "rest",
      slug: "mes",
      expectedHead: next,
      expectedProposalHead: created.head,
    });
    expect(await fixture.summary(created.number)).toEqual({
      summaries: [ADDED_CRM, ADDED_MES],
      count: 3,
    });
  });
});
