import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import type { FolderProblem, PathProblem } from "./working-copy-store";

/**
 * Which file dialog is open: a new file (with a suggested path), a rename or move, a delete; of a
 * folder, with the files below it.
 */
export type FileDialogState =
  | { readonly kind: "new"; readonly initial: string }
  | { readonly kind: "move"; readonly path: string }
  | { readonly kind: "delete"; readonly path: string }
  | { readonly kind: "moveFolder"; readonly path: string; readonly files: readonly string[] }
  | { readonly kind: "deleteFolder"; readonly path: string; readonly files: readonly string[] };

export interface FileDialogProps {
  readonly state: FileDialogState | undefined;
  /** The ref as the page names it. */
  readonly refName: string;
  /** Checks a typed path: `undefined` when it may be created (or moved to). */
  readonly check: (path: string, from?: string) => PathProblem | undefined;
  /** Checks a typed folder path: `undefined` when the folder `from` may move there. */
  readonly checkFolder: (from: string, to: string) => FolderProblem | undefined;
  readonly onCreate: (path: string) => void;
  /**
   * Moves the file. `undefined`: done, or refused, at once. A promise while the texts of documents
   * load first: `false` when they could not be loaded and nothing moved.
   */
  readonly onMove: (from: string, to: string) => Promise<boolean> | undefined;
  readonly onDelete: (path: string) => void;
  readonly onMoveFolder: (from: string, to: string) => Promise<boolean> | undefined;
  readonly onDeleteFolder: (path: string) => void;
  readonly onClose: () => void;
  /** Where the focus goes when the element that opened the dialog is gone (a deleted row). */
  readonly onFocusLost: () => void;
}

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 font-mono text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-error-line";

/**
 * The editor's file dialogs (520px, the "ref moved" dialog's width): "Neue Datei" and
 * "Umbenennen oder verschieben" take a workspace path, checked as typed against the safe-path and
 * layout rules of the save (`checkPath`); "Datei löschen?" asks once. For a folder the same
 * two dialogs: the rename checks every file's new path (`checkFolderPath`), "Ordner löschen?" asks
 * once and lists the files it removes. Nothing is written until the save: the dialogs change the
 * working copy only.
 */
