/**
 * "Datei öffnen" (Ctrl+P in the editor, docs/design/README.md "Editor", entry points): the command
 * palette's dialog with the working copy's files, filtered by path as you type; Enter or a click
 * opens the file in a tab, and once the dialog has closed the focus goes into that file
 * (`onFocusFile`); closed without a pick (Esc), it goes back to where it was. The dialog has no
 * Radix trigger to return to, so without this the focus stayed on `<body>`. Paths in Plex
 * Mono 12px as in the file tree: the folder in `text-3`, the file name bold.
 */
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command";

export function QuickOpen(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The working copy's files (workspace paths), in the order to list them. */
  readonly paths: readonly string[];
  /** The file shown now, marked as current. */
  readonly active: string | undefined;
  readonly onOpen: (path: string) => void;
  /**
   * The dialog has closed on a pick (its focus trap is gone): the opened file takes the focus, so
   * the next key goes to it.
   */
  readonly onFocusFile: (path: string) => void;
}) {
  const { t } = useTranslation();
  // The file picked, until the closed dialog hands the focus on.
  const picked = useRef<string>(undefined);
  // The focus before the dialog opened (read before the dialog takes it), for a close without a
  // pick.
  const returnTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (props.open && document.activeElement instanceof HTMLElement) {
      returnTo.current = document.activeElement;
    }
  }, [props.open]);
  return (
    <CommandDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const path = picked.current;
        const before = returnTo.current;
        picked.current = undefined;
        returnTo.current = null;
        if (path !== undefined) props.onFocusFile(path);
        else if (before?.isConnected === true) before.focus();
      }}
      title={t("editor.quickOpen.title")}
      description={t("editor.quickOpen.description")}
      closeLabel={t("editor.quickOpen.close", { key: t("editor.quickOpen.closeHint") })}
      closeHint={t("editor.quickOpen.closeHint")}
    >
      <CommandInput
        aria-label={t("editor.quickOpen.search")}
        placeholder={t("editor.quickOpen.placeholder")}
      />
      <CommandList label={t("editor.quickOpen.results")}>
        <CommandEmpty>{t("editor.quickOpen.empty")}</CommandEmpty>
        {props.paths.map((path) => {
          const slash = path.lastIndexOf("/");
          return (
            <CommandItem
              key={path}
              value={path}
              aria-current={path === props.active ? "true" : undefined}
              onSelect={() => {
                picked.current = path;
                props.onOpenChange(false);
                props.onOpen(path);
              }}
            >
              <span className="min-w-0 truncate font-mono text-xs">
                <span className="text-text-3">{path.slice(0, slash + 1)}</span>
                <b>{path.slice(slash + 1)}</b>
              </span>
            </CommandItem>
          );
        })}
      </CommandList>
    </CommandDialog>
  );
}
