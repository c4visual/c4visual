/** A ref as part of a file name: `scenario/erp-2027` → `scenario-erp-2027`. */
export function fileNamePart(ref: string): string {
  return ref.replaceAll(/[^A-Za-z0-9._-]+/gu, "-").replaceAll(/^-+|-+$/gu, "");
}
