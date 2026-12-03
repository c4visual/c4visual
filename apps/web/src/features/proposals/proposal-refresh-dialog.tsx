import {
  type RefreshVerdict as GateVerdict,
  hasConflictMarkers,
  type ProposalConflict,
  type RefreshConflicts,
} from "@c4visual/api-contract";
import type { Diagnostic } from "@c4visual/model";
import { type QueryKey, type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { ApiRequestError } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { diagnosticLabels } from "../diagnostics/render";
import { Chip } from "../views/ui/panel";
import { ConflictTextEditor } from "./conflict-text-editor";
import {
  type ConflictChoice,
  type ConflictState,
  type ConflictStates,
  carryOverWork,
  choiceHint,
  conflictChoices,
  conflictResolutions,
  conflictsLoadKey,
  headsMoved,
  initialStates,
  isCompileErrors,
  isEditedConflict,
  isEditedMergedFile,
  isValidUnicode,
  type MergedFileChoice,
  type MergedFileState,
  type MergedFileStates,
  mergedFileEdits,
  offerMergedFiles,
  type RefreshProblem,
  type RefreshSend,
  type RefreshVerdict,
  type RefreshWork,
  refreshVerdict,
  shownMergedFiles,
} from "./proposal-refresh";
import { CONFLICT_LABELS } from "./proposal-review";
import { problemValues } from "./proposal-text";
import { NewErrorList } from "./refresh-errors";

const MONO = "font-mono text-xs";

/**
 * How long the choices stay the same before the dialog asks for the gate's verdict: an edit in
 * the comparison asks once it pauses, not on every key.
 */
const PREVIEW_DELAY_MS = 400;

/** `value` once it has stayed the same for `delay` ms; the first value at once. */
function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * Which side the dialog's texts name: a proposal ("Fassung des Vorschlags", "nur im
 * Vorschlag geändert", `proposals.refresh.*`) or a scenario ("Fassung des Szenarios", "nur im
 * Szenario geändert", `scenarios.refresh.*`). The texts that name no side are the proposal's.
 */
export type RefreshSubjectKind = "proposal" | "scenario";

const SUBJECT_TEXTS = {
  proposal: "proposals.refresh",
  scenario: "scenarios.refresh",
} as const satisfies Record<RefreshSubjectKind, string>;

/** A subject's query, whatever its key: the dialog only reads its data. */
export type SubjectQuery<T> = UseQueryOptions<T, Error, T, QueryKey>;

/**
 * A query of the subject's own routes as the dialog's `SubjectQuery<T>`, checked to answer a `T`
 * (`subjectQuery<RefreshConflicts>()(proposalConflictsQuery(13))`). Only the types widen: the
 * key's precise type narrows what `queryFn` is handed, which is the key these options carry, and
 * the dialog only reads `T`'s fields of the answer.
 */
export function subjectQuery<T>() {
  return <D extends T, K extends QueryKey>(
    options: UseQueryOptions<D, Error, D, K>,
  ): SubjectQuery<T> => options as unknown as SubjectQuery<T>;
}

/**
 * What the dialog refreshes: a proposal from its target (`proposalRefreshSubject`) or a
 * scenario from `main` ("Aus main aktualisieren", `scenarioRefreshSubject`). The dialog loads the
 * conflicts and the gate's verdict through the subject's queries and reads every refusal as the
 * subject's (`problem`).
 */
export interface RefreshSubject {
  readonly kind: RefreshSubjectKind;
  /** "Vorschlag #13 aktualisieren", "Szenario erp-2027 aus main aktualisieren". */
  readonly title: string;
  /** The refreshed branch: `proposal/13`, `scenario/erp-2027`. */
  readonly ref: string;
  /** The ref brought in: the proposal's target, `main`. */
  readonly target: string;
  /** The merge base and the target head the page already knows, shown until the conflicts load. */
  readonly known?: { readonly mergeBase: string | null; readonly targetHead: string | null };
  /**
   * `GET …/conflicts` (loaded each time the dialog opens) or `GET …/refresh` (read fresh by the
   * press that opens the dialog).
   */
  readonly conflicts: SubjectQuery<RefreshConflicts>;
  /** The gate's verdict on what the dialog would send; `undefined` asks nothing. */
  readonly preview: (send: RefreshSend | undefined) => SubjectQuery<GateVerdict>;
  /** How a refusal of the subject's refresh, its preview or its conflicts reads. */
  readonly problem: (error: unknown) => RefreshProblem;
}

export interface RefreshDialogProps {
  readonly subject: RefreshSubject;
  readonly open: boolean;
  /**
   * "Abbrechen", Esc or a click outside (after "Verwerfen" when a choice changed), or a refusal
   * that reloads the page.
   */
  readonly onClose: () => void;
  /** Sends the refresh; resolves with the refusal that stays in the dialog, if any. */
  readonly onRefresh: (send: RefreshSend) => Promise<RefreshProblem | undefined>;
  /**
   * Loading the conflicts was refused in a way that reloads the page (the proposal was closed,
   * its branch, the scenario or the target is gone): the dialog closes, the note goes under the
   * header (a proposal) or into the banner (a scenario).
   */
  readonly onLoadProblem: (problem: RefreshProblem) => void;
  readonly pending: boolean;
}

/**
 * "Vorschlag #n aktualisieren" (1100px wide, existing Proposal design parts), and with
 * a scenario as its subject "Szenario <slug> aus main aktualisieren" (the same
 * layout and rules with "Fassung des Szenarios" and "nur im Szenario geändert"): the target is merged
 * into the proposal, one merge commit on its branch, no rebase. It loads the conflicts
 * (`GET …/conflicts`) each time it opens and lists per file "auf beiden Seiten geändert" (or the
 * conflict's kind) in a bordered box with "Fassung des Vorschlags | Fassung aus <Ziel> | Im
 * Vergleich bearbeiten" (the comparison is the default; a `.bpmn`, ADR-0025, and a file where a
 * side is a binary file or a symlink, only take a side), then, from the same answer, the files both
 * sides changed that git merges ("auf beiden Seiten geändert", wird zusammengeführt: `bothChanged`,
 * no choice), the proposal's other files ("nur im Vorschlag geändert", bleibt: `proposalOnly`) and
 * the files only the target changed ("nur in <Ziel> geändert", wird übernommen: `targetOnly`). An
 * edited text with conflict markers, or one that is not valid Unicode (a lone surrogate), is
 * refused here, before anything is sent. Once every file has a choice, the gate's verdict comes
 * from the server's dry run of the same body (`previewRefresh`): "Ergebnis geprüft gegen <Ziel>,
 * Stand <commit>" with "Keine neuen Fehler" (OK) or "n neue Fehler" (error) and a note naming them;
 * "Aktualisieren" waits while the gate refuses (no override, ADR-0021). Conflicts are not findings:
 * neutral chips, no severity colours.
 *
 * Edits of the merge result (ADR-0023 update 2026-11-16): each non-conflicted file a
 * blocking error points to (the preview's `editable`) gets the conflict's bordered box with
 * "Ergebnis der Zusammenführung | Im Vergleich bearbeiten"; an edit is sent as a resolution of
 * that path and the gate checks the edited result again. Such a file stays in the list while it
 * is edited, also after its error is gone, and leaves its row among the other files.
 *
 * Escape inside the comparison belongs to Monaco (its find, suggest, command and multi-cursor
 * widgets) or the textarea and never closes the dialog (`inEditor`). Once a choice or a text
 * differs from how the dialog opened, "Abbrechen", Escape and a click outside ask first
 * ("Entscheidungen verwerfen?", the shared `LeaveDialog`): closing drops them.
 *
 * New heads while the choices hold work (the conflicts asked again, after a reconnect or
 * "Konflikte neu laden", or a preview or refresh refused because a head moved) never reset the
 * dialog: it keeps the choices on the old heads, sends nothing, and says the state changed with
 * "Meine Entscheidungen behalten" (they carry over to the new heads, `carryOverWork`) and
 * "Verwerfen und neu laden" (after the `LeaveDialog`, the new heads' conflicts from the start).
 */
export function RefreshDialog(props: RefreshDialogProps) {
  const { t } = useTranslation();
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const cancel = () => {
    if (props.pending) return;
    if (changed) setAsking(true);
    else props.onClose();
  };
  return (
    <>
      <Dialog open={props.open} onOpenChange={(next) => !next && cancel()}>
        <DialogContent
          className="flex max-h-[calc(100dvh-108px)] w-[1100px] flex-col"
          onEscapeKeyDown={(event) => {
            if (inEditor(event.target)) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (inEditor(event.target)) event.preventDefault();
          }}
        >
          {props.open && (
            <RefreshDialogBody
              {...props}
              changed={changed}
              onCancel={cancel}
              onChanged={setChanged}
            />
          )}
        </DialogContent>
      </Dialog>
      <LeaveDialog
        open={asking}
        title={t("proposals.refresh.dialog.discard.title")}
        description={t("proposals.refresh.dialog.discard.description")}
        leaveLabel={t("proposals.refresh.dialog.discard.discard")}
        keepLabel={t("proposals.refresh.dialog.discard.keep")}
        keepFirst
        onLeave={() => {
          setAsking(false);
          props.onClose();
        }}
        onKeep={() => setAsking(false)}
      />
    </>
  );
}

/**
 * Where Escape and a pointer belong to the comparison, not to the dialog: the edit's box (Monaco
 * or the textarea, `data-surface`) and Monaco's widgets.
 */
const EDITOR = "[data-surface], .monaco-editor, .quick-input-widget, .context-view";

function inEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITOR) !== null;
}

