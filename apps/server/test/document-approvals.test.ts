// Who stands behind a document's text and what it rests on (ADR-0049 §7, #558), through every channel, over REST
// on real git repositories: who let it in, whether the department itself did, the facts of its step, and what
// counts in which version. The rules alone, without git: document-update-records.test.ts and document-standing-rules.test.ts.
import { contentIdOf } from "@c4visual/model";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { auditEvents, documentApprovals, roleAssignments, users } from "../src/db/schema.ts";
import { storeAppCommit } from "../src/model/app-commits.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  ADOPTER,
  BASE,
  call,
  commit,
  DOCUMENT,
  EINKAUF,
  einkauf,
  factRows,
  intoMain,
  merge,
  propose,
  pushed,
  refUrl,
  renameDocument,
  rows,
  SCENARIO,
  type Started,
  scenario,
  TEXT_FILE,
  textAt,
  told,
  useApprovals,
  versionsAt,
  withSecond,
} from "./document-approvals-fixtures.ts";
import { client } from "./git-client.ts";
import { PUSH_TIMEOUT, pushing } from "./git-push-fixtures.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const { start, startServer } = useApprovals();
// A push moves the branch in a git process of its own, which the memory of the other copies does not see.
const seededForPush = useSeededRepository([
  { ref: "main", parent: null, files: BASE, author: ADOPTER },
]);

describe("who let a text in", () => {
  test("an Expert takes a department's text over; its KeyUser approves it; IT approves its own guide", async () => {
    const s = await start();
    const first = await commit(s, s.expert, "main", { [TEXT_FILE]: "Vom Experten.\n" });
    expect(await textAt(s, "main")).toMatchObject({
      commit: first,
      text: "Vom Experten.\n",
      approval: { state: "taken-over", person: "Eva Expertin", commit: first, channel: "rest" },
    });
    const second = await commit(s, s.both, "main", {
      [TEXT_FILE]: "Vom Einkauf.\n",
      "catalog/stoerungen.md": "Zweimal neu starten.\n",
    });
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: second,
    });
    expect((await textAt(s, "main", "document:stoerungen")).approval).toMatchObject({
      state: "approved",
    });
    // Another department's KeyUser is no one of Einkauf's.
    const other = await s.person("Vera Vertrieb", [
      { role: "expert" },
      { role: "keyuser", department: "vertrieb" },
    ]);
    await commit(s, other, "main", { [TEXT_FILE]: "Von Vertrieb.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over" });
    const { versions, complete } = await versionsAt(s, "main");
    expect(versions.map(({ approval }) => [approval?.state, approval?.person])).toEqual([
      ["taken-over", "Vera Vertrieb"],
      ["approved", "Kai Keyuser"],
      ["taken-over", "Eva Expertin"],
      ["taken-over", null],
    ]);
    expect(complete).toBe(true);
  });

  test("a merged proposal: the merger, and whether the step changed with the text", async () => {
    const s = await start();
    const keyuser = await s.person("Karl Einkauf", [{ role: "keyuser", department: "einkauf" }]);
    const both = await propose(s, keyuser, s.both, {
      [TEXT_FILE]: "Im neuen ERP.\n",
      [EINKAUF]: einkauf({ step: "system neu" }),
    });
    // A text only the proposal holds: nobody has let it in.
    expect(await textAt(s, `proposal/${both.number}`)).toMatchObject({
      text: "Im neuen ERP.\n",
      approval: null,
      basis: [],
    });
    expect((await versionsAt(s, `proposal/${both.number}`)).versions[0]?.approval).toBeNull();
    const merged = await both.merge();
    const answer = await textAt(s, "main");
    expect(answer.approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: merged,
    });
    expect(told(answer.basis)).toEqual([
      [
        "process:p2p bestellen",
        "name Bestellen",
        "performer role:einkauf.einkaeufer",
        "system element:neu",
        "changed true",
      ],
    ]);
    const only = await propose(s, keyuser, s.expert, { [TEXT_FILE]: "Genauer.\n" });
    await only.merge();
    const later = await textAt(s, "main");
    expect(later.approval).toMatchObject({ state: "taken-over", person: "Eva Expertin" });
    expect(told(later.basis)[0]?.at(-1)).toBe("changed false");
    // A new step the version before did not have did not change either.
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Mit neuem Schritt.\n",
      [EINKAUF]: einkauf({ step: "system neu", describes: 'describes p2p step "pruefen"' }).replace(
        "    step freigeben",
        '    step pruefen "Prüfen" { manual }\n    step freigeben',
      ),
    });
    expect(told((await textAt(s, "main")).basis)).toEqual([
      ["process:p2p pruefen", "name Prüfen", "manual", "changed false"],
    ]);
  });

  test(
    "a push: the person who pushed, named as such, whoever wrote the commits",
    async () => {
      const p = await pushing(startServer, { seeded: seededForPush });
      try {
        await client(p.work, ["config", "user.name", "Jemand Anderes"]);
        // An Expert who is the department's KeyUser too: the push counts as their word, marked as one (ADR-0049 §5).
        await p.server.db
          .insert(roleAssignments)
          .values({ userId: p.userId, role: "keyuser", department: "einkauf" });
        await p.commit({ [TEXT_FILE]: "Zwischenstand.\n" });
        await p.commit({ [TEXT_FILE]: "Gepusht.\n" });
        const pushed = await p.push(["main"]);
        expect(pushed.code, pushed.stderr).toBe(0);
        const made = await p.server.db.select().from(documentApprovals);
        const row = made.find(({ content }) => content === contentIdOf("Gepusht.\n"));
        expect(row).toMatchObject({
          commit: await p.repository.resolve("main"),
          transport: "git",
          state: "approved",
          fromCommit: false,
        });
        const [user] = await p.server.db
          .select()
          .from(users)
          .where(eq(users.id, row?.personId ?? ""));
        expect(row?.personName).toBe(user?.displayName ?? user?.subject);
        expect(row?.personName).not.toBe("Jemand Anderes");
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test("the record outlives the person", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    for (const table of ["sessions", "role_assignments"])
      await s.server.db.execute(
        sql`delete from ${sql.identifier(table)} where user_id = ${s.both.userId}`,
      );
    await s.server.db.execute(sql`delete from audit_events`);
    await s.server.db.execute(sql`delete from users where id = ${s.both.userId}`);
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
    });
  });

  test("a document that stays in another system has no text here and no approval", async () => {
    const s = await start();
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf().replace('file "bestellen.md"', 'url "https://dms.example/1"') },
      { delete: [TEXT_FILE] },
    );
    expect(await textAt(s, "main")).toMatchObject({ text: null, approval: null, basis: [] });
    expect(await versionsAt(s, "main")).toMatchObject({ versions: [], complete: true });
    expect(
      (await call(s, s.expert, "GET", `${refUrl("main")}/documents/document:weg`)).body,
    ).toMatchObject({ code: "element_not_found" });
    expect(
      (await call(s, s.expert, "GET", `${refUrl("scenario/weg")}/documents/${DOCUMENT}`)).body,
    ).toMatchObject({ code: "ref_not_found" });
  });
});

