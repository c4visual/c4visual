import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { DEFAULT_REF } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import { useMissingNonMainRef } from "../views/compiled";
import { importMode } from "./access";
import { ImportDialog, type ImportStart } from "./import-dialog";

interface ImportContextValue {
  /** "Aus Tabelle übernehmen" is offered at the current ref (`importMode`). */
  readonly available: boolean;
  /** It opens a department's import of local tools, not the catalog import. */
  readonly local: boolean;
  /**
   * The import may start an empty workspace here: the catalog import on `main`, the one
   * ref the server plans a first commit for. A scenario without a commit stays `ref_not_found`.
   */
  readonly startsWorkspace: boolean;
  /** What the import reads, for the palette: without the capabilities while they are switched off (ADR-0055). */
  readonly hint: "import.palette.hint" | "import.palette.hintWithoutCapabilities";
  /** Opens the import dialog; does nothing when the import is not available. */
  readonly open: () => void;
  /**
   * Opens the catalog import on the starter capability map: the dialog fetches it and
   * plans it as a picked file. Does nothing when the catalog import is not available.
   */
  readonly openStarter: () => void;
}

const ImportContext = createContext<ImportContextValue>({
  available: false,
  local: false,
  startsWorkspace: false,
  hint: "import.palette.hint",
  open: () => {},
  openStarter: () => {},
});

const NO_DEPARTMENTS: readonly never[] = [];

/**
 * Holds the import dialog of the current ref, so the page header and the command
 * palette open the same dialog, as `UploadProvider` does for the upload. Rendered by the
 * `/r/$ref` layout around the shell; mounts no dialog where the import is not offered. For a
 * KeyUser the dialog imports the local tools of their departments.
 */
export function ImportProvider(props: {
  readonly currentRef: string;
  readonly children: ReactNode;
}) {
  const session = useSession();
  const { audience } = useAudience();
  const departments = session.data?.departments ?? NO_DEPARTMENTS;
  const mode = importMode(session.data?.role, departments, props.currentRef, audience);
  const missing = useMissingNonMainRef(props.currentRef);
  const available = mode !== undefined && !missing;
  const local = mode === "local";
  const startsWorkspace = mode === "catalog" && props.currentRef === DEFAULT_REF;
  const hint: ImportContextValue["hint"] = useAreas(props.currentRef).isOn("capabilities")
    ? "import.palette.hint"
    : "import.palette.hintWithoutCapabilities";
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<ImportStart | undefined>(undefined);
  const value = useMemo(
    () => ({
      available,
      local,
      startsWorkspace,
      hint,
      open: () => {
        setStart(undefined);
        setOpen(available);
      },
      openStarter: () => {
        if (!available || local) return;
        setStart("starterCapabilities");
        setOpen(true);
      },
    }),
    [available, local, startsWorkspace, hint],
  );
  return (
    <ImportContext value={value}>
      {props.children}
      {/* Keep an already-open dialog's input when its ref disappears; only new entries hide. */}
      {mode !== undefined && (
        <ImportDialog
          open={open}
          onOpenChange={setOpen}
          currentRef={props.currentRef}
          {...(start === undefined || local ? {} : { start })}
          {...(local ? { departments } : {})}
        />
      )}
    </ImportContext>
  );
}

export function useImport(): ImportContextValue {
  return useContext(ImportContext);
}

/**
 * The page action "Aus Tabelle übernehmen" (secondary, beside "Hochladen" in the page header,
 * Experts and admins); renders nothing when the import is not available.
 */
export function ImportButton() {
  const { t } = useTranslation();
  const { available, open } = useImport();
  if (!available) return null;
  return <Button onClick={open}>{t("import.action")}</Button>;
}
