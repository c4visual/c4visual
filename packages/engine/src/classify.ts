import { sourceFileArea } from "@c4visual/dsl/source-files";
import { isDocumentPath } from "@c4visual/model";

/** The workspace settings file at the root (spec §3): `{ "dslVersion": "0", … }`. */
export const WORKSPACE_CONFIG_FILE = "c4visual.json";

/**
 * What a workspace file is for the compile ([spec §3](../../../docs/reference/language-specification.md#3-files-and-workspace-layout)),
 * decided by its path alone:
 *
 * - `config`: `c4visual.json` at the root.
 * - `catalog`: a `.c4v` file anywhere below `catalog/`: shared elements.
 * - `department`: a `.c4v` file anywhere below `departments/<id>/`; `department` is the folder
 *   name.
 * - `bpmn`: a `.bpmn` file anywhere below `departments/<id>/`: BPMN of that department's
 *   processes.
 * - `document`: a `.md` file anywhere below `catalog/` or `departments/<id>/`: the text of a
 *   document (spec 1.6). A compile gets it in its list of documents, never as a text.
 * - `ignored`: everything else (a README in the root, images, `.c4v` or `.bpmn` files outside that layout; the
 *   compile reports the latter as C4V-FILE-006).
 *
 * Paths are POSIX paths relative to the workspace root, compared case-sensitively.
 */
export type FileClassification =
  | { readonly kind: "config" }
  | { readonly kind: "catalog" }
  | { readonly kind: "department"; readonly department: string }
  | { readonly kind: "bpmn"; readonly department: string }
  | { readonly kind: "document" }
  | { readonly kind: "ignored" };

export type FileKind = FileClassification["kind"];

/** Every `FileKind`, in the order `CompileStats.files` lists them. */
export const FILE_KINDS = [
  "config",
  "catalog",
  "department",
  "bpmn",
  "document",
  "ignored",
] as const satisfies readonly FileKind[];

const IGNORED: FileClassification = { kind: "ignored" };

/** Classifies one workspace path (spec §3). The folder rule is the one `dsl` applies. */
export function classifyFile(path: string): FileClassification {
  if (path === WORKSPACE_CONFIG_FILE) return { kind: "config" };
  const area = sourceFileArea(path);
  if (path.endsWith(".c4v")) {
    if (area.area === "catalog") return { kind: "catalog" };
    if (area.area === "department" && area.department !== "") {
      return { kind: "department", department: area.department };
    }
    return IGNORED;
  }
  if (path.endsWith(".bpmn") && area.area === "department" && area.department !== "") {
    return { kind: "bpmn", department: area.department };
  }
  if (isDocumentPath(path)) return { kind: "document" };
  return IGNORED;
}
