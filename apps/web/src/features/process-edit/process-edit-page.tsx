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
import { processCoverage } from "@c4visual/bpmn";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import type { BpmnModelerChange, BpmnModelerHandle, BpmnTaskType } from "@c4visual/diagram-ui";
import { BpmnView, READABLE_ZOOM, SeverityIcon } from "@c4visual/diagram-ui";
import type { CompanyModel, LandscapeKey, Process, ProcessKey } from "@c4visual/model";
import type { ProcessJourneyRequest, ViewJourney } from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { useBpmnPane } from "../../lib/bpmn-pane";
import { type SignOutGuard, useSignOutGuard } from "../../lib/drafts-context";
import { DEFAULT_REF, refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { APP_VERSION } from "../../lib/version";
import { useAudience } from "../../preferences/audience-provider";
import type { LocalToolKind } from "../edit/forms/local-tool";
import { isSaveShortcut } from "../editor/editor-files";
import { refHead } from "../editor/rebase-dialog";
import { bpmnTasks } from "../process-journey/journey-data";
import { useRefName } from "../scenarios/archived-scenarios";
import { otherRefSearch } from "../scenarios/ref-search";
import {
  type Compiled,
  commitFilesQuery,
  compiledQuery,
  useCompiled,
  useWorkspaceFile,
} from "../views/compiled";
import { dslPath, findElement, nameOf, usePlainT } from "../views/text";
import { Chip, Label, Panel, PanelMessage } from "../views/ui/panel";
import { useViewGraph, viewAudience } from "../views/use-view-graph";
import { StateMessage } from "../views/view-frame";
import { type ProcessEditAccess, type ProcessReadOnlyReason, processEditAccess } from "./access";
import { redrawForCalls } from "./call-activity";
import { hasDiagramInterchange } from "./diagram-interchange";
import { type Drawing, useDrawing } from "./drawing";
import { useHeldSession } from "./held-session";
import { laneTasks } from "./lane-roles";
import { linkOptions, stepLinkValue } from "./link-options";
import { LaneLinks, ProcessLinks, TaskLinks } from "./link-panel";
import { type LinkWorkingCopy, useLinkWorkingCopy } from "./link-working-copy";
import { type LiveFindings, orphanCount } from "./live-findings";
import {
  diagramEntry,
  type ExistingFiles,
  type NewDiagram,
  newDiagram,
  newDiagramPath,
  rebasedDiagramPath,
} from "./new-diagram";
import { useNewInProposal } from "./new-in-proposal";
import { newToolBatch, newToolId } from "./new-tool";
import { NewToolDialog } from "./new-tool-dialog";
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
  type UnsavedCounts,
  unsavedCounts,
} from "./save";
import { ProcessSaveDialog, type ProcessSaved } from "./save-dialog";
import { type PreparedProcessSave, prepareProcessSave } from "./save-prepare";
import { nextStepLinkValue } from "./step-link-form";
import { useGenerateDiagram } from "./use-generate-diagram";

// The modeler and its code load when the editor first shows it, never on another page.
const ProcessModeler = lazy(async () => ({
  default: (await import("./process-modeler")).ProcessModeler,
}));

/** The diagram the modeler edits: the `.bpmn` text of the commit it was loaded from. */
interface LoadedDiagram {
  readonly commit: string;
  /** What the modeler imported: after a rebase that keeps "Meine Fassung", the old commit's. */
  readonly xml: string;
  /**
   * The `.bpmn` the drawing is compared with when it is not `xml`: after a rebase that keeps
   * "Meine Fassung", the new head's file, as the save diffs. The save bar's counts,
   * the 'neu' chips and the orphan check (`Drawing.base`) use it, and "Verwerfen" loads it.
   *
   */
  readonly base?: string;
}

/** The page's own commit (`to`), answered after its dialog was closed, and its parent (`from`). */
interface OwnCommit {
  readonly from: string;
  readonly to: string;
}

/** A proposal created while the user went on editing: its note links its journey. */
interface KeptProposal {
  readonly number: number;
  readonly ref: string;
}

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
        <Editor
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

/** A dialog of the page or the shell is open (Radix sets `data-state`), as the Editor's Ctrl+P. */
const OPEN_DIALOG = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * Ctrl+S anywhere on the page saves, never the browser's "Save page" (as in the Editor). Not
 * while a dialog is open (the save dialog itself, "Neues Werkzeug", a leave question), and once
 * per press: a held key's repeats open nothing more.
 */
function useSaveShortcut(save: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      if (event.repeat || document.querySelector(OPEN_DIALOG) !== null) return;
      save();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [save]);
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

/**
 * The diagram the modeler edits. It follows a new commit of the ref only while nothing is
 * unsaved, so a commit by someone else never replaces the drawing under the user's hands; the
 * rebase dialog moves it on to the new head (the setter). It never goes back from the page's own
 * commit to the commit that one was made on (`own`): the ref's refetch still names the old head
 * for a moment after the page moved, while changes kept for the move wait for its files.
 */
function useLoadedDiagram(
  commit: string | undefined,
  xml: string | undefined,
  dirty: boolean,
  own: OwnCommit | undefined,
): [LoadedDiagram | undefined, (diagram: LoadedDiagram | undefined) => void] {
  const [diagram, setDiagram] = useState<LoadedDiagram>();
  useEffect(() => {
    if (commit === undefined || xml === undefined) return;
    setDiagram((current) =>
      current !== undefined &&
      (dirty ||
        current.base !== undefined ||
        (current.commit === commit && current.xml === xml) ||
        (current.commit === own?.to && commit === own.from))
        ? current
        : { commit, xml },
    );
  }, [commit, xml, dirty, own]);
  return [diagram, setDiagram];
}