export function FileDialog(props: FileDialogProps) {
  const { state } = props;
  const opener = useRef<Element | null>(null);
  return (
    <Dialog open={state !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected === true) return;
          event.preventDefault();
          props.onFocusLost();
        }}
      >
        {state?.kind === "delete" ? (
          <DeleteBody {...props} path={state.path} />
        ) : state?.kind === "deleteFolder" ? (
          <DeleteFolderBody {...props} path={state.path} files={state.files} />
        ) : state !== undefined ? (
          // A new key per dialog, so the field starts from its initial path each time.
          <PathBody
            key={`${state.kind}:${state.kind === "new" ? state.initial : state.path}`}
            {...props}
            state={state}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Header(props: { readonly title: string; readonly description: ReactNode }) {
  return (
    <div className="border-border border-b px-[18px] py-3.5">
      <DialogTitle>{props.title}</DialogTitle>
      <DialogDescription className="mt-1">{props.description}</DialogDescription>
    </div>
  );
}

const PATH = { path: <span className="font-mono text-xs" /> };

function PathBody(
  props: FileDialogProps & {
    readonly state: Exclude<FileDialogState, { readonly kind: "delete" | "deleteFolder" }>;
  },
) {
  const { t } = useTranslation();
  const id = useId();
  const { state } = props;
  const from = state.kind === "new" ? undefined : state.path;
  const initial = state.kind === "new" ? state.initial : state.path;
  const [value, setValue] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  /** The texts a move waits for: loading, or they could not be loaded. */
  const [texts, setTexts] = useState<"loading" | "failed">();
  const path = value.trim();
  const problem: FolderProblem | undefined =
    state.kind === "moveFolder"
      ? props.checkFolder(state.path, path)
      : optional(props.check(path, from));
  // A problem shows once something was typed or a submit was tried, not on the untouched field.
  const shown = !submitted && value === initial ? undefined : problem;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (problem !== undefined || texts === "loading") return;
    if (from === undefined) {
      props.onCreate(path);
      return;
    }
    const move = state.kind === "moveFolder" ? props.onMoveFolder : props.onMove;
    const moving = move(from, path);
    if (moving === undefined) return;
    setTexts("loading");
    void moving.then((moved) => setTexts(moved ? undefined : "failed"));
  };

  return (
    <form onSubmit={submit} noValidate>
      <Header
        title={t(
          state.kind === "new" ? "editor.fileDialog.newTitle" : "editor.fileDialog.moveTitle",
        )}
        description={
          state.kind === "new" ? (
            t("editor.fileDialog.newDescription", { ref: props.refName })
          ) : state.kind === "moveFolder" ? (
            <Trans
              i18nKey="editor.fileDialog.moveFolderDescription"
              values={{ path: state.path }}
              count={state.files.length}
              components={PATH}
            />
          ) : (
            <Trans
              i18nKey="editor.fileDialog.moveDescription"
              values={{ path: state.path }}
              components={PATH}
            />
          )
        }
      />
      <div className="flex flex-col gap-1.5 px-[18px] py-4">
        <label htmlFor={`${id}-path`} className="font-medium text-[13px]">
          {t("editor.fileDialog.path")}
        </label>
        <input
          id={`${id}-path`}
          type="text"
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
          readOnly={texts === "loading"}
          aria-invalid={shown !== undefined}
          aria-describedby={`${id}-hint`}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className={INPUT}
        />
        <p
          id={`${id}-hint`}
          role={shown === undefined ? undefined : "alert"}
          className={cn("text-[13px]", shown === undefined ? "text-text-3" : "text-error-text")}
        >
          {shown === undefined
            ? t(
                state.kind === "moveFolder"
                  ? "editor.fileDialog.folderPathHint"
                  : "editor.fileDialog.pathHint",
              )
            : state.kind === "moveFolder"
              ? t(`editor.fileDialog.folderProblems.${shown.problem}`, { path: shown.path })
              : t(`editor.fileDialog.problems.${shown.problem}`)}
        </p>
        {texts === "loading" && (
          <p role="status" className="text-[13px] text-text-3">
            {t("editor.fileDialog.loading")}
          </p>
        )}
        {texts === "failed" && (
          <p role="alert" className="text-[13px] text-error-text">
            {t("editor.fileDialog.loadFailed")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("editor.fileDialog.cancel")}</Button>
        <Button type="submit" variant="primary" disabled={texts === "loading"}>
          {t(state.kind === "new" ? "editor.fileDialog.create" : "editor.fileDialog.move")}
        </Button>
      </div>
    </form>
  );
}

function DeleteBody(props: FileDialogProps & { readonly path: string }) {
  const { t } = useTranslation();
  return (
    <>
      <Header
        title={t("editor.fileDialog.deleteTitle")}
        description={
          <Trans
            i18nKey="editor.fileDialog.deleteDescription"
            values={{ path: props.path }}
            components={PATH}
          />
        }
      />
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("editor.fileDialog.cancel")}</Button>
        <Button variant="primary" onClick={() => props.onDelete(props.path)}>
          {t("editor.fileDialog.delete")}
        </Button>
      </div>
    </>
  );
}

function optional(problem: PathProblem | undefined): FolderProblem | undefined {
  return problem === undefined ? undefined : { problem };
}

function DeleteFolderBody(
  props: FileDialogProps & { readonly path: string; readonly files: readonly string[] },
) {
  const { t } = useTranslation();
  return (
    <>
      <Header
        title={t("editor.fileDialog.deleteFolderTitle")}
        description={
          <Trans
            i18nKey="editor.fileDialog.deleteFolderDescription"
            values={{ path: props.path }}
            count={props.files.length}
            components={PATH}
          />
        }
      />
      {/* The files it removes, once; a long list scrolls, so it takes the focus to scroll by key. */}
      <ul
        aria-label={t("editor.fileDialog.folderFiles")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling list must be reachable by keyboard
        tabIndex={0}
        className="mx-[18px] mb-4 max-h-48 overflow-y-auto rounded-lg border border-border bg-surface-subtle px-2.5 py-1.5 font-mono text-text-2 text-xs leading-5"
      >
        {props.files.map((path) => (
          <li key={path} className="break-all">
            {path}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("editor.fileDialog.cancel")}</Button>
        <Button variant="primary" onClick={() => props.onDeleteFolder(props.path)}>
          {t("editor.fileDialog.delete")}
        </Button>
      </div>
    </>
  );
}
