/**
 * The Verknüpfung panel of the process editor (ProcessEdit designs): for the selected task its
 * name (as drawn), lane, link state and, when the page is writable, the pickers of
 * `StepLinkForm`, whose changes apply to the working copy at once (web-step-linking-panel); its
 * role (`StepRoleField`: the step's own, else the lane's, and "Andere Rolle") and findings.
 * Read-only, it lists the links. A selected lane or pool shows "Wer arbeitet hier?", its
 * performer, and how many tasks it applies to (web-step-linking-lanes-expert). Expert mode adds
 * the BPMN ids, the DSL paths, "Über" and the source with "Im Editor öffnen". Nothing (or no task)
 * selected: the process with its linked-task count and a hint.
 */
import type {
  CompanyModel,
  Diagnostic,
  LandscapeKey,
  PerformerKey,
  Process,
  ProcessKey,
  ProcessStep,
  SourceLocation,
} from "@c4visual/model";
import { Fragment, type Ref, useId } from "react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { OpenInEditorButton, SourceLink } from "../editor/source-link";
import { calledProcessFindings } from "../process-journey/called-process-findings";
import { findingChipLabel, stepFindings } from "../process-journey/journey-data";
import type { Compiled } from "../views/compiled";
import { dslPath, qualifiedName, type Translate } from "../views/names";
import { usePlainT } from "../views/text";
import { Chip, FINDING_CARD, Label, SEVERITY_TEXT } from "../views/ui/panel";
import { unnamedLane } from "./diagram-names";
import type { DrawingLane, DrawingTask } from "./drawing";
import { mappedLane } from "./lane-roles";
import type { LinkOptions, StepLinkValue } from "./link-options";
import type { LinkRefusal } from "./link-working-copy";
import {
  FieldValue,
  nextStepLinkValue,
  PerformerMenuItems,
  performerMenuClassName,
  type StepLinkChange,
  StepLinkForm,
  StepRoleField,
  usePerformerSearch,
} from "./step-link-form";

const FIELD_LABEL = "font-medium text-[13px] leading-[19px]";
const PATH = "font-mono text-text-muted text-xs";

