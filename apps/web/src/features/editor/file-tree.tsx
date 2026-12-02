import { SEVERITY_CHIP } from "@c4visual/diagram-ui";
import type { Severity } from "@c4visual/model";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import { Label } from "../views/ui/panel";
import { isIgnoredPath } from "./editor-files";
import {
  ancestorsOf,
  buildFileTree,
  type FileTreeNode,
  type FileTreeRow,
  type SeverityCounts,
  typeaheadMatch,
  unsavedMarks,
  visibleRows,
} from "./file-tree-model";

export interface FileTreeProps {
  /** The ref as the page names it (`main`, `scenario/erp-2027`). */
  readonly refName: string;
  /** Every file of the working copy. */
  readonly paths: readonly string[];
  /** The file shown in the editor: the tree's selection. */
  readonly active: string | undefined;
  /** Files with unsaved changes; their folders get the marker too. */
  readonly unsaved: readonly string[];
  /** Finding counts per file and folder (`findingCounts`). */
  readonly counts: ReadonlyMap<string, SeverityCounts>;
  /** New, rename and delete are offered (experts and admins on an editable ref). */
  readonly writable: boolean;
  readonly onOpen: (path: string) => void;
  /** "Neue Datei"; `folder` is the folder of the focused row, if any. */
  readonly onNew: (folder: string | undefined) => void;
  readonly onMove: (path: string) => void;
  readonly onDelete: (path: string) => void;
  /** Rename or move, and delete, a whole folder. */
  readonly onMoveFolder: (path: string) => void;
  readonly onDeleteFolder: (path: string) => void;
  /** The panel's size in the page's layout (full screen: as tall as the window, scrolling). */
  readonly className?: string;
}

/** Folders open at first: the layout's two folders. The open file's folders open as well. */
const INITIALLY_OPEN = ["catalog", "departments"];

/** Typed letters within this time are one typeahead word (ms). */
const TYPEAHEAD_MS = 500;

/**
 * The severities in the order their chips appear (as on the designs: errors, warnings, infos).
 * A chip's fill and text are the shared severity chip colours (`SEVERITY_CHIP` from diagram-ui), so
 * a finding looks the same on every page; the line colour does not show, the chips have no
 * `border`.
 */
const CHIP_ORDER: readonly Severity[] = ["error", "warning", "info"];

/**
 * The file tree of the Editor designs: an ARIA tree (WAI-ARIA tree view pattern) of the working
 * copy's files with `c4visual.json`, `catalog/` and `departments/` first. One row is in the tab
 * order (roving tabindex); arrow keys move and open, Home and End jump, Enter or Space opens a
 * file or toggles a folder, typed letters find a row by name, and F2 and Delete rename or delete
 * the focused file or folder. Markers never rely on colour alone: `●` and letter chips with a text label.
 */
