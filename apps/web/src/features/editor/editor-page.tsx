import type { Audience, ProposalSummary, WorkspaceResponse } from "@c4visual/api-contract";
import {
  type DeclarationTemplate,
  declarationPlaceAt,
  templateSnippet,
} from "@c4visual/dsl/templates";
import type { Diagnostic, ElementKey, RenamedKeys } from "@c4visual/model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  lazy,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  isPaletteShortcut,
  useCommandPalette,
  usePaletteOpenFile,
} from "../../components/shell/command-palette-context";
import { PageHeader } from "../../components/shell/page-header";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, useRefs, useSession } from "../../lib/api";
import { browserNavigation } from "../../lib/auth";
import type { StoredDraft } from "../../lib/drafts";
import { useDrafts } from "../../lib/drafts-context";
import { useLeaveGuard } from "../../lib/leave-guard";
import { DEFAULT_REF, refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { paletteElements } from "../element/palette-elements";
import { useRefName } from "../scenarios/archived-scenarios";
import { dslPath } from "../views/text";
import { PanelMessage } from "../views/ui/panel";
import { useWorkingCopy, type WorkingCopy } from "../working-copy/use-working-copy";
import { type EditorAccess, editorAccess, type ReadOnlyReason } from "./access";
import { type BlocksState, initialBlocksState, offsetAt, saveBlocksState } from "./blocks";
import { BlocksPanel, BlocksRail, type BlocksTab } from "./blocks-panel";
import { DiagnosticsPanel } from "./diagnostics-panel";
import { type DocumentTextState, useDocumentText, withDocumentTexts } from "./document-text";
import { DiscardDialog, LeaveDialog, ReplacedDraftNote, RestoredDraftNote } from "./draft-notes";
import { isEmptyChanges } from "./editor-drafts";
import { editorLanguageOf, isQuickOpenShortcut } from "./editor-files";
import {
  BLOCKS_OPEN_WIDE_FROM,
  type EditorLayoutClasses,
  editorLayoutClasses,
  isShown,
} from "./editor-layout";
import {
  type EditorSearch,
  fileToOpen,
  rangeSearch,
  revealState,
  useRevealFocus,
  useRevealRequest,
} from "./editor-search";
import { EditorTabHint } from "./editor-tab-hint";
import {
  closeTab,
  type EditorTabs,
  NO_TABS,
  openTab,
  renameTab,
  renameTabs,
  retainTabs,
} from "./editor-tabs";
import { FileDialog, type FileDialogState } from "./file-dialogs";
import { FileTabs, fileTabId } from "./file-tabs";
import { FileTree } from "./file-tree";
import { findingCounts, type SeverityCounts, totalCounts } from "./file-tree-model";
import { FullScreenButton, FullScreenHeader, useFullScreen } from "./full-screen";
import type { CursorDeclaration } from "./language-client/declaration-tracker";
import { LivePreview } from "./live-preview";
import type { FocusRequest, ProblemNavigation } from "./monaco/code-editor";
import type { CursorPosition } from "./monaco/editor-session";
import type { InsertRequest } from "./monaco/insert";
import { Note } from "./note";
import { ProblemStatus } from "./problem-status";
import { useBaseSide, workspaceQuery } from "./queries";
import { QuickOpen } from "./quick-open";
import { type Resolutions, rebaseStore } from "./rebase";
import { RebaseDialog } from "./rebase-dialog";
import { stashForReload, takeStash } from "./reload-stash";
import { answersStore, changedSince, committedStore, hasFileChanges, saveTarget } from "./save";
import { SaveDialog, type SavedCommit } from "./save-dialog";
import { OPEN_DIALOG, useSaveShortcut } from "./save-shortcut";
import { documentListOf, needsText } from "./store-documents";
import { type DraftMode, useDraftAutosave, useDraftMode } from "./use-editor-drafts";
import {
  baseHasFile,
  changedFiles,
  checkFolderPath,
  checkPath,
  createFile,
  createWorkingCopyStore,
  deleteFile,
  deleteFolder,
  discardChanges,
  editorTexts,
  filePaths,
  folderFiles,
  hasChanges,
  hasFile,
  keepingTexts,
  moveFile,
  moveFolder,
  pruneRenamedKeys,
  recordRenamedKeys,
  type StoreChanges,
  typedInto,
  unsavedPaths,
  unsentChange,
  type WorkingCopyStore,
  withChanges,
  withOrigins,
} from "./working-copy-store";

// Monaco and everything that imports it load when the editor first shows (bundle guard).
const CodeEditor = lazy(async () => ({
  default: (await import("./monaco/code-editor")).CodeEditor,
}));

/**
 * `/r/$ref/editor` (Editor designs, docs/design/README.md "Editor"): the files of a ref in Monaco,
 * with the file tree and the tabs of the open files. Every role may open it; experts and admins
 * edit `main`, scenarios and proposals, everyone else reads (`editorAccess`, a note says why).
 * Ctrl+K stays the app's palette, Ctrl+S is the editor's save (never the browser's), Ctrl+P opens a
 * file by path ("Datei öffnen", `quick-open.tsx`; also the palette's entry), F1 opens
 * Monaco's command list and Ctrl+M toggles whether Tab moves the focus. The working copy
 * (`working-copy-store.ts`) holds every unsaved change and feeds the working-copy worker, whose
 * findings mark the tree and are announced politely. The worker's language server feeds Monaco
 * (markers, hover, completion, definition and references across files, F2 rename, whose renamed
 * keys the working copy records). "Speichern" and Ctrl+S open the save dialog (`save-dialog.tsx`),
 * which commits the working copy as one commit (on a proposal ref: one commit of the proposal), or
 * saves it as a new proposal and opens its review page. Beside the editor the live preview shows
 * the view of the declaration at the cursor (`live-preview.tsx`), and below both the
 * diagnostics panel shows the working copy's findings against the loaded commit
 * (`diagnostics-panel.tsx`).
 * Unsaved work is kept as a draft in this browser (`use-editor-drafts.ts`): restored
 * with a note on the next visit, or, when the ref moved on meanwhile, on its own commit under the
 * "Stand geändert" dialog; leaving with unsaved work asks first, and so does
 * "Verwerfen" ("Änderungen verwerfen?"); another tab replacing
 * the draft of the ref gets a note. When the ref moves
 * under unsaved work (a new head, a save refused with `ref_changed`, or a draft on an older
 * commit), the "Stand geändert" dialog (`rebase-dialog.tsx`) carries the work over to
 * the new head; until then "Speichern" opens that dialog instead.
 * „Vollbild“ (`?full=1`, Umschalt+Alt+V, Esc leaves; `full-screen.tsx`) hides the
 * app shell: a slim header replaces the page header, and files, editor, a 640px preview and
 * „Diagnosen“ fill the window (`EDITOR_FULL_LAYOUT`). Only classes and the header change, so
 * Monaco never remounts.
 */
export function EditorPage(props: { readonly currentRef: string; readonly search: EditorSearch }) {
  const { t } = useTranslation();
  const { currentRef, search } = props;
  const full = search.full === 1;
  const layout = editorLayoutClasses(full);
  const fullScreen = useFullScreen(currentRef, full);
  const session = useSession();
  const user = session.data?.user.id;
  const access = editorAccess(session.data?.role, currentRef);
  const workspace = useQuery(workspaceQuery(currentRef));
  const drafts = useDrafts();
  const { mode, dropStale } = useDraftMode({
    drafts,
    user,
    ref: currentRef,
    head: workspace.data,
    enabled: access.writable,
  });
  const loaded = useLoadedWorkspace(mode, workspace);
  const [store, setStore, upstream, onRefChanged] = useWorkingCopyStore(
    currentRef,
    user,
    loaded.data,
    restoreOf(mode),
    workspace.data,
  );
  // A stale draft whose own commit cannot be loaded: "Verwerfen" removes it, and the ref's
  // commit opens (there is no working copy to discard). Its commit, for the panel's message.
  const unloadable =
    mode.kind === "stale" &&
    store === undefined &&
    loaded.error !== null &&
    loaded.error !== undefined &&
    workspace.data !== undefined
      ? (mode.found.draft.base ?? "")
      : undefined;
  const keepsDrafts =
    access.writable && mode.kind !== "pending" && (mode.kind !== "none" || mode.available);
  const autosave = useDraftAutosave({ drafts, user, store, enabled: keepsDrafts });
  const leave = useLeaveGuard(
    access.writable && store !== undefined && hasChanges(store),
    autosave.stop,
  );
  // The restored draft whose note was hidden ("Ausblenden"), or is done: once nothing of the
  // draft is unsaved (discarded, saved, typed back), later work is not the draft's, and the note
  // does not come back with it.
  const [hidden, setHidden] = useState<StoredDraft>();
  const restored = mode.kind === "restored" ? mode.found.draft : undefined;
  const clean = store !== undefined && !hasChanges(store);
  useEffect(() => {
    if (restored !== undefined && clean) setHidden(restored);
  }, [restored, clean]);
  const { audience } = useAudience();
  const workingCopy = useWorkingCopyFeed(store, audience);
  usePrunedRenamedKeys(store, setStore, workingCopy);
  const [openTabs, setTabs] = useState<EditorTabs>(NO_TABS);
  const show = useShowFile(currentRef);
  // Files shown beside the new head's version after an update ("Im Vergleich bearbeiten").
  const [comparing, setComparing] = useState<ReadonlySet<string>>(NO_PATHS);

  // Back to the loaded commit: a moved file's tab goes back to its loaded path, a new file's
  // tab closes.
  // A proposal created while the working copy changed after the submit: its note
  // shows until the next save answer or "Verwerfen".
  const [proposed, setProposed] = useState<{ readonly ref: string; readonly number: number }>();
  const discard = () => {
    if (store === undefined) return;
    setProposed(undefined);
    const back = Object.entries(store.moves).map(([from, to]) => [to, from] as const);
    const next = retainTabs(renameTabs(openTabs, back), {
      has: (path) => baseHasFile(store, path),
    });
    setTabs(next);
    setStore((current) => current && discardChanges(current));
    setComparing(NO_PATHS);
    if (next.active !== openTabs.active) show(next.active);
  };
  // "Verwerfen" asks first: one click beside "Speichern" does not drop the work of many
  // files, and the draft with it. `discarded` tells the closed dialog where the focus goes.
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const discarded = useRef(false);

  // The save: experts and admins on `main`, scenarios and open proposals (`saveTarget`); the
  // dialog gets the working copy as it is when it opens.
  const refs = useRefs();
  const target = access.writable
    ? saveTarget(session.data?.role, currentRef, refs.data?.refs)
    : undefined;
  const savable = target !== undefined;
  const [saving, setSaving] = useState<WorkingCopyStore>();
  const [status, setStatus] = useState<string>();
  const ready = savable && store !== undefined && hasFileChanges(store);
  // The page stays mounted across a ref switch: the save dialog with its working copy, the
  // comparisons and the last status belong to the ref left (a pending save's answer is matched
  // to its own ref, `answersStore`).
  const [shownRef, setShownRef] = useState(currentRef);
  if (shownRef !== currentRef) {
    setShownRef(currentRef);
    setSaving(undefined);
    setComparing(NO_PATHS);
    setStatus(undefined);
  }

  // The ref moved under unsaved work: the dialog opens once per new head; "Abbrechen" keeps
  // everything, and "Speichern" opens it again instead of the save dialog.
  const upstreamKey =
    upstream === undefined ? undefined : JSON.stringify([currentRef, upstream.commit]);
  const [dismissed, setDismissed] = useState<string>();
  const rebasing = upstreamKey !== undefined && dismissed !== upstreamKey;
  useEffect(() => {
    if (rebasing) setSaving(undefined);
  }, [rebasing]);
  const requestSave = useCallback(() => {
    if (!ready) return;
    if (upstreamKey !== undefined) setDismissed(undefined);
    else setSaving(store);
  }, [ready, store, upstreamKey]);
  useSaveShortcut(requestSave);
  const onRebase = (resolutions: Resolutions) => {
    if (store === undefined || upstream === undefined) return;
    const result = rebaseStore(store, upstream, resolutions);
    setStore(() => result.store);
    setComparing(new Set(result.compare));
    const first = result.compare[0];
    if (first !== undefined) {
      setTabs((current) => result.compare.reduce(openTab, current));
      show(first);
    }
    setStatus(t("editor.rebase.updated", { commit: shortCommit(upstream.commit ?? "") }));
  };
  // A save's answer may come after its dialog was closed: the callbacks below read the
  // working copy as it is then, and an answer for another ref or base commit changes nothing.
  const latestStore = useRef(store);
  latestStore.current = store;
  const onSaved = (result: SavedCommit, savedStore: WorkingCopyStore) => {
    if (!answersStore(latestStore.current, savedStore)) return;
    setStore((current) =>
      current && answersStore(current, savedStore)
        ? committedStore(current, savedStore, result.commit)
        : current,
    );
    setProposed(undefined);
    setSaving(undefined);
    setComparing(NO_PATHS);
    setStatus(
      t("editor.save.saved", {
        ref: refDisplayName(result.ref),
        commit: shortCommit(result.commit),
      }),
    );
  };
  // The work is in the proposal now: nothing stays unsaved here, and its review page opens. Its
  // draft goes (no pending write may bring it back), and the leave guard does not ask. When the
  // working copy changed after the submit (the dialog was closed meanwhile), it stays
  // with its draft, and a note links the new proposal instead.
  const navigate = useNavigate();
  const onProposed = (proposal: ProposalSummary, savedStore: WorkingCopyStore) => {
    const current = latestStore.current;
    if (!answersStore(current, savedStore)) return;
    if (changedSince(current, savedStore)) {
      setSaving((open) => (open === savedStore ? undefined : open));
      setProposed({ ref: savedStore.ref, number: proposal.number });
      setStatus(undefined);
      return;
    }
    setSaving(undefined);
    setStore((current) => current && discardChanges(current));
    autosave.stop();
    if (keepsDrafts && user !== undefined) void drafts.replace(user, currentRef, undefined);
    void navigate({
      to: "/r/$ref/review/proposals/$number",
      params: { ref: currentRef, number: String(proposal.number) },
      ignoreBlocker: true,
    });
  };

  // „Vollbild“ first, then the save actions (the design); in full screen the slim header's.
  const fullScreenButton = store !== undefined && (
    <FullScreenButton full={full} onToggle={fullScreen.toggle} takesFocus={fullScreen.takesFocus} />
  );
  const saveActions = access.writable && store !== undefined && (
    <>
      {savable && (
        <span aria-hidden="true" className="font-mono text-text-muted text-xs">
          {t("editor.save.shortcut")}
        </span>
      )}
      <Button disabled={!hasChanges(store)} onClick={() => setConfirmingDiscard(true)}>
        {t("editor.actions.discard")}
      </Button>
      {savable && (
        <Button
          variant="primary"
          disabled={!ready}
          aria-keyshortcuts="Control+S Meta+S"
          onClick={requestSave}
        >
          {t("editor.save.action")}
        </Button>
      )}
    </>
  );
  const compiled = workingCopy.compiled;
  const workingCopyCounts = useMemo(
    () => (compiled === undefined ? undefined : totalCounts(compiled.diagnostics)),
    [compiled],
  );

  return (
    <>
      {full ? (
        <FullScreenHeader
          currentRef={currentRef}
          path={store === undefined ? undefined : tabsOf(openTabs, store).active}
          unsaved={store === undefined ? 0 : changedFiles(store).length}
          counts={workingCopyCounts}
          actions={
            <>
              <FullScreenButton
                full={full}
                onToggle={fullScreen.toggle}
                takesFocus={fullScreen.takesFocus}
              />
              {unloadable !== undefined ? (
                <Button onClick={dropStale}>{t("editor.actions.discard")}</Button>
              ) : (
                saveActions
              )}
            </>
          }
        />
      ) : (
        <PageHeader
          eyebrow={t("editor.page.eyebrow")}
          title={t("editor.page.title")}
          subtitle={<Subtitle currentRef={currentRef} access={access} store={store} />}
          actions={
            unloadable !== undefined ? (
              <Button onClick={dropStale}>{t("editor.actions.discard")}</Button>
            ) : store !== undefined ? (
              <div className="flex flex-wrap items-center gap-2">
                {fullScreenButton}
                {saveActions}
              </div>
            ) : undefined
          }
        />
      )}
      {/* The notes: in the page's flow, or in full screen inset under the slim header. */}
      <div className={full ? "flex flex-col gap-3 px-3 pt-3 empty:hidden" : "contents"}>
        {!access.writable && <ReadOnlyNote reason={access.reason} currentRef={currentRef} />}
        {mode.kind === "restored" &&
          hidden !== mode.found.draft &&
          store !== undefined &&
          hasChanges(store) && (
            <RestoredDraftNote found={mode.found} onDismiss={() => setHidden(mode.found.draft)} />
          )}
        {autosave.replaced && store !== undefined && hasChanges(store) && (
          <ReplacedDraftNote currentRef={currentRef} onKeepHere={autosave.keepHere} />
        )}
        {proposed !== undefined && proposed.ref === currentRef && (
          <ProposedNote currentRef={currentRef} number={proposed.number} />
        )}
        {workspace.isRefetchError && (
          <RefetchNote currentRef={currentRef} onRetry={() => void workspace.refetch()} />
        )}
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
      <EditorWorkspace
        currentRef={currentRef}
        search={search}
        layout={layout}
        access={access}
        store={store}
        setStore={setStore}
        openTabs={openTabs}
        setTabs={setTabs}
        show={show}
        comparing={comparing}
        onCloseCompare={(path) =>
          setComparing((current) => new Set([...current].filter((each) => each !== path)))
        }
        workingCopy={workingCopy}
        loading={loaded.loading}
        error={loaded.error}
        unloadable={unloadable}
        allowUnload={leave.allowUnload}
      />
      {target !== undefined && (
        <SaveDialog
          store={saving}
          currentRef={currentRef}
          target={target}
          workingCopy={workingCopy}
          onClose={() => setSaving(undefined)}
          onSaved={onSaved}
          onProposed={onProposed}
          onRefChanged={onRefChanged}
        />
      )}
      <LeaveDialog
        request={leave.request}
        currentRef={currentRef}
        count={store === undefined ? 0 : changedFiles(store).length}
        kept={autosave.kept}
      />
      <DiscardDialog
        open={confirmingDiscard}
        count={store === undefined ? 0 : changedFiles(store).length}
        onDiscard={() => {
          discarded.current = true;
          setConfirmingDiscard(false);
          discard();
        }}
        onKeep={() => setConfirmingDiscard(false)}
        closeFocus={() => {
          // After "Weiter bearbeiten" the focus goes back to "Verwerfen"; after a discard that
          // button is off, so the file tree takes it.
          if (!discarded.current) return undefined;
          discarded.current = false;
          return () => {
            const item = document.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
            item?.focus();
            // Narrow with the list closed the row is hidden: the button takes the focus.
            if (item === null || document.activeElement !== item) {
              document
                .querySelector<HTMLElement>("[data-editor-workspace] button[aria-controls]")
                ?.focus();
            }
          };
        }}
      />
      {access.writable && (
        <RebaseDialog
          store={store}
          upstream={upstream}
          open={rebasing}
          currentRef={currentRef}
          onCancel={() => setDismissed(upstreamKey)}
          onUpdate={onRebase}
        />
      )}
    </>
  );
}

const NO_CHANGES: StoreChanges = { upsert: [], delete: [], moves: [], renamedKeys: [] };

/** The work a new working copy starts with: none, or the draft's; unknown while looking. */
function restoreOf(mode: DraftMode): StoreChanges | undefined {
  if (mode.kind === "pending") return undefined;
  return mode.kind === "none" ? NO_CHANGES : mode.found.changes;
}

const EMPTY_WORKSPACE: WorkspaceResponse = { commit: null, files: [], documents: [] };

/**
 * The files the working copy is made of: the ref's (`head`), or for a stale draft those of its
 * own base commit, so the draft applies to what it changed; the ref's head is then the upstream
 * of the "Stand geändert" dialog. Nothing while the drafts are looked up. Only a first load
 * fails: a refetch that fails keeps the files it had (TanStack keeps `data` beside the `error`),
 * and the editor with them (`RefetchNote`).
 */
function useLoadedWorkspace(
  mode: DraftMode,
  head: { readonly data?: WorkspaceResponse; readonly isPending: boolean; readonly error: unknown },
): { readonly data?: WorkspaceResponse; readonly loading: boolean; readonly error: unknown } {
  const base = mode.kind === "stale" ? mode.found.draft.base : null;
  const ofBase = useQuery({ ...workspaceQuery(base ?? ""), enabled: base !== null });
  const headError = firstLoadError(head);
  if (headError !== null) return { loading: false, error: headError };
  if (mode.kind === "pending") return { loading: true, error: null };
  if (mode.kind !== "stale") return { data: head.data, loading: head.isPending, error: null };
  if (base === null) return { data: EMPTY_WORKSPACE, loading: false, error: null };
  return { data: ofBase.data, loading: ofBase.isPending, error: firstLoadError(ofBase) };
}

/** A query's error while it has no data (its first load failed); `null` otherwise. */
function firstLoadError(query: { readonly data?: unknown; readonly error: unknown }): unknown {
  return query.data === undefined ? (query.error ?? null) : null;
}

const NO_PATHS: ReadonlySet<string> = new Set();

/** `typed`: the change is what somebody typed into the editor, which has it already (`withOrigins`). */
type SetStore = (
  update: (current: WorkingCopyStore | undefined) => WorkingCopyStore | undefined,
  typed?: "typed",
) => void;

/**
 * The working copy of `ref`: created from the loaded files (`data`) plus the work `user` stashed
 * before a language reload, else the draft's (`restore`, only when the working copy of the ref is
 * first made; `undefined` while the drafts are looked up), and following a newer commit of the ref
 * (`head`) only while nothing is unsaved. With unsaved work, a newer commit is `upstream`, for the
 * "Stand geändert" dialog. `data` is `head` except for a stale draft, whose working
 * copy starts on its own commit and has the head as upstream right away. A commit the
 * working copy moved away from (saved over, updated from) is neither followed nor upstream again,
 * so the answer still cached right after a save offers nothing. That holds only while the refetch
 * catches up: once the head was seen at the working copy's base, or the server refused a save
 * because the ref is at such a commit (`refChanged`), a head there is a real move (a proposal
 * set back by a force push, a restored backup) and is followed or offered like any other.
 */
function useWorkingCopyStore(
  ref: string,
  user: string | undefined,
  data: WorkspaceResponse | undefined,
  restore: StoreChanges | undefined,
  head: WorkspaceResponse | undefined,
): readonly [
  WorkingCopyStore | undefined,
  SetStore,
  WorkspaceResponse | undefined,
  (changed: string, actual: string | null) => void,
] {
  const [store, setStoreState] = useState<WorkingCopyStore>();
  // Taken once per ref and commit: StrictMode runs the effect twice, and the stash is read once.
  const stash = useRef<{ readonly key: string; readonly changes: StoreChanges } | null>(null);
  // The bases the working copy moved away from, per ref, until the ref's refetch caught up.
  const left = useRef(new Map<string, Set<string | null>>());
  // A commit forgotten on a refused save changes no state of its own: the page renders again.
  const [forgotten, forget] = useReducer((count: number) => count + 1, 0);
  const setStore = useCallback<SetStore>((update, typed) => {
    const origin = {};
    setStoreState((current) => {
      const changed = update(current);
      const next = typed === undefined ? withOrigins(current, changed, origin) : changed;
      if (current?.ref === next?.ref && current !== undefined && next?.base !== current.base) {
        const commits = left.current.get(current.ref) ?? new Set();
        left.current.set(current.ref, commits.add(current.base));
      }
      return next;
    });
  }, []);
  // Discarding the work under a newer head follows it.
  const clean = store !== undefined && !hasChanges(store);
  // The loaded files make the working copy; once it is there, it follows the head.
  const source = store?.ref === ref ? head : data;
  // The refetch caught up with the working copy's base: a head at a commit left before is a real
  // move from here on, not a late answer. (Asked on every move of either: a save's answer and
  // its refetch may arrive in one render.)
  const base = store?.ref === ref ? store.base : undefined;
  const headCommit = head?.commit;
  useEffect(() => {
    if (base !== undefined && base === headCommit) left.current.delete(ref);
  }, [ref, base, headCommit]);
  useEffect(() => {
    if (source === undefined || restore === undefined) return;
    if (left.current.get(ref)?.has(source.commit) === true) return;
    const key = JSON.stringify([ref, source.commit]);
    void clean;
    void forgotten;
    const taken =
      stash.current?.key === key
        ? stash.current
        : {
            key,
            changes: user === undefined ? NO_CHANGES : takeStash(ref, source.commit, user),
          };
    stash.current = taken;
    setStore((current) => {
      const first = current === undefined || current.ref !== ref;
      if (!first && (current.base === source.commit || hasChanges(current))) return current;
      const changes = isEmptyChanges(taken.changes)
        ? first
          ? restore
          : NO_CHANGES
        : taken.changes;
      return withChanges(keepingTexts(createWorkingCopyStore(ref, source), current), changes);
    });
  }, [ref, user, source, restore, clean, forgotten, setStore]);
  const current = store?.ref === ref ? store : undefined;
  const upstream =
    current !== undefined &&
    head !== undefined &&
    head.commit !== current.base &&
    left.current.get(ref)?.has(head.commit) !== true
      ? head
      : undefined;
  // The server read the head when it refused the save: the ref is at `actual`, also when the
  // working copy left that commit before. An answer that names no commit forgets nothing.
  const refChanged = useCallback((changed: string, actual: string | null) => {
    if (actual !== null && left.current.get(changed)?.delete(actual) === true) forget();
  }, []);
  return [current, setStore, upstream, refChanged];
}

/**
 * The live compile of the working copy: the worker loads the loaded commit's files, and every
 * change of the store reaches it as the difference to what the worker has (`unsentChange`), so a
 * reloaded worker (StrictMode, a crash) gets everything again.
 */
function useWorkingCopyFeed(store: WorkingCopyStore | undefined, audience: Audience): WorkingCopy {
  const baseFiles = store?.baseFiles;
  const workingCopy = useWorkingCopy({
    files: baseFiles,
    documents: documentListOf(store?.baseDocuments),
    audience,
  });
  const { update, files: workerFiles, documents: workerDocuments } = workingCopy;
  const files = store?.files;
  const documents = store?.documents;
  useEffect(() => {
    if (baseFiles === undefined || files === undefined) return;
    const change = unsentChange(
      { files: workerFiles, documents: workerDocuments },
      documents === undefined ? { files } : { files, documents },
    );
    if (change !== undefined) update(change);
  }, [baseFiles, files, documents, update, workerFiles, workerDocuments]);
  return workingCopy;
}

/**
 * Keeps only the renamed keys that still hold (`pruneRenamedKeys`): an F2 rename undone, typed
 * back or never applied leaves no renamed keys for the save. Only a compile of the store's
 * current files counts (the newest version sent, and the worker has the store's files), as in the
 * save dialog's gate.
 */
function usePrunedRenamedKeys(
  store: WorkingCopyStore | undefined,
  setStore: SetStore,
  workingCopy: WorkingCopy,
): void {
  const { compiled, version } = workingCopy;
  const files = store?.files;
  const renamedKeys = store?.renamedKeys;
  const current =
    store !== undefined &&
    compiled !== undefined &&
    compiled.version === version &&
    unsentChange(workingCopy, store) === undefined
      ? compiled.result
      : undefined;
  useEffect(() => {
    if (current === undefined || renamedKeys === undefined) return;
    if (Object.keys(renamedKeys).length === 0) return;
    setStore((now) =>
      now !== undefined && now.files === files ? pruneRenamedKeys(now, current) : now,
    );
  }, [current, files, renamedKeys, setStore]);
}

/**
 * Shows a file of the ref: `?file=<path>` (the default file without one), with `line` and
 * `column` to reveal and `endLine` and `endColumn` to select up to, replacing the URL. A place to
 * reveal comes with a new `revealState`: the editor reveals it again also when the URL stays the
 * same (a second click on the same finding after the cursor moved).
 */
function useShowFile(
  ref: string,
): (path: string | undefined, at?: CursorPosition, end?: CursorPosition) => void {
  const navigate = useNavigate();
  return useCallback(
    (path: string | undefined, at?: CursorPosition, end?: CursorPosition) =>
      void navigate({
        to: "/r/$ref/editor",
        params: { ref },
        // Full screen stays (`?full=1`).
        search: (previous) => ({
          ...(previous.full === 1 ? { full: 1 as const } : {}),
          ...(path === undefined
            ? {}
            : at === undefined
              ? { file: path }
              : { file: path, ...rangeSearch(end === undefined ? { at } : { at, end }) }),
        }),
        ...(at === undefined ? {} : { state: revealState }),
        replace: true,
      }),
    [navigate, ref],
  );
}

/**
 * Ctrl+P anywhere on the page opens "Datei öffnen" (in Monaco too: the capture phase comes first),
 * never the browser's print; not while another dialog (save, rebase, palette, …) is open.
 */
function useQuickOpenShortcut(enabled: boolean, open: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isQuickOpenShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (enabled && document.querySelector(OPEN_DIALOG) === null) open();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [enabled, open]);
}

