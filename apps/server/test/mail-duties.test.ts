import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  mailCursor,
  mailOutbox,
  proposalMailDuties,
  proposals,
  roleAssignments,
  userPreferences,
  users,
} from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";
import {
  addressOf,
  COMMIT,
  digest,
  type MailHarness,
  MINUTE,
  mailHarness,
  PUBLIC_URL,
} from "./mail-fixture.ts";

// Who hears that a proposal waits (#573, ADR-0036 update 2026-12-27): whoever decides on it, once for each side, and nobody about
// what was open before the upgrade.

const databases = useTestDatabases();
const harness = mailHarness(databases);
const LAGER = { department: "lager" } as const;
const CONFLICT = { expertsOnly: "conflict", conflictOf: "lager" } as const;
const EXPERTS = { expertsOnly: "content" } as const;
const HOUR = 60 * MINUTE;

/** A company: two KeyUsers of the Lager, one of the Einkauf, an Expert and an admin. */
async function company(h: MailHarness) {
  const keyUser = (name: string, department: string) =>
    h.person({ name, role: "keyuser", department });
  return {
    anna: await keyUser("Anna", "lager"),
    ben: await keyUser("Ben", "lager"),
    clara: await keyUser("Clara", "einkauf"),
    erik: await h.person({ name: "Erik", role: "expert" }),
    ada: await h.person({ name: "Ada", role: "admin" }),
  };
}

type Company = Awaited<ReturnType<typeof company>>;

/** The names behind the addresses of `sent`, sorted. */
async function to(h: MailHarness, people: Company, sent: readonly { readonly to: string }[]) {
  const names = new Map<string, string>();
  for (const [name, id] of Object.entries(people)) names.set(await addressOf(h.db, id), name);
  return sent.map((mail) => names.get(mail.to) ?? mail.to).sort();
}

async function created(
  h: MailHarness,
  author: string,
  answer: Parameters<MailHarness["decisions"]["set"]>[1],
  values: Parameters<MailHarness["proposal"]>[1] = {},
): Promise<number> {
  const number = await h.proposal(author, { createdAt: new Date(h.now()), ...values });
  h.decisions.set(number, answer);
  await h.event(number, "created", author, { commit: COMMIT });
  return number;
}

describe("a proposal a department can approve", () => {
  test("goes to its KeyUsers, not to the author, not to the Experts", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ben"]);
    const [mail] = sent;
    expect(mail?.subject).toBe(`C4visual: Vorschlag #${number} „Vorschlag ${number}“`);
    expect(mail?.text).toContain(
      "- Anna hat den Vorschlag eingereicht. Er ändert nur Dokumente Ihrer Abteilung und wartet auf Ihre Freigabe.\n",
    );
    expect(mail?.text).toContain(`${PUBLIC_URL}/r/main/review/proposals/${number}\n`);
    expect(mail?.text).toContain("weil Sie in C4visual die Dokumente Ihrer Abteilung freigeben");
    // Nothing of the workspace: not even which department.
    expect(mail?.text.toLowerCase()).not.toContain("lager");
    expect(h.audits).toEqual([
      {
        type: "mail-queue",
        actor: null,
        kind: "review-requested",
        proposal: number,
        userId: people.ben,
      },
    ]);
    expect(await digest(h)).toEqual([]);
  });

  test("an Expert who is a KeyUser of the department gets it as such; the switch counts for KeyUsers", async () => {
    const h = await harness();
    const people = await company(h);
    await h.db
      .insert(roleAssignments)
      .values({ userId: people.erik, role: "keyuser", department: "lager" });
    await h.db
      .insert(userPreferences)
      .values({ userId: people.ben, mailReview: false, updatedAt: new Date(h.now()) });
    await created(h, people.clara, LAGER);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["anna", "erik"]);
  });

  test("a department without a KeyUser leaves it to the Experts", async () => {
    const h = await harness();
    const people = await company(h);
    await created(h, people.anna, { department: "produktion" });
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ada", "erik"]);
    expect(sent[0]?.text).toContain("Er wartet auf Prüfung.");
  });

  test("one that is merged within the ten minutes asks nobody", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    await h.db.update(proposals).set({ status: "merged" }).where(eq(proposals.number, number));
    expect(await digest(h)).toEqual([]);
    expect(await h.db.select().from(proposalMailDuties)).toEqual([]);
    expect(await h.db.select().from(mailOutbox)).toEqual([]);
  });
});

