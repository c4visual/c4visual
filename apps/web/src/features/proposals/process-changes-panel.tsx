import type { ProposalReview } from "@c4visual/api-contract";
import {
  type BpmnTaskFinding,
  type BpmnTaskInfoMap,
  BpmnView,
  type BpmnViewChanges,
} from "@c4visual/diagram-ui";
import type { CompanyModel, Diagnostic, Process } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAudience } from "../../preferences/audience-provider";
import { type DiagnosticLabels, diagnosticLabels } from "../diagnostics/render";
import {
  flowsSentence,
  itemText,
  messageFlowsSentence,
  type NameWriter,
  namedList,
  nodeName,
  plainName,
  typeName,
} from "../process-edit/diagram-names";
import { BPMN_ID_CLASS, idMarks } from "../process-edit/diagram-sentence";
import { findingChipLabel, shownStepFindings } from "../process-journey/journey-data";
import { bpmnDocumentQuery, type Compiled, useCompiled, useWorkspaceFile } from "../views/compiled";
import { nameOf, type Translate, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import {
  type ChangedOther,
  type ChangeWord,
  changeCounts,
  type LaneRef,
  type LinkWord,
  type OtherChange,
  type ProcessChanges,
  processChanges,
  type ReviewedProcess,
  reviewedProcesses,
} from "./process-changes";
import type { ProposalReviewContext } from "./proposal-review-page";
import { ReviewPanel } from "./review-panel";

/** The diagram's height on the ProcessReview design. */
const DIAGRAM_HEIGHT = "basis-[412px]";

/**
 * "Änderungen im Ablauf" (ProcessReview design, web-proposal-review-bpmn): for every process with a
 * BPMN diagram that the compared change touches, the proposed diagram read-only with a neutral chip
 * and the `text` outline on each changed task ("neu", "umbenannt", "Typ geändert", "verschoben",
 * "neu verknüpft"), and below it what the diagram cannot draw (removed tasks with their removed
 * links, renamed lanes) plus the renames, moves and link changes in words (a type change has only
 * its chip), then a sentence each when sequence flows or other elements (events, gateways, new
 * lanes) changed that names them, or that only the layout did. Changes
 * are not findings: no severity colours; tasks keep their badges and findings.
 * The "to" side is the immutable proposal head (diagram, model, findings); the "from" diagram is the
 * review's `from` commit. Nothing renders until the model of the "to" side is there, nor when no
 * process diagram changes.
 */
export function ProcessChangesSlot(props: {
  readonly context: ProposalReviewContext & { readonly review: ProposalReview };
}) {
  const { proposal, review } = props.context;
  const compiled = useCompiled(proposal.head).data;
  if (compiled === undefined) return null;
  const processes = reviewedProcesses(review, compiled.model);
  return (
    <>
      {processes.map((entry) => (
        <ProcessChangesPanel
          key={entry.process}
          entry={entry}
          compiled={compiled}
          review={review}
          target={proposal.target}
          named={processes.length > 1}
        />
      ))}
    </>
  );
}

/** A `.bpmn` of a commit, parsed; idle while either is unknown. */
function useBpmnDocument(commit: string | undefined, path: string | undefined) {
  const xml = useWorkspaceFile(commit, path);
  const parsed = useQuery({
    ...bpmnDocumentQuery(commit ?? "", path ?? ""),
    enabled: commit !== undefined && path !== undefined,
  });
  return {
    xml: xml.data,
    document: parsed.data,
    failed: xml.isError || parsed.isError,
  };
}

/**
 * What one reviewed process's drawing and links changed (`processChanges`): the "to" diagram at
 * `commit` (its XML and parse), the "from" diagram at `from` for a modified `.bpmn`. Idle while
 * `entry` or `commit` is unknown; `changes` is undefined until both sides are parsed, `failed`
 * when either could not be read or parsed. The ProcessReview panel and the journey's live Flow
 * pane share it.
 */
export function useProcessChanges(
  entry: ReviewedProcess | undefined,
  commit: string | undefined,
  from: string | null,
): {
  readonly xml: string | undefined;
  readonly changes: ProcessChanges | undefined;
  readonly failed: boolean;
} {
  const after = useBpmnDocument(entry === undefined ? undefined : commit, entry?.bpmnFile);
  const compareFrom = entry?.file === "modified" && from !== null ? from : undefined;
  const before = useBpmnDocument(compareFrom, entry?.beforeBpmnFile ?? entry?.bpmnFile);
  const changes = useMemo(() => {
    if (entry === undefined || after.document === undefined) return undefined;
    if (entry.file === "modified") {
      if (before.document === undefined) return undefined;
      return processChanges(before.document, after.document, entry.changed, true);
    }
    const previous = entry.file === "added" ? undefined : after.document;
    return processChanges(previous, after.document, entry.changed, entry.file === "added");
  }, [after.document, before.document, entry]);
  return { xml: after.xml, changes, failed: after.failed || before.failed };
}

export function ProcessChangesPanel(props: {
  readonly entry: ReviewedProcess;
  readonly compiled: Compiled;
  readonly review: Pick<ProposalReview, "from" | "names" | "parents" | "steps">;
  readonly target: string;
  readonly named: boolean;
  /** Reuse the approved zoom/fit controls in a narrow comparison panel. */
  readonly controls?: boolean;
  /** Opt-in initial readability for narrow comparisons; review keeps its existing whole fit. */
  readonly minFitZoom?: number;
  /** Neutral wording for arbitrary ref comparisons; proposal review keeps its existing labels. */
  readonly hint?: string;
  readonly diagramLabel?: string;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { audience } = useAudience();
  const { entry, compiled, review } = props;
  const model = compiled.model;
  const process = model.elements[entry.process];
  const labels = useMemo(
    () => diagnosticLabels(model, audience, review),
    [model, audience, review],
  );
  const name = nameOf(model, entry.process);
  const { xml, changes, failed } = useProcessChanges(entry, compiled.commit, review.from);
  const tasks = useMemo(
    () =>
      process?.kind === "process"
        ? reviewTasks(process, compiled.diagnostics, labels, plain, model)
        : undefined,
    [process, compiled.diagnostics, labels, plain, model],
  );
  const shown = useMemo<BpmnViewChanges | undefined>(
    () =>
      changes === undefined ? undefined : { elements: changes.elements, against: props.target },
    [changes, props.target],
  );

  let body: ReactNode;
  if (failed || xml === undefined || changes === undefined || shown === undefined) {
    body = (
      <p role={failed ? "alert" : "status"} className="px-4 py-6 text-sm text-text-3">
        {failed ? t("proposals.review.process.error") : t("proposals.review.process.loading")}
      </p>
    );
  } else {
    body = (
      <BpmnView
        xml={xml}
        {...(props.controls ? { controls: true } : {})}
        {...(props.minFitZoom === undefined ? {} : { minFitZoom: props.minFitZoom })}
        {...(tasks === undefined ? {} : { tasks })}
        changes={shown}
        details={<ProcessChangeLines changes={changes} labels={labels} />}
        diagramClassName={DIAGRAM_HEIGHT}
        label={props.diagramLabel ?? t("proposals.review.process.diagramLabel", { name })}
        className="overflow-hidden rounded-b-xl"
      />
    );
  }

  return (
    <ReviewPanel
      title={
        props.named
          ? t("proposals.review.process.titleNamed", { name })
          : t("proposals.review.process.title")
      }
      hint={
        <span className="text-[13px] text-text-2">
          {props.hint ?? t("proposals.review.process.hint", { target: props.target })}
        </span>
      }
      extra={
        changes === undefined ? undefined : (
          <>
            <span className="flex-1" />
            <ProcessChangeCounts changes={changes} />
          </>
        )
      }
    >
      {body}
    </ReviewPanel>
  );
}

/**
 * Badges and findings per BPMN id from the "to" side's steps, as the journey shows them: the
 * system, the read and written data, the process that describes the step, the findings that name the step (C4V-PR-003 on the reading
 * step). Tasks without a step get no entry, so the view marks them as not linked.
 */
export function reviewTasks(
  process: Process,
  diagnostics: readonly Diagnostic[],
  labels: DiagnosticLabels,
  t: Translate,
  model: CompanyModel,
): BpmnTaskInfoMap {
  const tasks: Record<string, BpmnTaskInfoMap[string]> = {};
  for (const step of process.steps) {
    const findings: BpmnTaskFinding[] = shownStepFindings(
      model,
      diagnostics,
      process.key,
      step,
    ).map((diagnostic) => ({
      severity: diagnostic.severity,
      label: findingChipLabel(t, diagnostic),
      code: diagnostic.code,
    }));
    const called = step.calls === undefined ? undefined : model.elements[step.calls];
    tasks[step.id] = {
      systems: step.system === undefined ? [] : [{ label: labels.element(step.system) }],
      data: [
        ...step.reads.map((key) => ({ label: labels.element(key), access: "read" as const })),
        ...step.writes.map((key) => ({ label: labels.element(key), access: "write" as const })),
      ],
      mapped: true,
      ...(called?.kind === "process" ? { linkedProcess: { label: called.name } } : {}),
      ...(findings.length === 0 ? {} : { findings }),
    };
  }
  return tasks;
}

/** A group label in 600 `text` ("Entfernt:"), then its items separated by "; ". */
function Group(props: { readonly label: string; readonly items: readonly ReactNode[] }) {
  return (
    <span data-group>
      <b className="font-semibold text-text">{props.label}</b>{" "}
      {props.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the list is static per render
        <Fragment key={index}>
          {index > 0 && "; "}
          {item}
        </Fragment>
      ))}
    </span>
  );
}