function Subtitle(props: {
  readonly currentRef: string;
  readonly access: EditorAccess;
  readonly store: WorkingCopyStore | undefined;
}) {
  const { t } = useTranslation();
  const { store } = props;
  // An opened archive head by its scenario and generation, not its commit twice.
  const ref = useRefName(props.currentRef);
  if (store === undefined) return null;
  const count = changedFiles(store).length;
  const unsaved = count > 0 && ` · ${t("editor.page.unsaved", { count })}`;
  if (store.base === null) {
    return (
      <>
        {t("editor.page.emptyRef", { ref })}
        {unsaved}
      </>
    );
  }
  const components = { commit: <span className="font-mono text-xs" /> };
  if (!props.access.writable) {
    return (
      <Trans
        i18nKey="editor.page.readOnly"
        values={{ ref, commit: shortCommit(store.base) }}
        components={components}
      />
    );
  }
  return (
    <>
      <Trans
        i18nKey="editor.page.workingCopy"
        values={{ ref, commit: shortCommit(store.base) }}
        components={components}
      />
      {unsaved}
    </>
  );
}

/**
 * Why the editor is read-only, with the one action that helps: a keyuser goes to Mein Bereich, a
 * snapshot or commit id to `main`; viewers get no action. A commit id is a fixed commit, not a
 * snapshot (ADR-0004: tags are snapshots).
 */