/** What the body adds to the dialog's props: its "Abbrechen" and whether a choice changed. */
interface BodyProps extends RefreshDialogProps {
  /** Whether a choice or a text differs from how the dialog opened (`onChanged`'s last word). */
  readonly changed: boolean;
  /** "Abbrechen": asks first when a choice or a text changed. */
  readonly onCancel: () => void;
  /** Whether a choice or a text differs from how the dialog opened. */
  readonly onChanged: (changed: boolean) => void;
}

/** `files` without the conflicted paths: a conflict's own choice resolves those. */
function withoutPaths(
  files: MergedFileStates,
  conflicts: readonly ProposalConflict[],
): MergedFileStates {
  const conflicted = new Set(conflicts.map((conflict) => conflict.path));
  if (!Object.keys(files).some((path) => conflicted.has(path))) return files;
  return Object.fromEntries(Object.entries(files).filter(([path]) => !conflicted.has(path)));
}

/** The heads a conflicts answer is for: a new pair is a new merge. */
function headsOf(conflicts: RefreshConflicts): string {
  return `${conflicts.head}:${conflicts.targetHead}`;
}

function RefreshDialogBody(props: BodyProps) {
  const { t } = useTranslation();
  const { subject } = props;
  const conflicts = useQuery(subject.conflicts);
  // The conflicts the choices are made on. A later answer for other heads takes their place at
  // once while nothing changed; with work it waits for the user's choice (`moved`).
  const [accepted, setAccepted] = useState<RefreshConflicts | undefined>(undefined);
  const latest = conflicts.data;
  const shown =
    latest !== undefined &&
    (accepted === undefined || (!props.changed && headsOf(latest) !== headsOf(accepted)))
      ? latest
      : accepted;
  useEffect(() => {
    if (shown !== accepted) setAccepted(shown);
  }, [shown, accepted]);
  const moved = latest !== undefined && shown !== undefined && headsOf(latest) !== headsOf(shown);
  // The choices and texts of the flow on screen, carried over by "Meine Entscheidungen behalten"
  // to the flow of exactly the heads it was kept for: heads that take over on their own later
  // (nothing changed on screen) start afresh, never with choices the user undid since.
  const work = useRef<RefreshWork | undefined>(undefined);
  const [seed, setSeed] = useState<{ readonly heads: string; readonly work: RefreshWork }>();
  const [asking, setAsking] = useState(false);
  // A refusal of the conflicts themselves (`proposal_not_open`, `proposal_changed` when the
  // branch is gone, `ref_not_found`): a retry cannot succeed, so the page reloads with its note.
  // Network and unknown errors keep "Bitte versuchen Sie es noch einmal"; a head commit that is
  // gone (`proposal_head_missing`) says so and that an admin must restore the backup. A failed
  // reload under work never closes the dialog: the work stays, with the error and a retry.
  const onLoadProblem = useRef(props.onLoadProblem);
  onLoadProblem.current = props.onLoadProblem;
  const error = conflicts.error;
  const problemOf = useRef(subject.problem);
  problemOf.current = subject.problem;
  const keepsWork = useRef(false);
  keepsWork.current = props.changed && shown !== undefined;
  useEffect(() => {
    if (!(error instanceof ApiRequestError)) return;
    const problem = problemOf.current(error);
    if (problem.reload && !keepsWork.current) onLoadProblem.current(problem);
  }, [error]);
  const title = (
    <div className="border-border border-b px-[18px] py-3.5">
      <DialogTitle>{subject.title}</DialogTitle>
      <DialogDescription className="mt-1 text-text-2">
        <DialogText subject={subject} conflicts={shown} />
      </DialogDescription>
    </div>
  );
  if (shown === undefined) {
    return (
      <>
        {title}
        <p
          role={conflicts.isError ? "alert" : "status"}
          className="px-[18px] py-4 text-[13px] text-text-3"
        >
          {conflicts.isError
            ? t(conflictsLoadKey(conflicts.error))
            : t("proposals.refresh.dialog.loading")}
        </p>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onCancel}>{t("proposals.actions.cancel")}</Button>
        </div>
      </>
    );
  }
  const adopt = (carried: RefreshWork | undefined) => {
    if (latest === undefined) return;
    setSeed(carried === undefined ? undefined : { heads: headsOf(latest), work: carried });
    setAccepted(latest);
  };
  return (
    <>
      {title}
      {moved && (
        <div
          role="status"
          data-heads-moved
          className="mx-[18px] mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5"
        >
          <p className="min-w-0 flex-[1_1_360px] text-[13px] text-text-2 leading-[19px]">
            <Trans
              i18nKey="proposals.refresh.dialog.moved.text"
              values={{ ref: subject.ref, target: subject.target }}
              components={{ b: <b className="font-semibold text-text" /> }}
            />
          </p>
          <Button onClick={() => setAsking(true)}>
            {t("proposals.refresh.dialog.moved.discard")}
          </Button>
          <Button variant="primary" onClick={() => adopt(work.current)}>
            {t("proposals.refresh.dialog.moved.keep")}
          </Button>
        </div>
      )}
      {conflicts.isError && (
        <div
          role="alert"
          data-reload-failed
          className="mx-[18px] mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5"
        >
          <p className="min-w-0 flex-[1_1_360px] text-[13px] text-text-2 leading-[19px]">
            <Trans
              i18nKey="proposals.refresh.dialog.reloadError"
              components={{ b: <b className="font-semibold text-text" /> }}
            />
          </p>
          <Button disabled={conflicts.isFetching} onClick={() => void conflicts.refetch()}>
            {t("proposals.refresh.dialog.retry")}
          </Button>
        </div>
      )}
      <ResolveFlow
        key={headsOf(shown)}
        {...props}
        conflicts={shown}
        outdated={moved}
        seed={seed?.heads === headsOf(shown) ? seed.work : undefined}
        work={work}
        reloadConflicts={() => void conflicts.refetch()}
        loadNewHeads={async () => {
          const answer = await conflicts.refetch();
          return answer.isError ? "failed" : answer.data;
        }}
      />
      <LeaveDialog
        open={asking}
        title={t("proposals.refresh.dialog.discard.title")}
        description={t("proposals.refresh.dialog.discard.reloadDescription")}
        leaveLabel={t("proposals.refresh.dialog.discard.discard")}
        keepLabel={t("proposals.refresh.dialog.discard.keep")}
        keepFirst
        onLeave={() => {
          setAsking(false);
          adopt(undefined);
        }}
        onKeep={() => setAsking(false)}
      />
    </>
  );
}

