/**
 * The process editor (ProcessEdit designs, docs/design/README.md "Process editor"):
 * `/r/$ref/process/$id/edit` changes a process's BPMN diagram in the bpmn-js modeler, beside the
 * linking panel. Key-Users of the owning department, experts and admins edit on `main`,
 * `scenario/*` and open proposals (`processEditAccess`); everyone else reads, with a note that
 * says why. `?task=` selects a BPMN element and scrolls it into view, so BPMN tasks deep-link
 * here. The Verknüpfung panel links the selected task to its system and data (`StepLinkForm`):
 * each change applies `linkStep` to the working copy in the working-copy worker, and the badges,
 * the coverage chip and the panel show that working copy (`useLinkWorkingCopy`), on the loaded
 * commit's compile until the first change (`useLoadedCompiled`). A selected lane or pool sets
 * who works there (`setLanePerformer`), a task its own role (web-step-linking-lanes-expert).
 * ‹ › select the unlinked tasks of the drawing as it is (`processCoverage` over the drawing, so a
 * task drawn in this session counts at once); a `.bpmn` without a drawing lists its tasks, lanes
 * and pools instead of the canvas. Leaving or signing out with unsaved changes asks first;
 * "Verwerfen" restores the loaded diagram and links. The drawing goes to the working copy as well
 * (web-process-editor-live-findings), so the badges, the coverage chip and the save bar's live
 * findings follow both; a link whose element the drawing deleted shows as a link the save removes.
 * "Speichern" and Ctrl+S open the save (web-process-editor-save, `ProcessSaveDialog`): the diagram
 * and its links as one change set on the loaded commit, a proposal for Key-Users, a commit for
 * Experts, refused while the live check has a new error (`findings.blocking`, the dialog's gate).
 * When the ref moves under unsaved work (a refetch shows a newer head, or a save comes back with
 * `ref_changed`), `ProcessRebaseDialog` opens once per new head, as the Editor's "Stand geändert"
 * does: it moves the editor to the new head and applies the link and lane changes again; after
 * "Abbrechen", "Speichern" opens it again instead of a save the server would refuse.
 *
 * A process without BPMN and without steps gets a new diagram (web-process-new-diagram,
 * `newDiagram`): the modeler starts from the template (one pool, one start event) and the save
 * writes `departments/<id>/processes/<process>.bpmn` with `setProcessBpmn` in one change. A
 * process whose steps exist only in the DSL explicitly previews the canonical generator. When the
 * ref's new head gave the process a diagram meanwhile, the rebase dialog asks which one stays;
 * when another process of the new head took the new diagram's path (or the head has
 * that file), "Aktualisieren" moves it to a free path first (`rebasedDiagramPath`).
 * Its first commit, answered after the dialog was closed while the user went on editing, moves the
 * page to that commit, and from then on the page edits the committed `.bpmn` as any other.
 *
 *
 * The page keeps no draft, so unsaved work stays on screen until it is saved or dropped on purpose:
 * the save bar's "Verwerfen" asks first, and a session that ends under unsaved work
 * neither closes the editor (`useHeldSession`) nor blames a missing right: the leave dialog says
 * "Sitzung beendet" before the sign-in opens, a note offers the sign-in in a new tab, the save
 * dialog reports a 401 as the ended session, and once the user is signed in again (another tab)
 * the save goes through from here.
 */

import { LOGIN_PAGE_PATH } from "@c4visual/api-contract";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import type { BpmnModelerHandle } from "@c4visual/diagram-ui";
import type { Process, ProcessKey } from "@c4visual/model";
import type { ProcessJourneyRequest } from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { type SignOutGuard, useSignOutGuard } from "../../lib/drafts-context";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import { refHead } from "../editor/rebase-dialog";
import { useSaveShortcut } from "../editor/save-shortcut";
import { otherRefSearch } from "../scenarios/ref-search";
import { type Compiled, commitFilesQuery, useCompiled, useWorkspaceFile } from "../views/compiled";
import { findElement, nameOf } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { StateMessage } from "../views/view-frame";
import { type ProcessEditAccess, processEditAccess } from "./access";
import type { Drawing } from "./drawing";
import { useHeldSession } from "./held-session";
import { useLinkWorkingCopy } from "./link-working-copy";
import { orphanCount } from "./live-findings";
import {
  type LoadedDiagram,
  type OwnCommit,
  useLoadedCompiled,
  useLoadedDiagram,
  useNewDiagram,
} from "./loaded-diagram";
import { diagramEntry, newDiagramPath, rebasedDiagramPath } from "./new-diagram";
import { useNewInProposal } from "./new-in-proposal";
import {
  GoneNote,
  type KeptProposal,
  KeptProposalNote,
  ReadOnlyNote,
  SessionEndedNote,
} from "./page-notes";
import { ProcessDiagramEditor } from "./process-diagram-editor";
import type { ProcessEditSearch } from "./process-edit-search";
import { useProposalAuthor } from "./proposal-author";
import {
  type DiagramChoice,
  diagramMeanwhile,
  diagramRebase,
  ProcessRebaseDialog,
} from "./rebase-dialog";
import {
  type ProcessSaveMode,
  processSaveMode,
  type SaveSnapshot,
  saveAnswer,
  unsavedCounts,
} from "./save";
import { SaveBar } from "./save-bar";
import { ProcessSaveDialog, type ProcessSaved } from "./save-dialog";
import { type PreparedProcessSave, prepareProcessSave } from "./save-prepare";
import type { PendingRedraws } from "./use-call-redraws";
import { useGenerateDiagram } from "./use-generate-diagram";

