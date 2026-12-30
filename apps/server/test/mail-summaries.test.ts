import type { WaitingKind } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { userPreferences, users, workSummaryMails } from "../src/db/schema.ts";
import { weekOf } from "../src/mail/summaries.ts";
import type { WaitingForPerson, WaitingPerson } from "../src/waiting/service.ts";
import { useTestDatabases } from "./helpers.ts";
import { addressOf, MINUTE, mailHarness, PUBLIC_URL } from "./mail-fixture.ts";

// The weekly summary of what waits (#573, ADR-0036 update 2026-12-27): on Mondays, only when something was added, numbers only.

const harness = mailHarness(useTestDatabases());
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What waits, as the test sets it: entries of each department, `experts` for the Experts' list. */
function board() {
  const entries: { id: string; kind: WaitingKind; of: string; ref?: string }[] = [];
  const state = { complete: true, partial: false, asked: 0 };
  const waiting = async () => {
    state.asked += 1;
    return (person: WaitingPerson): WaitingForPerson => {
      const mine = entries.filter(({ of }) =>
        of === "experts"
          ? person.role === "expert" || person.role === "admin"
          : person.departments.includes(of),
      );
      const counts = new Map<WaitingKind, number>();
      for (const { kind } of mine) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      const [first] = mine;
      return {
        counts,
        ids: mine.map(({ id }) => id).sort(),
        open:
          first === undefined
            ? undefined
            : { ref: first.ref ?? "main", experts: first.of === "experts" },
        ...{ complete: state.complete, partial: state.partial },
      };
    };
  };
  return { entries, state, waiting };
}

/** The harness starts on Saturday 2026-11-14, 08:00 UTC; this is the first Monday after it, 05:00. */
const TO_MONDAY = 45 * HOUR;

test("a week begins on Monday at 05:00 UTC", () => {
  const monday = "2026-11-16T05:00:00.000Z";
  for (const now of [monday, "2026-11-16T05:00:01.000Z", "2026-11-23T04:59:59.000Z"]) {
    expect(weekOf(new Date(now)).toISOString()).toBe(monday);
  }
  expect(weekOf(new Date("2026-11-16T04:59:59.000Z")).toISOString()).toBe(
    "2026-11-09T05:00:00.000Z",
  );
});