/**
 * "main wird in den Vorschlag übernommen: ein Merge-Commit auf proposal/13, kein Rebase. …", or
 * for a scenario "main wird in das Szenario übernommen: ein Merge-Commit auf scenario/<slug>, …".
 */
function DialogText(props: {
  readonly subject: RefreshSubject;
  readonly conflicts: RefreshConflicts | undefined;
}) {
  const { subject, conflicts } = props;
  const texts = SUBJECT_TEXTS[subject.kind];
  const base = conflicts?.mergeBase ?? subject.known?.mergeBase ?? null;
  const head = conflicts?.targetHead ?? subject.known?.targetHead ?? null;
  const components = { mono: <span className={MONO} /> };
  return (
    <>
      <Trans
        i18nKey={`${texts}.dialog.description`}
        values={{ target: subject.target, ref: subject.ref }}
        components={components}
      />
      {base !== null && head !== null && (
        <>
          {" "}
          <Trans
            i18nKey={`${texts}.dialog.branched`}
            values={{ target: subject.target, base: shortCommit(base), head: shortCommit(head) }}
            components={components}
          />
        </>
      )}
    </>
  );
}

function ResolveFlow(
  props: BodyProps & {
    readonly conflicts: RefreshConflicts;
    /** Newer heads wait for the user's choice: nothing is checked or sent meanwhile. */
    readonly outdated: boolean;
    /** The work carried over from the flow of earlier heads. */
    readonly seed: RefreshWork | undefined;
    /** Where the flow keeps its current work for a carry-over. */
    readonly work: { current: RefreshWork | undefined };
    readonly reloadConflicts: () => void;
    /** Asks for the conflicts again: their answer, or `failed` (the dialog says so, with a retry). */
    readonly loadNewHeads: () => Promise<RefreshConflicts | "failed" | undefined>;
  },
) {
  const { t } = useTranslation();
  const { subject, conflicts, outdated } = props;
  const { target } = subject;
  const texts = SUBJECT_TEXTS[subject.kind];
  const [initial] = useState<ConflictStates>(() => initialStates(conflicts.conflicts));
  const [carried] = useState(() =>
    props.seed === undefined ? undefined : carryOverWork(props.seed, conflicts.conflicts, initial),
  );
  const [states, setStates] = useState<ConflictStates>(carried?.states ?? initial);
  // The non-conflicted files the blocking errors point to, and the paths the latest
  // preview offered.
  const [mergedFiles, setMergedFiles] = useState<MergedFileStates>(carried?.mergedFiles ?? {});
  props.work.current = {
    initial,
    states,
    mergedFiles,
    targets: Object.fromEntries(conflicts.conflicts.map((each) => [each.path, each.target])),
  };
  const [offered, setOffered] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<RefreshProblem | undefined>(undefined);
  const check = conflictResolutions(conflicts.conflicts, states);
  // A conflicted path is resolved by its conflict's choice alone, never also as a merged file.
  const edits = mergedFileEdits(withoutPaths(mergedFiles, conflicts.conflicts));
  const markers = check.markers.length + edits.markers.length;
  const notUnicode = check.notUnicode.length + edits.notUnicode.length;
  const blocked = check.unresolved.length > 0 || markers > 0 || notUnicode > 0;
  const heads = { head: conflicts.head, targetHead: conflicts.targetHead };
  const resolutions = [...check.resolutions, ...edits.resolutions];
  // The gate's verdict on what "Aktualisieren" would send, once the choices settle.
  const request: RefreshSend | undefined = blocked || outdated ? undefined : { heads, resolutions };
  const requestKey = request === undefined ? undefined : JSON.stringify(request);
  const settled = useSettled(requestKey, PREVIEW_DELAY_MS) === requestKey;
  const preview = useQuery(subject.preview(settled ? request : undefined));
  const previewError = settled ? preview.error : null;
  // The files the preview offers to edit: new ones join at "Ergebnis der Zusammenführung".
  const previewed = settled ? preview.data : undefined;
  useEffect(() => {
    if (previewed === undefined) return;
    const editable = previewed.editable ?? [];
    setMergedFiles((current) => offerMergedFiles(current, editable));
    setOffered(editable.map((file) => file.path));
  }, [previewed]);
  // Whether closing would drop work: a choice or a text that differs from how the dialog opened.
  // An edit is a text other than its start: an emptied file is one, an undo back to it is none.
  const changed =
    Object.entries(states).some(
      ([path, state]) =>
        state.choice !== initial[path]?.choice || isEditedConflict(state, initial[path]),
    ) || Object.values(mergedFiles).some(isEditedMergedFile);
  const onChanged = useRef(props.onChanged);
  onChanged.current = props.onChanged;
  useEffect(() => {
    onChanged.current(changed);
  }, [changed]);
  useEffect(() => () => onChanged.current(false), []);
  const changedNow = useRef(changed);
  changedNow.current = changed;
  const shownFiles = shownMergedFiles(mergedFiles, offered);
  const shownPaths = new Set(shownFiles);
  const sideOf = (path: string): MergedFileSide | undefined =>
    conflicts.bothChanged.includes(path)
      ? "both"
      : conflicts.proposalOnly.includes(path)
        ? "proposal"
        : conflicts.targetOnly.includes(path)
          ? "target"
          : undefined;
  const verdict = refreshVerdict(
    { ready: !blocked && !outdated, settled, preview: preview.data, error: previewError },
    target,
    subject.problem,
  );
  // A preview refused as the refresh would be in a way that reloads (a moved head, a new
  // conflict, the proposal closed): the dialog closes, the note goes under the header.
  const onLoadProblem = useRef(props.onLoadProblem);
  onLoadProblem.current = props.onLoadProblem;
  const problemOf = useRef(subject.problem);
  problemOf.current = subject.problem;
  // A moved head with work in the dialog asks for the conflicts of the new heads instead, which
  // keeps the work and says the state changed (`moved`); when they name the same heads after all,
  // the dialog closes and the page reloads as for any other such refusal.
  const loadNewHeads = useRef(props.loadNewHeads);
  loadNewHeads.current = props.loadNewHeads;
  const ownHeads = headsOf(conflicts);
  const movedOrReload = useRef(async (refused: RefreshProblem) => {
    if (changedNow.current) {
      if (headsMoved(refused)) {
        const next = await loadNewHeads.current();
        // Keep the edits while the dialog offers the new heads or a retry.
        if (next === "failed") return;
        if (next !== undefined && headsOf(next) !== ownHeads) return;
      }
      if (subject.kind === "scenario") {
        setProblem(refused);
        return;
      }
    }
    onLoadProblem.current(refused);
  });
  useEffect(() => {
    if (previewError === null) return;
    const refused = problemOf.current(previewError);
    if (refused.reload) void movedOrReload.current(refused);
  }, [previewError]);
  const shown =
    problem ??
    (verdict.kind === "refused" && !verdict.problem.reload ? verdict.problem : undefined);
  // A refresh refused for new errors counts them, also when the preview did not.
  const refusedErrors =
    problem !== undefined && isCompileErrors(problem) ? (problem.params.count ?? 0) : 0;

  const update = (path: string, next: Partial<ConflictState>) => {
    setProblem(undefined);
    setStates((current) => {
      const state = current[path] ?? { choice: undefined, text: "" };
      return { ...current, [path]: { ...state, ...next } };
    });
  };
  const updateMerged = (path: string, next: Partial<MergedFileState>) => {
    setProblem(undefined);
    setMergedFiles((current) => {
      const state = current[path];
      return state === undefined ? current : { ...current, [path]: { ...state, ...next } };
    });
  };
  const send = async () => {
    if (blocked || outdated) return;
    setProblem(undefined);
    const refused = await props.onRefresh({ heads, resolutions });
    if (refused === undefined) return;
    // A head moved meanwhile (returned only by a caller that keeps the dialog for it): with work
    // the new heads' conflicts load beside it, without any the page reloads as before.
    if (headsMoved(refused) || (subject.kind === "scenario" && refused.reload)) {
      await movedOrReload.current(refused);
      return;
    }
    setProblem(refused);
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <Section title={t("proposals.refresh.dialog.files")}>
          {conflicts.conflicts.length === 0 && (
            <p className="text-[13px] text-text-3">
              {t("proposals.refresh.dialog.noConflicts", { target })}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {conflicts.conflicts.map((conflict) => (
              <ConflictBox
                key={conflict.path}
                kind={subject.kind}
                conflict={conflict}
                target={target}
                state={states[conflict.path]}
                onChoose={(choice) => update(conflict.path, { choice })}
                onEdit={(text) => update(conflict.path, { text })}
              />
            ))}
            {shownFiles.map((path) => {
              const state = mergedFiles[path];
              if (state === undefined) return null;
              return (
                <MergedFileBox
                  key={path}
                  kind={subject.kind}
                  path={path}
                  side={sideOf(path)}
                  target={target}
                  state={state}
                  onChoose={(choice) => updateMerged(path, { choice })}
                  onEdit={(text) => updateMerged(path, { text })}
                />
              );
            })}
            {conflicts.bothChanged
              .filter((path) => !shownPaths.has(path))
              .map((path) => (
                <li
                  key={path}
                  className="flex flex-wrap items-center gap-2"
                  data-both-changed={path}
                >
                  <span className={MONO}>{path}</span>
                  <Chip>{t("proposals.refresh.dialog.change.both")}</Chip>
                  <span className="text-[13px] text-text-2">
                    {t("proposals.refresh.dialog.outcome.both")}
                  </span>
                </li>
              ))}
            {conflicts.proposalOnly
              .filter((path) => !shownPaths.has(path))
              .map((path) => (
                <li key={path} className="flex flex-wrap items-center gap-2" data-kept={path}>
                  <span className={MONO}>{path}</span>
                  <Chip>{t(`${texts}.dialog.change.proposal`)}</Chip>
                  <span className="text-[13px] text-text-2">
                    {t("proposals.refresh.dialog.outcome.proposal")}
                  </span>
                </li>
              ))}
            {conflicts.targetOnly
              .filter((path) => !shownPaths.has(path))
              .map((path) => (
                <li
                  key={path}
                  className="flex flex-wrap items-center gap-2"
                  data-target-only={path}
                >
                  <span className={MONO}>{path}</span>
                  <Chip>{t("proposals.refresh.dialog.change.target", { target })}</Chip>
                  <span className="text-[13px] text-text-2">
                    {t("proposals.refresh.dialog.outcome.target")}
                  </span>
                </li>
              ))}
          </ul>
        </Section>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13px] text-text-2">
            <Trans
              i18nKey={
                verdict.kind === "ok" || verdict.kind === "errors" || verdict.kind === "checking"
                  ? "proposals.refresh.dialog.checkedAgainst"
                  : "proposals.refresh.dialog.gate"
              }
              values={{ target, commit: shortCommit(conflicts.targetHead) }}
              components={{ commit: <span className={MONO} /> }}
            />
          </p>
          <span className="flex-1" />
          <VerdictChip verdict={verdict} refusedErrors={refusedErrors} />
        </div>
        {verdict.kind === "errors" && <BlockedNote errors={verdict.errors} verdict={verdict} />}
        <p className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
          {t(`${texts}.dialog.note`, { target })}
        </p>
        {shown !== undefined && (
          <div
            role="alert"
            className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
          >
            <p>
              <Trans
                i18nKey={
                  shown.key === "scenarios.refresh.problem.moved"
                    ? "scenarios.refresh.from.moved"
                    : shown.key
                }
                values={problemValues(shown.params, t)}
                components={{ b: <b className="font-semibold" />, mono: <span className={MONO} /> }}
              />
              {shown.key === "proposals.refresh.problem.resolutionsStale" && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={props.reloadConflicts}
                    className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
                  >
                    {t("proposals.refresh.dialog.reload")}
                  </button>
                </>
              )}
            </p>
            {/* A refresh refused for new errors the preview did not name: the server's list. */}
            {shown.errors !== undefined && verdict.kind !== "errors" && (
              <NewErrorList errors={shown.errors} />
            )}
          </div>
        )}
        {blocked && (
          <p role="status" className="text-[13px] text-text-3">
            {markers > 0
              ? t("proposals.refresh.dialog.markersLeft", { count: markers })
              : notUnicode > 0
                ? t("proposals.refresh.dialog.notUnicodeLeft", { count: notUnicode })
                : t("proposals.refresh.dialog.unresolved", { target })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={props.pending} onClick={props.onCancel}>
          {t("proposals.actions.cancel")}
        </Button>
        <Button
          variant="primary"
          disabled={blocked || outdated || props.pending || verdict.kind === "errors"}
          onClick={() => void send()}
        >
          {props.pending ? t("proposals.refresh.pending") : t("proposals.refresh.button")}
        </Button>
      </div>
    </>
  );
}

/**
 * The gate's verdict as a chip, as the Proposal design shows it: "Wird geprüft …" (neutral), "Keine
 * neuen Fehler" (OK), "n neue Fehler" (error; also after a refresh refused for new errors).
 * Nothing while a file waits for a choice or the preview cannot answer.
 */
function VerdictChip(props: { readonly verdict: RefreshVerdict; readonly refusedErrors: number }) {
  const { t } = useTranslation();
  const { verdict, refusedErrors } = props;
  const errors =
    refusedErrors > 0 ? refusedErrors : verdict.kind === "errors" ? verdict.errors.length : 0;
  if (errors > 0) {
    return (
      <Chip tone="error" className="whitespace-nowrap">
        {t("proposals.review.diagnostics.newErrors", { count: errors })}
      </Chip>
    );
  }
  if (verdict.kind === "checking") {
    return (
      <span role="status">
        <Chip className="whitespace-nowrap">{t("proposals.refresh.dialog.checking")}</Chip>
      </span>
    );
  }
  if (verdict.kind === "ok") {
    return (
      <span role="status">
        <Chip tone="ok" className="whitespace-nowrap">
          {t("proposals.review.merge.noNewErrors")}
        </Chip>
      </span>
    );
  }
  return null;
}

/**
 * The refusal before sending (the save dialog's error note): which new errors the merge result
 * would bring, named for the audience from the preview's names, the first `NAMED_ERRORS`
 * (`NewErrorList`: Experts also read `file:line` and the code).
 */
function BlockedNote(props: {
  readonly errors: readonly Diagnostic[];
  readonly verdict: Extract<RefreshVerdict, { kind: "errors" }>;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const labels = diagnosticLabels(undefined, audience, props.verdict.preview);
  return (
    <div
      role="alert"
      className="rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text leading-[19px]"
    >
      <p>{t("proposals.refresh.dialog.blocked", { count: props.errors.length })}</p>
      <NewErrorList errors={props.errors} labels={labels} />
    </div>
  );
}

/**
 * One conflicted file: the path in 600 and its chip, inside a bordered box with the segmented
 * control of its choices, a 12px line saying what the choice does, and for "Im Vergleich
 * bearbeiten" the edit (Monaco's diff editor, else a textarea) with the markers it still holds
 * and whether it is valid Unicode.
 */
function ConflictBox(props: {
  readonly kind: RefreshSubjectKind;
  readonly conflict: ProposalConflict;
  readonly target: string;
  readonly state: ConflictState | undefined;
  readonly onChoose: (choice: ConflictChoice) => void;
  readonly onEdit: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { conflict, target, state } = props;
  const texts = SUBJECT_TEXTS[props.kind];
  const hintId = useId();
  const choice = state?.choice;
  const markers = choice === "edit" && hasConflictMarkers(state?.text ?? "");
  const notUnicode = choice === "edit" && !isValidUnicode(state?.text ?? "");
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border border-border-control px-3 py-2.5"
      data-conflict-file={conflict.path}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(MONO, "font-semibold")}>{conflict.path}</span>
        <Chip className="whitespace-nowrap">{t(CONFLICT_LABELS[conflict.kind])}</Chip>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a segmented control of toggle buttons, as the mode switcher; a fieldset would draw a legend */}
      <div
        role="group"
        aria-label={t("proposals.refresh.dialog.resolutionGroup", { path: conflict.path })}
        aria-describedby={hintId}
        className="inline-flex min-w-0 flex-wrap gap-0.5 self-start rounded-xl bg-track p-[3px]"
      >
        {conflictChoices(conflict).map((option) => {
          const active = option === choice;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              data-choice={option}
              onClick={() => props.onChoose(option)}
              className={cn(
                "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
                active
                  ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                  : "text-text-2 hover:text-text",
              )}
            >
              {t(`${texts}.dialog.resolution.${option}`, { target })}
            </button>
          );
        })}
      </div>
      <p id={hintId} className="text-text-muted text-xs leading-[18px]">
        {t(`${texts}.dialog.hint.${choiceHint(conflict, choice)}`, { target })}
      </p>
      {choice === "edit" && (
        <>
          <ConflictTextEditor
            className="h-[60dvh] min-h-[280px]"
            path={conflict.path}
            original={conflict.target}
            target={target}
            value={state?.text ?? ""}
            onChange={props.onEdit}
          />
          {markers && (
            <p className="text-[13px] text-text-2 leading-[19px]" data-markers={conflict.path}>
              {t("proposals.refresh.dialog.markers")}
            </p>
          )}
          {notUnicode && (
            <p className="text-[13px] text-text-2 leading-[19px]" data-not-unicode={conflict.path}>
              {t("proposals.refresh.dialog.notUnicode", { path: conflict.path })}
            </p>
          )}
        </>
      )}
    </li>
  );
}

/** Which side changed a non-conflicted file since the merge base, for its chip. */
type MergedFileSide = "both" | "proposal" | "target";

const MERGED_FILE_CHOICES: readonly MergedFileChoice[] = ["merged", "edit"];

/**
 * One non-conflicted file a blocking error points to: the conflict's bordered box with
 * the path in 600 and the chip of the side that changed it ("auf beiden Seiten geändert", "nur im
 * Vorschlag geändert", "nur in <Ziel> geändert"), the segmented control "Ergebnis der
 * Zusammenführung | Im Vergleich bearbeiten", its 12px hint, and for the edit the comparison (the
 * target's text on the left, the merge result to edit on the right) with the markers it holds
 * and whether it is valid Unicode.
 */
function MergedFileBox(props: {
  readonly kind: RefreshSubjectKind;
  readonly path: string;
  readonly side: MergedFileSide | undefined;
  readonly target: string;
  readonly state: MergedFileState;
  readonly onChoose: (choice: MergedFileChoice) => void;
  readonly onEdit: (text: string) => void;
}) {
  const { t } = useTranslation();
  const { path, side, target, state } = props;
  const texts = SUBJECT_TEXTS[props.kind];
  const hintId = useId();
  const editing = state.choice === "edit";
  const markers = editing && hasConflictMarkers(state.text);
  const notUnicode = editing && !isValidUnicode(state.text);
  const chip =
    side === undefined
      ? undefined
      : side === "proposal"
        ? t(`${texts}.dialog.change.proposal`)
        : t(`proposals.refresh.dialog.change.${side}`, { target });
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border border-border-control px-3 py-2.5"
      data-merged-file={path}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(MONO, "font-semibold")}>{path}</span>
        {chip !== undefined && <Chip className="whitespace-nowrap">{chip}</Chip>}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a segmented control of toggle buttons, as the mode switcher; a fieldset would draw a legend */}
      <div
        role="group"
        aria-label={t("proposals.refresh.dialog.resolutionGroup", { path })}
        aria-describedby={hintId}
        className="inline-flex min-w-0 flex-wrap gap-0.5 self-start rounded-xl bg-track p-[3px]"
      >
        {MERGED_FILE_CHOICES.map((option) => {
          const active = option === state.choice;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              data-choice={option}
              onClick={() => props.onChoose(option)}
              className={cn(
                "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
                active
                  ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                  : "text-text-2 hover:text-text",
              )}
            >
              {option === "edit"
                ? t(`${texts}.dialog.resolution.edit`, { target })
                : t("proposals.refresh.dialog.resolution.merged")}
            </button>
          );
        })}
      </div>
      <p id={hintId} className="text-text-muted text-xs leading-[18px]">
        {editing
          ? t(`${texts}.dialog.hint.edit`, { target })
          : t("proposals.refresh.dialog.hint.merged")}
      </p>
      {editing && (
        <>
          <ConflictTextEditor
            className="h-[60dvh] min-h-[280px]"
            path={path}
            original={state.target}
            target={target}
            value={state.text}
            onChange={props.onEdit}
          />
          {markers && (
            <p className="text-[13px] text-text-2 leading-[19px]" data-markers={path}>
              {t("proposals.refresh.dialog.markers")}
            </p>
          )}
          {notUnicode && (
            <p className="text-[13px] text-text-2 leading-[19px]" data-not-unicode={path}>
              {t("proposals.refresh.dialog.notUnicode", { path })}
            </p>
          )}
        </>
      )}
    </li>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}