/**
 * "Vorschlag #13 angelegt.": "Als Vorschlag speichern" was answered after its dialog was closed
 * and the working copy changed meanwhile. The work stays here unsaved, and the note's
 * one action opens the proposal's review page. The read-only note's look (Editor designs).
 */
function ProposedNote(props: { readonly currentRef: string; readonly number: number }) {
  const { t } = useTranslation();
  return (
    <Note
      action={
        <Button asChild>
          <Link
            to="/r/$ref/review/proposals/$number"
            params={{ ref: props.currentRef, number: String(props.number) }}
          >
            {t("editor.save.proposedKept.open")}
          </Link>
        </Button>
      }
    >
      <b className="text-text">{t("editor.save.proposedKept.label", { number: props.number })}</b>{" "}
      {t("editor.save.proposedKept.text")}
    </Note>
  );
}

/**
 * A refetch of the ref's files failed (offline, a server restart): the editor stays on the files it
 * loaded, with its models and undo, and the note offers to fetch them again. A first load that
 * fails is the panel's message instead (`useLoadedWorkspace`).
 */
function RefetchNote(props: { readonly currentRef: string; readonly onRetry: () => void }) {
  const { t } = useTranslation();
  const ref = useRefName(props.currentRef);
  return (
    <Note action={<Button onClick={props.onRetry}>{t("editor.state.retry")}</Button>}>
      {t("editor.state.refetchFailed", { ref })}
    </Note>
  );
}