describe("whose word it is", () => {
  /** `main` moved to a commit with a new text, told as `event` says; the record of it. */
  const told = async (s: Started, text: string, event: Partial<RefUpdateEvent>) => {
    const old = (await s.workspace.resolve("main")) as string;
    const [head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: old, files: { [TEXT_FILE]: text } },
    ])) as [string];
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: null, transport: "rest" },
      origin: "merge",
      ref: "main",
      old,
      new: head,
      paths: [TEXT_FILE],
      ...event,
    });
    return (await rows(s)).find((row) => row.commit === head);
  };

  test("a commit and a merge over REST with an API token take the text over, whoever owns the token", async () => {
    const s = await start();
    const { token } = await createApiToken(s.server.db, {
      userId: s.both.userId,
      name: "Skript",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    await commit(s, { token }, "main", {
      [TEXT_FILE]: "Vom Skript.\n",
      "catalog/stoerungen.md": "Vom Skript.\n",
    });
    const taken = { state: "taken-over", person: "Kai Keyuser", channel: "rest" };
    expect((await textAt(s, "main")).approval).toMatchObject(taken);
    expect((await textAt(s, "main", "document:stoerungen")).approval).toMatchObject(taken);
    const proposed = await propose(s, s.expert, { token }, { [TEXT_FILE]: "Vorgeschlagen.\n" });
    await proposed.merge();
    expect((await textAt(s, "main")).approval).toMatchObject(taken);
    // The same person from a login session.
    await commit(s, s.both, "main", { [TEXT_FILE]: "Vom Einkauf.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ ...taken, state: "approved" });
  });

  test("what each channel records", async () => {
    const s = await start();
    const by = (transport: "rest" | "git" | "mcp", tokenId: string | null) => ({
      actor: { userId: s.both.userId, tokenId, transport },
    });
    const states: unknown[] = [];
    for (const event of [by("rest", null), by("rest", "t"), by("git", "t"), by("mcp", "t")]) {
      states.push((await told(s, `Text ${states.length}.\n`, event))?.state);
    }
    expect(states).toEqual(["approved", "taken-over", "approved", "taken-over"]);
  });

  test("a merge repaired after a crash and one nobody made are no approval of the department", async () => {
    const s = await start();
    expect(await told(s, "Repariert.\n", { recovered: true })).toMatchObject({
      state: "taken-over",
      personId: s.both.userId,
      fromCommit: false,
    });
    expect(await told(s, "Vom Server.\n", { actor: null })).toMatchObject({
      state: "taken-over",
      personId: null,
      personName: null,
      transport: null,
    });
  });

  test("a record that fails loses neither the save nor its audit entry", async () => {
    const s = await start({ retryAfterMs: [] });
    const { documentApprovals: approvals, models } = s.app;
    const record = approvals.refUpdated.bind(approvals);
    const failing = vi.spyOn(approvals, "refUpdated").mockImplementation(async (event) => {
      const reading = vi.spyOn(models, "readCompiled").mockRejectedValue(new Error("kaputt"));
      await record(event).finally(() => reading.mockRestore());
    });
    const saved = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    failing.mockRestore();
    const recorded = async () => (await rows(s)).find((row) => row.commit === saved);
    expect(await recorded()).toBeUndefined();
    const events = await s.server.db
      .select({ actor: auditEvents.actorId })
      .from(auditEvents)
      .where(eq(auditEvents.newCommit, saved));
    expect(events).toEqual([{ actor: s.both.userId }]);
    // The sweep makes one from the commit: taken over, since git does not say which role the person had.
    await s.app.documentApprovals.sweep();
    expect(await recorded()).toMatchObject({ state: "taken-over", fromCommit: true });
  });
});

describe("a record that fails for a moment", () => {
  const failOnce = (s: Started) => {
    const { records } = s.app.documentApprovals;
    return vi.spyOn(records, "add").mockRejectedValueOnce(new Error("the database restarts"));
  };
  const recorded = async (s: Started, head: string) =>
    (await rows(s)).find((row) => row.commit === head);

  test("is tried again, so the KeyUser's word is not lost", async () => {
    const s = await start({ retryAfterMs: [0] });
    failOnce(s);
    const saved = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    await vi.waitFor(async () =>
      expect(await recorded(s, saved)).toMatchObject({
        state: "approved",
        personId: s.both.userId,
        fromCommit: false,
      }),
    );
  });

  test("replaces what a sweep read from the commit meanwhile, at the latest when the server stops", async () => {
    const s = await start({ retryAfterMs: [3_600_000] });
    failOnce(s);
    const saved = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    await s.app.documentApprovals.sweep();
    expect(await recorded(s, saved)).toMatchObject({ state: "taken-over", fromCommit: true });
    await s.app.documentApprovals.stop();
    expect(await recorded(s, saved)).toMatchObject({ state: "approved", fromCommit: false });
  });
});

describe("who wrote the text", () => {
  const SECOND = "departments/einkauf/zweite.md";
  const LENA = { name: "Lena", email: "lena@example.com" };
  const LARS = { name: "Lars", email: "lars@example.com" };
  const written = async (s: Started, head: string) =>
    Object.fromEntries(
      (await rows(s))
        .filter((row) => row.commit === head)
        .map(({ document, writerId, writerName }) => [
          document.slice("document:einkauf.".length),
          [writerId, writerName],
        ]),
    );
  const account = async (s: Started, name: string, email: string) => {
    const person = await s.person(name, [{ role: "keyuser", department: "einkauf" }]);
    await s.server.db.update(users).set({ email }).where(eq(users.id, person.userId));
    return person;
  };
  /** Two documents with a text of their own, and a push of `commits` on top. */
  const push = async (
    s: Started,
    commits: Omit<Parameters<typeof writeCommits>[1][number], "ref">[],
  ) => {
    const base = await commit(s, s.expert, "main", {
      [EINKAUF]: withSecond("zweite", "zweite.md"),
      [SECOND]: "Alt.\n",
    });
    const made = await writeCommits(
      s.repoPath,
      commits.map(
        (one, index) => ({ ...one, ref: "main", parent: index === 0 ? base : index - 1 }) as never,
      ),
    );
    const head = made.at(-1) as string;
    await s.app.documentApprovals.refUpdated({
      type: "ref-update",
      actor: { userId: s.both.userId, tokenId: "t", transport: "git" },
      origin: "git",
      ref: "main",
      old: base,
      new: head,
      paths: [EINKAUF, TEXT_FILE, SECOND],
    });
    return head;
  };

  test("a push of several commits by two authors: for each text the last one who changed it", async () => {
    const s = await start();
    const lena = await account(s, "Lena", LENA.email);
    const head = await push(s, [
      { parent: null, files: { [TEXT_FILE]: "Entwurf.\n" }, author: LARS },
      { parent: null, files: { [TEXT_FILE]: "Fertig.\n" }, author: LENA },
      { parent: null, files: { [SECOND]: "Neu.\n" }, author: LARS },
    ]);
    // Lars has no account here: the commit says his name.
    expect(await written(s, head)).toEqual({
      bestellen: [lena.userId, "Lena"],
      zweite: [null, "Lars"],
    });
  });

  test("two accounts with one address: nobody can say which of them it was", async () => {
    const s = await start();
    await account(s, "Lena", LENA.email);
    await account(s, "Lena (alt)", LENA.email.toUpperCase());
    const head = await push(s, [
      { parent: null, files: { [TEXT_FILE]: "Neu.\n", [SECOND]: "Neu.\n" }, author: LENA },
    ]);
    const { bestellen, zweite } = await written(s, head);
    expect(bestellen?.[0]).toBeNull();
    expect(zweite).toEqual(bestellen);
  });

  test("a proposal two people wrote on: each text has its own writer, neither the one who merged", async () => {
    const s = await start();
    const lena = await account(s, "Lena", LENA.email);
    const lars = await account(s, "Lars", LARS.email);
    const proposal = await propose(s, lena, s.both, {
      [EINKAUF]: withSecond("zweite", "zweite.md"),
      [SECOND]: "Neu.\n",
    });
    const more = await writeCommits(s.repoPath, [
      {
        ref: `proposal/${proposal.number}`,
        parent: proposal.head,
        files: { [TEXT_FILE]: "Neu.\n" },
        author: LARS,
      },
    ]);
    const merged = await merge(s, s.both, proposal.number, more[0] as string);
    expect(await written(s, merged)).toEqual({
      bestellen: [lars.userId, "Lars"],
      zweite: [lena.userId, "Lena"],
    });
  });
});

describe("only the describes lines change", () => {
  test("an approved text attached to a step stays approved and gets the step's facts of that day", async () => {
    const s = await start();
    await commit(s, s.both, "main", {
      [TEXT_FILE]: "Anmelden.\n",
      [EINKAUF]: einkauf({ describes: "" }),
    });
    const approved = await textAt(s, "main");
    expect(approved.basis).toEqual([]);
    const attached = await commit(s, s.expert, "main", { [EINKAUF]: einkauf() });
    const answer = await textAt(s, "main");
    expect(answer.approval).toEqual(approved.approval);
    expect(answer.basis).toMatchObject([
      { target: "process:p2p", step: "bestellen", commit: attached },
    ]);
    // In the version before, the added facts do not count.
    expect((await textAt(s, approved.commit)).basis).toEqual([]);
  });

  test("of two steps the one that stays keeps its older facts", async () => {
    const s = await start();
    const first = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    // The step runs on another system since, and the text describes a second one.
    await commit(s, s.expert, "main", { [EINKAUF]: einkauf({ step: "system neu" }) });
    const second = await commit(s, s.expert, "main", {
      [EINKAUF]: einkauf({
        step: "system neu",
        describes: 'describes p2p step "bestellen"\n    describes p2p step "freigeben"',
      }),
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", commit: first });
    expect(basis.map(({ step, commit }) => [step, commit])).toEqual([
      ["bestellen", first],
      ["freigeben", second],
    ]);
    expect(told(basis)[0]).toContain("system element:erp");
  });

  test("a rename of the process and of the document, and a move of the text, store nothing", async () => {
    const s = await start();
    const first = await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    const before = [await rows(s), await factRows(s)];
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung" }) },
      { renamedKeys: { "process:p2p": "process:beschaffung" } },
    );
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ process: "beschaffung", id: "bestellung_anlegen" }) },
      { renamedKeys: { [DOCUMENT]: "document:einkauf.bestellung_anlegen" } },
    );
    const moved = "departments/einkauf/texte/bestellen.md";
    await commit(
      s,
      s.expert,
      "main",
      {
        [EINKAUF]: einkauf({
          process: "beschaffung",
          id: "bestellung_anlegen",
          file: "texte/bestellen.md",
        }),
        [moved]: "Neu.\n",
      },
      { delete: [TEXT_FILE], movedPaths: { [TEXT_FILE]: moved } },
    );
    expect([await rows(s), await factRows(s)]).toEqual(before);
    const key = "document:einkauf.bestellung_anlegen";
    const { approval, basis } = await textAt(s, "main", key);
    expect(approval).toMatchObject({ state: "approved", commit: first });
    expect(basis).toMatchObject([
      { target: "process:beschaffung", step: "bestellen", commit: first },
    ]);
    // The history goes on under the earlier key and path.
    const { versions, complete } = await versionsAt(s, "main", key);
    expect(versions.map(({ commit }) => commit)).toEqual([first, s.main]);
    expect(complete).toBe(true);
  });

  test("a document that takes a renamed one's old key does not take its approval", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Neu.\n" });
    await commit(
      s,
      s.expert,
      "main",
      { [EINKAUF]: einkauf({ id: "umbenannt" }) },
      { renamedKeys: { [DOCUMENT]: "document:einkauf.umbenannt" } },
    );
    const copy = einkauf({ id: "umbenannt" }).replace(
      /}\n}\n$/,
      '}\n  document bestellen "Kopie" { kind work_instruction  file "kopie.md" }\n}\n',
    );
    await commit(s, s.expert, "main", {
      [EINKAUF]: copy,
      "departments/einkauf/kopie.md": "Neu.\n",
    });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "taken-over" });
    expect((await textAt(s, "main", "document:einkauf.umbenannt")).approval).toMatchObject({
      state: "approved",
    });
  });
});

