import { DictionaryBatch, type FileJobParameters, ProbeBatch } from "@c4visual/api-contract";
import { NotRead, readFileApart } from "../reading/read-file";
import type { JobContext } from "./job";

/** What each reader may hand out. */
const PARTS = { probe: ProbeBatch, dictionary: DictionaryBatch } as const;

/** A file that passes through: straight from the server into a process of its own, and its parts back as batches. */
export async function fileJob(parameters: FileJobParameters, context: JobContext): Promise<void> {
  await readFileApart({
    file: await context.input(),
    bytes: parameters.bytes,
    reader: parameters.reader,
    signal: context.signal,
    async part(value) {
      // What the process hands out is as foreign as the file it read.
      const batch = PARTS[parameters.reader].safeParse(value);
      if (!batch.success) throw new NotRead("error");
      await context.batch(batch.data);
    },
  });
}
