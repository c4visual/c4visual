import { compareStrings, MAX_PATH_LENGTH } from "@c4visual/model";
import { z } from "zod";
import * as out from "./output";
import {
  cursorArgument,
  DOCUMENT_TEXT_NOTE,
  defineTool,
  paginate,
  refArgument,
  refOf,
  unknownRef,
} from "./tool";

/** The successful list_files result, also registered as its MCP output schema. */
export const ListFilesOutputSchema = z.strictObject({
  ...out.refFields,
  total: out.count.describe("How many files match, on all pages."),
  files: z.array(
    z.strictObject({
      path: z.string().describe("Workspace-relative path; pass it to get_file."),
      size: out.count.describe("Size in bytes (UTF-8)."),
    }),
  ),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
});

export type ListFilesOutput = z.infer<typeof ListFilesOutputSchema>;

export const listFilesTool = defineTool({
  name: "list_files",
  title: "List files",
  description: [
    "Lists the workspace files of a ref: c4visual.json, the .c4v DSL files (catalog/*.c4v for IT's shared elements, departments/<id>/*.c4v per department), the .bpmn process diagrams and the .md texts of documents (work instructions, test cases and system guides, below catalog/ or departments/<id>/). Read one with get_file to edit it.",
    DOCUMENT_TEXT_NOTE,
    "Sorted by path; `prefix` keeps the paths that start with it (a folder ends with '/').",
    "Returns { ref, commit?, total (matching), files: [{ path, size }], nextCursor? }: `size` in bytes (UTF-8). Pass `commit` as `ref` to get_file to read the same version.",
    'Example: list_files {"prefix":"departments/einkauf/"} -> {"ref":"main","commit":"4f2a…","total":2,"files":[{"path":"departments/einkauf/einkauf.c4v","size":2140},{"path":"departments/einkauf/prozesse/bestellung.bpmn","size":5310}]}',
  ].join("\n"),
  input: {
    ref: refArgument,
    prefix: z
      .string()
      .min(1)
      .max(MAX_PATH_LENGTH)
      .optional()
      .describe("Only paths starting with this, e.g. 'catalog/' or 'departments/einkauf/'."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(500)
      .default(100)
      .describe("Page size, 1-500 (default 100)."),
    cursor: cursorArgument,
  },
  output: ListFilesOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const listing = await call.ctx.listFiles(call.ref);
    if (listing === undefined) throw unknownRef(call.ref);
    const { prefix } = args;
    // Sorted here too, so the pages do not depend on the host's order (invariant 2).
    const matching = listing.files
      .filter((file) => prefix === undefined || file.path.startsWith(prefix))
      .sort((a, b) => compareStrings(a.path, b.path));
    const { page, nextCursor } = paginate(matching, args.limit, args.cursor);
    return {
      ...refOf(listing),
      total: matching.length,
      files: page.map(({ path, size }) => ({ path, size })),
      ...(nextCursor === undefined ? {} : { nextCursor }),
    };
  },
});