describe("what counts in which version", () => {
  test("a KeyUser's approval in a scenario stays when an Expert merges the scenario", async () => {
    const s = await start();
    await scenario(s);
    const given = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Fürs neue ERP.\n" });
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: s.main });
    const before = (await rows(s)).length;
    await intoMain(s, s.expert);
    expect((await rows(s)).length).toBe(before);
    const answer = await textAt(s, "main");
    expect(answer).toMatchObject({
      text: "Fürs neue ERP.\n",
      approval: { state: "approved", person: "Kai Keyuser", commit: given },
    });
    expect(answer.basis).toMatchObject([{ commit: given }]);
    // The version on main came with the merge; who stands behind it is the KeyUser.
    const [version] = (await versionsAt(s, "main")).versions;
    expect(version).toMatchObject({ author: "Eva Expertin", approval: { person: "Kai Keyuser" } });
  });

  test("the same text approved on main and in a scenario keeps both; the approval goes first", async () => {
    const s = await start();
    await scenario(s);
    const inScenario = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Gleich.\n" });
    const onMain = await commit(s, s.expert, "main", { [TEXT_FILE]: "Gleich.\n" });
    const same = (await rows(s)).filter(({ content }) => content === contentIdOf("Gleich.\n"));
    expect(same.map(({ commit, state }) => [commit, state])).toEqual([
      [inScenario, "approved"],
      [onMain, "taken-over"],
    ]);
    expect((await textAt(s, "main")).approval).toMatchObject({ commit: onMain });
    await commit(s, s.expert, SCENARIO, { [EINKAUF]: einkauf({ step: "system neu" }) });
    await intoMain(s, s.expert);
    // Now main contains both: the later one is only taken over.
    expect((await textAt(s, "main")).approval).toMatchObject({
      state: "approved",
      commit: inScenario,
    });
  });

  test("a correction on main leaves the scenario's own text and its approver alone", async () => {
    const s = await start();
    await scenario(s);
    const own = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Fürs neue ERP.\n" });
    const corrected = await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Korrigiert.\n",
      "catalog/stoerungen.md": "Anders.\n",
    });
    const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: own,
      expectedMainHead: corrected,
      resolutions: [{ path: TEXT_FILE, take: "proposal" }],
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect((await textAt(s, SCENARIO)).approval).toMatchObject({
      state: "approved",
      person: "Kai Keyuser",
      commit: own,
    });
    // What the update brought along keeps its approval of main, and gets no second one.
    expect((await textAt(s, SCENARIO, "document:stoerungen")).approval).toMatchObject({
      commit: corrected,
    });
    expect((await rows(s)).filter(({ commit }) => commit === updated.body.commit)).toEqual([]);
  });

  test("a text brought back later is let in again", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await commit(s, s.both, "main", { [TEXT_FILE]: "Zwei.\n" });
    const again = await commit(s, s.expert, "main", { [TEXT_FILE]: "Eins.\n" });
    expect((await rows(s)).at(-1)).toMatchObject({ commit: again, state: "taken-over" });
    expect((await textAt(s, "main")).approval).toMatchObject({ state: "approved" });
  });
});