describe("the summary", () => {
  test("the first Monday only takes note; after it only what was added sends one", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    const anna = await h.person({ name: "Anna", role: "keyuser", department: "lager" });
    b.entries.push({ id: "old", kind: "changed", of: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    // A week without anything new.
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);

    b.entries.push(
      { id: "a", kind: "approval", of: "lager" },
      { id: "b", kind: "approval", of: "lager" },
      { id: "c", kind: "report", of: "lager" },
    );
    h.advance(3 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    h.advance(4 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    const [mail] = h.sent;
    expect(mail?.to).toBe(await addressOf(h.db, anna));
    expect(mail?.subject).toBe("C4visual: 4 Einträge zu erledigen");
    expect(mail?.text).toContain(
      "- 2 Vorschläge mit Dokumenten zur Freigabe\n- eine Stelle mit offenen Hinweisen\n- ein Dokument, dessen Schritt oder System sich geändert hat\n",
    );
    expect(mail?.text).toContain(`„Zu erledigen“ öffnen: ${PUBLIC_URL}/r/main/my-area\n`);
    expect(mail?.text).toContain(`${PUBLIC_URL}/account/notifications`);
    expect(mail?.text.toLowerCase()).not.toContain("lager");
    // Every further round of the week, and the next one without news.
    for (const wait of [MINUTE, DAY, 6 * DAY]) {
      h.advance(wait);
      await h.mail.tick();
    }
    expect(h.sent).toHaveLength(1);
    // Something settled is no news either.
    b.entries.shift();
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.logs.filter(({ level }) => level !== "info")).toEqual([]);
  });

  test("Experts get theirs with the link to their list, a scenario's when only that has something", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ name: "Erik", role: "expert" });
    await h.person({ name: "Vera", role: "viewer" });
    await h.person({ name: "Zoe", role: "keyuser", department: "zoll" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "revised", of: "experts", ref: "scenario/erp" });
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.text).toContain(`${PUBLIC_URL}/r/scenario%2Ferp/review/waiting\n`);
    expect(h.sent[0]?.subject).toBe("C4visual: ein Eintrag zu erledigen");
  });

  test("not to who switched it off, has no address or left; not when all is settled by then", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    const person = (name: string, email?: null) =>
      h.person({
        name,
        role: "keyuser",
        department: "lager",
        ...(email === null ? { email } : {}),
      });
    const off = await person("Off");
    const left = await person("Left");
    const later = await person("Later");
    await person("Nobody", null);
    await h.db
      .insert(userPreferences)
      .values({ userId: off, mailReview: false, updatedAt: new Date(h.now()) });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    await h.db.update(users).set({ mailPaused: true }).where(eq(users.id, left));
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    h.advance(7 * DAY);
    h.fail = "SMTP down";
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    h.fail = null;
    // Settled before the mail server is back.
    b.entries.length = 0;
    h.advance(HOUR);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    const rows = await h.db.select().from(workSummaryMails);
    expect(rows.map(({ userId }) => userId).sort()).toEqual([left, later].sort());
    expect(rows.every(({ queuedAt }) => queuedAt === null)).toBe(true);
    // Switched on again: the next Monday only takes note.
    await h.db
      .update(userPreferences)
      .set({ mailReview: null })
      .where(eq(userPreferences.userId, off));
    b.entries.push({ id: "y", kind: "approval", of: "lager" });
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(await Promise.all([addressOf(h.db, later)])).toEqual(h.sent.map(({ to }) => to));
  });

  test("a mail server that is down for a while gets one mail, not several", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    h.advance(7 * DAY);
    h.fail = "SMTP down";
    for (let round = 0; round < 5; round++) {
      await h.mail.tick();
      h.advance(10 * MINUTE);
    }
    h.fail = null;
    h.advance(HOUR);
    await h.mail.tick();
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("a restart before it went out does not lose it", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "changed", of: "lager" });
    h.advance(7 * DAY);
    h.fail = "SMTP down";
    await h.mail.tick();
    h.fail = null;
    // The new process knows nothing yet.
    const entries = b.entries.splice(0);
    b.state.complete = false;
    h.advance(5 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    b.entries.push(...entries);
    b.state.complete = true;
    h.advance(5 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("what a version had that was left out on a Monday is not new when it can be read again", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    const old = { id: "old", kind: "changed", of: "lager" } as const;
    const leaveOut = () => {
      b.entries.splice(b.entries.indexOf(old), 1);
      b.state.partial = true;
    };
    const readAgain = () => {
      b.entries.push(old);
      b.state.partial = false;
    };
    b.entries.push(old);
    // The first note is one of a whole list.
    leaveOut();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    readAgain();
    h.advance(7 * DAY);
    await h.mail.tick();
    leaveOut();
    h.advance(7 * DAY);
    await h.mail.tick();
    readAgain();
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    // Something new in another version is told all the same.
    leaveOut();
    b.entries.push({ id: "new", kind: "report", of: "lager" });
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("a mail that waits for the mail server is not dropped because its version is left out", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "changed", of: "lager" });
    h.advance(7 * DAY);
    h.fail = "SMTP down";
    await h.mail.tick();
    h.fail = null;
    const entries = b.entries.splice(0);
    b.state.partial = true;
    h.advance(10 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    b.entries.push(...entries);
    b.state.partial = false;
    h.advance(10 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("a Monday that was left out only takes note", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    // Mail was off for three weeks.
    h.advance(21 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    b.entries.push({ id: "y", kind: "approval", of: "lager" });
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("a start late on Monday decides nothing from a list that is not complete", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    b.entries.push(
      { id: "a", kind: "changed", of: "lager" },
      { id: "b", kind: "changed", of: "lager" },
    );
    h.advance(TO_MONDAY);
    await h.mail.tick();
    // The next Monday the server comes back in the afternoon and knows nothing yet.
    const entries = b.entries.splice(0);
    b.state.complete = false;
    h.advance(7 * DAY + 10 * HOUR);
    await h.mail.tick();
    b.entries.push(...entries);
    b.state.complete = true;
    h.advance(MINUTE);
    await h.mail.tick();
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    // A list that never completes costs one summary (#940: the log says so), and the next one compares with the last complete list.
    b.state.complete = false;
    b.entries.push({ id: "c", kind: "report", of: "lager" });
    h.advance(7 * DAY);
    await h.mail.tick();
    h.advance(7 * HOUR);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    // Its first look is not complete either, as after ten quiet minutes: that takes a round, not the week.
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    b.state.complete = true;
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("a list that is complete only later in the week: the summary comes then, and the log said that it is late (#940)", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    const said = () =>
      h.logs.map(({ message }) => message).filter((text) => text.startsWith("summary mails"));
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    b.state.complete = false;
    h.advance(7 * DAY);
    await h.mail.tick();
    h.advance(5 * HOUR);
    await h.mail.tick();
    expect(said()).toEqual([]);
    h.advance(HOUR);
    await h.mail.tick();
    h.advance(DAY);
    await h.mail.tick();
    expect(said()).toEqual(["summary mails are late: what waits is not completely known yet"]);
    // Not at every round: what is looked up takes its time.
    const { asked } = b.state;
    b.state.complete = true;
    h.advance(MINUTE);
    await h.mail.tick();
    expect(b.state.asked).toBe(asked);
    h.advance(10 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    // Once, and the next Monday has nothing new.
    h.advance(HOUR);
    await h.mail.tick();
    h.advance(6 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    expect(said()).toHaveLength(1);
  });

  test("a late one from which a version was left out tells nothing of that version again (#940 with #948)", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    const old = { id: "a", kind: "approval", of: "lager" } as const;
    b.entries.push(old);
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.state.complete = false;
    h.advance(7 * DAY);
    await h.mail.tick();
    h.advance(6 * HOUR);
    await h.mail.tick();
    // The version with the old entry cannot be read, and the rest has something new.
    b.entries.splice(0, 1, { id: "x", kind: "approval", of: "lager" });
    Object.assign(b.state, { complete: true, partial: true });
    h.advance(10 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    b.entries.push(old);
    b.state.partial = false;
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("one that is not complete by Friday is left out, the log says so, and the next Monday tells it (#940)", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    b.state.complete = false;
    h.advance(7 * DAY);
    await h.mail.tick();
    h.advance(6 * HOUR);
    await h.mail.tick();
    h.advance(4 * DAY);
    b.state.complete = true;
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    expect(
      h.logs.filter(({ message }) => message.startsWith("summary mails left out")),
    ).toHaveLength(1);
    h.advance(3 * DAY);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });

  test("waits on Monday morning until everything is known, and looks once a week otherwise", async () => {
    const b = board();
    const h = await harness({ waiting: b.waiting });
    await h.person({ role: "keyuser", department: "lager" });
    await h.mail.tick();
    h.advance(TO_MONDAY);
    await h.mail.tick();
    b.entries.push({ id: "x", kind: "approval", of: "lager" });
    b.state.complete = false;
    h.advance(7 * DAY);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    b.state.complete = true;
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    const { asked } = b.state;
    for (let round = 0; round < 10; round++) {
      h.advance(HOUR);
      await h.mail.tick();
    }
    expect(b.state.asked).toBe(asked);
  });
});
