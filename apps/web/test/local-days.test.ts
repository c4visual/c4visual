// The day of an approval is the one on the clock of the person who reads it (#635). A process has one time zone, and Node
// does not take it back when `TZ` is removed: so this file has a process of its own (`MOCKING` in vitest.config.ts).
import type { DocumentApproval } from "@c4visual/api-contract";
import { afterAll, expect, test } from "vitest";
import { writerNote } from "../src/features/documents/document-approval";
import type { Translate } from "../src/features/views/text";
import { createI18n } from "../src/i18n";

const outside = process.env.TZ;
afterAll(() => {
  if (outside === undefined) delete process.env.TZ;
  else process.env.TZ = outside;
});

// Around midnight in Greenwich, once behind it and once before.
test.each([
  ["Europe/Berlin", "2026-12-11T23:30:00.000Z"],
  ["America/New_York", "2026-12-13T03:30:00.000Z"],
])("in %s", (zone, at) => {
  process.env.TZ = zone;
  const approval: DocumentApproval = {
    state: "approved",
    person: "Kai Keyuser",
    at,
    commit: "4d2882ba4f8cc7f7c056a168adf69de1b942039c",
    channel: "rest",
  };
  expect(writerNote(createI18n("de").t as unknown as Translate, approval, "de")).toBe(
    "Freigegeben von Kai Keyuser am 12.12.2026.",
  );
});