/**
 * The compile of the commit the editor loaded: the ref's compile while it is that commit, else
 * that commit's own (by commit id), so a ref that moved on while changes are unsaved does not
 * change what the working copy is compared with. The ref's compile until a diagram is loaded.
 */
function useLoadedCompiled(
  head: Compiled | undefined,
  commit: string | undefined,
): Compiled | undefined {
  const moved = commit !== undefined && head !== undefined && head.commit !== commit;
  // The ref's compile of that commit, kept while the commit's own compile loads.
  const seen = useRef<Compiled | undefined>(undefined);
  if (head !== undefined && head.commit === commit) seen.current = head;
  const own = useQuery({ ...compiledQuery(commit ?? ""), enabled: moved });
  if (commit === undefined || !moved) return head;
  if (own.data?.commit === commit) return own.data;
  return seen.current?.commit === commit ? seen.current : undefined;
}

/**
 * The new diagram of a process without BPMN and without steps (`diagramEntry` "create"), decided
 * once per page, once `files` (the loaded commit's) are there: a commit by someone else meanwhile
 * never swaps the drawing under the user's hands. Only its path moves, when "Aktualisieren" finds
 * it taken on the new head (`moved`). The page drops it once its first commit is the
 * loaded one (`committedDiagram`).
 */
function useNewDiagram(
  model: CompanyModel | undefined,
  process: Process | undefined,
  files: ExistingFiles | undefined,
  /** Where a rebase moved it (`rebasedDiagramPath`), when not where it was decided. */
  moved: string | undefined,
): NewDiagram | undefined {
  const decided = useRef<{ readonly diagram: NewDiagram | undefined }>(undefined);
  if (decided.current === undefined && model !== undefined && process !== undefined) {
    if (diagramEntry(process) !== "create") decided.current = { diagram: undefined };
    else if (files !== undefined) {
      decided.current = { diagram: newDiagram(process, model, APP_VERSION, files) };
    }
  }
  const diagram = decided.current?.diagram;
  return useMemo(
    () => (diagram === undefined || moved === undefined ? diagram : { ...diagram, path: moved }),
    [diagram, moved],
  );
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

/** The save bar's chips: one per kind of change, with its count. */
const CHANGE_CHIPS = [
  ["processEdit.save.tasksAdded", "tasksAdded"],
  ["processEdit.save.tasksRemoved", "tasksRemoved"],
  ["processEdit.save.tasksRenamed", "tasksRenamed"],
  ["processEdit.save.tasksRetyped", "tasksRetyped"],
  ["processEdit.save.linksChanged", "links"],
] as const;

/**
 * The save bar (ProcessEdit designs): `●` and the unsaved count with a neutral chip per kind
 * (tasks drawn, deleted, renamed, retyped; links changed) and for the links the save removes
 * (steps of deleted tasks, mappings of deleted lanes), then the live check chips of the working
 * copy (as the Editor's diagnostics panel: new errors, new and fixed findings), `Strg S`,
 * "Verwerfen" and "Speichern" (primary; where the page saves, `processSaveMode`; off while the
 * live check has a new error). A drawing change the counts do not cover (shapes moved, flows
 * redrawn) says "Ungespeicherte Änderungen am Diagramm" instead of a number.
 */
function SaveBar(props: {
  readonly dirty: boolean;
  readonly drawingDirty: boolean;
  /** A new diagram (web-process-new-diagram): unsaved until its first save. */
  readonly created: boolean;
  /** Something to discard: the user changed something (a new diagram's template is not). */
  readonly touched: boolean;
  readonly counts: UnsavedCounts;
  readonly removedLinks: number;
  readonly findings: LiveFindings | undefined;
  readonly saves: boolean;
  readonly canSave: boolean;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const { counts } = props;
  const tasks = counts.tasksAdded + counts.tasksRemoved + counts.tasksRenamed + counts.tasksRetyped;
  const counted = counts.total > 0 && (!props.drawingDirty || tasks > 0);
  return (
    <section
      aria-label={t("processEdit.save.label")}
      className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-border bg-surface py-2.5 pr-3 pl-4"
    >
      {props.dirty ? (
        <>
          <span aria-hidden="true" className="text-text-2">
            ●
          </span>
          <b className="text-[13px]">
            {counted
              ? t("processEdit.save.unsavedCount", { count: counts.total })
              : props.created
                ? t("processEdit.save.newDiagram")
                : t(
                    props.drawingDirty
                      ? "processEdit.save.unsaved"
                      : "processEdit.save.unsavedLinks",
                  )}
          </b>
          {CHANGE_CHIPS.map(([label, kind]) =>
            counts[kind] > 0 ? (
              <Chip key={kind} tone="neutral">
                {t(label, { count: counts[kind] })}
              </Chip>
            ) : null,
          )}
          {props.removedLinks > 0 && (
            <Chip tone="neutral">
              {t("processEdit.save.linksRemoved", { count: props.removedLinks })}
            </Chip>
          )}
          {props.findings !== undefined && <FindingsSummary findings={props.findings} />}
        </>
      ) : (
        <span className="text-[13px] text-text-3">{t("processEdit.save.clean")}</span>
      )}
      <span className="flex-1" />
      {props.saves && (
        <span aria-hidden="true" className="font-mono text-text-muted text-xs">
          {t("editor.save.shortcut")}
        </span>
      )}
      <Button disabled={!props.dirty || !props.touched} onClick={props.onDiscard}>
        {t("processEdit.save.discard")}
      </Button>
      {props.saves && (
        <Button
          variant="primary"
          disabled={!props.canSave}
          aria-keyshortcuts="Control+S Meta+S"
          onClick={props.onSave}
        >
          {t("editor.save.action")}
        </Button>
      )}
    </section>
  );
}

/**
 * The save bar's live check (ProcessEdit designs, the Editor diagnostics panel's chips): new errors
 * (OK at 0; else the error chip, which says they block the save: the "no new errors" gate,
 * ADR-0021), then the new and the fixed findings when there are any.
 */
function FindingsSummary(props: { readonly findings: LiveFindings }) {
  const { t } = useTranslation();
  const { introduced, resolved, blocking } = props.findings;
  return (
    <>
      <span aria-hidden="true" className="h-5 w-px bg-border" />
      {blocking.length > 0 ? (
        <Chip tone="error">{t("processEdit.save.blocking", { count: blocking.length })}</Chip>
      ) : (
        <Chip tone="ok">{t("processEdit.save.newErrors", { count: 0 })}</Chip>
      )}
      {introduced.length > 0 && (
        <Chip tone="neutral">
          {t("processEdit.save.introduced", { number: introduced.length })}
        </Chip>
      )}
      {resolved.length > 0 && (
        <Chip tone="ok">{t("processEdit.save.resolved", { number: resolved.length })}</Chip>
      )}
    </>
  );
}

/** A neutral note in place of the save bar (as the Editor's): `surface-subtle`, a bold lead-in. */
function Note(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      <span className="flex-[1_1_360px]">{props.children}</span>
      {props.action}
    </div>
  );
}

/**
 * "Vorschlag #13 angelegt.": the save was answered after its dialog was closed, and the drawing or
 * the links changed meanwhile. The work stays here unsaved; the note's one action
 * opens the proposal's journey. The read-only note's look (ProcessEdit designs).
 */
function KeptProposalNote(props: {
  readonly kept: KeptProposal;
  readonly id: string;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  return (
    <Note
      action={
        <Button asChild>
          <Link
            to="/r/$ref/process/$id"
            params={{ ref: props.kept.ref, id: props.id }}
            search={otherRefSearch(props.currentRef, props.kept.ref)}
          >
            {t("processEdit.save.proposedKept.open")}
          </Link>
        </Button>
      }
    >
      <b className="text-text">
        {t("editor.save.proposedKept.label", { number: props.kept.number })}
      </b>{" "}
      {t("editor.save.proposedKept.text")}
    </Note>
  );
}

/**
 * "Sitzung beendet.": the session ended under unsaved work and the user chose "Weiter bearbeiten".
 * The work stays on the page; the note's one action opens the sign-in in a new tab, and
 * back here the page finds the new session (`useHeldSession`) and the note goes. The read-only
 * note's look (ProcessEdit designs).
 */
function SessionEndedNote() {
  const { t } = useTranslation();
  return (
    <Note
      action={
        <Button asChild>
          <Link to={LOGIN_PAGE_PATH} target="_blank" rel="noopener">
            {t("processEdit.sessionEnded.openSignIn")}
          </Link>
        </Button>
      }
    >
      <b className="text-text">{t("processEdit.sessionEnded.label")}</b>{" "}
      {t("processEdit.sessionEnded.note")}
    </Note>
  );
}

/**
 * "Prozess nicht mehr vorhanden.": the ref's head no longer has the process (its id renamed, or
 * deleted) while the page holds unsaved work. The work stays on the page until the user discards
 * it or leaves; the read-only note's look (ProcessEdit designs).
 */
function GoneNote(props: {
  readonly name: string;
  readonly currentRef: string;
  /** The save goes as a proposal onto the loaded commit (`goneSaveMode`); else nothing saves. */
  readonly proposes: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Note>
      <b className="text-text">{t("processEdit.gone.label")}</b>{" "}
      {t("processEdit.gone.text", { name: props.name, ref: refDisplayName(props.currentRef) })}{" "}
      {t(props.proposes ? "processEdit.gone.propose" : "processEdit.gone.noSave")}
    </Note>
  );
}

/**
 * Why the page is read-only, with the one action that helps: without the right to edit the
 * process, back to the journey; on a snapshot or commit id, to `main`.
 */
function ReadOnlyNote(props: {
  readonly reason: ProcessReadOnlyReason;
  readonly currentRef: string;
  readonly id: string;
  readonly department: string;
}) {
  const { t } = useTranslation();
  const switchRef = useRefNavigation();
  const refName = useRefName(props.currentRef);
  const lead = <b className="text-text">{t("processEdit.readOnly.label")}</b>;
  if (
    props.reason === "viewer" ||
    props.reason === "department" ||
    props.reason === "proposal" ||
    props.reason === "interview"
  ) {
    return (
      <Note
        action={
          <Button asChild>
            <Link to="/r/$ref/process/$id" params={{ ref: props.currentRef, id: props.id }}>
              {t("processEdit.page.toJourney")}
            </Link>
          </Button>
        }
      >
        {lead}{" "}
        {props.reason === "proposal"
          ? t("processEdit.readOnly.proposal")
          : props.reason === "interview"
            ? t("processEdit.readOnly.interview")
            : t("processEdit.readOnly.role", { department: props.department })}
      </Note>
    );
  }
  return (
    <Note
      action={
        <Button onClick={() => switchRef(DEFAULT_REF)}>{t("processEdit.readOnly.toMain")}</Button>
      }
    >
      {lead}{" "}
      <Trans
        i18nKey={
          props.reason === "commit"
            ? "processEdit.readOnly.commit"
            : props.reason === "demo"
              ? "processEdit.readOnly.demo"
              : "processEdit.readOnly.snapshot"
        }
        values={{ ref: refName }}
        components={{ ref: <span className="font-mono text-xs" /> }}
      />
    </Note>
  );
}

/**
 * The redraws of links that applied while the modeler had no diagram (`Editor`'s `redrawTask`):
 * they wait for its import, and once it is reported they are due.
 */
type PendingRedraws = "none" | "waiting" | "due";

/** The Diagramm panel (modeler or, read-only, the viewer) and the Verknüpfung panel. */
/** The diagram pane's least height (its height before it followed the drawing), in px. */
const DIAGRAM_PANE_MIN = 480;

/** The diagram pane's padding (`p-2`) and the BPMN legend row below the drawing, in px. */
const DIAGRAM_PANE_CHROME = 48;

function Editor(props: {
  /** The working copy's compile, else the loaded commit's: what the badges and the panel show. */
  readonly compiled: Compiled;
  readonly process: Process;
  /** The process as the loaded commit has it: the Expert source lines point into its files. */
  readonly loadedProcess: Process;
  readonly currentRef: string;
  readonly journey: ViewJourney | undefined;
  readonly diagram: LoadedDiagram | undefined;
  readonly fileState: { readonly loading: boolean; readonly error: unknown };
  readonly writable: boolean;
  readonly links: LinkWorkingCopy;
  readonly initialTask: string | undefined;
  /** Every selection the user makes, for `?task=`. */
  readonly onTaskChange: (task: string | null) => void;
  /**
   * The session is lost (`useHeldSession`): the selection stays out of the URL until it is back.
   * Every navigation runs the `/r/$ref` guard, which asks for the session again; without one it
   * opens the sign-in past every blocker, and another user's answer would refill the session query.
   */
  readonly holdTask: boolean;
  /** The modeler's handle, kept by the page for the save. */
  readonly modelerRef: RefObject<BpmnModelerHandle | null>;
  readonly onChange: (change: BpmnModelerChange) => void;
  /** The drawing as parsed, after every change (the save bar's counts). */
  readonly onDrawing: (drawing: Drawing | undefined) => void;
  /** Kept by the page, whose save waits for them. */
  readonly redraws: PendingRedraws;
  readonly onRedraws: (redraws: PendingRedraws) => void;
}) {
  const { compiled, process, journey, diagram, links } = props;
  // The diagram pane follows the drawing's lanes (`useBpmnPane`): 480 px at least, as it was,
  // and ends above the window's fold, where the wheel and the palette work on the diagram.
  const pane = useBpmnPane(diagram?.xml, {
    min: DIAGRAM_PANE_MIN,
    chrome: DIAGRAM_PANE_CHROME,
    fold: true,
  });
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const modeler = useRef<BpmnModelerHandle>(null);
  // The page saves through the same modeler.
  useImperativeHandle(
    props.modelerRef,
    (): BpmnModelerHandle => ({
      saveXML: async (options) => {
        if (modeler.current === null) throw new Error("no diagram is loaded");
        return modeler.current.saveXML(options);
      },
      scrollTo: (id) => modeler.current?.scrollTo(id) ?? false,
      focusCanvas: () => modeler.current?.focusCanvas() ?? false,
      zoom: (step) => modeler.current?.zoom(step) ?? false,
      fit: () => modeler.current?.fit() ?? false,
      zoomLevel: () => modeler.current?.zoomLevel(),
      isLoaded: () => modeler.current?.isLoaded() ?? false,
      elementType: (id) => modeler.current?.elementType(id),
      retypeTask: (id, type) => modeler.current?.retypeTask(id, type) ?? false,
    }),
    [],
  );
  // The modeler's zoom for the Diagramm panel's controls; unknown until it reports one.
  const [zoom, setZoom] = useState<number>();
  const system = useRef<HTMLButtonElement>(null);
  const [selection, setSelectionState] = useState<string | null>(props.initialTask ?? null);
  // `?task=` follows the selection (a replace navigation, so a reload or a shared link keeps it).
  // `urlTask` is the value the URL has or is about to have; `written` the values this editor wrote
  // that the route has not handed back yet, in order, so they are not taken for a new deep link
  // (which selects and scrolls).
  const urlTask = useRef(props.initialTask);
  const written = useRef<(string | undefined)[]>([]);
  const { onTaskChange, holdTask } = props;
  const writeTask = useCallback(
    (task: string | undefined) => {
      if (task === urlTask.current) return;
      urlTask.current = task;
      written.current.push(task);
      onTaskChange(task ?? null);
    },
    [onTaskChange],
  );
  const holding = useRef(holdTask);
  holding.current = holdTask;
  const setSelection = useCallback(
    (next: string | null) => {
      setSelectionState(next);
      if (!holding.current) writeTask(next ?? undefined);
    },
    [writeTask],
  );
  // A selection made while the URL was held goes there once the session is back.
  useEffect(() => {
    if (!holdTask) writeTask(selection ?? undefined);
  }, [holdTask, selection, writeTask]);
  const loaded = useRef(false);
  // Raised by every modeler change that leaves the drawing changed; 0 while it is as loaded.
  const [revision, setRevision] = useState(0);
  const drawingDirty = useRef(false);
  // The modeler kept its import source over a move of the loaded commit: its drawing is not the
  // loaded one, also with everything undone, so it is read like a changed one.
  const offBase = diagram?.base !== undefined;
  const offBaseRef = useRef(offBase);
  offBaseRef.current = offBase;
  useEffect(() => {
    if (offBase) setRevision((current) => current + 1);
  }, [offBase]);
  // A live read leaves an open label edit open: else the read 200 ms after appending a task ends
  // its label edit while the user still types the name.
  const readDrawing = useCallback(
    async (): Promise<string | undefined> => modeler.current?.saveXML({ keepLabelEdit: true }),
    [],
  );
  const drawing = useDrawing(diagram?.xml, revision, readDrawing, diagram?.base);
  // The working copy's `.bpmn` follows the drawing, so its compile (badges, coverage, findings)
  // does too; the parsed drawing tells the links the save removes. A modeler change not read yet
  // (`revision` ahead of the drawing's) holds the live check back.
  const { drawing: sendDrawing } = links;
  const drawingPending = revision !== (drawing?.revision ?? 0);
  useEffect(() => {
    sendDrawing({
      xml: drawing?.xml,
      document: drawing?.document,
      base: drawing?.base,
      pending: drawingPending,
    });
  }, [sendDrawing, drawing, drawingPending]);
  // The page counts the unsaved changes from the parsed drawing (the save bar).
  const { onDrawing } = props;
  useEffect(() => onDrawing(drawing), [drawing, onDrawing]);

  // A new `?task=` (another deep link while the page is open) selects and scrolls again; one this
  // editor wrote for the selection does not.
  const { initialTask } = props;
  useEffect(() => {
    const own = written.current.indexOf(initialTask);
    if (own !== -1) {
      written.current.splice(0, own + 1);
      return;
    }
    written.current = [];
    urlTask.current = initialTask;
    if (initialTask === undefined) return;
    setSelectionState(initialTask);
    if (loaded.current) modeler.current?.scrollTo(initialTask);
  }, [initialTask]);

  const tasks = useMemo(
    () =>
      journey === undefined ? undefined : bpmnTasks(journey, compiled.diagnostics, pt, technical),
    [journey, compiled.diagnostics, pt, technical],
  );
  // Per task, the link change to draw once the modeler has the diagram: its first load, or the
  // import after a language switch. `xml` is the diagram it was made on.
  const waitingRedraws = useRef(
    new Map<string, { calls: ProcessKey | null; wasCalling: boolean; xml: string }>(),
  );
  const modelerFailed = useRef(false);
  const { redraws, onRedraws } = props;
  // "Verwerfen" and "Fassung aus <ref>" mount a new editor: nothing waits there.
  useEffect(() => () => onRedraws("none"), [onRedraws]);
  const { onChange } = props;
  const change = useCallback(
    (next: BpmnModelerChange) => {
      // The first answer after an import: the diagram is there, so the deep link can scroll.
      if (!loaded.current) {
        loaded.current = true;
        if (selection !== null) modeler.current?.scrollTo(selection);
      }
      modelerFailed.current = false;
      if (waitingRedraws.current.size > 0 && modeler.current?.isLoaded() === true) onRedraws("due");
      drawingDirty.current = next.dirty;
      setRevision((current) => (next.dirty || offBaseRef.current ? current + 1 : 0));
      onChange(next);
    },
    [onChange, onRedraws, selection],
  );
  // No diagram comes: the links are saved without a drawing, as for a file without one.
  const failed = useCallback(() => {
    modelerFailed.current = true;
    waitingRedraws.current.clear();
    onRedraws("none");
  }, [onRedraws]);
  const highlighted = useMemo(() => (selection === null ? [] : [selection]), [selection]);

  // "Neues Werkzeug…": the task the dialog is open for, and the tools still applying (their
  // names, until the working copy's compile has them).
  const [newToolTask, setNewToolTask] = useState<string | null>(null);
  const [newTools, setNewTools] = useState<Readonly<Record<string, string>>>({});
  // Applied (the compile names them now), refused or dropped: none is applying any more.
  useEffect(() => {
    if (!links.applying) setNewTools((tools) => (Object.keys(tools).length === 0 ? tools : {}));
  }, [links.applying]);
  const options = useMemo(() => {
    const options = linkOptions(compiled.model, locale);
    const applying = Object.entries(newTools)
      .filter(([key]) => !options.systems.some((option) => option.key === key))
      .map(([key, name]) => ({
        key: key as LandscapeKey,
        label: name,
        path: dslPath(key),
        local: true as const,
      }));
    return applying.length === 0
      ? options
      : { ...options, systems: [...options.systems, ...applying] };
  }, [compiled.model, locale, newTools]);
  // The `.bpmn` a link change plans and compiles against: the drawing, when it changed.
  const bpmnForLinks = useCallback(
    async () => (drawingDirty.current || offBaseRef.current ? readDrawing() : undefined),
    [readDrawing],
  );

  // The unlinked-task navigation: select, scroll into view, then focus the System field. It
  // walks the drawing as it is, so a task drawn in this session is not forgotten; before the
  // drawing is read, the compile's coverage.
  const coverage =
    drawing === undefined
      ? compiled.bpmnCoverage.find((entry) => entry.process === process.key)
      : processCoverage(process, drawing.document);
  const focusSystem = useRef(false);
  useEffect(() => {
    if (!focusSystem.current) return;
    focusSystem.current = false;
    system.current?.focus();
  });
  const navigate = (direction: 1 | -1) => {
    const id = unlinkedNeighbour(
      coverage?.unmapped ?? [],
      drawing?.tasks ?? [],
      selection,
      direction,
    );
    if (id === undefined) return;
    focusSystem.current = true;
    setSelection(id);
    modeler.current?.scrollTo(id);
  };

  // A step's link to a process applied: its task is drawn as a call activity, or as before
  // (`redrawForCalls`), as one command of the modeler. Without a canvas nothing is drawn; a canvas
  // still loading its diagram draws it afterwards.
  // `typesBefore`: per task, what a cleared link gives back; gone with the drawing ("Verwerfen").
  const typesBefore = useRef(new Map<string, BpmnTaskType>());
  const redrawTask = (id: string, calls: ProcessKey | null, wasCalling: boolean) => {
    const waiting = waitingRedraws.current.get(id);
    const loading = modeler.current?.isLoaded() !== true;
    if (loading || waiting !== undefined) {
      if (diagram === undefined || !drawable || modelerFailed.current) return;
      // Several changes of one task count as one, from the first one's link to the last one's.
      waitingRedraws.current.set(id, {
        calls,
        wasCalling: waiting?.wasCalling ?? wasCalling,
        xml: diagram.xml,
      });
      if (loading) onRedraws("waiting");
      return;
    }
    const redraw = redrawForCalls({
      current: modeler.current?.elementType(id),
      before: typesBefore.current.get(id),
      calls,
      wasCalling,
      loaded: {
        type: drawing?.loaded?.flowNodes.find((node) => node.id === id)?.type,
        calls: props.loadedProcess.steps.find((other) => other.id === id)?.calls,
      },
    });
    if (redraw.before !== undefined) typesBefore.current.set(id, redraw.before);
    if (redraw.type !== undefined) modeler.current?.retypeTask(id, redraw.type);
  };

  // After the import's own render, not in its report: the modeler counts a command as the user's
  // only from then on (`BpmnModelerHandle.retypeTask`).
  const drawWaiting = useRef(() => {});
  drawWaiting.current = () => {
    const waiting = [...waitingRedraws.current];
    waitingRedraws.current.clear();
    for (const [id, { calls, wasCalling, xml }] of waiting) {
      // Another version of the diagram ("Aktualisieren") keeps its own drawing (ADR-0025).
      if (xml === diagram?.xml) redrawTask(id, calls, wasCalling);
    }
  };
  useEffect(() => {
    if (redraws !== "due") return;
    onRedraws("none");
    drawWaiting.current();
  }, [redraws, onRedraws]);

  const drawable = diagram !== undefined && hasDiagramInterchange(diagram.xml);
  let canvas: ReactNode;
  if (diagram === undefined) {
    canvas = (
      <StateMessage
        loading={props.fileState.loading}
        error={props.fileState.error}
        step="model"
        currentRef={props.currentRef}
      />
    );
  } else if (!drawable) {
    canvas = (
      <>
        <PanelMessage>{t("processEdit.diagram.noDrawing")}</PanelMessage>
        <TaskList
          drawing={drawing}
          process={process}
          selection={selection}
          technical={technical}
          onSelect={setSelection}
        />
      </>
    );
  } else if (props.writable) {
    canvas = (
      <Suspense
        fallback={
          <PanelMessage>
            <span role="status">{t("processEdit.diagram.loading")}</span>
          </PanelMessage>
        }
      >
        <ProcessModeler
          ref={modeler}
          xml={diagram.xml}
          {...(tasks === undefined ? {} : { tasks })}
          selection={selection}
          onSelect={setSelection}
          onChange={change}
          onError={failed}
          onZoomChange={setZoom}
          label={t("processEdit.diagram.editLabel", { name: process.name })}
          exporterVersion={APP_VERSION}
          minFitZoom={READABLE_ZOOM}
        />
      </Suspense>
    );
  } else {
    canvas = (
      <BpmnView
        xml={diagram.xml}
        {...(tasks === undefined ? {} : { tasks })}
        highlighted={highlighted}
        onTaskSelect={setSelection}
        label={t("processEdit.diagram.label", { name: process.name })}
      />
    );
  }

  const step =
    selection === null ? undefined : process.steps.find((candidate) => candidate.id === selection);
  const node = selection === null ? undefined : drawing?.nodes.get(selection);
  const lane = selection === null ? undefined : drawing?.lanes.get(selection);
  const unlinked = coverage === undefined ? 0 : coverage.unmapped.length;
  const taskName = (id: string) =>
    drawing?.task(id)?.name ??
    process.steps.find((other) => other.id === id)?.name ??
    (technical ? id : t("processEdit.link.unnamed"));
  // A new tool of the process's department, linked to the task in the same apply (ADR-0003: it
  // raises C4V-LOC-001 and enters the shadow-IT review), of the dialog's Art.
  const createTool = (task: string, name: string, kind: LocalToolKind) => {
    setNewToolTask(null);
    const value =
      links.pending[task] ?? stepLinkValue(process.steps.find((other) => other.id === task));
    const batch = newToolBatch(
      { op: "linkStep", process: process.key, step: task },
      process.department,
      name,
      newToolId(name, compiled.model, process.department),
      kind,
    );
    setNewTools((tools) => ({ ...tools, [batch.link.system]: name }));
    links.applyNewTool(
      batch,
      nextStepLinkValue(value, { system: batch.link.system }),
      bpmnForLinks,
    );
  };
  let body: ReactNode;
  if (selection !== null && (step !== undefined || node?.task === true)) {
    const value = links.pending[selection] ?? stepLinkValue(step);
    body = (
      <TaskLinks
        key={selection}
        id={selection}
        task={drawing?.task(selection)}
        laneChain={drawing?.laneChain(selection) ?? []}
        compiled={compiled}
        process={process}
        writable={props.writable}
        technical={technical}
        options={options}
        value={value}
        onChange={(fields, next) => {
          const { calls } = fields;
          links.apply(
            { op: "linkStep", process: process.key, step: selection, ...fields },
            next,
            bpmnForLinks,
            calls === undefined
              ? undefined
              : () => redrawTask(selection, calls, value.calls !== undefined),
          );
        }}
        refusal={links.refusals.get(selection)}
        systemRef={system}
        {...(props.writable ? { onNewTool: () => setNewToolTask(selection) } : {})}
        source={props.loadedProcess.steps.find((other) => other.id === selection)?.provenance}
        currentRef={props.currentRef}
      />
    );
  } else if (selection !== null && lane !== undefined && drawing !== undefined) {
    const pending = links.pendingLanes[selection];
    const performer =
      pending === undefined
        ? process.lanes.find((other) => other.id === selection)?.performer
        : (pending ?? undefined);
    body = (
      <LaneLinks
        key={selection}
        lane={lane}
        compiled={compiled}
        writable={props.writable}
        technical={technical}
        options={options}
        value={performer}
        onChange={(next) =>
          links.applyLane(
            { op: "setLanePerformer", process: process.key, lane: selection, performer: next },
            bpmnForLinks,
          )
        }
        tasks={laneTasks(drawing, process, selection).length}
        refusal={links.refusals.get(selection)}
        source={props.loadedProcess.lanes.find((other) => other.id === selection)?.provenance}
        currentRef={props.currentRef}
      />
    );
  } else {
    body = (
      <ProcessLinks
        process={process}
        coverage={coverage}
        writable={props.writable}
        refusal={links.refusals.get(process.key)}
        technical={technical}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Panel
        aria-label={t("processEdit.diagram.title")}
        title={t("processEdit.diagram.title")}
        lead={
          coverage === undefined || coverage.total === 0 ? undefined : (
            <>
              <CoverageChip total={coverage.total} mapped={coverage.mapped.length} />
              {props.writable && unlinked > 0 && (
                <>
                  <Button
                    size="icon"
                    className="size-9"
                    aria-label={t("processEdit.diagram.previousUnlinked")}
                    onClick={() => navigate(-1)}
                  >
                    <ChevronLeftIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                  <Button
                    size="icon"
                    className="size-9"
                    aria-label={t("processEdit.diagram.nextUnlinked")}
                    onClick={() => navigate(1)}
                  >
                    <ChevronRightIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
                  </Button>
                </>
              )}
            </>
          )
        }
        actions={
          props.writable && drawable ? (
            <ZoomControls
              zoom={zoom}
              onZoom={(step) => modeler.current?.zoom(step)}
              onFit={() => modeler.current?.fit()}
            />
          ) : undefined
        }
        className="flex-[999_1_600px]"
      >
        <div
          ref={pane.ref}
          className="p-2"
          {...(drawable || diagram === undefined ? { style: { height: pane.height } } : {})}
        >
          {canvas}
        </div>
      </Panel>
      <aside
        aria-label={t("processEdit.link.title")}
        className="min-w-0 max-w-[360px] flex-[1_1_360px] rounded-xl border border-border bg-surface"
      >
        <div className="border-border border-b px-4 py-3">
          <h2 className="font-semibold text-base">{t("processEdit.link.title")}</h2>
        </div>
        <div className="flex flex-col gap-3.5 p-4">
          {body}
          <span role="status" className="sr-only">
            {links.applying ? t("processEdit.link.applying") : ""}
          </span>
        </div>
      </aside>
      <NewToolDialog
        open={newToolTask !== null}
        department={nameOf(compiled.model, process.department)}
        task={newToolTask === null ? "" : taskName(newToolTask)}
        onCreate={(name, kind) => newToolTask !== null && createTool(newToolTask, name, kind)}
        onClose={() => setNewToolTask(null)}
        onReturnFocus={() => system.current?.focus()}
      />
    </div>
  );
}

/**
 * The previous or next unlinked task from `selection` (wrapping around), in the drawing's step
 * order (`order`); tasks the order lacks follow it in `unmapped`'s order.
 */
export function unlinkedNeighbour(
  unmapped: readonly string[],
  order: readonly string[],
  selection: string | null,
  direction: 1 | -1,
): string | undefined {
  if (unmapped.length === 0) return undefined;
  const position = new Map(order.map((id, index) => [id, index]));
  const rank = (id: string) => position.get(id) ?? order.length + Math.max(0, unmapped.indexOf(id));
  const sorted = [...unmapped].sort((a, b) => rank(a) - rank(b));
  const first = direction === 1 ? sorted[0] : sorted.at(-1);
  if (selection === null) return first;
  const here = rank(selection);
  const next =
    direction === 1
      ? sorted.find((id) => rank(id) > here)
      : [...sorted].reverse().find((id) => rank(id) < here);
  return next ?? first;
}

/**
 * A `.bpmn` without a drawing lists its tasks instead of the canvas (ADR-0025: its links are
 * edited without the canvas, and its `.bpmn` is never written); each selects its task. Below them
 * "Lanes und Pools" lists its pools and lanes (`Drawing.lanes`) in the same rows, with the kind as
 * a neutral chip; each opens the lane panel, which sets who works there (`setLanePerformer`).
 */
function TaskList(props: {
  readonly drawing: Drawing | undefined;
  readonly process: Process;
  readonly selection: string | null;
  readonly technical: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { drawing } = props;
  if (drawing === undefined) return null;
  const lanes = [...drawing.lanes.values()];
  if (drawing.tasks.length === 0 && lanes.length === 0) return null;
  const row = (
    id: string,
    name: string | undefined,
    chip: (selected: boolean) => ReactNode,
    unnamed = t("processEdit.link.unnamed"),
  ) => {
    const selected = props.selection === id;
    return (
      <li key={id}>
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => props.onSelect(id)}
          className={cn(
            "flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-[13px] text-text hover:bg-surface-subtle",
            selected && "bg-accent-tint hover:bg-accent-tint",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {name ?? (props.technical ? id : unnamed)}
            {props.technical && name !== undefined && (
              <span className="ml-2 font-mono text-text-muted text-xs">{id}</span>
            )}
          </span>
          {chip(selected)}
        </button>
      </li>
    );
  };
  return (
    <div className="flex flex-col gap-1 px-2 pb-2">
      {drawing.tasks.length > 0 && (
        <>
          <Label className="px-2 pt-1 pb-0.5">{t("processEdit.diagram.tasks")}</Label>
          <ul
            aria-label={t("processEdit.diagram.tasks")}
            className="m-0 flex list-none flex-col p-0"
          >
            {drawing.tasks.map((id) => {
              const linked = props.process.steps.some((step) => step.id === id);
              return row(id, drawing.task(id)?.name, (selected) => (
                // The selected row's `accent-tint` is the info chip's own fill: there the info
                // chip sits on `surface`, in its info text colour.
                <Chip
                  tone={linked ? "ok" : "info"}
                  className={cn("py-0.5", selected && !linked && "bg-surface")}
                >
                  {t(linked ? "processEdit.link.linked" : "processEdit.link.unlinked")}
                </Chip>
              ));
            })}
          </ul>
        </>
      )}
      {lanes.length > 0 && (
        <>
          <Label className="px-2 pt-1 pb-0.5">{t("processEdit.diagram.lanes")}</Label>
          <ul
            aria-label={t("processEdit.diagram.lanes")}
            className="m-0 flex list-none flex-col p-0"
          >
            {lanes.map((lane) =>
              row(
                lane.id,
                lane.name,
                () => (
                  <Chip className="py-0.5">
                    {t(lane.pool ? "processEdit.lane.pool" : "processEdit.lane.lane")}
                  </Chip>
                ),
                t(lane.pool ? "bpmn.unnamedKind.pool" : "bpmn.unnamedKind.lane"),
              ),
            )}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * The Diagramm panel's zoom controls (ProcessEdit designs): "Verkleinern", the zoom in
 * percent, "Vergrößern" and "Einpassen", through the modeler's handle. Off until the modeler
 * reports its zoom (its diagram is loaded).
 */
function ZoomControls(props: {
  readonly zoom: number | undefined;
  readonly onZoom: (step: 1 | -1) => void;
  readonly onFit: () => void;
}) {
  const { t } = useTranslation();
  const off = props.zoom === undefined;
  return (
    <div className="inline-flex items-center gap-1.5">
      <Button
        size="icon"
        className="size-9"
        aria-label={t("processEdit.diagram.zoomOut")}
        title={t("processEdit.diagram.zoomOut")}
        disabled={off}
        onClick={() => props.onZoom(-1)}
      >
        <MinusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </Button>
      <span className="min-w-11 whitespace-nowrap text-center text-[13px] text-text-3">
        {props.zoom === undefined
          ? ""
          : t("processEdit.diagram.zoomLevel", { percent: Math.round(props.zoom * 100) })}
      </span>
      <Button
        size="icon"
        className="size-9"
        aria-label={t("processEdit.diagram.zoomIn")}
        title={t("processEdit.diagram.zoomIn")}
        disabled={off}
        onClick={() => props.onZoom(1)}
      >
        <PlusIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
      </Button>
      <Button className="min-h-9 gap-1.5 px-2.5" disabled={off} onClick={props.onFit}>
        <svg
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
        </svg>
        {t("processEdit.diagram.fit")}
      </Button>
    </div>
  );
}

/**
 * The Diagramm panel's coverage chip (ProcessEdit designs): OK when every BPMN task is linked to a
 * step, else info with the 12px info-circle icon (`SeverityIcon`, 6px gap) and the count of
 * unlinked tasks. It reads the working copy's compile.
 */
function CoverageChip(props: { readonly total: number; readonly mapped: number }) {
  const { t } = useTranslation();
  const unlinked = props.total - props.mapped;
  return unlinked === 0 ? (
    <Chip tone="ok">
      {t("processEdit.diagram.coverageAll", { total: props.total, mapped: props.mapped })}
    </Chip>
  ) : (
    <Chip tone="info" className="inline-flex items-center gap-1.5">
      <SeverityIcon severity="info" />
      {t("processEdit.diagram.coverageMissing", { count: unlinked })}
    </Chip>
  );
}