describe("a proposal by the only KeyUser of its department", () => {
  const EINKAUF = { department: "einkauf" } as const;

  test("asks the Experts for a second look; one an Expert made stays the department's", async () => {
    const h = await harness();
    const people = await company(h);
    const own = await created(h, people.clara, EINKAUF);
    const other = await created(h, people.erik, EINKAUF);
    await h.mail.tick();
    const sent = await digest(h);
    const about = (number: number) => sent.filter(({ subject }) => subject.includes(`#${number} `));
    expect(await to(h, people, about(own))).toEqual(["ada", "erik"]);
    expect(about(own)[0]?.text).toContain("Er wartet auf Prüfung.");
    expect(await to(h, people, about(other))).toEqual(["clara"]);
  });

  test("a second KeyUser who comes later, or the other one who leaves, is no news", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.clara, EINKAUF);
    const shared = await created(h, people.anna, LAGER);
    await h.mail.tick();
    expect(await digest(h)).toHaveLength(3);
    await h.person({ name: "Dora", role: "keyuser", department: "einkauf" });
    await h.db.update(users).set({ mailPaused: true }).where(eq(users.id, people.ben));
    h.advance(HOUR);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
    // What changes about the proposals afterwards is told, once for each side.
    h.decisions.set(number, { ...CONFLICT, conflictOf: "einkauf" });
    h.decisions.set(shared, EXPERTS);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "ada", "erik", "erik"]);
  });

  test("their Word import is one mail for each Expert", async () => {
    const h = await harness();
    const people = await company(h);
    const originRef = "22222222-2222-4222-8222-222222222222";
    for (let index = 0; index < 4; index++)
      await created(h, people.clara, EINKAUF, { origin: "import", originRef });
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ada", "erik"]);
    expect(sent[0]?.text).toContain(
      "- Clara hat 4 Vorschläge eingereicht. Sie warten auf Prüfung.\n",
    );
  });

  test("the upgrade sends nothing about those that are open", async () => {
    const h = await harness();
    const people = await company(h);
    for (let index = 0; index < 5; index++) await created(h, people.clara, EINKAUF);
    await h.mail.scan();
    await h.db.delete(proposalMailDuties);
    h.advance(48 * HOUR);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
  });
});

describe("while nobody knows yet who approves it", () => {
  test("no mail is queued, and the first one keeps its window", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, undefined);
    h.advance(4 * MINUTE);
    expect(await h.queued()).toEqual([]);
    h.decisions.set(number, LAGER);
    expect(await h.queued()).toEqual([{ userId: people.ben, kind: "review-requested" }]);
    h.advance(6 * MINUTE);
    await h.mail.tick();
    expect(await to(h, people, h.sent)).toEqual(["ben"]);
  });

  test("after ten minutes the Experts are asked, as before", async () => {
    const h = await harness();
    const people = await company(h);
    await created(h, people.anna, undefined);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
  });

  test("the ten minutes begin with the first look: after a stop nobody is asked by mistake", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, undefined);
    // The server stood still and knows nothing yet.
    h.advance(25 * MINUTE);
    await h.mail.tick();
    expect(await h.queued()).toEqual([]);
    h.advance(MINUTE);
    h.decisions.set(number, LAGER);
    await h.mail.tick();
    expect(await to(h, people, h.sent)).toEqual(["ben"]);
    expect(await digest(h)).toEqual([]);
  });

  test("a mail that is due waits while the target has just moved", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    h.decisions.set(number, undefined);
    expect(await digest(h)).toEqual([]);
    h.decisions.set(number, LAGER);
    h.advance(3 * MINUTE);
    await h.mail.tick();
    expect(await to(h, people, h.sent)).toEqual(["ben"]);
  });
});

describe("a round between the row of a proposal and its creation", () => {
  test("does not take it for an old one", async () => {
    const h = await harness();
    const people = await company(h);
    // The row comes first, then the branch and the commit, and the event last.
    const number = await h.proposal(people.anna);
    h.decisions.set(number, LAGER);
    await h.mail.tick();
    expect(await h.db.select().from(proposalMailDuties)).toEqual([]);
    await h.event(number, "created", people.anna, { commit: COMMIT });
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ben"]);
  });
});

