import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import type { FileSet, OrgKey } from "@c4visual/model";

export interface DepartmentPersona {
  readonly department: OrgKey;
  readonly name: string;
  readonly locale: "de" | "en";
  readonly version: string;
  /** Authored business statements, not generated from golden DSL or a scorer response. */
  readonly answers: readonly string[];
}
export function fixtureHash(files: FileSet): string {
  return createHash("sha256")
    .update(JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
    .digest("hex");
}
export function controlledPersonaBase(golden: FileSet, persona: DepartmentPersona) {
  const id = persona.department.slice(4);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) throw new Error("Invalid fixture department");
  const prefix = `departments/${id}/`,
    removed = [...golden.keys()].filter((p) => p.startsWith(prefix)).sort();
  if (!removed.some((p) => p.endsWith(".c4v")))
    throw new Error("Target department is missing from fixture");
  const base = new Map([...golden].filter(([p]) => !p.startsWith(prefix)));
  const scaffold = `${prefix}${id}.c4v`;
  base.set(scaffold, `department ${id} ${JSON.stringify(persona.name)} {}\n`);
  return {
    files: base,
    removed,
    scaffold,
    goldenHash: fixtureHash(golden),
    baseHash: fixtureHash(base),
    control: "target_folder_replaced_with_empty_declaration" as const,
    retainedContext:
      "Shared catalog and other departments remain; inherited diagnostics and preexisting target claims are reported, not assumed clean or attributed to AI.",
  };
}
/** Fixture-only reader. No symlinks, .env, auth state, arbitrary attachment or report files. */
export async function readPersonaFixture(root: string): Promise<Map<string, string>> {
  let totalBytes = 0;
  const into = new Map<string, string>(),
    absolute = resolve(root);
  async function visit(folder: string): Promise<void> {
    const entries = await readdir(folder, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const file = resolve(folder, entry.name),
        path = relative(absolute, file).split(sep).join("/");
      if (path.startsWith("../") || path === "..") throw new Error("Fixture path escaped root");
      if (entry.isDirectory()) {
        if (
          path === "catalog" ||
          path === "departments" ||
          path.startsWith("catalog/") ||
          path.startsWith("departments/")
        )
          await visit(file);
      } else if (
        entry.isFile() &&
        (path === "c4visual.json" ||
          ((path.startsWith("catalog/") || path.startsWith("departments/")) &&
            (path.endsWith(".c4v") || path.endsWith(".bpmn"))))
      ) {
        const data = await readFile(file);
        totalBytes += data.length;
        if (data.length > 2_000_000 || totalBytes > 20 * 1024 * 1024 || into.size >= 2000)
          throw new Error("Fixture capacity exceeded");
        into.set(path, data.toString("utf8"));
      }
    }
  }
  await visit(absolute);
  if (!into.has("c4visual.json")) throw new Error("Fixture configuration missing");
  return into;
}
