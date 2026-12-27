/**
 * The texts of documents that belong to a workspace's files, for the mocked server (`helpers.tsx`): a real one always
 * lists them. `example.ts` names those of the golden example, which most tests change in a file or two.
 */
type Texts = ReadonlyMap<string, string>;

const KNOWN: { readonly files: Texts; readonly documents: Texts }[] = [];

/** The documents of the workspace that `files` are, or were before a few of them changed; else none. */
export function documentsOf(files: Texts): Texts {
  const known = KNOWN.find(
    ({ files: base }) =>
      files === base ||
      [...base].filter(([path, text]) => files.get(path) === text).length * 2 > base.size,
  );
  return known?.documents ?? new Map();
}

export function nameDocuments(files: Texts, documents: Texts): void {
  KNOWN.push({ files, documents });
}
