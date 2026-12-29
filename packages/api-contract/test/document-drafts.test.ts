// What of an uploaded file goes to the AI provider: the server sends by it, and the page says by it what the AI does not see.
import { expect, test } from "vitest";
import {
  DOCUMENT_DRAFT_LIMITS,
  DocumentDraftSubject,
  draftPicturesSent,
  sentDocuments,
} from "../src";

type File = Parameters<typeof draftPicturesSent>[0][number];
const { pictureBytes, pictureSide, manyPictures, manySide } = DOCUMENT_DRAFT_LIMITS;
const picture = (hash: string, change: object = {}) => ({
  hash,
  width: 100,
  height: 100,
  bytes: 1000,
  ...change,
});
const word = (...pictures: File["pictures"]): File => ({ type: "word", bytes: 1, pictures });
const pdf = (bytes: number): File => ({ type: "pdf", bytes, pictures: [] });
const all = () => true;

test("only chosen pictures are sent, each once, none that is too large", () => {
  const files = [
    word(picture("a"), picture("not chosen"), picture("a")),
    word(
      picture("heavy", { bytes: pictureBytes + 1 }),
      picture("wide", { width: pictureSide + 1 }),
      picture("high", { height: pictureSide + 1 }),
      picture("b", { width: pictureSide, bytes: pictureBytes }),
    ),
  ];
  expect([...draftPicturesSent(files, (hash) => hash !== "not chosen")]).toEqual(["a", "b"]);
});

test("the number and the bytes of a request end it, and a PDF file counts with its bytes", () => {
  const three = word(picture("a"), picture("b"), picture("c"));
  expect(draftPicturesSent([three], all, { pictures: 2, sentBytes: 9000 }).size).toBe(2);
  expect(draftPicturesSent([three], all, { pictures: 9, sentBytes: 2999 }).size).toBe(2);
  expect(draftPicturesSent([three, pdf(1500)], all, { pictures: 9, sentBytes: 3000 }).size).toBe(1);
});

test("with many of them in one request only smaller ones go", () => {
  const small = Array.from({ length: manyPictures - 1 }, (_, at) => picture(`${at}`));
  const large = picture("large", { width: manySide + 1 });
  const limits = { pictures: 1000, sentBytes: 1e9 };
  expect(draftPicturesSent([word(...small, large)], all, limits)).toContain("large");
  // A PDF file is one more.
  const more = draftPicturesSent([word(...small, large), pdf(1)], all, limits);
  expect(more).not.toContain("large");
  expect(more.size).toBe(small.length);
});

test("a guide is about a system, every other kind about a process and perhaps its step", () => {
  const holds = (subject: object) => DocumentDraftSubject.safeParse(subject).success;
  expect(holds({ kind: "system_guide", target: "element:erp" })).toBe(true);
  expect(holds({ kind: "work_instruction", target: "process:p2p", step: "Task_1" })).toBe(true);
  expect(holds({ kind: "system_guide", target: "process:p2p" })).toBe(false);
  expect(holds({ kind: "work_instruction", target: "element:erp" })).toBe(false);
  expect(holds({ kind: "system_guide", target: "element:erp", step: "Task_1" })).toBe(false);
});

test("a document that is missing something is left out, not sent", () => {
  type Row = Parameters<typeof sentDocuments>[0][number];
  const there = { key: "document:a" } as Row;
  const gone = { key: "document:b", missing: "text" } as Row;
  expect(sentDocuments([gone, there])).toEqual({ sent: [there], leftOut: [gone] });
});