describe("a branch that follows another", () => {
  test("the facts a push stored stay when a second branch reaches the same commit", async () => {
    const s = await start();
    await scenario(s);
    const [moved, text] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [EINKAUF]: einkauf({ step: "system neu" }) } },
      { ref: "main", parent: 0, files: { [TEXT_FILE]: "Neu.\n" } },
    ])) as [string, string];
    await pushed(s, s.expert, "main", s.main, moved);
    await pushed(s, s.expert, "main", moved, text);
    const stored = [await rows(s), await factRows(s)];
    expect((await factRows(s)).at(-1)?.parts).toMatchObject([{ changed: false }]);
    await writeCommits(s.repoPath, [{ ref: SCENARIO, at: text }]);
    await pushed(s, s.both, SCENARIO, s.main, text);
    expect([await rows(s), await factRows(s)]).toEqual(stored);
  });

  test("a text main has without a record is approved by nobody who pulls it into a scenario", async () => {
    const s = await start();
    const [head] = (await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [TEXT_FILE]: "Verwaist.\n" } },
    ])) as [string];
    await s.app.documentApprovals.sweep();
    const stored = await rows(s);
    expect(stored.at(-1)).toMatchObject({ commit: head, fromCommit: true });
    await writeCommits(s.repoPath, [{ ref: SCENARIO, at: head }]);
    await pushed(s, s.both, SCENARIO, s.main, head);
    expect(await rows(s)).toEqual(stored);
  });

  test("a line that is new on main gets its facts with the merge", async () => {
    const s = await start();
    await scenario(s);
    await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    const both = 'describes p2p step "bestellen"\n    describes p2p step "freigeben"';
    const inScenario = await commit(s, s.expert, SCENARIO, {
      [TEXT_FILE]: "Gleich.\n",
      [EINKAUF]: einkauf({ describes: both }),
    });
    await intoMain(s, s.expert);
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ state: "approved", person: "Kai Keyuser" });
    // As the scenario stored them, although the text's own record there does not count.
    expect(basis).toMatchObject([
      { step: "bestellen" },
      { step: "freigeben", commit: inScenario, parts: [{ changed: false }] },
    ]);
  });
});

