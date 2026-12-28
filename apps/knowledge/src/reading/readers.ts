import { createHash } from "node:crypto";
import type { FileJobParameters, ProbeBatch } from "@c4visual/api-contract";
import { readDictionary } from "./dictionary";

/** Reads one file and hands out what it finds, in parts. Runs in the closed-off process only. */
export type Reader = (file: Buffer, out: (part: object) => void) => Promise<void>;

export const READERS: Readonly<Record<FileJobParameters["reader"], Reader>> = {
  async probe(file, out) {
    const sha256 = createHash("sha256").update(file).digest("hex");
    out({ bytes: file.length, sha256 } satisfies ProbeBatch);
  },
  dictionary: readDictionary,
};
