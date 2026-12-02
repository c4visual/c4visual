/**
 * "<ref> wurde inzwischen geändert" for the process editor (ProcessReview design, the Editor's
 * "Stand geändert" dialog with only the diagram file): the ref moved under unsaved work (a refetch
 * showed a newer head, or a save came back with `ref_changed` or `proposal_changed`), once per new
 * head. The link changes are applied again on the new head as
 * operations (ADR-0022), never merged as text; the `.bpmn` cannot be merged either (ADR-0025):
 * changed on both sides, the user picks "Meine Fassung" or "Fassung aus <ref>" before
 * "Aktualisieren"; changed on one side only, that side's drawing stays. Neutral chips only.
 *
 * A new diagram (web-process-new-diagram) whose process got a `bpmn` in the new head meanwhile
 * is no file conflict against a missing base: the dialog says the process got a
 * diagram and the user picks "Mein neues Diagramm" (the new one replaces it) or "Diagramm aus
 * <ref>" (the editor opens that one, the new drawing and its links are dropped) before
 * "Aktualisieren".
 */
import type { RefInfo } from "@c4visual/api-contract";
import { type ReactNode, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { refDisplayName, shortCommit } from "../../lib/refs";
import type { RebaseChange, RebaseFile } from "../editor/rebase";
import { ConflictRow, FileChoice, MovedText } from "../editor/rebase-dialog";
import { Chip } from "../views/ui/panel";

/** Which drawing the update keeps: the user's, or the new head's. */
export type DiagramChoice = "mine" | "theirs";

/** How the `.bpmn` changed since the loaded commit, file level as in the Editor (`planRebase`). */
export function diagramRebase(input: {
  readonly path: string;
  readonly base: string | undefined;
  /** The drawing when it changed, else the loaded text. */
  readonly mine: string | undefined;
  readonly theirs: string | undefined;
}): RebaseFile | undefined {
  const { path, base, mine, theirs } = input;
  const mineChanged = mine !== base;
  const theirsChanged = theirs !== base;
  if (!mineChanged && !theirsChanged) return undefined;
  if (mineChanged && theirsChanged && mine === theirs) return undefined;
  const change: RebaseChange =
    mineChanged && theirsChanged ? "conflict" : mineChanged ? "mine" : "theirs";
  return { path, change, mine, theirs };
}

/**
 * A new diagram whose process the new head gave a diagram meanwhile: the new
 * diagram's path and the head's, the same path when both came from the template.
 */
export interface DiagramMeanwhile {
  /** Where the new diagram goes (`newDiagramPath`). */
  readonly ours: string;
  /** The `.bpmn` the head's process names. */
  readonly theirs: string;
  /** That file's text in the new head: what "Diagramm aus <ref>" opens. */
  readonly xml: string;
}

/**
 * Whether the new head gave the process of a new diagram (`ours`, its path) a diagram meanwhile:
 * the head's process names a `.bpmn` (`theirs`) whose file the head has. A `bpmn` statement
 * whose file is missing is no diagram to keep, so the new one stays. When the loaded commit's
 * process names that file already (`loaded`: the user kept "Mein neues Diagramm" before), it was
 * not made meanwhile, and the file comparison (`diagramRebase`) applies.
 */
export function diagramMeanwhile(input: {
  readonly ours: string | undefined;
  readonly theirs: string | undefined;
  readonly loaded?: string | undefined;
  readonly files: ReadonlyMap<string, string> | undefined;
}): DiagramMeanwhile | undefined {
  const { ours, theirs, loaded, files } = input;
  if (ours === undefined || theirs === undefined || loaded === theirs) return undefined;
  const xml = files?.get(theirs);
  return xml === undefined ? undefined : { ours, theirs, xml };
}

export interface ProcessRebaseDialogProps {
  readonly open: boolean;
  readonly currentRef: string;
  /** The loaded commit and the ref's new head. */
  readonly from: string;
  readonly to: string;
  /**
   * The ref list's entry for `to` (`refHead`): who moved the ref there and when, as in the
   * Editor. Without it the dialog names only the commit.
   */
  readonly head?: RefInfo | undefined;
  /** The diagram file's change (`diagramRebase`), `undefined` when only one side kept it. */
  readonly diagram: RebaseFile | undefined;
  /** A new diagram's process got a diagram meanwhile (`diagramMeanwhile`): replaces `diagram`. */
  readonly meanwhile?: DiagramMeanwhile | undefined;
  /** How many steps' links are applied again. */
  readonly changedLinks: number;
  readonly onCancel: () => void;
  /** "Aktualisieren": the diagram to keep (`theirs` drops the drawing). */
  readonly onUpdate: (choice: DiagramChoice) => void;
}

const CHOICES: readonly DiagramChoice[] = ["mine", "theirs"];

export function ProcessRebaseDialog(props: ProcessRebaseDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={(next) => !next && props.onCancel()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[520px] flex-col">
        {props.open && <RebaseFlow key={`${props.from}:${props.to}`} {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function RebaseFlow(props: ProcessRebaseDialogProps) {
  const { t } = useTranslation();
  const ref = refDisplayName(props.currentRef);
  const { diagram, meanwhile } = props;
  // Both a conflict and a diagram the process got meanwhile need the user's pick.
  const conflict = meanwhile !== undefined || diagram?.change === "conflict";
  const [choice, setChoice] = useState<DiagramChoice | undefined>(undefined);
  const commit = <span className="font-mono text-xs" />;
  const keep: DiagramChoice = diagram?.change === "theirs" ? "theirs" : "mine";

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("editor.rebase.title", { ref })}</DialogTitle>
        <DialogDescription className="mt-1 text-text-2">
          <MovedText currentRef={props.currentRef} commit={props.to} head={props.head} />{" "}
          <Trans
            i18nKey="editor.rebase.workedOn"
            values={{ commit: shortCommit(props.from) }}
            components={{ commit }}
          />
        </DialogDescription>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <Section title={t("editor.rebase.files")}>
          <ul className="flex flex-col gap-2">
            {meanwhile !== undefined ? (
              <MeanwhileRow
                meanwhile={meanwhile}
                refName={ref}
                choice={choice}
                onChoose={setChoice}
              />
            ) : (
              diagram !== undefined &&
              (diagram.change === "conflict" ? (
                <ConflictRow
                  file={diagram}
                  refName={ref}
                  resolution={choice}
                  onResolve={(resolution) => {
                    if (resolution !== "edit") setChoice(resolution);
                  }}
                />
              ) : (
                <li className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">{diagram.path}</span>
                  <Chip>{t(`editor.rebase.change.${diagram.change}`, { ref })}</Chip>
                  <span className="text-[13px] text-text-2">
                    {t(`editor.rebase.outcome.${diagram.change}`)}
                  </span>
                </li>
              ))
            )}
            {/* "Diagramm aus <ref>" drops the new drawing's links with it. */}
            {props.changedLinks > 0 && !(meanwhile !== undefined && choice === "theirs") && (
              <li className="text-[13px] text-text-2">
                {t("processEdit.rebase.links", { count: props.changedLinks })}
              </li>
            )}
          </ul>
        </Section>
        <p className="text-text-muted text-xs leading-[18px]">{t("processEdit.rebase.note")}</p>
        <p className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
          <Trans
            i18nKey="editor.rebase.note"
            values={{ commit: shortCommit(props.to) }}
            components={{ commit }}
          />
        </p>
        {conflict && choice === undefined && (
          <p role="status" className="text-[13px] text-text-3">
            {t(
              meanwhile === undefined
                ? "editor.rebase.unresolved"
                : "processEdit.rebase.meanwhile.unresolved",
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onCancel}>{t("editor.rebase.cancel")}</Button>
        <Button
          variant="primary"
          disabled={conflict && choice === undefined}
          onClick={() => props.onUpdate(conflict ? (choice ?? "mine") : keep)}
        >
          {t("editor.rebase.update")}
        </Button>
      </div>
    </>
  );
}

/** The process got a diagram in the new head: which one stays (the `ConflictRow` look). */
function MeanwhileRow(props: {
  readonly meanwhile: DiagramMeanwhile;
  readonly refName: string;
  readonly choice: DiagramChoice | undefined;
  readonly onChoose: (choice: DiagramChoice) => void;
}) {
  const { t } = useTranslation();
  const { meanwhile, refName: ref, choice } = props;
  const hintId = useId();
  const hint =
    choice === undefined
      ? t("processEdit.rebase.meanwhile.hint.choose", { ref })
      : choice === "theirs"
        ? t("processEdit.rebase.meanwhile.hint.theirs", { ref })
        : meanwhile.ours === meanwhile.theirs
          ? t("processEdit.rebase.meanwhile.hint.mineSamePath", { ref })
          : t("processEdit.rebase.meanwhile.hint.mine", {
              ours: meanwhile.ours,
              theirs: meanwhile.theirs,
            });
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border-control px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-xs">{meanwhile.theirs}</span>
        <Chip>{t("processEdit.rebase.meanwhile.change", { ref })}</Chip>
      </div>
      <FileChoice
        label={t("processEdit.rebase.meanwhile.group")}
        describedBy={hintId}
        choices={CHOICES}
        value={choice}
        labelOf={(option) => t(`processEdit.rebase.meanwhile.resolution.${option}`, { ref })}
        onChange={props.onChoose}
      />
      <p id={hintId} className="text-text-muted text-xs leading-[18px]">
        {hint}
      </p>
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