export function FileTree(props: FileTreeProps) {
  const { t } = useTranslation();
  const { active, paths } = props;
  const tree = useMemo(() => buildFileTree(paths), [paths]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set([...INITIALLY_OPEN, ...(active === undefined ? [] : ancestorsOf(active))]),
  );
  const rows = useMemo(() => visibleRows(tree, expanded), [tree, expanded]);
  const marks = useMemo(() => unsavedMarks(props.unsaved), [props.unsaved]);
  const [focused, setFocused] = useState<string>();
  const items = useRef(new Map<string, HTMLElement>());
  const typed = useRef({ text: "", at: 0 });

  // The open file's folders open, so the selection is always visible.
  useEffect(() => {
    if (active === undefined) return;
    const folders = ancestorsOf(active);
    setExpanded((current) =>
      folders.every((folder) => current.has(folder)) ? current : new Set([...current, ...folders]),
    );
  }, [active]);

  const focusedRow = rows.find((row) => row.node.path === focused);
  const current = focusedRow ?? rows.find((row) => row.node.path === active) ?? rows[0];

  const focusRow = (row: FileTreeRow | undefined) => {
    if (row === undefined) return;
    setFocused(row.node.path);
    items.current.get(row.node.path)?.focus();
  };

  const setOpen = (path: string, open: boolean) =>
    setExpanded((now) => {
      if (now.has(path) === open) return now;
      const next = new Set(now);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });

  const activate = (row: FileTreeRow) => {
    if (row.node.kind === "folder") setOpen(row.node.path, !row.expanded);
    else props.onOpen(row.node.path);
  };

  const onKeyDown = (event: ReactKeyboardEvent, row: FileTreeRow) => {
    const index = rows.indexOf(row);
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Any other key ends a typeahead word.
    if (event.key.length !== 1 || event.key === " ") typed.current = { text: "", at: 0 };
    switch (event.key) {
      case "ArrowDown":
        handled();
        focusRow(rows[index + 1]);
        return;
      case "ArrowUp":
        handled();
        focusRow(rows[index - 1]);
        return;
      case "Home":
        handled();
        focusRow(rows[0]);
        return;
      case "End":
        handled();
        focusRow(rows[rows.length - 1]);
        return;
      case "ArrowRight":
        handled();
        if (row.node.kind !== "folder") return;
        if (!row.expanded) setOpen(row.node.path, true);
        else if (row.node.children.length > 0) focusRow(rows[index + 1]);
        return;
      case "ArrowLeft":
        handled();
        if (row.node.kind === "folder" && row.expanded) setOpen(row.node.path, false);
        else focusRow(rows.find((candidate) => candidate.node.path === row.parent));
        return;
      case "Enter":
      case " ":
        handled();
        activate(row);
        return;
      case "F2":
        if (!props.writable) return;
        handled();
        if (row.node.kind === "folder") props.onMoveFolder(row.node.path);
        else props.onMove(row.node.path);
        return;
      case "Delete":
        if (!props.writable) return;
        handled();
        if (row.node.kind === "folder") props.onDeleteFolder(row.node.path);
        else props.onDelete(row.node.path);
        return;
    }
    if (event.key.length === 1 && event.key !== " ") {
      handled();
      const now = event.timeStamp;
      const text =
        now - typed.current.at > TYPEAHEAD_MS ? event.key : typed.current.text + event.key;
      typed.current = { text, at: now };
      const match = typeaheadMatch(rows, index, text);
      if (match !== undefined) focusRow(rows[match]);
    }
  };

  const folderOf = (row: FileTreeRow | undefined) =>
    row === undefined ? undefined : row.node.kind === "folder" ? row.node.path : row.parent;

  return (
    <aside
      aria-label={t("editor.files.label")}
      className={cn(
        "box-border min-w-0 rounded-xl border border-border bg-surface p-3 text-[13px] leading-5",
        props.className,
      )}
    >
      <div className="flex items-center gap-2 pb-2 pl-1.5">
        <Label>{t("editor.files.label")}</Label>
        <span className="flex-1" />
        {props.writable && (
          <>
            <FileActions
              active={active}
              folder={focusedRow?.node.kind === "folder" ? focusedRow.node : undefined}
              onMove={props.onMove}
              onDelete={props.onDelete}
              onMoveFolder={props.onMoveFolder}
              onDeleteFolder={props.onDeleteFolder}
            />
            <IconButton
              label={t("editor.files.new")}
              onClick={() => props.onNew(folderOf(current))}
            >
              <PlusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            </IconButton>
          </>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="px-1.5 text-text-muted text-xs leading-[18px]">{t("editor.files.empty")}</p>
      ) : (
        <div
          role="tree"
          aria-label={t("editor.files.tree", { ref: props.refName })}
          className="flex flex-col gap-px font-mono text-xs"
        >
          {rows.map((row) => (
            <TreeRow
              key={row.node.path}
              row={row}
              selected={row.node.kind === "file" && row.node.path === active}
              tabbable={row === current}
              unsaved={marks.has(row.node.path)}
              counts={props.counts.get(row.node.path)}
              register={(element) => {
                if (element === null) items.current.delete(row.node.path);
                else items.current.set(row.node.path, element);
              }}
              onFocus={() => setFocused(row.node.path)}
              onClick={() => {
                setFocused(row.node.path);
                activate(row);
              }}
              onKeyDown={(event) => onKeyDown(event, row)}
            />
          ))}
        </div>
      )}
      <p className="mt-2.5 border-border border-t px-1.5 pt-2.5 text-text-muted text-xs leading-[18px]">
        {t("editor.files.legend")}
        <br />
        {t("editor.files.legendIgnored")}
      </p>
    </aside>
  );
}

