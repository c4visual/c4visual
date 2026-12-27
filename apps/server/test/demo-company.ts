import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDocumentPath } from "@c4visual/model";
import { type FileSet, FolderWorkspace } from "@c4visual/workspace";

/** `examples/demo-company-layer`, the demo layer a load reads (`C4V_DEMO_DIR`). */
export const DEMO_DIR = fileURLToPath(
  new URL("../../../examples/demo-company-layer/", import.meta.url),
);

/** `examples/demo-company`, the company the layer builds on. */
export const COMPANY_DIR = join(DEMO_DIR, "../demo-company");

/** The company's files as a `FileSet` of a commit holds them: without the texts of its documents. */
export const companyFiles: FileSet = await new FolderWorkspace(COMPANY_DIR).readFiles();

/** The texts of its documents, by path, sorted. */
export const companyTexts: FileSet = new Map(
  readdirSync(COMPANY_DIR, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter(isDocumentPath)
    .sort()
    .map((path) => [path, readFileSync(join(COMPANY_DIR, path), "utf8").replaceAll("\r\n", "\n")]),
);

/** Everything a load commits, sorted by path. */
export const companyUpload: FileSet = new Map(
  [...companyFiles, ...companyTexts].sort(([a], [b]) => (a < b ? -1 : 1)),
);