describe("the facts of the approval that counts", () => {
  test("a text approved again rests on its step of that day, not on an older attachment", async () => {
    const s = await start();
    await commit(s, s.both, "main", {
      [TEXT_FILE]: "Eins.\n",
      [EINKAUF]: einkauf({ describes: " " }),
    });
    await commit(s, s.expert, "main", { [EINKAUF]: einkauf() });
    expect(told((await textAt(s, "main")).basis)[0]).toContain("system element:erp");
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Zwei.\n",
      [EINKAUF]: einkauf({ step: "system neu" }),
    });
    const again = await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    const { approval, basis } = await textAt(s, "main");
    expect([approval?.commit, basis[0]?.commit]).toEqual([again, again]);
    expect(told(basis)[0]).toContain("system element:neu");
  });

  test("a line only a proposal has names no commit of the proposal", async () => {
    const s = await start();
    const attached = einkauf({ describes: 'describes p2p step "freigeben"' });
    const { number } = await propose(s, s.expert, s.expert, { [EINKAUF]: attached });
    const answer = await textAt(s, `proposal/${number}`);
    expect(answer.approval).toMatchObject({ commit: s.main });
    expect(answer.basis).toEqual([]);
  });

  test("a line written over two rows still has its facts", async () => {
    const s = await start();
    const over = (step: string) => einkauf({ describes: `describes p2p\n      step "${step}"` });
    await writeCommits(s.repoPath, [
      { ref: "main", parent: s.main, files: { [EINKAUF]: over("bestellen") } },
      { ref: "main", parent: 0, files: { [EINKAUF]: over("freigeben") } },
    ]);
    expect((await textAt(s, "main")).basis).toMatchObject([{ step: "freigeben" }]);
    await s.app.documentApprovals.sweep();
    expect((await factRows(s)).at(-1)).toMatchObject({ step: "freigeben", fromCommit: true });
  });
});

