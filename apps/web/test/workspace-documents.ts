/**
 * The texts of documents that belong to a workspace's files, for the mocked server (`helpers.tsx`): a real one always
 * lists them. `example.ts` names those of the golden example.
 */
const KNOWN = new WeakMap<ReadonlyMap<string, string>, ReadonlyMap<string, string>>();

export const documentsOf = (files: ReadonlyMap<string, string>): ReadonlyMap<string, string> =>
  KNOWN.get(files) ?? new Map();

export function nameDocuments(
  files: ReadonlyMap<string, string>,
  documents: ReadonlyMap<string, string>,
): void {
  KNOWN.set(files, documents);
}