describe("somebody else decides now", () => {
  test("a process change added after the first mail: the Experts are told, once", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ben"]);
    h.advance(HOUR);
    h.decisions.set(number, EXPERTS);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
    // Back and forth: both sides have been told.
    for (const answer of [LAGER, EXPERTS, LAGER]) {
      h.advance(HOUR);
      h.decisions.set(number, answer);
      await h.mail.tick();
      expect(await digest(h)).toEqual([]);
    }
  });

  test("within the ten minutes: the first ones get none, and are told when it is their turn again", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    h.advance(3 * MINUTE);
    h.decisions.set(number, EXPERTS);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
    h.advance(HOUR);
    h.decisions.set(number, LAGER);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ben"]);
  });

  test("changed in the moment the mail goes out: it is held back", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    h.advance(10 * MINUTE);
    h.decisions.set(number, EXPERTS);
    // As a round would that looked at the duties a moment before.
    await h.mail.deliver();
    expect(h.sent).toEqual([]);
    await h.mail.tick();
    await digest(h);
    expect(await to(h, people, h.sent)).toEqual(["ada", "erik"]);
  });

  test("a conflict is the Experts', with one mail; after the refresh it is the department's again", async () => {
    const h = await harness();
    const people = await company(h);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    await digest(h);
    h.advance(HOUR);
    h.decisions.set(number, CONFLICT);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ada", "erik"]);
    expect(sent[0]?.text).toContain(
      "- Der Vorschlag steht im Konflikt mit dem aktuellen Stand. Bitte lösen Sie den Konflikt, dann kann die Abteilung den Vorschlag freigeben.\n",
    );
    expect(sent[0]?.text).toContain("weil Sie in C4visual Vorschläge prüfen");
    for (const answer of [LAGER, CONFLICT, LAGER]) {
      h.advance(HOUR);
      h.decisions.set(number, answer);
      await h.mail.tick();
      expect(await digest(h)).toEqual([]);
    }
  });

  test("a role that is given or taken sends no mail for each open proposal", async () => {
    const h = await harness();
    const people = await company(h);
    const numbers: number[] = [];
    for (let index = 0; index < 5; index++) numbers.push(await created(h, people.clara, LAGER));
    await h.mail.tick();
    expect(await digest(h)).toHaveLength(10);
    // Both KeyUsers left: an admin ended their sessions.
    for (const id of [people.anna, people.ben]) {
      await h.db.update(users).set({ mailPaused: true }).where(eq(users.id, id));
    }
    h.advance(HOUR);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
    // But what changes about one of them later is told.
    h.decisions.set(numbers[0] as number, EXPERTS);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
  });

  test("the last KeyUser leaves before the mail went out: the Experts get it", async () => {
    const h = await harness();
    const people = await company(h);
    await created(h, people.clara, LAGER);
    await h.mail.tick();
    for (const id of [people.anna, people.ben]) {
      await h.db.update(users).set({ mailPaused: true }).where(eq(users.id, id));
    }
    h.advance(MINUTE);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
  });
});

describe("the day of the upgrade", () => {
  /** An install before #573: the cursor at the newest event, and no row in the new tables. */
  async function before(h: MailHarness) {
    await h.db.delete(proposalMailDuties);
    await h.db.update(mailCursor).set({ dutiesAt: null });
  }

  test("nobody hears about what is open; what changes later is told", async () => {
    const h = await harness();
    const people = await company(h);
    const numbers: number[] = [];
    for (let index = 0; index < 20; index++) {
      const answer = [LAGER, CONFLICT, EXPERTS, undefined][index % 4];
      numbers.push(await created(h, people.anna, answer));
    }
    await h.mail.scan();
    await before(h);
    await h.mail.tick();
    for (const number of numbers) if (!h.decisions.get(number)) h.decisions.set(number, LAGER);
    h.advance(MINUTE);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
    expect(h.audits).toEqual([]);

    const [lager, conflict, experts] = numbers as [number, number, number];
    h.advance(HOUR);
    h.decisions.set(lager, CONFLICT);
    h.decisions.set(conflict, LAGER);
    // The Experts heard of it when it was created.
    h.decisions.set(experts, LAGER);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ada", "ben", "ben", "erik"]);
    h.decisions.set(experts, EXPERTS);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
  });

  test("nor when who decides is found out only after the first rounds, and one check fails", async () => {
    const h = await harness();
    const people = await company(h);
    // Open for days, as on a real install.
    const numbers: number[] = [];
    for (let index = 0; index < 6; index++) numbers.push(await created(h, people.anna, undefined));
    await h.mail.scan();
    await before(h);
    h.advance(20 * HOUR);
    for (let round = 0; round < 3; round++) {
      await h.mail.tick();
      h.advance(12 * MINUTE);
    }
    // Neither the stopgap for a check that failed nor an answer from before the upgrade uses the silence up.
    for (const [index, number] of numbers.entries())
      h.decisions.set(number, { ...(index < 3 ? EXPERTS : LAGER), failed: true });
    await h.mail.tick();
    h.advance(MINUTE);
    for (const [index, number] of numbers.entries())
      h.decisions.set(number, index % 2 === 0 ? LAGER : CONFLICT);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
    expect(h.audits).toEqual([]);
    // What changes from then on is told.
    h.decisions.set(numbers[0] as number, CONFLICT);
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ada", "erik"]);
  });

  test("a mail to the Experts that still waits goes to whoever decides", async () => {
    const h = await harness();
    const people = await company(h);
    const theirs = await created(h, people.anna, EXPERTS);
    const ours = await created(h, people.anna, LAGER);
    await h.mail.scan();
    await before(h);
    // As the version before queued them.
    for (const proposal of [theirs, ours]) {
      for (const userId of [people.erik, people.ada]) {
        await h.db.insert(mailOutbox).values({
          userId,
          proposal,
          kind: "review-requested",
          actor: people.anna,
          createdAt: new Date(h.now()),
        });
      }
    }
    h.advance(2 * MINUTE);
    await h.mail.tick();
    const sent = await digest(h);
    expect(
      await to(
        h,
        people,
        sent.filter(({ subject }) => subject.includes(`#${theirs} `)),
      ),
    ).toEqual(["ada", "erik"]);
    h.advance(10 * MINUTE);
    await h.mail.tick();
    expect(
      await to(
        h,
        people,
        h.sent.filter(({ subject }) => subject.includes(`#${ours} `)),
      ),
    ).toEqual(["ben"]);
  });

  test("mail switched on for the first time tells nobody about what is open", async () => {
    const h = await harness({ idle: true });
    const people = await company(h);
    for (const answer of [LAGER, CONFLICT, EXPERTS]) await created(h, people.anna, answer);
    await h.mail.tick();
    expect(await digest(h)).toEqual([]);
    const number = await created(h, people.anna, LAGER);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ben"]);
    expect(sent[0]?.subject).toContain(`#${number} `);
  });

  test("after days without mail nobody hears what changed meanwhile", async () => {
    const h = await harness();
    const people = await company(h);
    const old = await created(h, people.anna, LAGER);
    await h.mail.tick();
    await digest(h);
    // Two days without a round.
    h.advance(12 * HOUR);
    const missed = await created(h, people.anna, LAGER);
    h.advance(26 * HOUR);
    const recent = await created(h, people.anna, LAGER);
    h.advance(10 * HOUR);
    h.decisions.set(old, CONFLICT);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, [...h.sent.slice(1)])).toEqual(["ben"]);
    expect(
      [...h.sent.slice(1), ...sent].every(({ subject }) => subject.includes(`#${recent} `)),
    ).toBe(true);
    expect(missed).not.toBe(recent);
  });
});

