import { deflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { draftFileContent, InvalidDraftFile } from "../src/ai/draft-files.ts";
import { png as drawnPng } from "./fixtures/pictures.ts";

const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));
const pdf = (change: { trailer?: string; body?: string; end?: string; before?: string } = {}) =>
  bytes(
    `${change.before ?? ""}%PDF-1.7\n1 0 obj\n<</Type/Catalog>>\nendobj\n${change.body ?? ""}trailer\n<</Size 2/Root 1 0 R${change.trailer ?? ""}>>\nstartxref\n60\n${change.end ?? "%%EOF\n"}`,
  );
const reasonOf = (data: Uint8Array) => {
  try {
    return draftFileContent(data).kind;
  } catch (error) {
    if (error instanceof InvalidDraftFile) return error.reason;
    throw error;
  }
};

describe("the files of a draft, by their content", () => {
  test("a PDF is taken as it is, also with some bytes before and after it", () => {
    expect(reasonOf(pdf())).toBe("pdf");
    expect(reasonOf(pdf({ before: "\u00ef\u00bb\u00bf\n" }))).toBe("pdf");
    expect(reasonOf(pdf({ end: `%%EOF\n${"\0".repeat(500)}` }))).toBe("pdf");
  });

  test("a protected PDF is refused, with a reference or a dictionary in its trailer", () => {
    expect(reasonOf(pdf({ trailer: "/Encrypt 9 0 R" }))).toBe("pdf_encrypted");
    expect(reasonOf(pdf({ trailer: "/Encrypt\n<</Filter/Standard>>" }))).toBe("pdf_encrypted");
  });

  test("a PDF that only speaks of encryption is taken", () => {
    expect(reasonOf(pdf({ body: "(/Encrypt the disk first) Tj\n" }))).toBe("pdf");
    const packed = deflateSync("/Encrypt 9 0 R").toString("latin1");
    expect(reasonOf(pdf({ body: `stream\n${packed}\nendstream\n` }))).toBe("pdf");
  });

  test("a PDF that was cut off is refused", () => {
    expect(reasonOf(pdf({ end: "" }))).toBe("pdf_damaged");
    expect(reasonOf(pdf().subarray(0, 40))).toBe("pdf_damaged");
  });

  test("a ZIP and an old Office file go to the Word reader, which has its own reasons", () => {
    expect(reasonOf(bytes("PK\u0003\u0004rest"))).toBe("word");
    expect(reasonOf(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).toBe(
      "word",
    );
  });

  test("a picture comes out as the picture store keeps it; a broken one is refused", () => {
    const file = Buffer.from(drawnPng, "base64");
    const found = draftFileContent(file);
    expect(found).toMatchObject({ kind: "picture", type: "image/png" });
    if (found.kind === "picture") expect(found.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(reasonOf(file.subarray(0, file.byteLength - 8))).toBe("picture_broken");
  });

  test("everything else is refused, whatever it is called", () => {
    for (const other of ["GIF89a", "<svg xmlns='x'/>", "Hello", ""])
      expect(reasonOf(bytes(other))).toBe("type");
  });
});