/** The panel body for the selected task. */
export function TaskLinks(props: {
  /** The task's BPMN id. */
  readonly id: string;
  /** The task as drawn; `undefined` before the drawing is read. */
  readonly task: DrawingTask | undefined;
  /** The lanes around the task, innermost first, then its pool (`Drawing.laneChain`). */
  readonly laneChain: readonly string[];
  /** The working copy's (or the loaded commit's) compile, and the process in it. */
  readonly compiled: Compiled;
  readonly process: Process;
  readonly writable: boolean;
  readonly technical: boolean;
  /** The pickers' choices and the value they show (pending while a change applies). */
  readonly options: LinkOptions;
  readonly value: StepLinkValue;
  readonly onChange: (change: StepLinkChange, next: StepLinkValue) => void;
  readonly refusal: LinkRefusal | undefined;
  readonly systemRef?: Ref<HTMLButtonElement>;
  /** "Neues Werkzeug…" in the System menu (`StepLinkForm`); without it, no such item. */
  readonly onNewTool?: () => void;
  /** Expert mode: where the step is declared in the loaded commit, and the ref to open it on. */
  readonly source: SourceLocation | undefined;
  readonly currentRef: string;
}) {
  const { id, task, compiled, process, technical } = props;
  const t = usePlainT();
  const step = process.steps.find((candidate) => candidate.id === id);
  const label = (key: string) => (technical ? dslPath(key) : qualifiedName(compiled.model, key));
  const performerLabel = usePerformerLabel(props.options, compiled.model);
  const name = task?.name ?? step?.name;
  const inherited = mappedLane(process, props.laneChain)?.performer;
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label>{t("processEdit.link.task")}</Label>
        <p className="font-semibold text-lg leading-6">
          {name ?? (technical ? id : t("processEdit.link.unnamed"))}
        </p>
        {technical && name !== undefined && <span className={PATH}>{id}</span>}
        {task?.lane !== undefined && (
          <p className="text-[13px] text-text-3">
            {task.lane.name === undefined
              ? unnamedLane(t, false)
              : t("processEdit.link.lane", { name: task.lane.name })}
            {technical && <span className={cn("ml-2", PATH)}>{task.lane.id}</span>}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {step === undefined ? (
          <Chip tone="info" className="py-0.5">
            {t("processEdit.link.unlinked")}
          </Chip>
        ) : (
          <Chip tone="ok" className="py-0.5">
            {t("processEdit.link.linked")}
          </Chip>
        )}
        {task?.isNew === true && (
          <Chip tone="neutral" className="py-0.5">
            {t("processEdit.link.new")}
          </Chip>
        )}
      </div>
      {props.writable ? (
        <>
          <StepLinkForm
            process={process.key}
            value={props.value}
            options={props.options}
            onChange={props.onChange}
            technical={technical}
            {...(props.systemRef === undefined ? {} : { systemRef: props.systemRef })}
            {...(props.onNewTool === undefined ? {} : { onNewTool: props.onNewTool })}
          />
          <Refusal refusal={props.refusal} technical={technical} t={t} />
        </>
      ) : (
        <LinkRows step={step} label={label} technical={technical} t={t} />
      )}
      <StepRoleField
        performer={props.value.performer}
        inherited={inherited}
        options={props.options.performers}
        label={performerLabel}
        writable={props.writable}
        technical={technical}
        onChange={(performer) =>
          props.onChange({ performer }, nextStepLinkValue(props.value, { performer }))
        }
      />
      <Findings
        // Another task: no explanation stays open.
        key={id}
        compiled={compiled}
        process={process}
        id={id}
        system={step?.system}
        calls={step?.calls}
        technical={technical}
        t={t}
      />
      {technical && props.source !== undefined && (
        <Source source={props.source} currentRef={props.currentRef} t={t} />
      )}
      {props.writable && (
        <p className="text-[13px] text-text-2 leading-[19px]">{t("processEdit.link.applyHint")}</p>
      )}
    </>
  );
}

/** The display name of a performer: as the role pickers label it, else its name in the model. */
function usePerformerLabel(options: LinkOptions, model: CompanyModel) {
  return (key: PerformerKey) =>
    options.performers.find((option) => option.key === key)?.label ?? qualifiedName(model, key);
}

/** Read-only: the links as rows (Experts: via too). */
function LinkRows(props: {
  readonly step: ProcessStep | undefined;
  readonly label: (key: string) => string;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { step, label, t } = props;
  const list = (keys: readonly string[] | undefined) =>
    keys === undefined || keys.length === 0 ? "–" : keys.map(label).join(", ");
  const rows: [string, string][] = [
    [
      t("processEdit.link.system"),
      step?.system === undefined
        ? step?.manual === true
          ? t("processEdit.link.manual")
          : "–"
        : label(step.system),
    ],
    [t("processEdit.link.reads"), list(step?.reads)],
    [t("processEdit.link.writes"), list(step?.writes)],
  ];
  if (props.technical) rows.push([t("processEdit.link.via"), list(step?.via)]);
  rows.push([t("processEdit.link.calls"), step?.calls === undefined ? "–" : label(step.calls)]);
  return (
    <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-text-muted">{name}</dt>
          <dd className="m-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The code of "local element awaiting review" (shadow IT, ADR-0003). */
const LOCAL_REVIEW = "C4V-LOC-001";

/**
 * "Befunde dieser Aufgabe": the findings on the step, as finding cards, then the shadow-IT review
 * of the local system it runs on (C4V-LOC-001, web-link-new-local-tool), so a task linked to a
 * new tool says that the tool awaits IT's review, and what the process it names causes (a loop, an
 * archived process: `calledProcessFindings`).
 */
function Findings(props: {
  readonly compiled: Compiled;
  readonly process: Process;
  readonly id: string;
  /** The system the step runs on. */
  readonly system: LandscapeKey | undefined;
  /** The process that describes the step. */
  readonly calls: ProcessKey | undefined;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { t, technical, system } = props;
  const { locale } = useLocale();
  const { audience } = useAudience();
  const labels = diagnosticLabels(props.compiled.model, audience);
  const findings: Diagnostic[] = [
    ...stepFindings(props.compiled.diagnostics, props.process.key, props.id),
    ...(system === undefined
      ? []
      : props.compiled.diagnostics.filter(
          (diagnostic) => diagnostic.code === LOCAL_REVIEW && diagnostic.target === system,
        )),
    ...calledProcessFindings(
      props.compiled.model,
      props.compiled.diagnostics,
      props.process.key,
      props.calls,
    ),
  ];
  const explanations = useExplanations<HTMLDivElement>(findings);
  return (
    <div ref={explanations.region} className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>{t("processEdit.link.findings")}</span>
      {findings.length === 0 ? (
        <p className="text-[13px] text-text-2">{t("processEdit.link.noFindings")}</p>
      ) : (
        findings.map((diagnostic, index) => {
          const { name, explanation } = explanations.of(index, diagnostic);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; the order is stable
            <Fragment key={index}>
              <div
                data-code={diagnostic.code}
                className={cn(
                  "rounded-lg border p-3 text-[13px] leading-[19px]",
                  FINDING_CARD[diagnostic.severity],
                )}
              >
                <b className={SEVERITY_TEXT[diagnostic.severity]}>
                  {findingChipLabel(t, diagnostic)}
                </b>
                {technical && (
                  <span className="ml-2 font-mono text-text-muted text-xs">{diagnostic.code}</span>
                )}
                <br />
                {name}
                {diagnosticMessage(locale, diagnostic, labels)}
              </div>
              {explanation}
            </Fragment>
          );
        })
      )}
    </div>
  );
}

/**
 * Quelle (Expert mode): `file:line` of the declaration and "Im Editor öffnen", both to the DSL
 * editor of the ref at that place (`?file=&line=&column=&endLine=&endColumn=`, 1-based, the
 * declaration's whole range, selected).
 */
function Source(props: {
  readonly source: SourceLocation;
  readonly currentRef: string;
  readonly t: Translate;
}) {
  const { source, currentRef, t } = props;
  return (
    <div className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>{t("processEdit.link.source")}</span>
      <SourceLink source={source} currentRef={currentRef} className="self-start break-all" />
      <OpenInEditorButton
        source={source}
        currentRef={currentRef}
        variant="secondary"
        className="min-h-9 self-start"
      />
    </div>
  );
}

/** A change that did not apply: why, and that the working copy is as before. */
function Refusal(props: {
  readonly refusal: LinkRefusal | undefined;
  readonly technical: boolean;
  readonly t: Translate;
}) {
  const { refusal, t } = props;
  if (refusal === undefined) return null;
  const file = refusal.kind === "refused" ? refusal.failure.params.file : undefined;
  return (
    <p
      role="alert"
      className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      {refusal.kind === "refused" && refusal.failure.reason === "file_has_errors"
        ? t("processEdit.link.refusedFile", { file: String(file) })
        : t("processEdit.link.refused")}
      {props.technical && refusal.kind === "refused" && (
        <span className="ml-2 font-mono text-text-muted text-xs">{refusal.failure.reason}</span>
      )}
    </p>
  );
}

/**
 * The panel body for a selected lane or pool (ProcessEdit designs "Panel bei gewählter Lane"):
 * LANE (or POOL) and its name, "Wer arbeitet hier?" (a role, an actor or a department, or none:
 * `setLanePerformer`), and how many tasks without a role of their own it applies to.
 */
export function LaneLinks(props: {
  readonly lane: DrawingLane;
  readonly compiled: Compiled;
  readonly writable: boolean;
  readonly technical: boolean;
  readonly options: LinkOptions;
  /** The lane's performer as the picker shows it (pending while a change applies). */
  readonly value: PerformerKey | undefined;
  readonly onChange: (performer: PerformerKey | null) => void;
  /** How many tasks the performer applies to (`laneTasks`). */
  readonly tasks: number;
  readonly refusal: LinkRefusal | undefined;
  /** Expert mode: where the lane statement is declared in the loaded commit. */
  readonly source: SourceLocation | undefined;
  readonly currentRef: string;
}) {
  const { lane, technical, value } = props;
  const t = usePlainT();
  const id = useId();
  const label = usePerformerLabel(props.options, props.compiled.model);
  const search = usePerformerSearch(props.options.performers);
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label>{t(lane.pool ? "processEdit.lane.pool" : "processEdit.lane.lane")}</Label>
        <p className="font-semibold text-lg leading-6">
          {lane.name ?? (technical ? lane.id : unnamedLane(t, lane.pool))}
        </p>
        {technical && lane.name !== undefined && <span className={PATH}>{lane.id}</span>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label id={`${id}-label`} htmlFor={`${id}-performer`} className={FIELD_LABEL}>
          {t("processEdit.lane.performer")}
        </label>
        {props.writable ? (
          <DropdownMenu onOpenChange={search.onOpenChange}>
            <DropdownMenuTrigger asChild {...search.triggerProps}>
              <button
                type="button"
                id={`${id}-performer`}
                aria-labelledby={`${id}-label ${id}-value`}
                className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-border-input bg-surface px-2.5 text-left text-sm text-text"
              >
                <FieldValue
                  id={`${id}-value`}
                  name={value === undefined ? undefined : label(value)}
                  path={technical && value !== undefined ? dslPath(value) : undefined}
                  placeholder={t("processEdit.lane.choose")}
                />
                <span aria-hidden="true" className="text-text-muted">
                  ▾
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className={performerMenuClassName(search, true)}
              {...search.contentProps}
            >
              <PerformerMenuItems
                search={search}
                value={value}
                options={props.options.performers}
                first={t("processEdit.lane.none")}
                technical={technical}
                onChange={props.onChange}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <p id={`${id}-performer`} className="m-0 flex text-sm">
            <span
              className={cn("min-w-0 flex-1 truncate", value === undefined && "text-text-muted")}
            >
              {value === undefined ? t("processEdit.lane.nobody") : label(value)}
            </span>
            {technical && value !== undefined && (
              <span className={cn("ml-2", PATH)}>{dslPath(value)}</span>
            )}
          </p>
        )}
        {props.writable && <Refusal refusal={props.refusal} technical={technical} t={t} />}
      </div>
      <p className="text-text-muted text-xs leading-[18px]">
        {t("processEdit.lane.appliesTo", { count: props.tasks })}
      </p>
      {technical && props.source !== undefined && (
        <Source source={props.source} currentRef={props.currentRef} t={t} />
      )}
    </>
  );
}

/** Nothing (or no task) selected: the process, its linked tasks and a hint. */
export function ProcessLinks(props: {
  readonly process: Process;
  /** How many tasks are linked (`processCoverage` of the drawing, else the compile's `bpmnCoverage`). */
  readonly coverage: { readonly total: number; readonly mapped: readonly string[] } | undefined;
  readonly writable: boolean;
  /** A new diagram's `setProcessBpmn` that did not apply (web-process-new-diagram). */
  readonly refusal?: LinkRefusal | undefined;
  readonly technical?: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { coverage } = props;
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label>{t("processEdit.link.process")}</Label>
        <p className="font-semibold text-lg leading-6">{props.process.name}</p>
        {coverage !== undefined && (
          <p className="text-[13px] text-text-2">
            {t("processEdit.link.processCounts", {
              total: coverage.total,
              mapped: coverage.mapped.length,
            })}
          </p>
        )}
      </div>
      <p className="text-[13px] text-text-2">
        {t(props.writable ? "processEdit.link.hint" : "processEdit.link.hintReadOnly")}
      </p>
      {props.writable && (
        <Refusal refusal={props.refusal} technical={props.technical === true} t={pt} />
      )}
    </>
  );
}
