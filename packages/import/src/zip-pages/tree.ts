// The pages of a zip as a tree (#661): its folders, in the order a person would find them in.

export interface TreePage {
  /** A folder ends with a slash. */
  readonly path: string;
  /** The path of the page it stands below, which comes before it. */
  readonly above: string | null;
}

/** Files that stand for the folder they lie in, the first that is there. */
const INDEX = [
  "index.html",
  "index.htm",
  "index.xhtml",
  "index.md",
  "readme.md",
  "default.htm",
  "default.html",
];
/** Endings of a file beside a folder of the same name that stands for it. */
const BESIDE = [".html", ".htm", ".xhtml", ".md", ".markdown"];

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const inOrder = new Intl.Collator("en", { numeric: true });

/** Pages and folders, each below the page that stands for its folder; one without such a page is a page of its own. */
export function treeOf(paths: readonly string[]): TreePage[] {
  const byName = new Map(paths.map((path) => [path.toLowerCase(), path]));
  /** The page that stands for each folder. */
  const heads = new Map<string, string | null>([["", null]]);
  const headOf = (folder: string): string | null => {
    const known = heads.get(folder);
    if (known !== undefined) return known;
    const lower = folder.toLowerCase();
    const head =
      [...INDEX.map((name) => `${lower}/${name}`), ...BESIDE.map((end) => lower + end)]
        .map((name) => byName.get(name))
        .find((path) => path !== undefined) ?? `${folder}/`;
    heads.set(folder, head);
    return head;
  };
  const above = new Map<string, string | null>();
  const place = (path: string, folder: string) => {
    for (let at = path, inside = folder; !above.has(at); ) {
      let head = headOf(inside);
      // What stands for a folder stands below what stands for the one around it.
      while (head === at && inside !== "") {
        inside = folderOf(inside);
        head = headOf(inside);
      }
      above.set(at, head);
      if (head === null) return;
      at = head;
      inside = folderOf(head.replace(/\/$/, ""));
    }
  };
  for (const path of paths) place(path, folderOf(path));

  const below = Map.groupBy(above.keys(), (path) => above.get(path) ?? null);
  const isFirst = (path: string) => INDEX.includes(path.toLowerCase());
  for (const pages of below.values())
    pages.sort(
      (a, b) =>
        Number(isFirst(b)) - Number(isFirst(a)) || inOrder.compare(a, b) || (a < b ? -1 : 1),
    );
  const all: TreePage[] = [];
  const open = [...(below.get(null) ?? [])].reverse();
  for (let path = open.pop(); path !== undefined; path = open.pop()) {
    all.push({ path, above: above.get(path) ?? null });
    open.push(...[...(below.get(path) ?? [])].reverse());
  }
  return all;
}

/** The folders every file lies in, with a slash at the end. Their name often holds a version, and a page is found again by its path. */
export function commonFolder(paths: readonly string[]): string {
  const [first = "", ...others] = paths;
  let common = folderOf(first);
  for (const path of others)
    while (common !== "" && !path.startsWith(`${common}/`)) common = folderOf(common);
  return common === "" ? "" : `${common}/`;
}