/** The header chips of the ProcessReview design ("1 neu", "1 entfernt", …), zeros left out. */
export function ProcessChangeCounts(props: { readonly changes: ProcessChanges }) {
  const { t } = useTranslation();
  return (
    <>
      {changeCounts(props.changes).map(({ kind, count }) => (
        <Chip key={kind} className="py-0.5">
          {t(`proposals.review.process.count.${kind}`, { count })}
        </Chip>
      ))}
    </>
  );
}

/**
 * Under the diagram (ProcessReview design): "Entfernt:" with each removed task, its lane and its
 * removed link, and removed lanes; then "Umbenannt:", "Verschoben:" and "Neu verknüpft:" (the tasks,
 * then the lanes whose role changed: "Lane Versand, Rolle jetzt …") in one line,
 * separated by " · ". A drawing that changed in nothing listed says so.
 */
export function ProcessChangeLines(props: {
  readonly changes: ProcessChanges;
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { changes, labels } = props;
  const technical = labels.technical;
  const unnamed = t("processEdit.link.unnamed");
  const lane = (ref: LaneRef) => laneName(ref, plain, technical);
  const task = (item: { readonly id: string; readonly name?: string }) => (
    <>
      {item.name ?? unnamed}
      {technical && (
        <>
          {" "}
          <span className={BPMN_ID_CLASS}>{item.id}</span>
        </>
      )}
    </>
  );

  const removed: ReactNode[] = [
    ...changes.removed.map((item) => (
      <span key={item.id} data-removed={item.id}>
        {item.lane === undefined ? (
          task(item)
        ) : (
          <>
            {task(item)} ({lane(item.lane)})
          </>
        )}
        {item.links.length > 0 &&
          ` · ${t("proposals.review.process.removedLink", { links: linkPhrase(item.links, labels, plain) })}`}
      </span>
    )),
    ...changes.removedLanes.map((removedLane) => (
      <span key={`lane:${removedLane.id}`} data-removed={removedLane.id}>
        {laneText(removedLane, plain, technical)}
      </span>
    )),
  ];
  const groups: ReactNode[] = [];
  if (changes.renamed.length > 0) {
    groups.push(
      <Group
        key="renamed"
        label={t("proposals.review.process.group.renamed")}
        items={changes.renamed.map((item) => {
          const text = t("proposals.review.process.rename", {
            before: item.before ?? unnamed,
            after: item.after ?? unnamed,
          });
          return (
            <span key={item.id} data-renamed={item.id}>
              {item.lane ? t("proposals.review.process.lane", { name: text }) : text}
            </span>
          );
        })}
      />,
    );
  }
  if (changes.moved.length > 0) {
    const noLane = t("proposals.review.process.noLane");
    groups.push(
      <Group
        key="moved"
        label={t("proposals.review.process.group.moved")}
        items={changes.moved.map((item) => (
          <span key={item.id} data-moved={item.id}>
            {t("proposals.review.process.move", {
              name: item.name ?? unnamed,
              before: item.before === undefined ? noLane : lane(item.before),
              after: item.after === undefined ? noLane : lane(item.after),
            })}
          </span>
        ))}
      />,
    );
  }
  if (changes.relinked.length > 0 || changes.relinkedLanes.length > 0) {
    groups.push(
      <Group
        key="relinked"
        label={t("proposals.review.process.group.relinked")}
        items={[
          ...changes.relinked.map((item) => (
            <span key={item.id} data-relinked={item.id}>
              {task(item)} {item.words.map((word) => changeText(word, labels, plain)).join(", ")}
            </span>
          )),
          ...changes.relinkedLanes.map((relinked) => (
            <span key={`lane:${relinked.id}`} data-relinked={relinked.id}>
              {t("proposals.review.process.laneRole", {
                lane: laneText(relinked, plain, technical),
                role:
                  relinked.performer === undefined
                    ? t("processEdit.saveDialog.laneRoleNone")
                    : t("processEdit.saveDialog.roleNow", {
                        name: labels.element(relinked.performer),
                      }),
              })}
            </span>
          )),
        ]}
      />,
    );
  }
  const sentences =
    changes.flows.length > 0 ||
    changes.messageFlows.length > 0 ||
    changes.others.length > 0 ||
    changes.unlisted ||
    changes.layoutOnly;
  // In Expert mode each name in the sentences gets its BPMN id, as the groups' tasks do.
  const flowMarks = idMarks(technical);
  const messageMarks = idMarks(technical);
  const otherMarks = idMarks(technical);
  if (removed.length === 0 && groups.length === 0 && !sentences) return null;
  return (
    <div className="flex flex-col gap-1.5 border-border border-t px-4 py-3 text-[13px] text-text-2 leading-[19px]">
      {removed.length > 0 && (
        <p className="m-0">
          <Group label={t("proposals.review.process.group.removed")} items={removed} />
        </p>
      )}
      {groups.length > 0 && (
        <p className="m-0">
          {groups.map((group, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the groups are static per render
            <Fragment key={index}>
              {index > 0 && " · "}
              {group}
            </Fragment>
          ))}
        </p>
      )}
      {changes.flows.length > 0 && (
        <p className="m-0" data-changes="flows">
          {flowMarks.render(flowsSentence(plain, changes.flows, flowMarks.write))}
        </p>
      )}
      {changes.messageFlows.length > 0 && (
        <p className="m-0" data-changes="messageFlows">
          {messageMarks.render(
            messageFlowsSentence(plain, changes.messageFlows, messageMarks.write),
          )}
        </p>
      )}
      {changes.others.length > 0 && (
        <p className="m-0" data-changes="others">
          {otherMarks.render(
            plain("proposals.review.process.others", {
              count: changes.others.length,
              names: namedList(
                plain,
                changes.others.map((item) => otherText(item, plain, otherMarks.write, technical)),
              ),
            }),
          )}
        </p>
      )}
      {changes.unlisted && (
        <p className="m-0" data-changes="unlisted">
          {t("processEdit.saveDialog.diagramUnlisted")}
        </p>
      )}
      {changes.layoutOnly && <p className="m-0">{t("processEdit.saveDialog.diagramLayout")}</p>}
    </div>
  );
}

/**
 * A lane's name; an unnamed one by its BPMN id in Expert mode (`technical`), else "Unbenannte
 * Lane": technical ids only in Expert mode.
 */
function laneName(lane: LaneRef, t: Translate, technical: boolean): string {
  if (lane.name !== undefined) return lane.name;
  return technical ? lane.id : t("bpmn.unnamedKind.lane");
}

/** "Lane Versand", "Lane Lane_1" (Expert mode) or "Unbenannte Lane". */
function laneText(lane: LaneRef, t: Translate, technical: boolean): string {
  return lane.name === undefined && !technical
    ? t("bpmn.unnamedKind.lane")
    : t("proposals.review.process.lane", { name: laneName(lane, t, technical) });
}

/**
 * An event, gateway or new lane with its changes: "Ende (Endereignis →
 * Zwischenereignis)", "Lane Versand (neu)", "Prüfung (vorher Gateway prüfen, Vertrieb → Versand)";
 * the name through `write` (in Expert mode with its BPMN id), an unnamed lane a node moved from or
 * to by its id only when `technical`.
 */
export function otherText(
  item: ChangedOther,
  t: Translate,
  write: NameWriter = plainName,
  technical = false,
): string {
  const name = item.lane
    ? item.name === undefined
      ? t("bpmn.unnamedKind.lane")
      : t("proposals.review.process.lane", { name: item.name })
    : nodeName(t, { ...item, task: false });
  return itemText(
    t,
    write(item.id, name),
    item.changes.map((change) => otherWord(change, t, technical)),
  );
}

/** One change of an event, gateway or lane in words: "neu", "vorher …", "Endereignis → …". */
function otherWord(change: OtherChange, t: Translate, technical: boolean): string {
  const noLane = t("proposals.review.process.noLane");
  switch (change.kind) {
    case "added":
      return t("bpmn.change.added");
    case "removed":
      return t("processEdit.saveDialog.diagramItemRemoved");
    case "renamed":
      return change.before === undefined
        ? t("bpmn.change.renamed")
        : t("processEdit.saveDialog.diagramWas", { name: change.before });
    case "retyped":
      return t("processEdit.saveDialog.diagramFromTo", {
        before: typeName(t, change.before),
        after: typeName(t, change.after),
      });
    case "moved":
      return t("processEdit.saveDialog.diagramFromTo", {
        before: change.before === undefined ? noLane : laneName(change.before, t, technical),
        after: change.after === undefined ? noLane : laneName(change.after, t, technical),
      });
  }
}

function names(keys: readonly string[], labels: DiagnosticLabels): string {
  return keys.map(labels.element).join(", ");
}

/** One link of a step in words: the system, "ohne IT (von Hand)", "liest …", "Rolle …". */
function linkText(word: LinkWord, labels: DiagnosticLabels, t: Translate): string {
  switch (word.kind) {
    case "system":
      return labels.element(word.key);
    case "manual":
      return t("processEdit.link.manual");
    case "reads":
      return t("processEdit.saveDialog.reads", { names: names(word.keys, labels) });
    case "writes":
      return t("processEdit.saveDialog.writes", { names: names(word.keys, labels) });
    case "via":
      return t("processEdit.saveDialog.via", { names: names(word.keys, labels) });
    case "role":
      return t("processEdit.saveDialog.role", { name: labels.element(word.key) });
    case "calls":
      return t("processEdit.saveDialog.calls", { name: labels.element(word.key) });
  }
}

/** "ERP · Vertrieb (liest Kundenauftrag)": the system, the rest in parentheses. */
function linkPhrase(links: readonly LinkWord[], labels: DiagnosticLabels, t: Translate): string {
  const words = links.map((word) => linkText(word, labels, t));
  const [first, ...rest] = words;
  if (first === undefined) return "";
  const head = links[0]?.kind === "system" || links[0]?.kind === "manual";
  if (!head) return words.join(", ");
  return rest.length === 0 ? first : `${first} (${rest.join(", ")})`;
}

/** One link change in words, as the save dialog says it ("liest jetzt auch Kundenstamm"). */
function changeText(word: ChangeWord, labels: DiagnosticLabels, t: Translate): string {
  switch (word.kind) {
    case "systemNow":
      return t("processEdit.saveDialog.systemNow", { system: labels.element(word.key) });
    case "systemNone":
      return t("processEdit.saveDialog.systemNone");
    case "manualNow":
      return t("processEdit.saveDialog.manualNow");
    case "readsAdded":
    case "readsRemoved":
    case "writesAdded":
    case "writesRemoved":
      return t(`processEdit.saveDialog.${word.kind}`, { names: names(word.keys, labels) });
    case "viaAdded":
    case "viaRemoved":
      return t(`proposals.review.process.${word.kind}`, { names: names(word.keys, labels) });
    case "roleNow":
      return t("processEdit.saveDialog.roleNow", { name: labels.element(word.key) });
    case "roleNone":
      return t("processEdit.saveDialog.roleNone");
    case "callsNow":
      return t("processEdit.saveDialog.callsNow", { name: labels.element(word.key) });
    case "callsNone":
      return t("processEdit.saveDialog.callsNone");
    case "linked":
      return t("proposals.review.process.linked", { links: linkPhrase(word.links, labels, t) });
    case "unlinked":
      return t("proposals.review.process.unlinked");
  }
}