function ReadOnlyNote(props: { readonly reason: ReadOnlyReason; readonly currentRef: string }) {
  const { t } = useTranslation();
  const switchRef = useRefNavigation();
  const refName = useRefName(props.currentRef);
  const lead = <b className="text-text">{t("editor.readOnly.label")}</b>;
  if (props.reason === "viewer" || props.reason === "keyuser") {
    return (
      <Note
        action={
          props.reason === "keyuser" ? (
            <Button asChild>
              <Link to="/r/$ref/my-area" params={{ ref: props.currentRef }}>
                {t("editor.readOnly.toMyArea")}
              </Link>
            </Button>
          ) : undefined
        }
      >
        {lead} {t(`editor.readOnly.${props.reason}`)}
      </Note>
    );
  }
  return (
    <Note
      action={<Button onClick={() => switchRef(DEFAULT_REF)}>{t("editor.readOnly.toMain")}</Button>}
    >
      {lead}{" "}
      <Trans
        i18nKey={
          props.reason === "commit"
            ? "editor.readOnly.commit"
            : props.reason === "demo"
              ? "editor.readOnly.demo"
              : "editor.readOnly.snapshot"
        }
        values={{ ref: refName }}
        components={{ ref: <span className="font-mono text-xs" /> }}
      />
    </Note>
  );
}

