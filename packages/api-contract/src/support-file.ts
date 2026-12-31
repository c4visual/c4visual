import { z } from "zod";

/**
 * Answer of `makeSupportFile` (ADR-0056): the whole support file. The page shows `text` and downloads the very same; the server keeps nothing of it. It has no names,
 * addresses, texts or files of the company, only words from closed lists, numbers and times.
 */
export const SupportFileResponse = z.object({
  /** `c4visual-support-2027-01-12.txt` */
  name: z.string().regex(/^c4visual-support-\d{4}-\d{2}-\d{2}\.txt$/),
  /** Lines of ASCII, in English whoever asks. */
  text: z.string(),
});

export type SupportFileResponse = z.infer<typeof SupportFileResponse>;
