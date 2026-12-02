import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

interface CommandPaletteContextValue {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /**
   * "Datei öffnen" of the page shown now: set by the editor page while its file search is
   * available (`usePaletteOpenFile`), so the palette lists the entry there only.
   */
  readonly openFile: (() => void) | undefined;
  readonly setOpenFile: (openFile: (() => void) | undefined) => void;
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null);

/** True for Ctrl+K (Windows, Linux) and Cmd+K (macOS). */
export function isPaletteShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "k"
  );
}

/** Open state of the command palette; Ctrl+K toggles it anywhere on the page. */
export function CommandPaletteProvider({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [openFile, setOpenFileState] = useState<() => void>();
  // A function is state here, not an updater.
  const setOpenFile = useCallback(
    (next: (() => void) | undefined) => setOpenFileState(() => next),
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      setOpen((current) => !current);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const value = useMemo(
    () => ({ open, setOpen, openFile, setOpenFile }),
    [open, openFile, setOpenFile],
  );
  return <CommandPaletteContext value={value}>{children}</CommandPaletteContext>;
}

export function useCommandPalette(): CommandPaletteContextValue {
  const value = useContext(CommandPaletteContext);
  if (value === null) throw new Error("useCommandPalette needs a <CommandPaletteProvider>");
  return value;
}

/**
 * Lists "Datei öffnen" in the palette while the calling page is mounted and `openFile` is given
 * (the editor page with its working copy); the entry runs `openFile`, which should be
 * stable (`useCallback`).
 */
export function usePaletteOpenFile(openFile: (() => void) | undefined): void {
  const { setOpenFile } = useCommandPalette();
  useEffect(() => {
    setOpenFile(openFile);
    return () => setOpenFile(undefined);
  }, [setOpenFile, openFile]);
}