/**
 * Monaco takes its own texts from the UI language of its first load. After a language switch the
 * page offers a reload that keeps the unsaved work (`reload-stash.ts`).
 */
function LanguageNote(props: {
  readonly store: WorkingCopyStore | undefined;
  readonly allowUnload: () => void;
}) {
  const { t } = useTranslation();
  const reload = useReloadKeepingWork(props.store, props.allowUnload);
  return (
    <Note action={<Button onClick={reload}>{t("editor.language.reload")}</Button>}>
      {t("editor.language.notice")}
    </Note>
  );
}

/**
 * Reloads the page and keeps the unsaved work (`stashForReload`, for the signed-in user); does
 * nothing when the browser refuses to stash it.
 */
function useReloadKeepingWork(
  store: WorkingCopyStore | undefined,
  allowUnload: () => void,
): () => void {
  const user = useSession().data?.user.id;
  return () => {
    if (
      store !== undefined &&
      hasChanges(store) &&
      (user === undefined || !stashForReload(store, user))
    ) {
      return;
    }
    // The work is stashed: the browser does not ask "leave the page?" for this reload.
    allowUnload();
    browserNavigation.reload();
  };
}

/** Severities in the order the tree's chips and the announcement name them. */
const SEVERITIES = ["error", "warning", "info"] as const;

/**
 * The working copy's findings for screen readers: a polite live region (not shown) that says the
 * counts after a compile changed them, as the tree's chips show them per file.
 */
function FindingsStatus(props: { readonly diagnostics: readonly Diagnostic[] }) {
  const { t } = useTranslation();
  const total = totalCounts(props.diagnostics);
  const parts = SEVERITIES.filter((severity) => total[severity] > 0).map((severity) =>
    t(`editor.files.count.${severity}`, { count: total[severity] }),
  );
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {parts.length === 0
        ? t("editor.findings.none")
        : t("editor.findings.summary", { counts: parts.join(", ") })}
    </p>
  );
}

/** Only the tabs of files the working copy has. */
function tabsOf(tabs: EditorTabs, store: WorkingCopyStore): EditorTabs {
  return retainTabs(tabs, { has: (path) => hasFile(store, path) });
}

/** The path "Neue Datei" suggests: `c4visual.json` while it is missing, else the folder's. */
export function suggestedPath(files: ReadonlyMap<string, string>, folder?: string): string {
  if (!files.has("c4visual.json")) return "c4visual.json";
  return `${folder ?? "catalog"}/`;
}

/**
 * The file tree, the tabs and the editor panel with the preview and the diagnostics, in the
 * layout the content's width allows (`editor-layout.ts`).
 */
