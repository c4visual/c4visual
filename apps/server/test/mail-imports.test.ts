import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { proposals, userPreferences } from "../src/db/schema.ts";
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

// One mail about all proposals of a Word import (ADR-0036 update 2026-12-27): for the reviewers about the new ones, for
// the author about the accepted and declined ones; what happens on one of them stays a mail of its own.

const harness = mailHarness(useTestDatabases());
const IMPORT = "11111111-1111-4111-8111-111111111111";
const LIST = `${PUBLIC_URL}/r/main/review?import=${IMPORT}`;

async function imported(h: MailHarness, count: number, originRef: string | null = IMPORT) {
  const author = await h.person({ name: "Anna", role: "keyuser", department: "vertrieb" });
  const numbers: number[] = [];
  for (let index = 0; index < count; index++) {
    const number = await h.proposal(author, { origin: "import", originRef });
    await h.event(number, "created", author, { commit: COMMIT });
    numbers.push(number);
  }
  return { author, numbers };
}

describe("the mail about a Word import", () => {
  test("each reviewer gets one, with the number of proposals and the link to them", async () => {
    const h = await harness();
    const reviewers = [
      await h.person({ role: "expert", name: "Erik" }),
      await h.person({ role: "admin", name: null }),
    ];
    await h.db
      .insert(userPreferences)
      .values({ userId: reviewers[1] as string, locale: "en", updatedAt: new Date(h.now()) });
    await imported(h, 3);
    const other = await h.proposal(reviewers[1] as string);
    await h.event(other, "created", reviewers[1] as string, { commit: COMMIT });
    await h.mail.tick();
    expect(h.sent).toEqual([]);

    const sent = await digest(h);
    // The proposal of a form is a mail of its own, as ever.
    expect(sent.map(({ subject }) => subject).sort()).toEqual([
      "C4visual: 3 Vorschläge aus einem Word-Import",
      "C4visual: 3 proposals from a Word import",
      `C4visual: Vorschlag #${other} „Vorschlag ${other}“`,
    ]);
    const german = sent.find(({ subject }) => subject.includes("3 Vorschläge"));
    expect(german?.to).toBe(await addressOf(h.db, reviewers[0] as string));
    expect(german?.text).toContain(
      "Guten Tag Erik,\n\naus Word-Dateien sollen Dokumente werden:\n\n- Anna hat 3 Vorschläge eingereicht. Sie warten auf Prüfung.\n",
    );
    expect(german?.text).toContain(`Vorschläge dieses Imports öffnen: ${LIST}\n`);
    expect(german?.html).toContain(`<a href="${LIST}">`);
    // No title: the list says which.
    expect(german?.text).not.toContain("Vorschlag 1");
    // Nothing goes out twice.
    expect(await digest(h)).toEqual([]);
    expect(h.logs.filter(({ level }) => level !== "info")).toEqual([]);
  });

  test("what is no longer open is not counted, and a spreadsheet's import has a mail each", async () => {
    const h = await harness();
    await h.person({ role: "expert" });
    const { numbers } = await imported(h, 3);
    await h.mail.tick();
    for (const number of numbers.slice(1))
      await h.db.update(proposals).set({ status: "withdrawn" }).where(eq(proposals.number, number));
    const sent = await digest(h);
    expect(sent.map(({ subject }) => subject)).toEqual([
      "C4visual: ein Vorschlag aus einem Word-Import",
    ]);
    expect(sent[0]?.text).toContain(
      "- Anna hat einen Vorschlag eingereicht. Er wartet auf Prüfung.",
    );

    await imported(h, 2, null);
    await h.mail.tick();
    expect(await digest(h)).toHaveLength(2);
  });

  test("the author hears of accepted and declined ones together, at most every 10 minutes", async () => {
    const h = await harness();
    const erik = await h.person({ role: "expert", name: "Erik", email: null });
    const { author, numbers } = await imported(h, 6);
    const [a, b, c, d, e, f] = numbers as [number, number, number, number, number, number];
    await h.event(a, "merged", erik, { commit: COMMIT });
    await h.event(b, "merged", erik, { commit: COMMIT });
    await h.event(c, "declined", erik, { reason: "doppelt" });
    // A question is about one proposal, not about the import.
    await h.comment(d, erik, "Welche Maske?", true);
    await h.mail.tick();
    const sent = await digest(h);
    expect(sent.map(({ subject }) => subject)).toEqual([
      "C4visual: Neuigkeiten zu Ihrem Word-Import",
      `C4visual: Vorschlag #${d} „Vorschlag ${d}“`,
    ]);
    expect(sent.every(({ to }) => to === sent[0]?.to)).toBe(true);
    expect(sent[0]?.to).toBe(await addressOf(h.db, author));
    expect(sent[0]?.text).toContain(
      "- Erik hat 2 Vorschläge übernommen.\n- Erik hat einen Vorschlag abgelehnt.\n",
    );
    expect(sent[0]?.text).not.toContain("doppelt");

    // Two minutes later: the next mail waits until ten minutes after the last one.
    h.advance(-8 * MINUTE);
    await h.event(e, "merged", erik, { commit: COMMIT });
    await h.event(f, "merged", erik, { commit: COMMIT });
    h.advance(8 * MINUTE);
    await h.mail.tick();
    h.advance(5 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(2);
    h.advance(5 * MINUTE + 1);
    await h.mail.tick();
    expect(h.sent).toHaveLength(3);
    expect(h.sent[2]?.text).toContain("- Erik hat 2 Vorschläge übernommen.\n");
  });

  test("one that cannot be sent is sent later, whole; the switch and the role decide as for every mail", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const off = await h.person({ role: "expert" });
    await h.db
      .insert(userPreferences)
      .values({ userId: off, mailReview: false, updatedAt: new Date(h.now()) });
    await imported(h, 2);
    await h.mail.tick();
    h.fail = "421 busy";
    expect(await digest(h)).toEqual([]);
    h.fail = null;
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent.map(({ to }) => to)).toEqual([await addressOf(h.db, expert)]);
    expect(h.sent[0]?.text).toContain("2 Vorschläge");
  });
});