export function ProcessEditPage(props: {
  readonly currentRef: string;
  readonly id: string;
  readonly search: ProcessEditSearch;
  /** The selection changed: the route replaces `?task=` with it (`null` drops it). */
  readonly onTaskChange: (task: string | null) => void;
}) {
  const { currentRef, id } = props;
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { locale } = useLocale();
  // The page holds unsaved work (`touched`, as of the last render): the session, the process and
  // the loaded commit stay while it does.
  const holdsWork = useRef(false);
  // The session, or the last one the page had while it has ended or changed under unsaved work:
  // the editor stays.
  const held = useHeldSession(holdsWork);
  const session = held.session;
  const refs = useRefs();
  const navigate = useNavigate();
  const key = `process:${id}` as ProcessKey;
  const compiled = useCompiled(currentRef);
  const element = compiled.data === undefined ? undefined : findElement(compiled.data.model, key);
  const found = element?.kind === "process" ? element : undefined;
  // The ref's head no longer has the process (someone renamed its id or deleted it) while the page
  // holds unsaved work: the page keeps the process as it last found it, so the modeler and the
  // work stay until the user discards them or leaves; nothing on that head to move them to.
  const seen = useRef<Process>(undefined);
  if (found !== undefined) seen.current = found;
  const gone =
    found === undefined &&
    compiled.data !== undefined &&
    holdsWork.current &&
    seen.current !== undefined;
  const process = gone ? seen.current : found;
  // On a proposal ref a keyuser edits only their own proposal (ADR-0023), never an interview
  // proposal (ADR-0017): wait for its author.
  const proposal = useProposalAuthor(session, currentRef);
  // A process without BPMN and without steps gets a new diagram in its department's folder: the
  // folder decides who may save it (the suffix, which waits for the files, does not change it).
  const creates = process !== undefined && diagramEntry(process) === "create";
  const generates = process !== undefined && diagramEntry(process) === "generator";
  const access =
    process === undefined || proposal.pending
      ? undefined
      : processEditAccess(
          session,
          currentRef,
          (creates || generates) && compiled.data !== undefined
            ? { ...process, bpmnFile: newDiagramPath(process, compiled.data.model) }
            : process,
          proposal.author,
          proposal.interview,
        );
  // The loaded commit's files (the working copy's `loaded`, the same query): the new diagram's
  // path skips every file already there, also a `.bpmn` that no process names.
  const headFiles = useQuery({
    ...commitFilesQuery(compiled.data?.commit ?? ""),
    enabled: (creates || generates) && access?.writable === true && compiled.data !== undefined,
  });
  // The template, at the path the save writes it. Only who may save it starts a new diagram;
  // everyone else reads that there is none.
  // Dropped when the user takes the diagram the process got meanwhile.
  const [ownDiagram, setOwnDiagram] = useState(true);
  // The path a rebase moved it to: another process of the new head took its own.
  const [movedPath, setMovedPath] = useState<string>();
  const decided = useNewDiagram(compiled.data?.model, process, headFiles.data, movedPath);
  const generated = useGenerateDiagram({
    identity: JSON.stringify([currentRef, key, process?.department]),
    enabled: access?.writable === true,
    commit: compiled.data?.commit,
    files: headFiles.data,
    process: key,
    department: process?.department,
  });
  const generatedDiagram = generated.generated?.diagram;
  const generatedAtPath = useMemo(
    () =>
      generatedDiagram === undefined || movedPath === undefined
        ? generatedDiagram
        : { ...generatedDiagram, path: movedPath },
    [generatedDiagram, movedPath],
  );
  // The new diagram's first commit, answered after its dialog was closed: the page
  // moved to that commit, which names the `.bpmn` (the save sent it with `setProcessBpmn`). From
  // then on the page edits the committed file as any other: the drawing is unsaved only while the
  // modeler says so, and the working copy starts from that file, not from the template.
  const [committedDiagram, setCommittedDiagram] = useState<string>();
  const fresh =
    ownDiagram && committedDiagram === undefined ? (generatedAtPath ?? decided) : undefined;
  const created = access?.writable === true ? fresh : undefined;
  // A new diagram waits for the files that decide its path.
  const deciding = creates && access?.writable === true && decided === undefined;
  // A decided new diagram keeps its own path, also when the head gains a `bpmn` meanwhile; only a
  // path another process (or file) of the new head took moves on "Aktualisieren". Its first
  // commit's path holds until the ref's refetch names it too.
  const bpmnFile = created?.path ?? process?.bpmnFile ?? committedDiagram;

  const request = useMemo(
    (): ProcessJourneyRequest => ({
      type: "processJourney",
      focus: key,
      audience: viewAudience(audience),
      filters: {},
      ref: currentRef,
    }),
    [key, audience, currentRef],
  );
  const file = useWorkspaceFile(compiled.data?.commit, process?.bpmnFile);
  // The modeler's drawing differs from the one it imported (its `onChange`).
  const [modelerDirty, setModelerDirty] = useState(false);
  // The links differ from the loaded commit's, or a change is applying (from the working copy).
  const [linksDirty, setLinksDirty] = useState(false);
  // Links applied while the modeler had no diagram: their tasks are still to be redrawn.
  const [redraws, setRedraws] = useState<PendingRedraws>("none");
  // The page's own commit, answered after its dialog was closed, and the commit it was
  // made on: neither is a newer head of someone else's while the page moves to it, and the page
  // never follows the ref back from the one to the other while the refetch catches up.
  const [ownCommit, setOwnCommit] = useState<OwnCommit>();
  const [diagram, setDiagram] = useLoadedDiagram(
    created?.generated === true ? generated.generated?.commit : compiled.data?.commit,
    created?.xml ?? file.data,
    modelerDirty || created !== undefined || linksDirty,
    ownCommit,
  );
  // The drawing differs from the loaded one: the modeler says so, a new diagram is unsaved from
  // the start, and a modeler that kept its import source over a move of the loaded commit
  // (`LoadedDiagram.base`) shows another drawing than the loaded one also with everything undone.
  const drawingDirty = modelerDirty || created !== undefined || diagram?.base !== undefined;
  const dirty = drawingDirty || linksDirty;
  const drawingDirtyRef = useRef(drawingDirty);
  drawingDirtyRef.current = drawingDirty;
  useEffect(() => {
    if (generated.generated !== undefined)
      setDiagram({ commit: generated.generated.commit, xml: generated.generated.diagram.xml });
  }, [generated.generated, setDiagram]);
  const loadedCompiled = useLoadedCompiled(compiled.data, diagram?.commit);
  const links = useLinkWorkingCopy({
    commit: diagram?.commit,
    process: key,
    bpmnFile: bpmnFile ?? "",
    ...(created === undefined
      ? {}
      : {
          newDiagram: created.xml,
          ...(created.lanes === undefined ? {} : { newDiagramLanes: created.lanes }),
        }),
    base: loadedCompiled,
    enabled: access?.writable === true && bpmnFile !== undefined,
    audience,
  });
  const linksChanged = links.changes.length > 0 || links.applying;
  useEffect(() => setLinksDirty(linksChanged), [linksChanged]);
  // What the badges, the chip and the panel show: the working copy once a link or the drawing
  // changed, before that the loaded commit's compile (not the ref's head, which may have moved on
  // meanwhile). The page reads the journey's data (tasks, badges, coverage), never its positions:
  // each link or drawing change compiles a new working-copy commit, and a layout of it would be
  // an ELK run nobody reads.
  const live = links.compiled ?? loadedCompiled;
  const view = useViewGraph(live, bpmnFile === undefined ? undefined : request, {
    deriveOnly: true,
  });
  const journey = view.data?.journey?.process === key ? view.data.journey : undefined;
  const modeler = useRef<BpmnModelerHandle>(null);
  // The drawing as parsed (the loaded `.bpmn`, then the modeler's), for the save bar's counts.
  const [drawing, setDrawing] = useState<Drawing>();
  // The counts compare the drawing with its base: the loaded `.bpmn`, or after a rebase that kept
  // the drawing the new head's (the modeler keeps its import source).
  const counts = useMemo(
    () =>
      unsavedCounts(
        drawingDirty ? drawing?.base : undefined,
        drawing?.document,
        links.changedSteps.length + links.changedLanes.length,
      ),
    [drawingDirty, drawing, links.changedSteps.length, links.changedLanes.length],
  );

  // Remounting the modeler imports the loaded diagram again, and the links go back to the loaded
  // commit's: that is "Verwerfen". After a rebase that kept "Meine Fassung" the loaded diagram is
  // the new head's (`base`): the one remount imports it, never the old commit's first.
  const [generation, setGeneration] = useState(0);
  const { reset } = links;
  // A proposal created while the user went on editing: its note shows until the next
  // save answer or "Verwerfen".
  const [kept, setKept] = useState<KeptProposal>();
  const discard = useCallback(() => {
    setKept(undefined);
    setGeneration((current) => current + 1);
    setModelerDirty(false);
    if (created?.generated === true) {
      generated.discard();
      setMovedPath(undefined);
      setDiagram(undefined);
    } else if (diagram?.base !== undefined)
      setDiagram({ commit: diagram.commit, xml: diagram.base });
    reset();
  }, [reset, diagram, setDiagram, created, generated.discard]);
  // "Verwerfen" asks first: the modeler remounts, so nothing brings the drawing back.
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const discarded = useRef(false);
  // After a confirmed discard "Verwerfen" is off, so the focus moves on: to the canvas, or to
  // "Diagramm erzeugen" when a generated diagram went. When the dialog has closed the remounted
  // modeler has not loaded the diagram yet (`focusCanvas` answers false), so the page waits for
  // the modeler's first report; a focus the user moved meanwhile stays where it is.
  const focusAfterDiscard = useRef(false);
  const generateButton = useRef<HTMLButtonElement>(null);
  const takeDiscardFocus = useCallback(() => {
    if (!focusAfterDiscard.current) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) {
      focusAfterDiscard.current = false;
    } else if (modeler.current?.focusCanvas() === true) {
      focusAfterDiscard.current = false;
    } else if (generateButton.current !== null && !generateButton.current.disabled) {
      generateButton.current.focus();
      focusAfterDiscard.current = false;
    }
  }, []);
  // "Diagramm erzeugen" may be off when the dialog closes (the head's files still load).
  useEffect(takeDiscardFocus);
  // Something the user did: a new diagram as the template left it is nothing to discard or keep.
  const touched =
    created === undefined
      ? dirty
      : created.generated === true || modelerDirty || links.operations.length > 0;
  holdsWork.current = touched;
  // Signed out after the question below: nothing is left to ask about.
  const signedOut = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      touched && !signedOut.current && current.pathname !== next.pathname,
    enableBeforeUnload: () => touched && !signedOut.current,
    withResolver: true,
  });
  // Signing out asks first as well (as the Editor's): its navigation to the sign-in passes every
  // blocker (`useLogout`), and the page keeps no draft. Staying keeps the session and the work.
  const [signingOut, setSigningOut] = useState<(leave: boolean) => void>();
  const signOutGuard = useMemo(
    (): SignOutGuard | undefined =>
      touched
        ? {
            confirm: () => new Promise<boolean>((resolve) => setSigningOut(() => resolve)),
            release: () => {
              signedOut.current = true;
            },
          }
        : undefined,
    [touched],
  );
  useSignOutGuard(signOutGuard);
  const answerSignOut = (leave: boolean) => {
    signingOut?.(leave);
    setSigningOut(undefined);
  };

  const writable = access?.writable === true;
  const name = process?.name ?? t("shell.pages.processJourney");
  const technical = audience === "expert";
  // A process its proposal adds: the design's neutral "neu" chip next to the h1.
  const isNew = useNewInProposal(currentRef, key, process !== undefined);

  // The save (ProcessReview design): where it goes, and the dialog once per "Speichern".
  const mode = goneSaveMode(
    writable ? processSaveMode(session?.role, currentRef, refs.data?.refs) : undefined,
    gone,
  );
  const [saving, setSaving] = useState<number>();
  const openings = useRef(0);
  // The "no new errors" gate (ADR-0021) as the live check sees it; the dialog checks the save itself.
  const blocked = (links.findings?.blocking.length ?? 0) > 0;
  const canSave =
    mode !== undefined &&
    dirty &&
    !blocked &&
    !links.applying &&
    // The save would have the link without its drawing: the modeler still loads the diagram.
    redraws === "none" &&
    // A new diagram saves once the `.c4v` names it (`setProcessBpmn` applied, or the loaded
    // commit names that path already: the same path made meanwhile).
    (created === undefined ||
      links.changes.length > 0 ||
      namesDiagram(loadedCompiled, key, created.path)) &&
    diagram !== undefined &&
    links.loaded !== undefined &&
    links.files !== undefined &&
    loadedCompiled?.commit === diagram.commit;

  // The ref moved under unsaved work (a refetch, or a save refused with `ref_changed` or
  // `proposal_changed`): the rebase dialog opens once per new head, as the Editor's "Stand
  // geändert" does. "Abbrechen" keeps everything on the loaded commit, and until the head moves
  // again "Speichern" opens the rebase dialog instead of a save the server would refuse.
  const head = compiled.data?.commit;
  // Saved: the page leaves for the journey, and the ref's new head is the user's own commit.
  const [saved, setSaved] = useState(false);
  const upstream =
    writable &&
    dirty &&
    !saved &&
    !gone &&
    diagram !== undefined &&
    head !== undefined &&
    head !== diagram.commit &&
    head !== ownCommit?.from &&
    head !== ownCommit?.to
      ? head
      : undefined;
  const upstreamKey = upstream === undefined ? undefined : JSON.stringify([currentRef, upstream]);
  const [dismissed, setDismissed] = useState<string>();
  const rebasing = upstreamKey !== undefined && dismissed !== upstreamKey;

  const { lost: sessionLost, check: checkSession, release: releaseSession } = held;
  // Nothing unsaved any more (undone, saved or discarded): nothing is left to hold a session for,
  // so the page takes the current one and its access (a reduced role reads from here on).
  useEffect(() => {
    if (!touched) releaseSession();
  }, [touched, releaseSession]);
  // An open save dialog is the save in progress: "Speichern" (Ctrl+S) again leaves it as it is,
  // the title and description typed and its preparation running, instead of opening a new one.
  const savingNow = useRef(saving);
  savingNow.current = saving;
  const requestSave = useCallback(() => {
    if (!canSave || savingNow.current !== undefined) return;
    // After the session ended: the user may be signed in again by now (another tab).
    if (sessionLost) void checkSession();
    if (upstreamKey !== undefined) {
      setDismissed(undefined);
      return;
    }
    openings.current += 1;
    setSaving(openings.current);
  }, [canSave, upstreamKey, sessionLost, checkSession]);
  useSaveShortcut(requestSave);
  // The drawing a save or a re-applied link change writes: the modeler's, when it changed.
  const readDrawing = useCallback(
    async (): Promise<string | undefined> =>
      drawingDirtyRef.current ? modeler.current?.saveXML() : undefined,
    [],
  );
  const { loaded: loadedFiles, files: workingFiles, operations } = links;
  // Each prepared save with what it was prepared from, for its answer, the modeler's change
  // count then (unchanged, the drawing needs no second `saveXML`) and the modeler it was read
  // from (`generation`: "Verwerfen" mounts another).
  const snapshots = useRef(
    new WeakMap<
      PreparedProcessSave,
      { readonly snapshot: SaveSnapshot; readonly version: number; readonly generation: number }
    >(),
  );
  const drawingVersion = useRef(0);
  const prepare = useCallback(async () => {
    if (
      bpmnFile === undefined ||
      loadedFiles === undefined ||
      workingFiles === undefined ||
      loadedCompiled === undefined
    ) {
      throw new Error("nothing is loaded to save");
    }
    const version = drawingVersion.current;
    const drawing = await readDrawing();
    const prepared = await prepareProcessSave({
      process: key,
      bpmnFile,
      loaded: loadedFiles,
      working: workingFiles,
      drawing,
      ...(created === undefined
        ? {}
        : {
            template: created.xml,
            ...(created.generated === true ? { drawingGenerated: true } : {}),
          }),
      base: loadedCompiled,
      render: { texts: diagnosticTexts(locale), audience },
    });
    if (prepared.kind === "ready") {
      snapshots.current.set(prepared, {
        snapshot: { ref: currentRef, commit: loadedCompiled.commit, operations, drawing },
        version,
        generation,
      });
    }
    return prepared;
  }, [
    generation,
    bpmnFile,
    loadedFiles,
    workingFiles,
    loadedCompiled,
    key,
    readDrawing,
    created,
    locale,
    audience,
    currentRef,
    operations,
  ]);

  // A save's answer may come after its dialog was closed: it reads the page as it is
  // then. The page is keyed by ref and process, so an answer for another ref finds it unmounted.
  const latest = useRef({ diagram, links, drawingDirty, generation });
  latest.current = { diagram, links, drawingDirty, generation };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The save's status for screen readers.
  const [status, setStatus] = useState<string>();
  // A commit answered while a link change is still applying: the answer is read again once the
  // change has applied, so `carry` takes it along (the move's reload drops a change still applying).
  const waiting = useRef<{ readonly result: ProcessSaved; readonly sent: PreparedProcessSave }>(
    undefined,
  );
  const onSaved = (result: ProcessSaved, sent: PreparedProcessSave) => {
    // A save that went through although the page still had no session: someone signed in again
    // meanwhile. The page's own user is taken over here; another user only once the page leaves
    // (`releaseSession` in `settle`), so their role never closes the editor over newer work.
    if (sessionLost) void checkSession();
    waiting.current = undefined;
    const recorded = snapshots.current.get(sent);
    // An answer for another ref finds the page unmounted (it is keyed by ref and process).
    if (recorded === undefined || !mounted.current) return;
    const { snapshot, version } = recorded;
    if (latest.current.diagram?.commit !== snapshot.commit) return;
    // The refetch of the saved ref may show the new head before the page moves to it.
    const commit = result.commit;
    if (commit !== undefined) setOwnCommit({ from: snapshot.commit, to: commit });
    // Without a modeler change since, the drawing is the one sent (as when the dialog stays open:
    // the page leaves at once); else it is read again.
    if (drawingVersion.current === version) {
      settle(result, sent, snapshot, snapshot.drawing);
      return;
    }
    readDrawing().then(
      (drawing) => settle(result, sent, snapshot, drawing),
      () => settle(result, sent, snapshot, undefined, true),
    );
  };
  const settle = (
    result: ProcessSaved,
    sent: PreparedProcessSave,
    snapshot: SaveSnapshot,
    drawing: string | undefined,
    unread = false,
  ) => {
    const { diagram: current, links: working, drawingDirty: drawn } = latest.current;
    if (!mounted.current || current === undefined) return;
    const answer = saveAnswer(snapshot, {
      ref: currentRef,
      commit: current.commit,
      operations: working.operations,
      applying: working.applying,
      drawing,
    });
    // An answer for a commit the page has moved off since (a rebase) changes nothing.
    if (answer === "ignore") return;
    if (answer === "done" && !unread) {
      setSaving(undefined);
      setSaved(true);
      // Nothing is left to hold a lost session for: the page that opens next reads who saved.
      releaseSession();
      // The work is saved: its journey opens (the new proposal's, for a proposal), unasked.
      void navigate({
        to: "/r/$ref/process/$id",
        params: { ref: result.ref, id },
        search: otherRefSearch(currentRef, result.ref),
        ignoreBlocker: true,
      });
      return;
    }
    // The user went on editing: the page stays, the newer work unsaved, the leave guard armed.
    if (result.proposal !== undefined) {
      setKept({ number: result.proposal.number, ref: result.proposal.ref });
      return;
    }
    if (result.commit === undefined) return;
    if (working.applying) {
      waiting.current = { result, sent };
      return;
    }
    // The page's own commit: the page moves to it as the rebase dialog's "Meine Fassung" does,
    // and only the link changes made after the submit apply again on it.
    setSaving(undefined);
    setKept(undefined);
    // A new diagram's first commit: the page no longer treats the diagram as new.
    if (created !== undefined) setCommittedDiagram(created.path);
    working.carry(readDrawing, snapshot.operations);
    const theirs = bpmnFile === undefined ? undefined : sent.files.get(bpmnFile);
    // The modeler the save read is still the one on screen (no "Verwerfen" since): the canvas
    // is the user's, also when the modeler reports no change. With the saved drawing undone it
    // shows its import source, which is not the committed `.bpmn`: it stays, unsaved against
    // that file (`base`), and is never replaced by an import of the commit.
    const sameModeler = snapshots.current.get(sent)?.generation === latest.current.generation;
    if (drawn || sameModeler || theirs === undefined) {
      setDiagram({
        commit: result.commit,
        xml: current.xml,
        ...(theirs === undefined || theirs === current.xml ? {} : { base: theirs }),
      });
    } else {
      setDiagram({ commit: result.commit, xml: theirs });
    }
    setStatus(
      t("editor.save.saved", {
        ref: refDisplayName(result.ref),
        commit: shortCommit(result.commit),
      }),
    );
  };

  const answerAgain = useRef(onSaved);
  answerAgain.current = onSaved;
  useEffect(() => {
    const answer = waiting.current;
    if (links.applying || answer === undefined) return;
    answerAgain.current(answer.result, answer.sent);
  }, [links.applying]);

  // The save was refused because the ref moved: the dialog opens once the refetch shows the new
  // head, also when "Abbrechen" dismissed an earlier one.
  const onRefChanged = () => {
    setSaving(undefined);
    setDismissed(undefined);
    // The server read the head and it is not the page's own commit: the ref really moved (also
    // back to the commit the page's own one was made on), and the page follows it from here.
    setOwnCommit(undefined);
  };
  // The ref's refetch caught up with the page's own commit: from here on a head at its parent is a
  // real move (a proposal rewound to it), not a late answer, and the page follows it as any other.
  useEffect(() => {
    if (ownCommit !== undefined && head === ownCommit.to && diagram?.commit === ownCommit.to) {
      setOwnCommit(undefined);
    }
  }, [ownCommit, head, diagram?.commit]);
  // The drawing as it is when the dialog opens (each opening reads it again: after "Abbrechen"
  // the canvas may have changed).
  const [rebase, setRebase] = useState<{
    readonly key: string;
    readonly mine: string | undefined;
  }>();
  useEffect(() => {
    if (!rebasing || upstreamKey === undefined) return;
    let current = true;
    readDrawing().then(
      (mine) => current && setRebase({ key: upstreamKey, mine }),
      () => current && setRebase({ key: upstreamKey, mine: undefined }),
    );
    return () => {
      current = false;
    };
  }, [rebasing, upstreamKey, readDrawing]);
  const upstreamFiles = useQuery({
    ...commitFilesQuery(upstream ?? ""),
    enabled: upstream !== undefined,
  });
  const read = rebase !== undefined && rebase.key === upstreamKey ? rebase : undefined;
  const rebaseOpen = rebasing && read !== undefined && upstreamFiles.data !== undefined;
  // The rebase dialog replaces an open save dialog: that save would go to the old head.
  useEffect(() => {
    if (rebaseOpen) setSaving(undefined);
  }, [rebaseOpen]);
  const loadedBpmn = bpmnFile === undefined ? undefined : loadedFiles?.get(bpmnFile);
  // Where a new diagram goes on the new head: a path another process of the head names, or a file
  // the head has, is taken, and the new diagram gets a free one again.
  const nextBpmnFile =
    created === undefined ||
    upstream === undefined ||
    upstreamFiles.data === undefined ||
    compiled.data === undefined ||
    process === undefined
      ? bpmnFile
      : rebasedDiagramPath(created.path, process, compiled.data.model, upstreamFiles.data);
  const theirsBpmn =
    nextBpmnFile === undefined || upstream === undefined
      ? undefined
      : upstreamFiles.data?.get(nextBpmnFile);
  // A new diagram whose process the new head gave a diagram (another path or the same): the
  // user picks which one stays, never a comparison against a missing base.
  const meanwhile =
    read === undefined || created === undefined || upstream === undefined
      ? undefined
      : diagramMeanwhile({
          ours: nextBpmnFile,
          theirs: process?.bpmnFile,
          loaded: processBpmnFile(loadedCompiled, key),
          files: upstreamFiles.data,
        });
  const diagramChange =
    read === undefined || nextBpmnFile === undefined || meanwhile !== undefined
      ? undefined
      : diagramRebase({
          path: nextBpmnFile,
          base: loadedBpmn,
          mine: read.mine ?? loadedBpmn,
          theirs: theirsBpmn,
        });
  const onRebaseCancel = () => {
    setDismissed(upstreamKey);
    setRebase(undefined);
  };
  // "Aktualisieren" picked while a link change is still applying: the dialog is closed, and the
  // update waits for the change. A head that moved on meanwhile asks again.
  const [deferredRebase, setDeferredRebase] = useState<{
    readonly key: string;
    readonly choice: DiagramChoice;
  }>();
  const onRebase = (choice: DiagramChoice) => {
    if (upstream === undefined || diagram === undefined) return;
    if (meanwhile !== undefined && choice === "theirs") {
      // The head's diagram: the page edits it as any other; the new drawing and its links go.
      setOwnDiagram(false);
      setGeneration((current) => current + 1);
      setModelerDirty(false);
      links.reset();
      setDiagram({ commit: upstream, xml: meanwhile.xml });
      setRebase(undefined);
      return;
    }
    // A link change still applying would be dropped by the move's reload (as for a late save
    // answer, `waiting`): the update runs once it has applied, so `carry` takes it along.
    if (links.applying) {
      if (upstreamKey !== undefined) setDeferredRebase({ key: upstreamKey, choice });
      return;
    }
    setDeferredRebase(undefined);
    // "Mein neues Diagramm" (or no diagram meanwhile): `setProcessBpmn` applies again on the new
    // head with the carried changes, at a free path of the new head (moved with the commit, so
    // the next load of the working copy names that path).
    if (created !== undefined && nextBpmnFile !== created.path) setMovedPath(nextBpmnFile);
    const theirs = theirsBpmn ?? diagram.xml;
    // The link changes apply again on the new head, with the drawing that stays.
    links.carry(readDrawing);
    if (drawingDirty && choice === "theirs") {
      setGeneration((current) => current + 1);
      setModelerDirty(false);
      setDiagram({ commit: upstream, xml: theirs });
    } else if (drawingDirty) {
      // "Meine Fassung": the modeler keeps the drawing (and its import source); the save bar
      // counts against the new head's `.bpmn`, as the save diffs against it.
      setDiagram({
        commit: upstream,
        xml: diagram.xml,
        ...(theirs === diagram.xml ? {} : { base: theirs }),
      });
    } else {
      setDiagram({ commit: upstream, xml: theirs });
    }
    setRebase(undefined);
  };
  const rebaseAgain = useRef(onRebase);
  rebaseAgain.current = onRebase;
  useEffect(() => {
    if (deferredRebase === undefined) return;
    if (deferredRebase.key !== upstreamKey) setDeferredRebase(undefined);
    else if (!links.applying) rebaseAgain.current(deferredRebase.choice);
  }, [deferredRebase, upstreamKey, links.applying]);

  let body: ReactNode;
  if (compiled.data === undefined || proposal.pending) {
    body = (
      <StateMessage
        loading={compiled.isPending || proposal.pending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
    );
  } else if (process === undefined || access === undefined) {
    body = <Message>{t("explore.state.notFound")}</Message>;
  } else if (deciding) {
    body = <StateMessage loading error={headFiles.error} step="model" currentRef={currentRef} />;
  } else if (bpmnFile === undefined) {
    body = (
      <div className="rounded-xl border border-border bg-surface">
        <div className="flex flex-col items-start gap-3 px-[18px] py-6 text-sm text-text-3">
          <p>
            {t(generates ? "processEdit.state.generator" : "processEdit.state.noBpmn", {
              name: process.name,
            })}
          </p>
          {generates && access.writable && audience !== "management" && (
            <>
              <Button
                ref={generateButton}
                disabled={generated.pending || headFiles.data === undefined}
                onClick={() => void generated.generate()}
              >
                {t(
                  generated.pending ? "processEdit.generation.busy" : "processEdit.entry.generator",
                )}
              </Button>
              {headFiles.error !== null && (
                <p role="status">{t("processEdit.generation.failed")}</p>
              )}
              {generated.refusal !== undefined && (
                <p role="status">{t(`processEdit.generation.${generated.refusal}`)}</p>
              )}
            </>
          )}
        </div>
      </div>
    );
  } else {
    body = (
      <>
        {kept !== undefined && <KeptProposalNote kept={kept} id={id} currentRef={currentRef} />}
        {held.ended && access.writable && <SessionEndedNote />}
        {gone && (
          <GoneNote name={process.name} currentRef={currentRef} proposes={mode !== undefined} />
        )}
        {access.writable ? (
          <SaveBar
            drawingDirty={drawingDirty}
            dirty={dirty}
            created={created !== undefined}
            touched={touched}
            counts={counts}
            removedLinks={orphanCount(links.removedLinks)}
            findings={links.findings}
            saves={mode !== undefined}
            canSave={canSave}
            onSave={requestSave}
            onDiscard={() => setConfirmingDiscard(true)}
          />
        ) : (
          <ReadOnlyNote
            reason={access.reason}
            currentRef={currentRef}
            id={id}
            department={nameOf(compiled.data.model, process.department)}
          />
        )}
        <ProcessDiagramEditor
          key={generation}
          compiled={live ?? compiled.data}
          process={liveProcess(live, process)}
          loadedProcess={liveProcess(loadedCompiled, process)}
          currentRef={currentRef}
          journey={journey}
          diagram={diagram}
          fileState={{ loading: file.isPending, error: file.error }}
          writable={access.writable}
          links={links}
          initialTask={props.search.task}
          onTaskChange={props.onTaskChange}
          holdTask={held.lost}
          modelerRef={modeler}
          onChange={(change) => {
            drawingVersion.current += 1;
            setModelerDirty(change.dirty);
            // The modeler's first report after a discard: the diagram is loaded again.
            takeDiscardFocus();
          }}
          onDrawing={setDrawing}
          redraws={redraws}
          onRedraws={setRedraws}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link
              to="/r/$ref/process"
              params={{ ref: currentRef }}
              className="text-text-muted no-underline hover:text-text hover:underline"
            >
              {t("nav.processes")}
            </Link>
            {process !== undefined &&
              compiled.data !== undefined &&
              ` · ${nameOf(compiled.data.model, process.department)}`}
          </>
        }
        documentTitle={writable ? t("processEdit.page.title", { name }) : name}
        title={
          <>
            {writable ? t("processEdit.page.title", { name }) : name}
            {technical && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                <span className="sr-only">{" · "}</span>
                {key}
              </span>
            )}
          </>
        }
        titleChip={isNew ? <Chip tone="neutral">{t("processEdit.page.new")}</Chip> : undefined}
        subtitle={<Subtitle currentRef={currentRef} access={access} diagram={diagram} />}
        actions={
          writable ? (
            <Button asChild>
              <Link to="/r/$ref/process/$id" params={{ ref: currentRef, id }}>
                {t("processEdit.page.toJourney")}
              </Link>
            </Button>
          ) : undefined
        }
      />
      {body}
      <p role="status" className="sr-only">
        {status}
      </p>
      {/*
        "Änderungen verwerfen?" before leaving with unsaved changes (ProcessReview design). When
        the session ended and the layout opens the sign-in, the same dialog says so: the
        work stays while the user signs in in another tab, or goes with the sign-in here.
      */}
      {blocker.status === "blocked" && opensSignIn(blocker.next) ? (
        <LeaveDialog
          open
          title={t("processEdit.sessionEnded.title")}
          description={t("processEdit.sessionEnded.description", { name })}
          leaveLabel={t("processEdit.sessionEnded.signIn")}
          keepLabel={t("processEdit.leave.keep")}
          keepFirst
          onLeave={() => blocker.proceed?.()}
          onKeep={() => blocker.reset?.()}
        />
      ) : (
        <LeaveDialog
          open={blocker.status === "blocked"}
          title={t("processEdit.leave.title")}
          description={t("processEdit.leave.description", { name })}
          leaveLabel={t("processEdit.leave.discard")}
          keepLabel={t("processEdit.leave.keep")}
          onLeave={() => blocker.proceed?.()}
          onKeep={() => blocker.reset?.()}
        />
      )}
      {/* "Abmelden" in the account menu: the same question before the session ends. */}
      <LeaveDialog
        open={signingOut !== undefined}
        title={t("processEdit.leave.title")}
        description={t("processEdit.signOut.description", { name })}
        leaveLabel={t("processEdit.signOut.leave")}
        keepLabel={t("processEdit.leave.keep")}
        onLeave={() => answerSignOut(true)}
        onKeep={() => answerSignOut(false)}
      />
      {/* The save bar's "Verwerfen": the same question, without leaving the page. */}
      <LeaveDialog
        open={confirmingDiscard}
        title={t("processEdit.leave.title")}
        description={t("processEdit.discard.description", { name })}
        leaveLabel={t("processEdit.leave.discard")}
        keepLabel={t("processEdit.leave.keep")}
        onLeave={() => {
          discarded.current = true;
          setConfirmingDiscard(false);
          discard();
          // Explicitly discarded: the current account and its grants may take over now.
          releaseSession();
        }}
        onKeep={() => setConfirmingDiscard(false)}
        closeFocus={() => {
          // After "Weiter bearbeiten" the focus goes back to "Verwerfen"; after a discard that
          // button is off, and the canvas takes it, at once or when the modeler has loaded the
          // diagram again (`takeDiscardFocus`).
          if (!discarded.current) return undefined;
          discarded.current = false;
          return () => {
            focusAfterDiscard.current = true;
            takeDiscardFocus();
          };
        }}
      />
      {mode !== undefined && diagram !== undefined && loadedCompiled !== undefined && (
        <ProcessSaveDialog
          opening={saving}
          mode={mode}
          currentRef={currentRef}
          process={key}
          baseCommit={diagram.commit}
          processName={name}
          baseModel={loadedCompiled.model}
          prepare={prepare}
          onClose={() => setSaving(undefined)}
          onRefChanged={onRefChanged}
          onSaved={onSaved}
        />
      )}
      {upstream !== undefined && diagram !== undefined && (
        <ProcessRebaseDialog
          open={rebaseOpen && deferredRebase === undefined}
          currentRef={currentRef}
          from={diagram.commit}
          to={upstream}
          head={refHead(refs.data?.refs, currentRef, upstream)}
          diagram={diagramChange}
          meanwhile={meanwhile}
          changedLinks={links.changedSteps.length + links.changedLanes.length}
          onCancel={onRebaseCancel}
          onUpdate={onRebase}
        />
      )}
    </>
  );
}

