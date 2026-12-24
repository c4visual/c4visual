/**
 * The save of the process editor (ProcessReview design, 800px like the Editor's dialog): the
 * diagram and its links as one change set on the loaded commit (ADR-0021). Key-Users send a
 * proposal on `main` or a scenario ("Als Vorschlag speichern": required title, optional
 * description, "Vorschlag senden"; `createProposal`, origin `bpmn`); Experts and admins commit
 * ("Änderungen speichern": `commitChanges`, origin `bpmn`) or save as a proposal; on a proposal
 * ref the save is one more commit of it (`commitToProposal`, no title field). Before anything is
 * written it shows the gate's verdict, DATEIEN (Expert mode: the `.bpmn` only when the drawing
 * changed, with the ADR-0025 note), ÄNDERUNGEN AM DIAGRAMM (`diffBpmn`), VERKNÜPFUNGEN, the links
 * removed with their deleted tasks (a neutral box: a consequence, not a finding) and DIAGNOSEN.
 * A new error disables both save buttons; the server runs the gate again. A 401 (the session
 * ended) is reported as that, and the dialog stays for the next try.
 */
import { type ProposalSummary, ROUTES } from "@c4visual/api-contract";
import type { BpmnFlowNode } from "@c4visual/bpmn";
import type { CompanyModel, Process, ProcessKey, ProcessStep } from "@c4visual/model";
import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi, refQueryKey, refsQuery } from "../../lib/api";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import { type DiagnosticLabels, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { type SaveProblem, saveProblem, saveProblemParams } from "../editor/save";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { nameOf, qualifiedName } from "../views/names";
import { usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { flowsSentence, messageFlowsSentence, typeName, unnamedLane } from "./diagram-names";
import { idMarks } from "./diagram-sentence";
import {
  diagramChanges,
  hasChanges,
  type LinkChange,
  laneChanges,
  linkChanges,
  type ProcessSaveMode,
  processCommitRequest,
  processExpertProposalRequest,
  processProposalCommitRequest,
  processProposalRequest,
} from "./save";
import type { PreparedProcessSave, ProcessSavePreparation } from "./save-prepare";

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted";

/** Where a save landed: the journey to open. */
export interface ProcessSaved {
  /** The ref whose journey shows the saved state: the branch, or the new proposal's ref. */
  readonly ref: string;
  /** A commit (on the branch, or one more of the proposal): the ref's new head. */
  readonly commit?: string;
  /** The proposal the save created, if any. */
  readonly proposal?: ProposalSummary;
}

/** Which of the dialog's buttons sent the save. */
type SendKind = "commit" | "propose";

/**
 * The key of the save mutation of `process` on `ref`: a save goes on after the dialog
 * closed, and a dialog opened again meanwhile sees it pending (`useMutationState`), so it cannot
 * send the same change set a second time.
 */
export function processSaveKey(ref: string, process: ProcessKey): readonly string[] {
  return ["processEdit", "save", ref, process];
}

export interface ProcessSaveDialogProps {
  /** Raised for every opening; `undefined` closes the dialog. */
  readonly opening: number | undefined;
  readonly mode: ProcessSaveMode;
  readonly currentRef: string;
  /** The process being saved (the pending save's key, `processSaveKey`). */
  readonly process: ProcessKey;
  /** The commit the editor loaded: the save's base (`expectedParent`, `expectedHead`). */
  readonly baseCommit: string;
  /** The process's display name (company data). */
  readonly processName: string;
  /** The loaded commit's model: names of what the save removes. */
  readonly baseModel: CompanyModel;
  /** Works out the save once per opening (`prepareProcessSave`). */
  readonly prepare: () => Promise<ProcessSavePreparation>;
  readonly onClose: () => void;
  /** The ref moved meanwhile (`ref_changed`, `proposal_changed`): the page updates first. */
  readonly onRefChanged: () => void;
  /**
   * The save landed, also after the dialog was closed: `sent` is the prepared save
   * that went out, so the page can tell what changed since.
   */
  readonly onSaved: (saved: ProcessSaved, sent: PreparedProcessSave) => void;
}

export function ProcessSaveDialog(props: ProcessSaveDialogProps) {
  const { t } = useTranslation();
  const title = props.mode.kind === "propose" ? t("editor.save.propose") : t("editor.save.title");
  return (
    <Dialog open={props.opening !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[800px] flex-col">
        {props.opening !== undefined && <SaveFlow key={props.opening} {...props} title={title} />}
      </DialogContent>
    </Dialog>
  );
}

type Preparation =
  { readonly kind: "preparing" } | { readonly kind: "failed" } | ProcessSavePreparation;

function usePreparation(prepare: () => Promise<ProcessSavePreparation>): Preparation {
  const [state, setState] = useState<Preparation>({ kind: "preparing" });
  // Once per opening (the flow remounts for the next one).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the opening is the trigger
  useEffect(() => {
    let current = true;
    prepare().then(
      (result) => current && setState(result),
      () => current && setState({ kind: "failed" }),
    );
    return () => {
      current = false;
    };
  }, []);
  return state;
}

function SaveFlow(props: ProcessSaveDialogProps & { readonly title: string }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { mode, currentRef, baseCommit } = props;
  const ref = refDisplayName(currentRef);
  const preparation = usePreparation(props.prepare);
  const ready = preparation.kind === "ready" ? preparation : undefined;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const labels = {
    before: diagnosticLabels(props.baseModel, audience),
    after: diagnosticLabels(ready?.result.model, audience),
  };

  const saveKey = processSaveKey(currentRef, props.process);
  const send = useMutation({
    mutationKey: saveKey,
    mutationFn: async (kind: SendKind): Promise<ProcessSaved> => {
      if (ready === undefined) throw new Error("the save is not prepared");
      const { changes } = ready;
      if (mode.kind === "proposal") {
        const result = await callApi(ROUTES.commitToProposal, {
          params: { number: mode.number },
          body: processProposalCommitRequest(baseCommit, changes, description),
        });
        return { ref: result.ref, commit: result.head };
      }
      if (kind === "commit") {
        const result = await callApi(ROUTES.commitChanges, {
          params: { ref: mode.ref },
          body: processCommitRequest(baseCommit, changes, description),
        });
        return { ref: result.ref, commit: result.commit };
      }
      const body =
        mode.kind === "propose"
          ? processProposalRequest({
              target: mode.ref,
              baseCommit,
              changes,
              title,
              description,
            })
          : processExpertProposalRequest({
              target: mode.ref,
              baseCommit,
              changes,
              message: description,
              fallbackTitle: t("processEdit.saveDialog.fallbackTitle", {
                name: props.processName,
              }),
            });
      const proposal = await callApi(ROUTES.createProposal, { body });
      return { ref: proposal.ref, proposal };
    },
  });

  // The save of this dialog or of one closed while it was pending.
  const pending = useMutationState({
    filters: { mutationKey: saveKey, status: "pending" },
    select: (mutation) => mutation.state.variables as SendKind,
  })[0];

  const submit = async (kind: SendKind) => {
    if (ready === undefined) return;
    const sent = ready;
    setProblem(null);
    try {
      const saved = await send.mutateAsync(kind);
      // The branch (or the proposal) moved, and a proposal changes the ref and proposal lists.
      void queryClient.invalidateQueries({ queryKey: refQueryKey(saved.ref) });
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      if (saved.proposal !== undefined || mode.kind === "proposal") {
        void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      }
      props.onSaved(saved, sent);
    } catch (error) {
      // The session ended (401): the dialog stays with the work and says so; once the user has
      // signed in again in another tab, the same button saves.
      if (error instanceof ApiRequestError && error.code === "unauthenticated") {
        setProblem({ key: "processEdit.saveDialog.sessionEnded", params: {} });
        return;
      }
      const next = saveProblem(error, ref);
      if (next.refChanged !== undefined) {
        // The page loads the new head and applies the link changes again (ADR-0022).
        void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
        props.onRefChanged();
        return;
      }
      setProblem(next);
    }
  };

  const nothing = ready !== undefined && !hasChanges(ready.changes);
  const blocked =
    ready === undefined ||
    ready.blocked ||
    nothing ||
    problem?.introduced !== undefined ||
    (mode.kind === "propose" && title.trim() === "");
  const description_ =
    mode.kind === "propose"
      ? t("processEdit.saveDialog.descriptionPropose", { name: props.processName, ref })
      : mode.kind === "proposal"
        ? t("editor.save.descriptionProposal", { number: mode.number })
        : t("processEdit.saveDialog.descriptionCommit", { ref });

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription className="mt-1">{description_}</DialogDescription>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13px] text-text-2">
            {technical ? (
              <Trans
                i18nKey="editor.save.base"
                values={{ ref, commit: shortCommit(baseCommit) }}
                components={{ commit: <span className="font-mono text-xs" /> }}
              />
            ) : (
              t("processEdit.saveDialog.checkedAgainst", { ref })
            )}
          </p>
          <span className="flex-1" />
          <GateChip preparation={preparation} />
        </div>
        <GateNote preparation={preparation} labels={labels.after} />

        {ready !== undefined && (
          <>
            {technical && (
              <Section title={t("editor.save.files")}>
                <ul className="flex flex-col gap-1">
                  {ready.changes.upsert.map((file) => (
                    <li key={file.path} className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{file.path}</span>
                      <Chip>
                        {t(
                          ready.drawingCreated && file.path.endsWith(".bpmn")
                            ? "editor.save.change.added"
                            : "editor.save.change.modified",
                        )}
                      </Chip>
                    </li>
                  ))}
                </ul>
                {ready.drawingChanged && (
                  <p className="text-text-muted text-xs leading-[18px]">
                    {t(
                      ready.drawingCreated
                        ? "processEdit.saveDialog.bpmnCreated"
                        : "processEdit.saveDialog.bpmnRewritten",
                    )}
                  </p>
                )}
              </Section>
            )}
            {ready.drawingChanged && (
              <Section title={t("processEdit.saveDialog.diagram")}>
                <DiagramList ready={ready} technical={technical} />
              </Section>
            )}
            <Section title={t("processEdit.saveDialog.links")}>
              <LinkList ready={ready} technical={technical} />
            </Section>
            {(ready.orphans.steps.length > 0 || ready.orphans.lanes.length > 0) && (
              <Section title={t("processEdit.saveDialog.orphans")}>
                <OrphanList ready={ready} technical={technical} />
              </Section>
            )}
            <Section
              title={t("editor.save.diagnostics", {
                introduced: ready.delta.introduced.length,
                resolved: ready.delta.resolved.length,
              })}
            >
              <SaveDelta ready={ready} labels={labels} />
            </Section>
          </>
        )}

        {mode.kind === "propose" && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-title`} className="font-medium text-[13px]">
              {t("processEdit.saveDialog.titleLabel")}
            </label>
            <input
              id={`${id}-title`}
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.currentTarget.value)}
              className={INPUT}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className="font-medium text-[13px]">
            {t("processEdit.saveDialog.descriptionLabel")}
          </label>
          <textarea
            id={`${id}-description`}
            rows={2}
            maxLength={4000}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            className={cn(INPUT, "resize-y py-2 leading-5")}
          />
        </div>
        {nothing && <Note role="status">{t("editor.save.errors.noChanges", { ref })}</Note>}
        {problem !== null && (
          <Note role="alert">{t(problem.key, saveProblemParams(problem, t))}</Note>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("editor.save.cancel")}</Button>
        {mode.kind === "propose" ? (
          <Button
            variant="primary"
            disabled={blocked || pending !== undefined}
            onClick={() => void submit("propose")}
          >
            {pending !== undefined
              ? t("processEdit.saveDialog.sending")
              : t("processEdit.saveDialog.send")}
          </Button>
        ) : (
          <>
            {mode.kind === "commit" && (
              <Button
                disabled={blocked || pending !== undefined}
                onClick={() => void submit("propose")}
              >
                {pending === "propose" ? t("editor.save.proposing") : t("editor.save.propose")}
              </Button>
            )}
            <Button
              variant="primary"
              disabled={blocked || pending !== undefined}
              onClick={() => void submit("commit")}
            >
              {pending === "commit" ? t("editor.save.saving") : t("editor.save.submit")}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

/** The verdict as a chip: checking (neutral), no new errors (OK); a refusal is `GateNote`. */
function GateChip(props: { readonly preparation: Preparation }) {
  const { t } = useTranslation();
  const { preparation } = props;
  if (preparation.kind === "preparing") {
    return (
      <span role="status">
        <Chip>{t("editor.save.gate.checking")}</Chip>
      </span>
    );
  }
  if (preparation.kind === "ready" && !preparation.blocked) {
    return (
      <span role="status">
        <Chip tone="ok">{t("editor.save.gate.ok")}</Chip>
      </span>
    );
  }
  return null;
}

/** The refusal (the upload dialog's error note, naming the new error), or why nothing is ready. */
function GateNote(props: { readonly preparation: Preparation; readonly labels: DiagnosticLabels }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { preparation } = props;
  if (preparation.kind === "failed") {
    return <Note role="alert">{t("processEdit.saveDialog.failed")}</Note>;
  }
  if (preparation.kind === "refused") {
    const file = preparation.failure.params.file;
    return (
      <Note role="alert">
        {preparation.failure.reason === "file_has_errors" && typeof file === "string"
          ? t("processEdit.link.refusedFile", { file })
          : t("processEdit.saveDialog.orphansRefused")}
      </Note>
    );
  }
  if (preparation.kind !== "ready" || !preparation.blocked) return null;
  const errors = preparation.delta.introduced.filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  const first = errors[0];
  return (
    <p
      role="alert"
      className="rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text"
    >
      {t("editor.save.gate.blocked", {
        count: errors.length,
        message: first === undefined ? "" : diagnosticMessage(locale, first, props.labels),
      })}
    </p>
  );
}

/**
 * A flow node's, lane's or pool's name as drawn, else its step's, else the id (Expert) or what it
 * is: a task "Aufgabe ohne Namen", an event or gateway its type ("Endereignis", as the flow
 * sentence names it), a lane "Unbenannte Lane", a pool "Unbenannter Pool". `unnamed` is the
 * latter for an id whatever its name (a side of a rename); `laneChip` a lane as "Lane <name>".
 */
function useNodeName(ready: PreparedProcessSave, technical: boolean) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const nodes = new Map<string, BpmnFlowNode>();
  for (const node of ready.before.document?.flowNodes ?? []) nodes.set(node.id, node);
  for (const node of ready.after.document?.flowNodes ?? []) nodes.set(node.id, node);
  const lanes = new Map<string, { readonly name?: string; readonly pool: boolean }>();
  for (const document of [ready.before.document, ready.after.document]) {
    for (const { id, name } of document?.participants ?? []) {
      lanes.set(id, { ...(name === undefined ? {} : { name }), pool: true });
    }
    for (const { id, name } of document?.lanes ?? []) {
      lanes.set(id, { ...(name === undefined ? {} : { name }), pool: false });
    }
  }
  const steps = new Map<string, ProcessStep>();
  for (const step of ready.orphaned.process?.steps ?? []) steps.set(step.id, step);
  for (const step of ready.before.process?.steps ?? []) steps.set(step.id, step);
  for (const step of ready.after.process?.steps ?? []) steps.set(step.id, step);
  const unnamed = (id: string): string => {
    if (technical) return id;
    const node = nodes.get(id);
    if (node !== undefined && !node.task) return typeName(plain, node.type);
    const lane = node === undefined ? lanes.get(id) : undefined;
    return lane === undefined ? t("processEdit.link.unnamed") : unnamedLane(plain, lane.pool);
  };
  const lane = (id: string) => lanes.get(id)?.name ?? unnamed(id);
  return {
    node: (id: string) => nodes.get(id)?.name ?? steps.get(id)?.name ?? lane(id),
    lane,
    unnamed,
    laneChip: (id: string) =>
      lanes.get(id)?.name === undefined && !technical
        ? unnamed(id)
        : t("processEdit.link.lane", { name: lane(id) }),
  };
}

type DiagramGroup = "added" | "removed" | "retyped" | "moved";

/** One kind of node change: "Neu · 1" and the nodes' (and lanes') names as chips. */
function DiagramGroupRow(props: {
  readonly group: DiagramGroup;
  readonly label: string;
  readonly nodes: readonly { readonly id: string; readonly name?: string }[];
  readonly name: (id: string) => string;
}) {
  if (props.nodes.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-changes={props.group}>
      <span className="mr-1 font-medium text-[13px]">
        {props.label} · {props.nodes.length}
      </span>
      {props.nodes.map((node) => (
        <Chip key={node.id}>{node.name ?? props.name(node.id)}</Chip>
      ))}
    </div>
  );
}

/**
 * ÄNDERUNGEN AM DIAGRAMM: Neu, Entfernt (flow nodes, then lanes), Umbenannt ("alt → neu"), Typ
 * geändert (the review's change kinds), Verschoben, from the loaded `.bpmn` to the
 * drawing, then a sentence when sequence flows changed that names each by its ends,
 * in Expert mode each end with its BPMN id, and the same sentence for the
 * message flows between pools; a sentence when a flow's label, an event's attachment or a
 * sub-process membership changed (`unlisted`); only the layout changed says so. A task redrawn by
 * its process link, set or cleared, says what it becomes and what leaves the file (ADR-0025).
 * A new diagram compares with its template, and says so when nothing was drawn.
 */
function DiagramList(props: { readonly ready: PreparedProcessSave; readonly technical: boolean }) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const names = useNodeName(props.ready, props.technical);
  const { before, after } = props.ready;
  if (before.document === undefined || after.document === undefined) return null;
  const changes = diagramChanges(before.document, after.document);
  // In Expert mode each name in the flow sentences gets its BPMN id.
  const marks = idMarks(props.technical);
  const messageMarks = idMarks(props.technical);
  if (changes.layoutOnly) {
    return (
      <p className="text-[13px] text-text-2">
        {t(
          props.ready.drawingGenerated === true
            ? "processEdit.saveDialog.diagramGenerated"
            : props.ready.drawingCreated
              ? "processEdit.saveDialog.diagramCreated"
              : "processEdit.saveDialog.diagramLayout",
        )}
      </p>
    );
  }
  // A task that its link redraws; Expert mode has it in the note on the rewritten `.bpmn`.
  const relinked = new Set(
    linkChanges(props.ready.before.process, props.ready.after.process)
      .filter((change) => change.before?.calls !== change.after.calls)
      .map(({ id }) => id),
  );
  const redrawn = !props.technical && changes.retyped.some(({ id }) => relinked.has(id));
  const row = (
    group: DiagramGroup,
    label:
      | "processEdit.saveDialog.diagramAdded"
      | "processEdit.saveDialog.diagramRemoved"
      | "processEdit.saveDialog.diagramRetyped"
      | "processEdit.saveDialog.diagramMoved",
  ) => <DiagramGroupRow group={group} label={t(label)} nodes={changes[group]} name={names.node} />;
  return (
    <div className="flex flex-col gap-2">
      {row("added", "processEdit.saveDialog.diagramAdded")}
      {row("removed", "processEdit.saveDialog.diagramRemoved")}
      {changes.renamed.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-changes="renamed">
          <span className="mr-1 font-medium text-[13px]">
            {t("processEdit.saveDialog.diagramRenamed")} · {changes.renamed.length}
          </span>
          {changes.renamed.map((rename, index) => (
            <span key={rename.id} className="text-[13px] text-text-2">
              {index > 0 && "; "}
              {rename.before ?? names.unnamed(rename.id)} →{" "}
              {rename.after ?? names.unnamed(rename.id)}
            </span>
          ))}
        </div>
      )}
      {row("retyped", "processEdit.saveDialog.diagramRetyped")}
      {redrawn && (
        <p className="text-[13px] text-text-2" data-changes="redrawn">
          {t("processEdit.saveDialog.diagramRedrawn")}
        </p>
      )}
      {row("moved", "processEdit.saveDialog.diagramMoved")}
      {changes.flows.length > 0 && (
        <p className="text-[13px] text-text-2" data-changes="flows">
          {marks.render(flowsSentence(plain, changes.flows, marks.write))}
        </p>
      )}
      {changes.messageFlows.length > 0 && (
        <p className="text-[13px] text-text-2" data-changes="messageFlows">
          {messageMarks.render(
            messageFlowsSentence(plain, changes.messageFlows, messageMarks.write),
          )}
        </p>
      )}
      {changes.unlisted && (
        <p className="text-[13px] text-text-2" data-changes="unlisted">
          {t("processEdit.saveDialog.diagramUnlisted")}
        </p>
      )}
    </div>
  );
}

/** Display names of data, interfaces or a role, joined. */
function namesOf(model: CompanyModel, keys: readonly string[]): string {
  return keys.map((key) => nameOf(model, key)).join(", ");
}

/** A step's links in words ("ERP · Vertrieb, liest Kundenstamm"), for a new or removed step. */
function useLinkWords() {
  const { t } = useTranslation();
  return (model: CompanyModel, step: ProcessStep): string[] => {
    const words: string[] = [];
    if (step.system !== undefined) words.push(qualifiedName(model, step.system));
    else if (step.manual) words.push(t("processEdit.link.manual"));
    if (step.reads.length > 0) {
      words.push(t("processEdit.saveDialog.reads", { names: namesOf(model, step.reads) }));
    }
    if (step.writes.length > 0) {
      words.push(t("processEdit.saveDialog.writes", { names: namesOf(model, step.writes) }));
    }
    if (step.via.length > 0) {
      words.push(t("processEdit.saveDialog.via", { names: namesOf(model, step.via) }));
    }
    if (step.performer !== undefined) {
      words.push(t("processEdit.saveDialog.role", { name: nameOf(model, step.performer) }));
    }
    if (step.calls !== undefined) {
      words.push(t("processEdit.saveDialog.calls", { name: nameOf(model, step.calls) }));
    }
    return words;
  };
}

function added<T>(before: readonly T[], after: readonly T[]): T[] {
  return after.filter((item) => !before.includes(item));
}

/** What changed on a step in words: "liest jetzt auch Kundenstamm". */
function useChangeWords() {
  const { t } = useTranslation();
  const linkWords = useLinkWords();
  return (model: CompanyModel, change: LinkChange): string[] => {
    const { before, after } = change;
    if (before === undefined) return linkWords(model, after);
    const words: string[] = [];
    if (before.system !== after.system || before.manual !== after.manual) {
      if (after.system !== undefined) {
        words.push(
          t("processEdit.saveDialog.systemNow", { system: qualifiedName(model, after.system) }),
        );
      } else if (after.manual) {
        words.push(t("processEdit.saveDialog.manualNow"));
      } else {
        words.push(t("processEdit.saveDialog.systemNone"));
      }
    }
    const lists = [
      ["reads", "readsAdded", "readsRemoved"],
      ["writes", "writesAdded", "writesRemoved"],
    ] as const;
    for (const [field, more, fewer] of lists) {
      const plus = added(before[field], after[field]);
      const minus = added(after[field], before[field]);
      if (plus.length > 0) {
        words.push(t(`processEdit.saveDialog.${more}`, { names: namesOf(model, plus) }));
      }
      if (minus.length > 0) {
        words.push(t(`processEdit.saveDialog.${fewer}`, { names: namesOf(model, minus) }));
      }
    }
    if (JSON.stringify(before.via) !== JSON.stringify(after.via)) {
      words.push(
        after.via.length > 0
          ? t("processEdit.saveDialog.viaNow", { names: namesOf(model, after.via) })
          : t("processEdit.saveDialog.viaNone"),
      );
    }
    if (before.performer !== after.performer) {
      words.push(
        after.performer !== undefined
          ? t("processEdit.saveDialog.roleNow", { name: nameOf(model, after.performer) })
          : t("processEdit.saveDialog.roleNone"),
      );
    }
    if (before.calls !== after.calls) {
      words.push(
        after.calls !== undefined
          ? t("processEdit.saveDialog.callsNow", { name: nameOf(model, after.calls) })
          : t("processEdit.saveDialog.callsNone"),
      );
    }
    return words;
  };
}

/**
 * VERKNÜPFUNGEN: each step whose links change, its name as a chip and the change in words; then
 * each lane whose performer changes ("Lane <name>", "Rolle jetzt …"). Orphaned lanes are listed
 * under VERKNÜPFUNGEN, DIE ENTFERNT WERDEN instead.
 */
function LinkList(props: { readonly ready: PreparedProcessSave; readonly technical: boolean }) {
  const { t } = useTranslation();
  const names = useNodeName(props.ready, props.technical);
  const words = useChangeWords();
  const { ready } = props;
  const changes = linkChanges(ready.before.process, ready.after.process);
  const orphanedLanes = new Set(ready.orphans.lanes);
  const lanes = laneChanges(ready.before.process, ready.after.process).filter(
    (change) => !orphanedLanes.has(change.id),
  );
  if (changes.length === 0 && lanes.length === 0) {
    return <p className="text-[13px] text-text-2">{t("processEdit.saveDialog.linksNone")}</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {changes.map((change) => (
        <li key={change.id} className="flex flex-wrap items-center gap-1.5">
          <Chip className={cn(props.technical && "font-mono")}>{names.node(change.id)}</Chip>
          <span className="text-[13px] text-text-2">
            {words(ready.result.model, change).join(", ")}
          </span>
        </li>
      ))}
      {lanes.map((change) => (
        <li key={`lane:${change.id}`} className="flex flex-wrap items-center gap-1.5">
          <Chip className={cn(props.technical && "font-mono")}>{names.laneChip(change.id)}</Chip>
          <span className="text-[13px] text-text-2">
            {change.after === undefined
              ? t("processEdit.saveDialog.laneRoleNone")
              : t("processEdit.saveDialog.roleNow", {
                  name: nameOf(ready.result.model, change.after),
                })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * VERKNÜPFUNGEN, DIE ENTFERNT WERDEN: per deleted task its links, per deleted lane its role, in a
 * neutral `surface-subtle` box (a consequence of the drawing, not a finding).
 */
function OrphanList(props: { readonly ready: PreparedProcessSave; readonly technical: boolean }) {
  const names = useNodeName(props.ready, props.technical);
  const linkWords = useLinkWords();
  const { ready } = props;
  const { model } = ready.orphaned;
  const process: Process | undefined = ready.orphaned.process ?? ready.before.process;
  const strong = <b className="text-text" />;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
      {ready.orphans.steps.map((id) => {
        const step = process?.steps.find((candidate) => candidate.id === id);
        const [first, ...rest] = step === undefined ? [] : linkWords(model, step);
        const links =
          first === undefined
            ? undefined
            : rest.length === 0
              ? first
              : `${first} (${rest.join(", ")})`;
        return (
          <p key={`step:${id}`}>
            <Trans
              i18nKey={
                links === undefined
                  ? "processEdit.saveDialog.orphanStepBare"
                  : "processEdit.saveDialog.orphanStep"
              }
              values={{ task: names.node(id), links: links ?? "" }}
              components={{ task: strong }}
            />
          </p>
        );
      })}
      {ready.orphans.lanes.map((id) => {
        const lane = process?.lanes.find((candidate) => candidate.id === id);
        return (
          <p key={`lane:${id}`}>
            <Trans
              i18nKey="processEdit.saveDialog.orphanLane"
              values={{
                lane: names.lane(id),
                role: lane === undefined ? "" : nameOf(model, lane.performer),
              }}
              components={{ lane: strong }}
            />
          </p>
        );
      })}
    </div>
  );
}

/** DIAGNOSEN: the findings delta (the Editor's table), new first, then the fixed ones. */
function SaveDelta(props: {
  readonly ready: PreparedProcessSave;
  readonly labels: { readonly before: DiagnosticLabels; readonly after: DiagnosticLabels };
}) {
  const { t } = useTranslation();
  const rows = deltaRows(props.ready.delta);
  if (rows.length === 0) {
    return <p className="text-[13px] text-text-2">{t("editor.save.diagnosticsNone")}</p>;
  }
  return (
    <>
      <DeltaTable
        rows={rows.slice(0, MAX_DELTA_ROWS)}
        labels={props.labels}
        stateText={{
          column: t("editor.save.diagnosticState"),
          introduced: t("editor.save.introduced"),
          resolved: t("editor.save.resolved"),
        }}
        className="rounded-lg border border-border"
      />
      {rows.length > MAX_DELTA_ROWS && (
        <p className="text-[13px] text-text-3">
          {t("editor.save.more", { number: rows.length - MAX_DELTA_ROWS })}
        </p>
      )}
    </>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/** A neutral inner note (`surface-subtle`), as in the upload dialog. */
function Note(props: { readonly role: "alert" | "status"; readonly children: ReactNode }) {
  return (
    <p
      role={props.role}
      className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2"
    >
      {props.children}
    </p>
  );
}
