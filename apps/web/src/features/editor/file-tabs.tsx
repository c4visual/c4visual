import { type KeyboardEvent as ReactKeyboardEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";

export interface FileTabsProps {
  readonly paths: readonly string[];
  readonly active: string | undefined;
  readonly unsaved: ReadonlySet<string>;
  /** Id of the tab panel the tabs control. */
  readonly panelId: string;
  /** Id of a tab, for the panel's `aria-labelledby` (`fileTabId`). */
  readonly tabId: (path: string) => string;
  readonly onSelect: (path: string) => void;
  readonly onClose: (path: string) => void;
  /** Delete closed the last tab: the focus needs a place outside the tabs. */
  readonly onFocusLost?: () => void;
}

/**
 * The id of the tab of `path` under the page's `base` id: the path percent-encoded, so an id never
 * holds whitespace (a path may have spaces), which would split the panel's `aria-labelledby`.
 */
export function fileTabId(base: string, path: string): string {
  return `${base}-tab-${encodeURIComponent(path)}`;
}

/** The last segment of a path: what a tab shows (the breadcrumb shows the whole path). */
function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * The open files as tabs (Editor designs: a row on `surface-subtle`, the shown tab `surface` and
 * 600 with `●` when unsaved and ×). Left and Right move between tabs and show them (automatic
 * activation), Home and End jump, Delete closes the focused tab (the focus moves to a neighbour,
 * after the last tab to `onFocusLost`); × closes with the mouse.
 */
export function FileTabs(props: FileTabsProps) {
  const { t } = useTranslation();
  const tabs = useRef(new Map<string, HTMLElement>());
  if (props.paths.length === 0) return null;

  const onKeyDown = (event: ReactKeyboardEvent, path: string) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = props.paths.indexOf(path);
    const target =
      event.key === "ArrowRight"
        ? props.paths[(index + 1) % props.paths.length]
        : event.key === "ArrowLeft"
          ? props.paths[(index - 1 + props.paths.length) % props.paths.length]
          : event.key === "Home"
            ? props.paths[0]
            : event.key === "End"
              ? props.paths[props.paths.length - 1]
              : undefined;
    if (target !== undefined) {
      event.preventDefault();
      props.onSelect(target);
      tabs.current.get(target)?.focus();
    } else if (event.key === "Delete") {
      event.preventDefault();
      const next = props.paths[index + 1] ?? props.paths[index - 1];
      props.onClose(path);
      if (next !== undefined) tabs.current.get(next)?.focus();
      else props.onFocusLost?.();
    }
  };

  return (
    <div
      role="tablist"
      aria-label={t("editor.tabs.label")}
      className="flex overflow-x-auto overflow-y-hidden border-border border-b bg-surface-subtle font-mono text-xs"
    >
      {props.paths.map((path) => {
        const active = path === props.active;
        return (
          <div
            key={path}
            ref={(element) => {
              if (element === null) tabs.current.delete(path);
              else tabs.current.set(path, element);
            }}
            id={props.tabId(path)}
            role="tab"
            aria-selected={active}
            aria-controls={active ? props.panelId : undefined}
            aria-keyshortcuts="Delete"
            tabIndex={active || (props.active === undefined && path === props.paths[0]) ? 0 : -1}
            onClick={() => props.onSelect(path)}
            onKeyDown={(event) => onKeyDown(event, path)}
            className={cn(
              "inline-flex min-h-10 shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap border-border border-r",
              active
                ? "-mb-px bg-surface pr-2.5 pl-3.5 font-semibold text-text"
                : "px-3.5 text-text-2 hover:text-text",
            )}
          >
            {fileName(path)}
            {props.unsaved.has(path) && (
              <span
                role="img"
                aria-label={t("editor.files.unsaved")}
                className="font-normal text-text-2"
              >
                ●
              </span>
            )}
            {active && (
              // Mouse only: a button inside a tab is not allowed; keyboard users press Delete.
              <span
                aria-hidden="true"
                title={t("editor.tabs.close")}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onClose(path);
                }}
                className="font-normal font-sans text-sm text-text-muted hover:text-text"
              >
                ×
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