describe("a Word import", () => {
  const IMPORT = "11111111-1111-4111-8111-111111111111";
  const OF = { origin: "import", originRef: IMPORT } as const;

  test("one mail for each KeyUser of the departments it concerns, once all are known", async () => {
    const h = await harness();
    const people = await company(h);
    const numbers: number[] = [];
    for (let index = 0; index < 6; index++) {
      numbers.push(await created(h, people.erik, undefined, OF));
    }
    await h.mail.tick();
    // Worked out one after the other; the last one takes longer than the window.
    for (const [index, number] of numbers.slice(0, 5).entries()) {
      h.decisions.set(number, index < 3 ? LAGER : { department: "einkauf" });
    }
    h.advance(9 * MINUTE);
    await h.mail.tick();
    h.decisions.set(numbers[5] as number, LAGER);
    h.advance(MINUTE);
    await h.mail.tick();
    expect(await to(h, people, h.sent)).toEqual(["anna", "ben", "clara"]);
    const german = h.sent.find(({ subject }) => subject.includes("4 Vorschläge"));
    expect(german?.text).toContain(
      "- Erik hat 4 Vorschläge zu Dokumenten Ihrer Abteilung eingereicht. Sie warten auf Ihre Freigabe.\n",
    );
    expect(german?.text).toContain(`${PUBLIC_URL}/r/main/review?import=${IMPORT}\n`);
    expect(await digest(h)).toEqual([]);
  });

  test("stays one mail when main moves right before it goes out", async () => {
    const h = await harness();
    const people = await company(h);
    const numbers: number[] = [];
    for (let index = 0; index < 6; index++) numbers.push(await created(h, people.anna, LAGER, OF));
    await h.mail.tick();
    h.advance(10 * MINUTE);
    // Half of them are known again for the new head, the others are being worked out.
    for (const number of numbers.slice(3)) h.decisions.set(number, undefined);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    for (const number of numbers) h.decisions.set(number, LAGER);
    h.advance(3 * MINUTE);
    await h.mail.tick();
    expect(h.sent.map(({ subject }) => subject)).toEqual([
      "C4visual: 6 Vorschläge aus einem Word-Import",
    ]);
    expect(await digest(h)).toEqual([]);
  });

  test("its conflicts come in one mail as well", async () => {
    const h = await harness();
    const people = await company(h);
    const numbers: number[] = [];
    for (let index = 0; index < 4; index++) numbers.push(await created(h, people.anna, LAGER, OF));
    await h.mail.tick();
    expect(await to(h, people, await digest(h))).toEqual(["ben"]);
    h.advance(HOUR);
    for (const number of numbers) h.decisions.set(number, CONFLICT);
    await h.mail.tick();
    const sent = await digest(h);
    expect(await to(h, people, sent)).toEqual(["ada", "erik"]);
    expect(sent[0]?.text).toContain("- 4 Vorschläge stehen im Konflikt mit dem aktuellen Stand.");
  });
});
