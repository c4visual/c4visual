/** Where a `.c4v` file sits in the workspace layout (spec §3), which decides what it may declare. */
export type SourceFileArea =
  /** `catalog/**`: shared elements, owned by IT. */
  | { readonly area: "catalog" }
  /** `departments/<id>/**`: one department; `department` is the folder name. */
  | { readonly area: "department"; readonly department: string }
  /** Anywhere else: no placement rules apply. */
  | { readonly area: "other" };

/**
 * Classifies a workspace-relative POSIX path (`catalog/systems.c4v`,
 * `departments/einkauf/prozesse/p2p.c4v`) by its folder.
 */
export function sourceFileArea(file: string): SourceFileArea {
  const segments = file.split("/");
  if (segments[0] === "catalog" && segments.length >= 2) return { area: "catalog" };
  const department = segments[1];
  if (segments[0] === "departments" && department !== undefined && segments.length >= 3) {
    return { area: "department", department };
  }
  return { area: "other" };
}