/**
 * Whether a blocked navigation opens the sign-in because the session ended (the layout's
 * `useSignInWhenSessionEnds`), not after a sign-out (`signedOut`): the test of the Editor's
 * `leavesEditor`.
 */
function opensSignIn(next: { readonly pathname: string; readonly search: unknown }): boolean {
  if (next.pathname !== LOGIN_PAGE_PATH) return false;
  const search = next.search as { readonly signedOut?: unknown } | undefined;
  return search?.signedOut !== true;
}

/**
 * Where the save goes once the ref's head no longer has the process (`gone`): a commit there, or one
 * more commit of the proposal, goes onto that head and is refused (`ref_changed`,
 * `proposal_changed`) every time, so the page offers what still works. On `main` or a scenario
 * that is a proposal on the loaded commit, which still has the process ("Als Vorschlag
 * speichern", for Experts too); on a proposal ref nothing saves.
 */
function goneSaveMode(
  mode: ProcessSaveMode | undefined,
  gone: boolean,
): ProcessSaveMode | undefined {
  if (!gone || mode === undefined) return mode;
  return mode.kind === "proposal" ? undefined : { kind: "propose", ref: mode.ref };
}

/** The `.bpmn` the process of `key` in `compiled` names. */
function processBpmnFile(compiled: Compiled | undefined, key: ProcessKey): string | undefined {
  const element = compiled === undefined ? undefined : findElement(compiled.model, key);
  return element?.kind === "process" ? element.bpmnFile : undefined;
}

/** Whether the process of `key` in `compiled` names the `.bpmn` at `path`. */
function namesDiagram(compiled: Compiled | undefined, key: ProcessKey, path: string): boolean {
  return processBpmnFile(compiled, key) === path;
}

/** The process as the working copy has it (its steps change with the links). */
function liveProcess(live: Compiled | undefined, process: Process): Process {
  const element = live === undefined ? undefined : findElement(live.model, process.key);
  return element?.kind === "process" ? element : process;
}

function Message(props: { readonly children: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-surface">
      <PanelMessage>{props.children}</PanelMessage>
    </div>
  );
}

function Subtitle(props: {
  readonly currentRef: string;
  readonly access: ProcessEditAccess | undefined;
  readonly diagram: LoadedDiagram | undefined;
}) {
  const { t } = useTranslation();
  const ref = refDisplayName(props.currentRef);
  if (props.access === undefined) return null;
  if (!props.access.writable) return <>{t("processEdit.page.readOnly", { ref })}</>;
  if (props.diagram === undefined) return null;
  return (
    <Trans
      i18nKey="processEdit.page.workingCopy"
      values={{ ref, commit: shortCommit(props.diagram.commit) }}
      components={{ commit: <span className="font-mono text-xs" /> }}
    />
  );
}