function EditorWorkspace(props: {
  readonly currentRef: string;
  readonly search: EditorSearch;
  /** The classes of the page as usual or in full screen (`editorLayoutClasses`). */
  readonly layout: EditorLayoutClasses;
  readonly access: EditorAccess;
  readonly store: WorkingCopyStore | undefined;
  readonly setStore: SetStore;
  readonly openTabs: EditorTabs;
  readonly setTabs: (tabs: EditorTabs | ((current: EditorTabs) => EditorTabs)) => void;
  readonly show: (path: string | undefined, at?: CursorPosition, end?: CursorPosition) => void;
  readonly comparing: ReadonlySet<string>;
  readonly onCloseCompare: (path: string) => void;
  readonly workingCopy: WorkingCopy;
  readonly loading: boolean;
  readonly error: unknown;
  /** The commit of a stale draft that cannot be loaded (`""` for an empty `main`); else none. */
  readonly unloadable: string | undefined;
  readonly allowUnload: () => void;
}) {
  const { store, search, setStore, openTabs, setTabs, show } = props;
  const ref = refDisplayName(props.currentRef);
  const files = store?.files;
  const documents = store?.documents;
  const paths = useMemo(
    () =>
      files === undefined
        ? []
        : filePaths(documents === undefined ? { files } : { files, documents }),
    [files, documents],
  );
  const target = store === undefined ? undefined : fileToOpen(search, paths);
  const tabs = store === undefined ? NO_TABS : tabsOf(openTabs, store);
  const documentText = useDocumentText(store, setStore, tabs.active);
  const [dialog, setDialog] = useState<FileDialogState>();
  const container = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  // The „Bausteine | Elemente“ panel: only where a file can be edited, never in full
  // screen; open or a rail as the user left it, else open where the wide layout fits.
  const blocksShown = props.access.writable && search.full !== 1 && store !== undefined;
  const [blocks, setBlocks] = useState<BlocksState>();
  useLayoutEffect(() => {
    if (!blocksShown || blocks !== undefined) return;
    setBlocks(initialBlocksState(container.current?.clientWidth ?? 0, BLOCKS_OPEN_WIDE_FROM));
  }, [blocksShown, blocks]);
  const layout = blocksShown ? editorLayoutClasses(false, blocks ?? "closed") : props.layout;
  const [blocksTab, setBlocksTab] = useState<BlocksTab>("blocks");
  // A rail button's request that the panel's input take the focus; it ends once taken, so a
  // remount (full screen left, a ref switch) never takes the focus again.
  const [blocksFocus, setBlocksFocus] = useState(false);
  const onBlocksFocusTaken = useCallback(() => setBlocksFocus(false), []);
  const [position, setPosition] = useState<CursorPosition>({ line: 1, column: 1 });
  const [insertRequest, setInsertRequest] = useState<InsertRequest>();
  // „Elemente“ lists the working copy's elements, every kind as in Expert mode; built only while
  // the tab shows.
  const model = props.workingCopy.compiled?.result.model;
  const { locale } = useLocale();
  const elementsShown = blocksShown && blocks === "open" && blocksTab === "elements";
  const elements = useMemo(
    () => (model === undefined || !elementsShown ? [] : paletteElements(model, locale, "expert")),
    [model, locale, elementsShown],
  );
  const filesId = useId();
  const filesButton = useRef<HTMLButtonElement>(null);
  // The file list behind the narrow layout's "Dateien" button; wider, it always shows.
  const [filesOpen, setFilesOpen] = useState(false);
  // The declaration at the cursor; the preview follows the last one the cursor was in, or the
  // pinned one. Both follow a rename (F2) to the new key.
  const [cursor, setCursor] = useState<CursorDeclaration>();
  const [followed, setFollowed] = useState<ElementKey>();
  const [pinned, setPinned] = useState<ElementKey>();
  const onDeclaration = useCallback((found: CursorDeclaration) => {
    setCursor(found);
    if (found.declaration !== null) setFollowed(found.declaration.key);
  }, []);
  const base = useBaseSide(store?.base ?? null);
  const [quickOpen, setQuickOpen] = useState(false);
  // The file picked in the file search: its editor takes the focus once it shows it.
  const [focusRequest, setFocusRequest] = useState<FocusRequest>();
  const onFocusTaken = useCallback(() => setFocusRequest(undefined), []);
  const showQuickOpen = useCallback(() => setQuickOpen(true), []);
  useQuickOpenShortcut(store !== undefined, showQuickOpen);
  // The palette's "Datei öffnen" opens the same file search.
  usePaletteOpenFile(store === undefined ? undefined : showQuickOpen);

  // The file of the URL opens in a tab (a link, the tree, a tab).
  const targetPath = target?.exists === true ? target.path : undefined;
  useEffect(() => {
    if (targetPath !== undefined) setTabs((current) => openTab(current, targetPath));
  }, [targetPath, setTabs]);

  const open = (path: string, at?: CursorPosition, end?: CursorPosition) => {
    setTabs((current) => openTab(current, path));
    show(path, at, end);
  };

  const activePath = tabs.active;
  // A document is no C4V file, whatever its text is and whether that is there yet.
  const activeText =
    activePath === undefined ? undefined : documents?.has(activePath) ? "" : files?.get(activePath);
  const place = useMemo(
    () =>
      activePath === undefined || activeText === undefined
        ? undefined
        : declarationPlaceAt(
            activePath,
            activeText,
            offsetAt(activeText, position.line, position.column),
          ),
    [activePath, activeText, position],
  );
  const canInsert = activePath !== undefined && place !== undefined && place.file !== "none";
  const reference =
    cursor !== undefined && cursor.path === activePath
      ? (cursor.declaration?.reference ?? undefined)
      : undefined;
  const changeBlocks = (next: BlocksState, tab?: BlocksTab) => {
    setBlocks(next);
    saveBlocksState(next);
    if (tab !== undefined) {
      setBlocksTab(tab);
      setBlocksFocus(true);
    }
  };
  const insertTemplate = (template: DeclarationTemplate) => {
    if (activePath === undefined || place === undefined) return;
    const snippet = templateSnippet(template, (key) => t(`editor.blocks.placeholders.${key}`));
    setInsertRequest((current) => ({
      id: (current?.id ?? 0) + 1,
      path: activePath,
      snippet,
      depth: place.depth,
    }));
  };
  const insertElement = (element: { readonly path: string }) => {
    if (activePath === undefined) return;
    setInsertRequest((current) => ({
      id: (current?.id ?? 0) + 1,
      path: activePath,
      text: element.path,
      depth: place?.depth ?? 0,
    }));
  };

  const diagnostics = props.workingCopy.compiled?.diagnostics;
  const counts = useMemo(() => findingCounts(diagnostics ?? []), [diagnostics]);
  const unsaved = useMemo(() => (store === undefined ? [] : unsavedPaths(store)), [store]);

  const check = (path: string, from?: string) =>
    store === undefined ? "empty" : checkPath(store, path, from);

  const onCreate = (path: string) => {
    if (store === undefined) return;
    const edit = createFile(store, path);
    if (!edit.ok) return;
    setStore(() => edit.store);
    setDialog(undefined);
    open(path);
  };
  // A document moves with its text, which may have to load first: the dialog waits, and closing it
  // or another working copy meanwhile moves nothing.
  const queryClient = useQueryClient();
  const latest = useRef(store);
  latest.current = store;
  const waiting = useRef(0);
  const closeDialog = () => {
    waiting.current += 1;
    setDialog(undefined);
  };
  const withTexts = (moving: readonly string[], move: (loaded: WorkingCopyStore) => void) => {
    if (store === undefined) return undefined;
    if (!moving.some((path) => needsText(store.documents?.get(path)))) {
      move(store);
      return undefined;
    }
    waiting.current += 1;
    const turn = waiting.current;
    return withDocumentTexts(store, moving, queryClient).then(
      (loaded) => {
        if (waiting.current !== turn) return true;
        const now = latest.current;
        if (now === undefined || now.ref !== store.ref || now.base !== store.base) return false;
        move(keepingTexts(now, loaded));
        return true;
      },
      () => false,
    );
  };
  const onMove = (from: string, to: string) =>
    withTexts([from], (loaded) => {
      const edit = moveFile(loaded, from, to);
      if (!edit.ok) return;
      setStore(() => edit.store);
      closeDialog();
      setTabs(renameTab(tabs, from, to));
      if (tabs.active === from) show(to);
    });
  const onDelete = (path: string) => {
    setStore((current) => current && deleteFile(current, path));
    setDialog(undefined);
    const next = closeTab(tabs, path);
    setTabs(next);
    if (tabs.active === path) show(next.active);
  };
  // A refactoring's delete (a deleted process's diagram): no dialog, a missing file is no change.
  const onDeleteQuietly = (path: string) => {
    if (store === undefined || !hasFile(store, path)) return;
    setStore((current) => current && deleteFile(current, path));
    const next = closeTab(tabs, path);
    setTabs(next);
    if (tabs.active === path) show(next.active);
  };
  const checkFolder = (from: string, to: string) =>
    store === undefined ? { problem: "empty" as const } : checkFolderPath(store, from, to);
  // A folder: every file below it moves, or goes, as one file would; their tabs follow.
  const onMoveFolder = (from: string, to: string) =>
    withTexts(store === undefined ? [] : folderFiles(store, from), (loaded) => {
      const edit = moveFolder(loaded, from, to);
      if (!edit.ok) return;
      setStore(() => edit.store);
      closeDialog();
      const next = renameTabs(tabs, edit.moved);
      setTabs(next);
      if (next.active !== tabs.active) show(next.active);
    });
  const onDeleteFolder = (folder: string) => {
    if (store === undefined) return;
    const gone = folderFiles(store, folder);
    setStore((current) => current && deleteFolder(current, folder));
    setDialog(undefined);
    const next = gone.reduce(closeTab, tabs);
    setTabs(next);
    if (next.active !== tabs.active) show(next.active);
  };
  const onClose = (path: string) => {
    const next = closeTab(tabs, path);
    setTabs(next);
    if (next.active !== undefined && next.active !== tabs.active) show(next.active);
  };
  // The focus left with what had it (a closed dialog's file, the last tab): the file list's row
  // takes it.
  const focusFiles = () => {
    const item = container.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]');
    item?.focus();
    // In the narrow layout the closed list cannot take the focus: its button does.
    if (document.activeElement !== item) filesButton.current?.focus();
  };

  // A file picked in the list the narrow layout's "Dateien" button opened closes the list and
  // puts the focus in the editor, as the file search does. Elsewhere the list stays.
  const openFromTree = (path: string) => {
    open(path);
    if (filesOpen && isShown(filesButton.current)) {
      setFilesOpen(false);
      setFocusRequest({ path });
    }
  };

  return (
    <div ref={container} data-editor-workspace className={cn("@container", layout.room)}>
      {diagnostics !== undefined && <FindingsStatus diagnostics={diagnostics} />}
      <div className={layout.workspace}>
        <div className={layout.filesArea}>
          {store !== undefined && (
            <Button
              ref={filesButton}
              aria-expanded={filesOpen}
              aria-controls={filesId}
              onClick={() => setFilesOpen((current) => !current)}
              className={layout.filesButton}
            >
              {t("editor.files.label")}
            </Button>
          )}
          {store !== undefined && (
            <div id={filesId} className={cn(layout.files, !filesOpen && "hidden")}>
              <FileTree
                className={layout.filesPanel}
                refName={ref}
                paths={paths}
                active={tabs.active}
                unsaved={unsaved}
                counts={counts}
                writable={props.access.writable}
                onOpen={openFromTree}
                onNew={(folder) =>
                  setDialog({ kind: "new", initial: suggestedPath(store.files, folder) })
                }
                onMove={(path) => setDialog({ kind: "move", path })}
                onDelete={(path) => setDialog({ kind: "delete", path })}
                onMoveFolder={(path) =>
                  setDialog({ kind: "moveFolder", path, files: folderFiles(store, path) })
                }
                onDeleteFolder={(path) =>
                  setDialog({ kind: "deleteFolder", path, files: folderFiles(store, path) })
                }
              />
            </div>
          )}
        </div>
        {blocksShown &&
          blocks !== undefined &&
          (blocks === "open" ? (
            <BlocksPanel
              className={layout.blocks}
              tab={blocksTab}
              onTab={setBlocksTab}
              onCollapse={() => changeBlocks("closed")}
              place={place}
              reference={reference}
              elements={elements}
              canInsert={canInsert}
              onInsertTemplate={insertTemplate}
              onInsertElement={insertElement}
              focusRequest={blocksFocus}
              onFocusTaken={onBlocksFocusTaken}
            />
          ) : (
            <BlocksRail className={layout.blocks} onOpen={(tab) => changeBlocks("open", tab)} />
          ))}
        <EditorPanel
          currentRef={props.currentRef}
          search={search}
          layout={layout}
          access={props.access}
          store={store}
          documentText={documentText}
          target={target}
          tabs={tabs}
          unsaved={unsaved}
          comparing={props.comparing}
          onCloseCompare={props.onCloseCompare}
          loading={props.loading}
          error={props.error}
          unloadable={props.unloadable}
          onSelect={open}
          onClose={onClose}
          onTabsFocusLost={focusFiles}
          onEdit={(path, text, origin) =>
            setStore((current) => current && typedInto(current, path, text, origin), "typed")
          }
          languageServer={props.workingCopy.languageServer}
          onOpenFile={open}
          onRenamed={(renamedKeys) => {
            setStore((current) => current && recordRenamedKeys(current, renamedKeys));
            const renamed = (key: ElementKey | undefined) =>
              key === undefined ? undefined : (renamedKeys[key] ?? key);
            setFollowed(renamed);
            setPinned(renamed);
          }}
          onCreateFile={(path, text) =>
            setStore((current) => {
              if (current === undefined) return current;
              const edit = createFile(current, path, text);
              return edit.ok ? edit.store : current;
            })
          }
          onDeleteFile={onDeleteQuietly}
          allowUnload={props.allowUnload}
          focusRequest={focusRequest}
          onFocusTaken={onFocusTaken}
          cursor={cursor}
          onDeclaration={onDeclaration}
          counts={diagnostics === undefined ? undefined : counts}
          onCursor={setPosition}
          insertRequest={insertRequest}
          preview={
            store !== undefined && (
              <LivePreview
                compiled={props.workingCopy.compiled}
                followed={followed}
                pinned={pinned}
                onPin={setPinned}
                cursorPath={tabs.active}
                currentRef={props.currentRef}
                layout={layout}
              />
            )
          }
          diagnostics={
            store !== undefined && (
              <DiagnosticsPanel
                store={store}
                base={base}
                compiled={props.workingCopy.compiled}
                currentRef={props.currentRef}
                onOpen={open}
                className={layout.diagnostics}
              />
            )
          }
        />
      </div>
      <QuickOpen
        open={quickOpen}
        onOpenChange={setQuickOpen}
        paths={paths}
        active={tabs.active}
        onOpen={(path) => open(path)}
        onFocusFile={(path) => setFocusRequest({ path })}
      />
      <FileDialog
        state={dialog}
        refName={ref}
        check={check}
        checkFolder={checkFolder}
        onCreate={onCreate}
        onMove={onMove}
        onDelete={onDelete}
        onMoveFolder={onMoveFolder}
        onDeleteFolder={onDeleteFolder}
        onClose={closeDialog}
        onFocusLost={focusFiles}
      />
    </div>
  );
}

