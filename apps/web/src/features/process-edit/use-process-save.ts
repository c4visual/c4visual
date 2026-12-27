/**
 * The save of the process editor around its dialog (`ProcessSaveDialog`): one dialog per
 * "Speichern", what it prepares, and what an answer does to the page. An answer may come after
 * the dialog was closed and the user went on editing, so it is compared with the page as it is then
 * (`saveAnswer`): with nothing changed since the page leaves for the journey; else the page
 * stays with the newer work unsaved, a proposal gets a note, and a commit of its own moves the page
 * there as the rebase's "Meine Fassung" does.
 */
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import type { LastLineAnswer, ProcessKey } from "@c4visual/model";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { useAudience } from "../../preferences/audience-provider";
import type { Compiled } from "../views/compiled";
import type { HeldSession } from "./held-session";
import type { LinkWorkingCopy } from "./link-working-copy";
import {
  movedToOwnCommit,
  ownCommitAnswered,
  ownCommitSettled,
  type PageDiagram,
  type PageDiagramChange,
} from "./loaded-diagram";
import type { NewDiagram } from "./new-diagram";
import type { KeptProposal } from "./page-notes";
import { type SaveSnapshot, saveAnswer } from "./save";
import type { ProcessSaved } from "./save-dialog";
import {
  type PreparedProcessSave,
  type ProcessSavePreparation,
  prepareProcessSave,
} from "./save-prepare";

export interface ProcessSaveInput {
  readonly currentRef: string;
  readonly process: ProcessKey;
  /** Where the `.bpmn` is, or goes for a new diagram. */
  readonly bpmnFile: string | undefined;
  /** The new diagram, until its first commit. */
  readonly created: NewDiagram | undefined;
  readonly page: PageDiagram;
  readonly update: (change: PageDiagramChange) => void;
  readonly links: LinkWorkingCopy;
  /** The loaded commit's compile. */
  readonly loadedCompiled: Compiled | undefined;
  /** The ref's head. */
  readonly head: string | undefined;
  /** The drawing differs from the loaded one. */
  readonly drawingDirty: boolean;
  /** The drawing a save writes: the modeler's, when it changed. */
  readonly readDrawing: () => Promise<string | undefined>;
  /** Raised by every report of the modeler. */
  readonly drawingVersion: RefObject<number>;
  readonly session: Pick<HeldSession, "lost" | "check" | "release">;
  /** Everything is saved: the page leaves for the journey. */
  readonly leave: (saved: ProcessSaved) => void;
}

export interface ProcessSave {
  /** The dialog's opening, raised for each; `undefined`: it is closed. */
  readonly opening: number | undefined;
  /** Whether the dialog is open now, also between two renders. */
  readonly isOpen: () => boolean;
  readonly open: () => void;
  readonly close: () => void;
  readonly prepare: (answer?: LastLineAnswer) => Promise<ProcessSavePreparation>;
  readonly onSaved: (result: ProcessSaved, sent: PreparedProcessSave) => void;
  /** Everything is saved and the page leaves: the ref's new head is the user's own commit. */
  readonly saved: boolean;
  /** A proposal created while the user went on editing, until the next answer or "Verwerfen". */
  readonly kept: KeptProposal | undefined;
  readonly forgetKept: () => void;
  /** The save's status for screen readers. */
  readonly status: string | undefined;
}

/** What a prepared save was made from. */
interface PreparedFrom {
  readonly snapshot: SaveSnapshot;
  /** The modeler's reports then: unchanged, the drawing needs no second `saveXML`. */
  readonly version: number;
  /** The modeler it was read from: "Verwerfen" mounts another. */
  readonly generation: number;
}