describe("one id on two branches", () => {
  test("a new document of the same id in a scenario, renamed there, leaves main's approval alone", async () => {
    const s = await start();
    const second = (id: string, file: string) =>
      `department einkauf {\n  document ${id} "F" { kind test_case  file "${file}" }\n}\n`;
    await scenario(s);
    const given = await commit(s, s.both, "main", {
      "departments/einkauf/a.c4v": second("pruefen", "a.md"),
      "departments/einkauf/a.md": "Von main.\n",
    });
    await commit(s, s.expert, SCENARIO, {
      "departments/einkauf/b.c4v": second("pruefen", "b.md"),
      "departments/einkauf/b.md": "Vom Szenario.\n",
    });
    await commit(
      s,
      s.expert,
      SCENARIO,
      { "departments/einkauf/b.c4v": second("pruefen_neu", "b.md") },
      { renamedKeys: { "document:einkauf.pruefen": "document:einkauf.pruefen_neu" } },
    );
    const stored = await rows(s);
    await intoMain(s, s.expert);
    expect(await rows(s)).toEqual(stored);
    const main = "document:einkauf.pruefen";
    expect((await textAt(s, "main", main)).approval).toMatchObject({
      state: "approved",
      commit: given,
    });
    expect((await versionsAt(s, "main", main)).versions).toMatchObject([
      { commit: given, approval: { person: "Kai Keyuser" } },
    ]);
    const fresh = await versionsAt(s, "main", "document:einkauf.pruefen_neu");
    expect(fresh.versions).toHaveLength(1);
    expect(fresh.complete).toBe(true);
  });

  test.each(["target", "proposal"] as const)(
    "two names for one document, the update of the scenario takes that of the %s",
    async (take) => {
      const s = await start();
      await scenario(s);
      await renameDocument(s, "main", "bestellen", "aufgeben");
      await renameDocument(s, SCENARIO, "bestellen", "bestellung");
      const given = await commit(s, s.both, SCENARIO, { [TEXT_FILE]: "Freigegeben.\n" });
      const stored = await rows(s);
      const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
        expectedHead: given,
        expectedMainHead: await s.workspace.resolve("main"),
        resolutions: [{ path: EINKAUF, take }],
      });
      expect(updated.status, JSON.stringify(updated.body)).toBe(200);
      const key = `document:einkauf.${take === "target" ? "aufgeben" : "bestellung"}`;
      const expected = ["Freigegeben.\n", "Alt.\n"].map(contentIdOf);
      for (const ref of [SCENARIO, "main"]) {
        if (ref === "main") await intoMain(s, s.expert);
        expect((await textAt(s, ref, key)).approval).toMatchObject({
          state: "approved",
          commit: given,
        });
        const { versions, complete } = await versionsAt(s, ref, key);
        expect(versions.map(({ content }) => content)).toEqual(expected);
        expect(complete).toBe(true);
      }
      expect(await rows(s)).toEqual(stored);
    },
  );
});