/** Why the open document shows no text (yet). */
function DocumentTextNote(props: {
  readonly state: Exclude<DocumentTextState, { readonly kind: "ready" }>;
}) {
  const { t } = useTranslation();
  const { state } = props;
  if (state.kind === "loading") {
    return (
      <PanelMessage>
        <span role="status">{t("editor.state.documentLoading")}</span>
      </PanelMessage>
    );
  }
  if (state.kind === "failed") {
    return (
      <PanelMessage action={<Button onClick={state.retry}>{t("editor.state.retry")}</Button>}>
        <span role="alert">{t("editor.state.documentFailed")}</span>
      </PanelMessage>
    );
  }
  return (
    <PanelMessage>
      {t(
        state.reason === "encoding" ? "editor.state.documentEncoding" : "editor.state.documentSize",
      )}
    </PanelMessage>
  );
}

function EditorPanel(props: {
  readonly currentRef: string;
  readonly search: EditorSearch;
  readonly layout: EditorLayoutClasses;
  readonly access: EditorAccess;
  readonly store: WorkingCopyStore | undefined;
  /** Whether the text of the open file is there: a document's loads when it opens. */
  readonly documentText: DocumentTextState;
  readonly target: ReturnType<typeof fileToOpen>;
  readonly tabs: EditorTabs;
  readonly unsaved: readonly string[];
  readonly comparing: ReadonlySet<string>;
  readonly onCloseCompare: (path: string) => void;
  readonly loading: boolean;
  readonly error: unknown;
  /** The commit of a stale draft that cannot be loaded: the panel says so, not "not found". */
  readonly unloadable: string | undefined;
  readonly onSelect: (path: string) => void;
  readonly onClose: (path: string) => void;
  /** Delete closed the last tab: the file list takes the focus. */
  readonly onTabsFocusLost: () => void;
  readonly onEdit: (path: string, text: string, origin?: object) => void;
  readonly languageServer: WorkingCopy["languageServer"];
  readonly onOpenFile: (path: string, at: CursorPosition) => void;
  readonly onRenamed: (renamedKeys: RenamedKeys) => void;
  /** A quick fix creates a file with its text (a promote into a new catalog file). */
  readonly onCreateFile: (path: string, text: string) => void;
  /** A refactoring deletes a file if it is there (a deleted process's diagram). */
  readonly onDeleteFile: (path: string) => void;
  readonly allowUnload: () => void;
  /** The file picked in the file search, for the editor to focus (`CodeEditorProps`). */
  readonly focusRequest: FocusRequest | undefined;
  readonly onFocusTaken: () => void;
  /** The declaration at the cursor, for the breadcrumb under the tabs. */
  readonly cursor: CursorDeclaration | undefined;
  readonly onDeclaration: (found: CursorDeclaration) => void;
  /**
   * The working copy's finding counts per file (`findingCounts`), for the status line's counts of
   * the open file; `undefined` until it has compiled.
   */
  readonly counts: ReadonlyMap<string, SeverityCounts> | undefined;
  /** The cursor moved in the shown file (1-based), for the „Bausteine“ panel's place. */
  readonly onCursor: (position: CursorPosition) => void;
  /** What the „Bausteine | Elemente“ panel inserts at the cursor. */
  readonly insertRequest: InsertRequest | undefined;
  /** The live preview beside or below the editor, and the diagnostics panel below both. */
  readonly preview: ReactNode;
  readonly diagnostics: ReactNode;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { setOpen } = useCommandPalette();
  const [cursor, setCursor] = useState<CursorPosition>({ line: 1, column: 1 });
  const [monacoLocale, setMonacoLocale] = useState<string>();
  // Monaco could not be loaded: the panel says so and offers a reload that keeps the work.
  const [monacoFailed, setMonacoFailed] = useState(false);
  const reloadEditor = useReloadKeepingWork(props.store, props.allowUnload);
  const id = useId();
  const { store, search, target, tabs, layout, documentText } = props;
  const files = store?.files;
  const documents = store?.documents;
  const texts = useMemo(
    () =>
      files === undefined || documents === undefined ? files : editorTexts({ files, documents }),
    [files, documents],
  );
  const reveal = useRevealRequest();
  const revealFocus = useRevealFocus();
  const ref = refDisplayName(props.currentRef);
  const unsaved = useMemo(() => new Set(props.unsaved), [props.unsaved]);
  const tabId = (path: string) => fileTabId(id, path);
  const panelId = `${id}-panel`;
  // Monaco's marker navigation once the surface is shown: the status line's ↑ and ↓.
  const problems = useRef<ProblemNavigation>(undefined);
  const onProblemNavigation = useCallback((navigate: ProblemNavigation | undefined) => {
    problems.current = navigate;
  }, []);

  // Ctrl+K is the app's palette, also in Monaco: stopped in the capture phase, before Monaco's own
  // key handling sees it. Monaco's Ctrl+K chords are removed (monaco/keybindings.ts).
  const onKeyDownCapture = (event: ReactKeyboardEvent) => {
    if (!isPaletteShortcut(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(true);
  };

  let body: ReactNode;
  if (props.unloadable !== undefined) {
    body = (
      <PanelMessage>
        <b className="text-text">{t("editor.drafts.unloadable.label")}</b>{" "}
        <Trans
          i18nKey="editor.drafts.unloadable.text"
          values={{ ref, commit: shortCommit(props.unloadable) }}
          components={{ commit: <span className="font-mono text-xs" /> }}
        />
      </PanelMessage>
    );
  } else if (props.error !== null && props.error !== undefined) {
    body = (
      <PanelMessage>
        {props.error instanceof ApiRequestError && props.error.code === "ref_not_found"
          ? t("editor.state.notFound", { ref })
          : t("editor.state.failed")}
      </PanelMessage>
    );
  } else if (props.loading || store === undefined || texts === undefined) {
    body = (
      <PanelMessage>
        <span role="status">{t("editor.state.loading")}</span>
      </PanelMessage>
    );
  } else if (target === undefined) {
    body = <PanelMessage>{t("editor.state.empty", { ref })}</PanelMessage>;
  } else if (!target.exists) {
    body = (
      <PanelMessage>
        <Trans
          i18nKey="editor.state.fileMissing"
          values={{ path: target.path, ref }}
          components={{ path: <span className="font-mono text-xs" /> }}
        />
      </PanelMessage>
    );
  } else if (tabs.active === undefined) {
    body = <PanelMessage>{t("editor.tabs.none")}</PanelMessage>;
  } else {
    const path = tabs.active;
    const language = editorLanguageOf(path);
    // After an update: this file beside the new head's version (the loaded one now).
    const original = props.comparing.has(path) ? store.baseFiles.get(path) : undefined;
    const declaration = props.cursor?.path === path ? props.cursor.declaration : null;
    body = (
      <>
        <FileTabs
          paths={tabs.paths}
          active={path}
          unsaved={unsaved}
          panelId={panelId}
          tabId={tabId}
          onSelect={props.onSelect}
          onClose={props.onClose}
          onFocusLost={props.onTabsFocusLost}
        />
        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={tabId(path)}
          className={cn("flex min-h-0 flex-col", layout.tabPanel)}
        >
          {original === undefined ? (
            <div className="flex flex-wrap gap-2 border-border border-b px-4 py-1.5 font-mono text-text-muted text-xs leading-[18px]">
              <span>{path}</span>
              {declaration !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {declaration.kind} {dslPath(declaration.key)}
                  </span>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-border border-b px-4 py-1 text-text-muted text-xs leading-[18px]">
              <span className="font-mono">{path}</span>
              <span aria-hidden="true">·</span>
              <span className="flex-1">
                <Trans
                  i18nKey="editor.compare.label"
                  values={{ ref, commit: shortCommit(store.base ?? "") }}
                  components={{ commit: <span className="font-mono" /> }}
                />
              </span>
              <Button className="min-h-8" onClick={() => props.onCloseCompare(path)}>
                {t("editor.compare.close")}
              </Button>
            </div>
          )}
          <div className={cn("relative min-h-0", layout.source)}>
            {documentText.kind !== "ready" && (
              // Over the editor, which stays: its undo history and its language server go on.
              <div className="absolute inset-0 z-10 bg-surface">
                <DocumentTextNote state={documentText} />
              </div>
            )}
            {/* Covered, the editor takes no key and is read by nobody. */}
            <div className="h-full" inert={documentText.kind !== "ready"}>
              {monacoFailed ? (
                <PanelMessage
                  action={<Button onClick={reloadEditor}>{t("editor.panel.reload")}</Button>}
                >
                  <span role="alert">{t("editor.panel.failed")}</span>
                </PanelMessage>
              ) : (
                <Suspense
                  fallback={
                    <PanelMessage>
                      <span role="status">{t("editor.panel.loading")}</span>
                    </PanelMessage>
                  }
                >
                  <CodeEditor
                    files={texts}
                    origins={store.origins}
                    // A document without its text has nothing to show: it opens once the text is there.
                    path={documentText.kind === "ready" ? path : undefined}
                    line={target.path === path ? search.line : undefined}
                    column={search.column}
                    endLine={search.endLine}
                    endColumn={search.endColumn}
                    reveal={reveal}
                    revealFocus={revealFocus}
                    {...(props.focusRequest === undefined
                      ? {}
                      : { focusRequest: props.focusRequest })}
                    onFocusTaken={props.onFocusTaken}
                    readOnly={!props.access.writable}
                    compare={
                      original === undefined
                        ? undefined
                        : { text: original, ariaLabel: t("editor.compare.original", { ref, path }) }
                    }
                    readOnlyMessage={t("editor.panel.readOnlyMessage")}
                    ariaLabel={t("editor.panel.source", { path })}
                    describedBy={`${id}-tab-hint`}
                    locale={locale}
                    onChange={props.onEdit}
                    onCursor={(position) => {
                      setCursor(position);
                      props.onCursor(position);
                    }}
                    {...(props.insertRequest === undefined
                      ? {}
                      : { insertRequest: props.insertRequest })}
                    onReady={(info) => setMonacoLocale(info.locale)}
                    onUnavailable={() => setMonacoFailed(true)}
                    languageServer={props.languageServer}
                    onOpenFile={props.onOpenFile}
                    onRenamed={props.onRenamed}
                    onCreateFile={props.onCreateFile}
                    onDeleteFile={props.onDeleteFile}
                    onDeclaration={props.onDeclaration}
                    onProblemNavigation={onProblemNavigation}
                  />
                </Suspense>
              )}
            </div>
          </div>
          {/*
            A container and one line: below 1200px of editor the tab hint shortens, and
            where even the short one leaves too little room the position line ends in an ellipsis.
          */}
          <div className="@container flex items-center gap-3 border-border border-t px-4 py-[7px] text-text-muted text-xs leading-[18px]">
            {props.counts !== undefined && documentText.kind === "ready" && (
              <span className="shrink-0">
                <ProblemStatus
                  counts={props.counts.get(path)}
                  onNavigate={(direction) => problems.current?.(direction)}
                />
              </span>
            )}
            <span className="min-w-0 truncate" data-status-position>
              {documentText.kind === "ready" && (
                <>
                  {t("editor.status.position", { line: cursor.line, column: cursor.column })} ·{" "}
                  {t(`editor.languages.${language}`)} · {t("editor.status.lineEndings")} ·{" "}
                  {t("editor.status.encoding")}
                </>
              )}
            </span>
            <span className="flex-1" />
            <EditorTabHint
              id={`${id}-tab-hint`}
              className="shrink-0 whitespace-nowrap @max-[1200px]:hidden"
            />
            <EditorTabHint
              short
              className="hidden shrink-0 whitespace-nowrap @max-[1200px]:inline"
            />
          </div>
        </div>
      </>
    );
  }

  return (
    <div className={layout.column}>
      {monacoLocale !== undefined && monacoLocale !== locale && (
        <LanguageNote store={store} allowUnload={props.allowUnload} />
      )}
      <div className={layout.row}>
        <section
          aria-label={t("editor.panel.label")}
          onKeyDownCapture={onKeyDownCapture}
          className={cn(
            "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface",
            layout.editor,
          )}
        >
          {body}
        </section>
        {!(
          tabs.active !== undefined &&
          props.comparing.has(tabs.active) &&
          store?.baseFiles.has(tabs.active)
        ) && props.preview}
      </div>
      {props.diagnostics}
    </div>
  );
}