export function useProcessSave(input: ProcessSaveInput): ProcessSave {
  const { currentRef, process, bpmnFile, created, page, update, links, loadedCompiled } = input;
  const { drawingDirty, readDrawing, drawingVersion, session, head } = input;
  const { diagram, ownCommit, generation } = page;
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();

  // An open dialog is the save in progress, its title typed and its preparation running.
  const [opening, setOpening] = useState<number>();
  const openings = useRef(0);
  const openNow = useRef(opening);
  openNow.current = opening;
  const isOpen = useCallback(() => openNow.current !== undefined, []);
  const open = useCallback(() => {
    openings.current += 1;
    setOpening(openings.current);
  }, []);
  const close = useCallback(() => setOpening(undefined), []);
  const [saved, setSaved] = useState(false);
  const [kept, setKept] = useState<KeptProposal>();
  const forgetKept = useCallback(() => setKept(undefined), []);
  const [status, setStatus] = useState<string>();

  // Each prepared save with what it was prepared from, for its answer.
  const snapshots = useRef(new WeakMap<PreparedProcessSave, PreparedFrom>());
  const { loaded: loadedFiles, files: workingFiles, documents, operations } = links;
  const prepare = useCallback(
    async (answer?: LastLineAnswer) => {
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
        process,
        bpmnFile,
        answer,
        loaded: loadedFiles,
        working: workingFiles,
        documents,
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
    },
    [
      generation,
      bpmnFile,
      loadedFiles,
      workingFiles,
      documents,
      loadedCompiled,
      process,
      readDrawing,
      drawingVersion,
      created,
      locale,
      audience,
      currentRef,
      operations,
    ],
  );

  // An answer reads the page as it is then.
  const latest = useRef({ diagram, links, drawingDirty, generation });
  latest.current = { diagram, links, drawingDirty, generation };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A commit answered while a link change is still applying: the answer is read again once the
  // change has applied, so `carry` takes it along (the move's reload drops a change still applying).
  const waiting = useRef<{ readonly result: ProcessSaved; readonly sent: PreparedProcessSave }>(
    undefined,
  );

  // A plain function of its render, on purpose: the dialog keeps the one of the click, so `created`,
  // `bpmnFile` and the session are those the save was sent with, while `latest` is the page at the
  // answer. Only an answer read again (`waiting`) uses the newest. Do not make it stable.
  const onSaved = (result: ProcessSaved, sent: PreparedProcessSave) => {
    // A save that went through although the page still had no session: someone signed in again
    // meanwhile. The page's own user is taken over here; another user only once the page leaves
    // (`session.release` in `settle`), so their role never closes the editor over newer work.
    if (session.lost) void session.check();
    waiting.current = undefined;
    const recorded = snapshots.current.get(sent);
    // An answer for another ref finds the page unmounted (it is keyed by ref and process).
    if (recorded === undefined || !mounted.current) return;
    const { snapshot, version } = recorded;
    if (latest.current.diagram?.commit !== snapshot.commit) return;
    // At once, before the drawing is read: the refetch of the saved ref may show the new head
    // before the page moves to it.
    const commit = result.commit;
    if (commit !== undefined) update(ownCommitAnswered({ from: snapshot.commit, to: commit }));
    // Without a modeler change since, the drawing is the one sent (as when the dialog stays open:
    // the page leaves at once); else it is read again.
    if (drawingVersion.current === version) {
      settle(result, sent, recorded, snapshot.drawing);
      return;
    }
    readDrawing().then(
      (drawing) => settle(result, sent, recorded, drawing),
      () => settle(result, sent, recorded, undefined, true),
    );
  };
  /** `unread`: the drawing changed and could not be read, so something did change. */
  const settle = (
    result: ProcessSaved,
    sent: PreparedProcessSave,
    from: PreparedFrom,
    drawing: string | undefined,
    unread = false,
  ) => {
    const { diagram: current, links: working, drawingDirty: drawn } = latest.current;
    if (!mounted.current || current === undefined) return;
    const answer = saveAnswer(from.snapshot, {
      ref: currentRef,
      commit: current.commit,
      operations: working.operations,
      applying: working.applying,
      drawing,
    });
    // An answer for a commit the page has moved off since (a rebase) changes nothing.
    if (answer === "ignore") return;
    if (answer === "done" && !unread) {
      close();
      setSaved(true);
      // Nothing is left to hold a lost session for: the page that opens next reads who saved.
      session.release();
      input.leave(result);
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
    // The page's own commit: only the link changes made after the submit apply again on it. They are
    // carried before the commit moves, in the same turn.
    close();
    setKept(undefined);
    working.carry(readDrawing, from.snapshot.operations);
    update(
      movedToOwnCommit({
        commit: result.commit,
        theirs: bpmnFile === undefined ? undefined : sent.files.get(bpmnFile),
        // The modeler the save read is still the one on screen (no "Verwerfen" since): the canvas is
        // the user's, also when the modeler reports no change (the saved drawing undone).
        keepsCanvas: drawn || from.generation === latest.current.generation,
        createdPath: created?.path,
      }),
    );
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
  // The ref's refetch caught up with the page's own commit: from here on a head at its parent is a
  // real move (a proposal rewound to it), not a late answer, and the page follows it as any other.
  useEffect(() => {
    if (ownCommit !== undefined && head === ownCommit.to && diagram?.commit === ownCommit.to) {
      update(ownCommitSettled);
    }
  }, [ownCommit, head, diagram?.commit, update]);

  return {
    opening,
    isOpen,
    open,
    close,
    prepare,
    onSaved,
    saved,
    kept,
    forgetKept,
    status,
  };
}