test("a local system mapped onto one of the catalog does not hide that this one changed", async () => {
  const s = await start();
  const local = einkauf().replace(
    "  role ",
    '  local system ablage "Ablage" { category other }\n  role ',
  );
  const systems = BASE["catalog/systems.c4v"] as string;
  await commit(s, s.expert, "main", { [EINKAUF]: local });
  const old = (await s.workspace.resolve("main")) as string;
  // As a merged proposal of the review queue (`mapLocal`) records it.
  const [mapped] = (await writeCommits(s.repoPath, [
    {
      ref: "main",
      parent: old,
      files: {
        [EINKAUF]: einkauf(),
        "catalog/systems.c4v": systems.replace(
          "{\n",
          '{\n  properties { lifecycle "phase_out" }\n',
        ),
        "catalog/stoerungen.md": "Anders.\n",
      },
      message:
        "Zuordnen\n\nC4visual-Origin: merge\nC4visual-Renamed-Key: element:einkauf.ablage -> element:erp\n",
    },
  ])) as [string];
  await storeAppCommit(s.server.db, mapped, true);
  await pushed(s, s.expert, "main", old, mapped);
  const { basis } = await textAt(s, "main", "document:stoerungen");
  expect(basis).toMatchObject([{ target: "element:erp", parts: [{ changed: true }] }]);
});

