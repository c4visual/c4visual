import { expect, test } from "vitest";
import type { Database } from "../src/db/client.ts";
import { deliverAll, type MailDelivery, type WaitingMail } from "../src/mail/delivery.ts";

// The routine every mail queue shares (ADR-0036), on a queue in memory: the backoff and its
// longest wait, what ends a round, and rows another delivery holds. The queues themselves on the
// database: test/mail-queues.test.ts.

const NOW = new Date("2026-12-24T08:00:00.000Z");
const MINUTE = 60_000;
const MAIL = { subject: "Betreff", text: "Text", html: "<p>Text</p>" };

function memory(answers: readonly (string | null)[] = []) {
  const sentTo: string[] = [];
  const logs: { level: string; object: object; message: string }[] = [];
  const log = (level: string) => (object: object, message: string) => {
    logs.push({ level, object, message });
  };
  const state = { stopped: false };
  const delivery: MailDelivery = {
    db: null as unknown as Database,
    log: { info: log("info"), warn: log("warn"), error: log("error") },
    product: "C4visual",
    baseUrl: "https://c4visual.example.com",
    retryMs: MINUTE,
    dropAfterMs: 24 * 60 * MINUTE,
    now: () => NOW,
    stopped: () => state.stopped,
    localeOf: async () => "de",
    send: async (to) => {
      const answer = answers[sentTo.length] ?? null;
      sentTo.push(to);
      return answer;
    },
  };
  const marks: string[] = [];
  /** A waiting mail to `to` whose rows failed as often as `attempts` says; none: held elsewhere. */
  const waiting = (to: string, ...attempts: number[]): WaitingMail<{ attempts: number }> => ({
    name: "mail",
    failedMessage: "mail delivery failed",
    claim: async (now, until) => {
      marks.push(`${to} claimed for ${(until.getTime() - now.getTime()) / MINUTE} min`);
      return attempts.map((count) => ({ attempts: count }));
    },
    prepare: async (rows) => ({ rows, to, mail: MAIL, ids: { to: "id" } }),
    retry: async (_rows, failure) => {
      const wait = (failure.nextAttemptAt.getTime() - NOW.getTime()) / MINUTE;
      marks.push(`${to} failed ${failure.attempts}, again in ${wait} min`);
    },
    sent: async () => void marks.push(`${to} sent`),
  });
  return { delivery, state, logs, marks, sentTo, waiting };
}

test.each([
  [[0], 1, 1],
  [[1], 2, 2],
  // Rows of one mail that failed differently often: the most counts.
  [[0, 3, 1], 4, 8],
  [[5], 6, 32],
  [[6], 7, 60],
  [[20], 21, 60],
])("earlier failures %j: failure %i waits %i minutes", async (before, attempts, minutes) => {
  const { delivery, logs, marks, waiting } = memory(["421 try again later"]);
  expect(await deliverAll(delivery, [waiting("a", ...before)])).toBe(0);
  expect(marks).toEqual(["a claimed for 2 min", `a failed ${attempts}, again in ${minutes} min`]);
  const object = {
    to: "id",
    attempts,
    retryInMs: minutes * MINUTE,
    error: "421 try again later",
  };
  expect(logs).toEqual([{ level: "warn", object, message: "mail delivery failed" }]);
});

test("a round goes on past rows held elsewhere and ends at the first failed mail", async () => {
  const { delivery, marks, sentTo, waiting } = memory([null, "421 try again later"]);
  const round = [waiting("held"), waiting("a", 0), waiting("b", 0), waiting("c", 0)];
  expect(await deliverAll(delivery, round)).toBe(1);
  expect(sentTo).toEqual(["a", "b"]);
  expect(marks.filter((mark) => !mark.includes("claimed"))).toEqual([
    "a sent",
    "b failed 1, again in 1 min",
  ]);
});

test("a stopping server claims no further mail", async () => {
  const { delivery, marks, state, waiting } = memory();
  state.stopped = true;
  expect(await deliverAll(delivery, [waiting("a", 0)])).toBe(0);
  expect(marks).toEqual([]);
});
