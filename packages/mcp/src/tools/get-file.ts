import {
  isDocumentPath,
  isSafeWorkspacePath,
  MAX_DOCUMENT_BYTES,
  MAX_PATH_LENGTH,
} from "@c4visual/model";
import { z } from "zod";
import type { McpFile } from "../context";
import { McpToolError } from "../errors";
import * as out from "./output";
import {
  DOCUMENT_TEXT_NOTE,
  defineTool,
  refArgument,
  refOf,
  type ToolCall,
  unknownRef,
} from "./tool";

/** The successful get_file result, also registered as its MCP output schema. */
export const GetFileOutputSchema = z.strictObject({
  ...out.refFields,
  path: z.string().describe("The path that was read."),
  size: out.count.describe("Size of `content` in bytes (UTF-8)."),
  content: z.string().describe("The complete file text, LF line endings."),
});

export type GetFileOutput = z.infer<typeof GetFileOutputSchema>;

/**
 * The largest file `get_file` returns: 1,000,000 UTF-8 bytes, for the text of a document
 * `MAX_DOCUMENT_BYTES`, the most it can have. `validate_dsl` accepts as many characters per file, so
 * every file `get_file` returns can be validated back.
 */
export const MAX_FILE_BYTES = 1_000_000;

/** At most this many paths of the same file name are offered when a path is not found. */
const MAX_CANDIDATES = 5;

export const getFileTool = defineTool({
  name: "get_file",
  title: "Get file",
  description: [
    "Returns the exact text of one workspace file of a ref (c4visual.json, a .c4v DSL file, a .bpmn diagram or the .md text of a document), so you can propose a targeted edit to it: keep everything you do not change byte for byte, and check the edited file with validate_dsl.",
    "Find paths with list_files, or take `source.file` of get_element; the text of a document is at the element's `file`. Files above 1 MB answer too_large, a document that is not UTF-8 invalid_content.",
    DOCUMENT_TEXT_NOTE,
    "Returns { ref, commit?, path, size, content }: `content` with LF line endings, `size` in bytes (UTF-8).",
    'Example: get_file {"path":"departments/einkauf/einkauf.c4v"} -> {"ref":"main","commit":"4f2a…","path":"departments/einkauf/einkauf.c4v","size":2140,"content":"department einkauf \\"Einkauf\\" {\\n…"}',
  ].join("\n"),
  input: {
    ref: refArgument,
    path: z
      .string()
      .min(1)
      .max(MAX_PATH_LENGTH)
      .describe("Workspace-relative path with '/', e.g. 'departments/einkauf/einkauf.c4v'."),
  },
  output: GetFileOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const { path } = args;
    if (!isSafeWorkspacePath(path)) {
      throw new McpToolError("invalid_path", { key: "invalidPath", params: { path } });
    }
    const file = await call.ctx.readFile(call.ref, path);
    if (file === undefined) throw unknownRef(call.ref);
    if (file.unreadable !== undefined) throw unreadableDocument(path, file.unreadable);
    if (file.content === null) {
      throw new McpToolError(
        "not_found",
        { key: "fileNotFound", params: { ref: file.ref, path } },
        await sameName(call, path),
      );
    }
    const size = utf8Length(file.content);
    const max = isDocumentPath(path) ? MAX_DOCUMENT_BYTES : MAX_FILE_BYTES;
    if (size > max) {
      throw new McpToolError("too_large", { key: "fileTooLarge", params: { path, size, max } });
    }
    return { ...refOf(file), path, size, content: file.content };
  },
});

/** The text of a document that is there and cannot be read: not `not_found`. */
function unreadableDocument(
  path: string,
  problem: NonNullable<McpFile["unreadable"]>,
): McpToolError {
  return problem === "size"
    ? documentTooLarge(path, "documentTooLargeToRead")
    : new McpToolError("invalid_content", { key: "documentNotUtf8", params: { path } });
}

/** The `too_large` of a document's text above `MAX_DOCUMENT_BYTES`: of a call's own, or on the ref. */
export function documentTooLarge(
  path: string,
  key: "documentTooLarge" | "documentTooLargeToRead" = "documentTooLarge",
): McpToolError {
  return new McpToolError("too_large", {
    key,
    params: { path, max: MAX_DOCUMENT_BYTES },
  });
}

/** Paths of the ref with the same file name as `path` (a misplaced folder), for `candidates`. */
async function sameName(call: ToolCall, path: string): Promise<readonly string[] | undefined> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const listing = await call.ctx.listFiles(call.ref);
  const candidates = (listing?.files ?? [])
    .map((file) => file.path)
    .filter((candidate) => candidate.slice(candidate.lastIndexOf("/") + 1) === name)
    .sort()
    .slice(0, MAX_CANDIDATES);
  return candidates.length === 0 ? undefined : candidates;
}

/** The UTF-8 length of `text` in bytes (a lone surrogate counts as U+FFFD, 3 bytes). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && isLowSurrogate(text.charCodeAt(index + 1))) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
