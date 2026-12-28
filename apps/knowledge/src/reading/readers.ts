import { createHash } from "node:crypto";
import type { FileJobParameters, ProbeBatch } from "@c4visual/api-contract";
import { readDictionary } from "./dictionary";

/** The file as it comes in. A reader takes all of it, once: whole or piece by piece. One that stops earlier counts as failed. */
export interface FileInput {
  /** How long it is. */
  readonly bytes: number;
  /** All of it, for formats that are read from their end. It stands in memory once, not twice. */
  whole(): Promise<Buffer>;
  /** Its pieces as they arrive, for lists far larger than the memory. */
  readonly chunks: AsyncIterable<Buffer>;
}

/** Reads one file and hands out what it finds, in parts. Runs in the closed-off process only. */
export type Reader = (file: FileInput, out: (part: object) => void) => Promise<void>;

export const READERS: Readonly<Record<FileJobParameters["reader"], Reader>> = {
  async probe(file, out) {
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of file.chunks) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    out({ bytes, sha256: hash.digest("hex") } satisfies ProbeBatch);
  },
  dictionary: async (file, out) => readDictionary(await file.whole(), out),
};
