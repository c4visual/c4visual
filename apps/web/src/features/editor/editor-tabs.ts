/**
 * The editor's tabs (pure): the open files in the order they were opened, and the one shown. A
 * file opens in a tab from the tree, the URL (`?file=`) or a link; renaming moves its tab, and
 * deleting closes it.
 */
export interface EditorTabs {
  readonly paths: readonly string[];
  /** The file shown; one of `paths`, or none when every tab is closed. */
  readonly active: string | undefined;
}

export const NO_TABS: EditorTabs = { paths: [], active: undefined };

/** Shows `path`, in a new tab after the others when it is not open yet. */
export function openTab(tabs: EditorTabs, path: string): EditorTabs {
  if (tabs.active === path) return tabs;
  return {
    paths: tabs.paths.includes(path) ? tabs.paths : [...tabs.paths, path],
    active: path,
  };
}

/** Closes `path`; closing the shown tab shows its right neighbour, else its left one. */
export function closeTab(tabs: EditorTabs, path: string): EditorTabs {
  const index = tabs.paths.indexOf(path);
  if (index < 0) return tabs;
  const paths = tabs.paths.filter((open) => open !== path);
  if (tabs.active !== path) return { paths, active: tabs.active };
  return { paths, active: paths[Math.min(index, paths.length - 1)] };
}

/** The tab of `from` (if open) now shows `to`, in the same place. */
export function renameTab(tabs: EditorTabs, from: string, to: string): EditorTabs {
  if (!tabs.paths.includes(from)) return tabs;
  return {
    paths: tabs.paths.map((path) => (path === from ? to : path)),
    active: tabs.active === from ? to : tabs.active,
  };
}

/**
 * Every tab of a `from` path (if open) now shows its `to`, in the same place, all in one pass: a
 * folder move may take one file to another file's old path, so the renames must not chain.
 */
export function renameTabs(
  tabs: EditorTabs,
  moved: Iterable<readonly [string, string]>,
): EditorTabs {
  const to = new Map(moved);
  if (!tabs.paths.some((path) => to.has(path))) return tabs;
  return {
    paths: tabs.paths.map((path) => to.get(path) ?? path),
    active: tabs.active === undefined ? undefined : (to.get(tabs.active) ?? tabs.active),
  };
}

/** Only the tabs of files that exist (after a reload, a discard or a new commit). */
export function retainTabs(
  tabs: EditorTabs,
  files: { readonly has: (path: string) => boolean },
): EditorTabs {
  const paths = tabs.paths.filter((path) => files.has(path));
  if (paths.length === tabs.paths.length) return tabs;
  const active =
    tabs.active !== undefined && files.has(tabs.active)
      ? tabs.active
      : paths[Math.min(Math.max(tabs.paths.indexOf(tabs.active ?? ""), 0), paths.length - 1)];
  return { paths, active };
}