describe("one text recorded twice", () => {
  const BOTH_STEPS = 'describes p2p step "bestellen"\n    describes p2p step "freigeben"';

  test("brought back with a new line, whose step changed in the same save", async () => {
    const s = await start();
    await commit(s, s.both, "main", { [TEXT_FILE]: "Eins.\n" });
    await commit(s, s.expert, "main", { [TEXT_FILE]: "Zwei.\n" });
    await commit(s, s.expert, "main", {
      [TEXT_FILE]: "Eins.\n",
      [EINKAUF]: einkauf({ describes: BOTH_STEPS }).replace("{ manual }", "{ system neu }"),
    });
    const { approval, basis } = await textAt(s, "main");
    expect(approval).toMatchObject({ person: "Kai Keyuser" });
    expect(told(basis)[1]).toEqual(expect.arrayContaining(["system element:neu", "changed true"]));
  });

  test("the same text and line on main and in a scenario: whoever let it in for the step as it is now is named", async () => {
    const s = await start();
    await scenario(s);
    const lines = einkauf({ describes: BOTH_STEPS });
    const forNew = await commit(s, s.expert, SCENARIO, {
      [TEXT_FILE]: "Gleich.\n",
      [EINKAUF]: lines.replace("{ manual }", "{ system neu }"),
    });
    const given = await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n", [EINKAUF]: lines });
    await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: await s.workspace.resolve(SCENARIO),
      expectedMainHead: given,
    });
    // Kai approved the text for the step by hand: until the scenario arrives that is what main has.
    expect((await textAt(s, "main")).approval).toMatchObject({ person: "Kai Keyuser" });
    await intoMain(s, s.expert);
    for (const ref of [SCENARIO, "main"]) {
      const { approval, basis, standing } = await textAt(s, ref);
      expect(approval, ref).toMatchObject({ person: "Eva Expertin", commit: forNew });
      expect(basis.map(({ commit }) => commit)).toEqual([forNew, forNew]);
      expect(told(basis)[1]?.join(" ")).toContain("system element:neu");
      expect(standing.changes).toEqual([]);
    }
  });

  test("an update from main keeps the facts the scenario's push stored", async () => {
    const s = await start();
    await scenario(s);
    const head = await s.workspace.resolve(SCENARIO);
    const lines = einkauf({ describes: BOTH_STEPS });
    const [, last] = (await writeCommits(s.repoPath, [
      { ref: SCENARIO, parent: head, files: { [EINKAUF]: lines, [TEXT_FILE]: "Gleich.\n" } },
      {
        ref: SCENARIO,
        parent: 0,
        files: { [EINKAUF]: lines.replace("{ manual }", "{ system neu }") },
      },
    ])) as [string, string];
    await pushed(s, s.expert, SCENARIO, head as string, last);
    const before = told((await textAt(s, SCENARIO)).basis)[1];
    expect(before).toContain("system element:neu");
    await commit(s, s.both, "main", { [TEXT_FILE]: "Gleich.\n" });
    const updated = await call(s, s.expert, "POST", "/api/v1/scenarios/neues-erp/refresh", {
      expectedHead: last,
      expectedMainHead: await s.workspace.resolve("main"),
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const stored = await factRows(s);
    await s.app.documentApprovals.sweep();
    expect(await factRows(s)).toEqual(stored);
    const { approval, basis } = await textAt(s, SCENARIO);
    expect(approval).toMatchObject({ person: "Kai Keyuser" });
    expect(told(basis)[1]).toEqual(before);
  });
});
