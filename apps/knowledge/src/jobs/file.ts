import { type FileJobParameters, ProbeBatch } from "@c4visual/api-contract";
import { NotRead, readFileApart } from "../reading/read-file";
import type { JobContext } from "./job";
import { pdfParts } from "./pdf";

/** What becomes of the parts of a file, by its reader. What the process hands out is as foreign as the file it read. */
const PARTS: Readonly<
  Record<FileJobParameters["reader"], (context: JobContext) => (value: unknown) => Promise<void>>
> = {
  probe: (context) => async (value) => {
    const batch = ProbeBatch.safeParse(value);
    if (!batch.success) throw new NotRead("error");
    await context.batch(batch.data);
  },
  pdf: pdfParts,
};

/** What becomes of the parts of a file, by its reader. What the process hands out is as foreign as the file it read. */
const PARTS: Readonly<
  Record<FileJobParameters["reader"], (context: JobContext) => (value: unknown) => Promise<void>>
> = {
  probe: (context) => async (value) => {
    const batch = ProbeBatch.safeParse(value);
    if (!batch.success) throw new NotRead("error");
    await context.batch(batch.data);
  },
};

/** A file that passes through: straight from the server into a process of its own, and its parts back as batches. */
export async function fileJob(parameters: FileJobParameters, context: JobContext): Promise<void> {
  await readFileApart({
    file: await context.input(),
    parameters,
    signal: context.signal,
    part: PARTS[parameters.reader](context),
  });
}