function TreeRow(props: {
  readonly row: FileTreeRow;
  readonly selected: boolean;
  readonly tabbable: boolean;
  readonly unsaved: boolean;
  readonly counts: SeverityCounts | undefined;
  readonly register: (element: HTMLElement | null) => void;
  readonly onFocus: () => void;
  readonly onClick: () => void;
  readonly onKeyDown: (event: ReactKeyboardEvent) => void;
}) {
  const { t } = useTranslation();
  const { row, selected } = props;
  const folder = row.node.kind === "folder";
  const ignored = !folder && isIgnoredPath(row.node.path);
  return (
    <div
      ref={props.register}
      role="treeitem"
      aria-level={row.level}
      aria-setsize={row.setSize}
      aria-posinset={row.posInSet}
      aria-expanded={folder ? row.expanded : undefined}
      aria-selected={folder ? undefined : selected}
      tabIndex={props.tabbable ? 0 : -1}
      data-path={row.node.path}
      onFocus={props.onFocus}
      onClick={props.onClick}
      onKeyDown={props.onKeyDown}
      style={{ paddingLeft: `${6 + 16 * (row.level - 1)}px` }}
      className={cn(
        "flex min-h-[26px] cursor-pointer select-none items-center gap-1.5 rounded-lg pr-1.5",
        selected
          ? "bg-accent-tint font-semibold text-accent"
          : ignored
            ? "text-text-muted hover:bg-surface-subtle"
            : "text-text-2 hover:bg-surface-subtle",
        // Open folders of the first two levels are bold, as on the designs.
        folder && row.expanded && row.level <= 2 && "font-semibold text-text",
      )}
    >
      <span className="min-w-0 flex-1 truncate">
        {folder && <span aria-hidden="true">{row.expanded ? "▾ " : "▸ "}</span>}
        {row.node.name}
      </span>
      {props.unsaved && (
        <span
          role="img"
          aria-label={t("editor.files.unsaved")}
          title={t("editor.files.unsaved")}
          className="font-normal text-text-2"
        >
          ●
        </span>
      )}
      {ignored && <span className="font-sans text-xs">{t("editor.files.ignored")}</span>}
      <FindingChips counts={props.counts} onSelected={selected} />
    </div>
  );
}

/**
 * The letter chips of a file's or the working copy's findings („F 1“, „W 30“, „H 13“), each with
 * its count as a text label; a zero count shows no chip. On a selected tree row on `surface`.
 */
export function FindingChips(props: {
  readonly counts: SeverityCounts | undefined;
  readonly onSelected?: boolean;
}) {
  const { t } = useTranslation();
  return CHIP_ORDER.map((severity) => {
    const count = props.counts?.[severity] ?? 0;
    if (count === 0) return null;
    return (
      <span
        key={severity}
        role="img"
        aria-label={t(`editor.files.count.${severity}`, { count })}
        className={cn(
          "rounded px-[5px] font-normal font-sans text-xs leading-[18px]",
          SEVERITY_CHIP[severity],
          props.onSelected === true && "bg-surface",
        )}
      >
        {t(`editor.files.letter.${severity}`)} {count}
      </span>
    );
  });
}

/** The 32px icon buttons of the tree header ("Neue Datei" on the designs). */
const ICON_BUTTON =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-border-control bg-surface text-text-2 hover:bg-surface-subtle disabled:pointer-events-none disabled:opacity-50";

function IconButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      className={ICON_BUTTON}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/**
 * Rename or move, and delete, for the open file, and for the focused folder when the tree's
 * focused row is one; the tree's F2 and Delete do the same for the focused row.
 */
function FileActions(props: {
  readonly active: string | undefined;
  /** The focused row's folder, if the focused row is a folder. */
  readonly folder: FileTreeNode | undefined;
  readonly onMove: (path: string) => void;
  readonly onDelete: (path: string) => void;
  readonly onMoveFolder: (path: string) => void;
  readonly onDeleteFolder: (path: string) => void;
}) {
  const { t } = useTranslation();
  const { active, folder } = props;
  const label = t("editor.files.actions");
  return (
    // Not modal: the dialog it opens takes the focus, and a modal menu would keep the page inert.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={active === undefined && folder === undefined}>
        <button type="button" aria-label={label} title={label} className={ICON_BUTTON}>
          <EllipsisIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {active !== undefined && (
          <>
            <DropdownMenuItem onSelect={() => props.onMove(active)}>
              <span className="flex-1">{t("editor.files.move")}</span>
              <span className="font-mono text-text-muted text-xs">{t("editor.files.moveKey")}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => props.onDelete(active)}>
              <span className="flex-1">{t("editor.files.delete")}</span>
              <span className="font-mono text-text-muted text-xs">
                {t("editor.files.deleteKey")}
              </span>
            </DropdownMenuItem>
          </>
        )}
        {folder !== undefined && (
          <>
            {active !== undefined && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => props.onMoveFolder(folder.path)}>
              {t("editor.files.moveFolder", { name: folder.name })}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => props.onDeleteFolder(folder.path)}>
              {t("editor.files.deleteFolder", { name: folder.name })}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
