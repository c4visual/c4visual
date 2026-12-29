/**
 * „Was hilft als Nächstes?“ (#727) in the panel of the maturity badge: at most three steps by fixed rules (`valueStreamNextSteps`), and a table with six
 * checks per process. It has no grade and no share, and changes nothing of the score beside it. A step's button leads to where it is done, for those who
 * may; the others read who can. Management mode has neither buttons nor putting aside, and so has a version that is fixed.
 */
import { refKind, takesReports } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type LandscapeKey,
  NEXT_STEP_CHECKS,
  type NextStep,
  type NextStepCheck,
  type NextStepCheckState,
  type NextStepGoal,
  type NextStepReason,
  type NextSteps,
  type Process,
  type ProcessStanding,
  type ValueStreamKey,
  valueStreamNextSteps,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckIcon, HelpCircleIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { useDocumentAccess } from "../documents/document-access";
import { documentStatesQuery } from "../documents/queries";
import type { EditSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { openReportsQuery } from "../reader-reports/reports-data";
import type { Compiled } from "../views/compiled";
import { dslPath, nameOf } from "../views/text";
import { Chip } from "../views/ui/panel";
import { journeyEditAccess } from "./journey-access";
import {
  isOneSentence,
  placeOf,
  readPutAside,
  reportsOf,
  standingOf,
  subjectOf,
  systemsOnStream,
  writePutAside,
} from "./next-steps-data";
import { ProcessOwnerDialog } from "./process-owner";
import { mayReviewStatus } from "./review-status";

export type AskedGoal = "system" | "people" | undefined;

export function NextStepsSection(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly valueStream: ValueStreamKey;
  readonly goal: AskedGoal;
  /** The id of the system, for `goal` `system`. */
  readonly system: string | undefined;
  readonly onGoal: (goal: AskedGoal, system: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const titleId = useId();
  const { compiled, currentRef, valueStream } = props;
  const { model } = compiled;
  const states = useQuery(documentStatesQuery(currentRef));
  // Nobody can report on a version that is fixed, nor in the public demo: there nothing is open.
  const canBeReported = takesReports(currentRef) && session?.publicDemo !== true;
  const reports = useQuery({ ...openReportsQuery(currentRef), enabled: canBeReported });
  const isLoading = states.isPending || (canBeReported && reports.isPending);
  const hasFailed = states.isError || (canBeReported && reports.isError);

  const user = session?.user.id ?? "";
  // On a proposal one looks at a change; what is next is done on `main` or in a scenario.
  const mayAct =
    audience !== "management" && ["main", "scenario"].includes(refKind(currentRef) ?? "");
  const place = placeOf(currentRef, valueStream);
  const [putAside, setPutAside] = useState(() => readPutAside(user, place));
  const keep = (marks: readonly string[]) => {
    writePutAside(user, place, marks);
    setPutAside(marks);
  };
  /** The step somebody acts on goes away: the focus goes to the heading, and what has happened is said. */
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState("");
  const settle = (text: string) => {
    setSaid(text);
    heading.current?.focus({ preventScroll: true });
  };
  /** Whose owner is being stated. Here, because the step goes once that is saved, and the dialog stays to say so. */
  const [naming, setNaming] = useState<{ process: Process; modes: EditSubmitModes }>();

  const goal = goalOf(model, props.goal, props.system);
  const next = useMemo(() => {
    if (isLoading) return undefined;
    return valueStreamNextSteps(model, valueStream, {
      stepSequences: compiled.stepSequences,
      ...(states.data === undefined ? {} : { documents: standingOf(states.data) }),
      ...(!canBeReported
        ? { reports: new Map() }
        : reports.data === undefined
          ? {}
          : { reports: reportsOf(reports.data) }),
      goal,
      ...(mayAct ? { putAside: new Set(putAside) } : {}),
    });
  }, [
    isLoading,
    model,
    valueStream,
    compiled.stepSequences,
    states.data,
    canBeReported,
    reports.data,
    goal,
    mayAct,
    putAside,
  ]);

  // What was put aside and is no step any more is settled: should it come up again one day, it is a new one.
  const marks = mayAct && next?.unknown === false ? next.marks : undefined;
  useEffect(() => {
    if (marks === undefined || putAside.every((mark) => marks.includes(mark))) return;
    const left = putAside.filter((mark) => marks.includes(mark));
    writePutAside(user, place, left);
    setPutAside(left);
  }, [marks, putAside, user, place]);

  // Without a stage there is nothing to say; the panel names that itself.
  if (next !== undefined && next.processes.length + next.emptyStages.length === 0) return null;
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 border-border border-b pb-4"
      data-next-steps=""
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h4 id={titleId} ref={heading} tabIndex={-1} className="m-0 font-semibold text-[15px]">
          {t("explore.processMap.nextSteps.title")}
        </h4>
        {next !== undefined && (
          <GoalChoice
            compiled={compiled}
            next={next}
            goal={props.goal}
            system={props.system}
            onGoal={props.onGoal}
          />
        )}
        <span role="status" className="sr-only">
          {said}
        </span>
      </div>
      {next === undefined ? (
        <p role="status" className="m-0 text-[13px] text-text-3">
          {t("explore.processMap.nextSteps.loading")}
        </p>
      ) : (
        <>
          <Steps
            compiled={compiled}
            currentRef={currentRef}
            next={next}
            mayAct={mayAct}
            onPutAside={(step) => {
              keep([...putAside, step.mark]);
              const name = nameOf(model, subjectOf(step));
              settle(t("explore.processMap.nextSteps.nowAside", { name }));
            }}
            onName={(process, modes) => setNaming({ process, modes })}
          />
          {next.unknown && (
            <DialogNote role="status">
              {t(
                `explore.processMap.nextSteps.${states.isError ? "unknown" : hasFailed ? "unknownReports" : "someUnknown"}`,
              )}{" "}
              {hasFailed && (
                <button
                  type="button"
                  onClick={() => {
                    settle("");
                    if (states.isError) void states.refetch();
                    if (reports.isError) void reports.refetch();
                  }}
                  className={LINK}
                >
                  {t("explore.processMap.nextSteps.retry")}
                </button>
              )}
            </DialogNote>
          )}
          {next.putAside > 0 && (
            <p className="m-0 text-[13px] text-text-3">
              {t("explore.processMap.nextSteps.aside", { count: next.putAside })}{" "}
              <button
                type="button"
                onClick={() => {
                  keep([]);
                  settle(t("explore.processMap.nextSteps.nowShown"));
                }}
                className={LINK}
              >
                {t("explore.processMap.nextSteps.showAgain")}
              </button>
            </p>
          )}
          {goal.goal === "people" && next.rolesWithoutCount.length > 0 && (
            <p className="m-0 max-w-[720px] text-[13px] text-text-3">
              {t("explore.processMap.nextSteps.goal.withoutCount", {
                roles: next.rolesWithoutCount.map((role) => nameOf(model, role)).join(", "),
              })}
            </p>
          )}
          <StandingTable model={model} currentRef={currentRef} next={next} />
        </>
      )}
      {naming !== undefined && (
        <ProcessOwnerDialog
          compiled={compiled}
          currentRef={currentRef}
          process={naming.process}
          modes={naming.modes}
          onClose={() => setNaming(undefined)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            heading.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </section>
  );
}

const LINK = "min-h-6 cursor-pointer font-semibold text-accent underline-offset-2 hover:underline";

/** Constants, so that the steps are not worked out anew with every drawing of the page. */
const GENERAL: NextStepGoal = { goal: "general" };
const PEOPLE: NextStepGoal = { goal: "people" };
const SYSTEMS = new WeakMap<object, NextStepGoal>();

/** What is asked for; a system the version does not have, or none yet, is as in general. */
function goalOf(model: CompanyModel, goal: AskedGoal, id: string | undefined): NextStepGoal {
  if (goal === "people") return PEOPLE;
  const system = id === undefined ? undefined : model.elements[`element:${id}` as LandscapeKey];
  if (goal !== "system" || system?.kind !== "system") return GENERAL;
  const known = SYSTEMS.get(system) ?? { goal: "system", system: system.key };
  SYSTEMS.set(system, known);
  return known;
}

const SELECT =
  "h-8 min-w-0 max-w-[280px] cursor-pointer truncate rounded-lg border border-border-input bg-surface px-2 text-[13px] text-text";

function GoalChoice(props: {
  readonly compiled: Compiled;
  readonly next: NextSteps;
  readonly goal: AskedGoal;
  readonly system: string | undefined;
  readonly onGoal: (goal: AskedGoal, system: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { compiled, next, goal, onGoal } = props;
  const { processes } = next;
  const { phasedOut, others } = useMemo(
    () => systemsOnStream(compiled.model, { processes }, compiled, locale),
    [compiled, processes, locale],
  );
  const groups = [
    { label: t("explore.processMap.nextSteps.goal.phaseOut"), systems: phasedOut },
    { label: t("explore.processMap.nextSteps.goal.others"), systems: others },
  ].filter(({ systems }) => systems.length > 0);
  const known = [...phasedOut, ...others].some(({ key }) => dslPath(key) === props.system);
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex flex-wrap items-center gap-x-2 text-[13px] text-text-3">
        {t("explore.processMap.nextSteps.goal.label")}
        <select
          value={goal ?? "general"}
          onChange={(event) => {
            const { value } = event.currentTarget;
            onGoal(value === "system" || value === "people" ? value : undefined, undefined);
          }}
          className={SELECT}
        >
          {(["general", "system", "people"] as const).map((one) => (
            <option key={one} value={one}>
              {t(`explore.processMap.nextSteps.goal.${one}`)}
            </option>
          ))}
        </select>
      </label>
      {goal === "system" && (
        <label className="flex flex-wrap items-center gap-x-2 text-[13px] text-text-3">
          {t("explore.processMap.nextSteps.goal.whichSystem")}
          <select
            value={known ? props.system : ""}
            onChange={(event) => onGoal("system", event.currentTarget.value || undefined)}
            className={SELECT}
          >
            <option value="">{t("explore.processMap.nextSteps.goal.chooseSystem")}</option>
            {groups.map(({ label, systems }) => (
              <optgroup key={label} label={label}>
                {systems.map((system) => (
                  <option key={system.key} value={dslPath(system.key)} lang={content}>
                    {system.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
    </span>
  );
}

interface StepProps {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly mayAct: boolean;
  readonly onPutAside: (step: NextStep) => void;
  readonly onName: (process: Process, modes: EditSubmitModes) => void;
}

function Steps(props: StepProps & { readonly next: NextSteps }) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { compiled, next } = props;
  const { model } = compiled;
  const { steps, processes, emptyStages } = next;
  const text = useStepText(model);
  const item =
    "flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-3 text-[14px]";
  if (steps.length === 0) {
    if (next.putAside > 0)
      return <p className="m-0 text-[14px]">{t("explore.processMap.nextSteps.allAside")}</p>;
    const isMet = emptyStages.length === 0 && processes.every(({ complete }) => complete);
    if (!isMet || processes.length === 0) return null;
    return (
      <p className="m-0 max-w-[720px] text-[14px]" data-next-steps-met="">
        {t("explore.processMap.nextSteps.allMet")}{" "}
        <Link
          to="/r/$ref/instructions"
          params={{ ref: props.currentRef }}
          search={{ list: "tests" }}
        >
          {t("explore.processMap.nextSteps.testCases")}
        </Link>
      </p>
    );
  }
  return (
    <ol className="m-0 flex max-w-[860px] list-none flex-col gap-2 p-0">
      {isOneSentence(steps) ? (
        <li className={item} data-next-step={steps[0]?.rule}>
          <span className="max-w-[720px]">{text(steps[0] as NextStep, true)}</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {steps.map((step) => (
              <li
                key={step.mark}
                className="flex flex-col gap-1 border-border border-t pt-2"
                data-next-step-of={step.process ?? step.stage}
              >
                <span className="font-semibold" lang={content}>
                  {nameOf(model, subjectOf(step))}
                </span>
                <Because model={model} step={step} />
                <StepActions {...props} step={step} />
              </li>
            ))}
          </ul>
        </li>
      ) : (
        steps.map((step) => (
          <li
            key={step.mark}
            className={item}
            data-next-step={step.rule}
            data-next-step-of={step.process ?? step.stage}
          >
            <span className="max-w-[720px]">{text(step, false)}</span>
            <Because model={model} step={step} />
            <StepActions {...props} step={step} />
          </li>
        ))
      )}
    </ol>
  );
}

/** What is done, by whom and what for: one fixed text per rule. */
function useStepText(model: CompanyModel) {
  const { t } = useTranslation();
  return (step: NextStep, isForThree: boolean) => {
    const name = (key: Parameters<typeof nameOf>[1] | undefined) =>
      key === undefined ? "" : nameOf(model, key);
    const values = {
      who:
        step.department === undefined
          ? t("explore.processMap.nextSteps.it")
          : name(step.department),
      ...{ process: name(step.process), document: name(step.document), stage: name(step.stage) },
    };
    if (isForThree) return t(`explore.processMap.nextSteps.three.${step.rule}`, values);
    if (step.rule === "approveInstruction" && step.proposed)
      return t("explore.processMap.nextSteps.step.approveInstruction_proposed", values);
    return t(`explore.processMap.nextSteps.step.${step.rule}`, values);
  };
}

/** Why the goal lets it come first. */
function Because({ model, step }: { readonly model: CompanyModel; readonly step: NextStep }) {
  const { t } = useTranslation();
  if (step.goal === undefined) return null;
  const name = nameOf(model, step.goal);
  return (
    <span className="text-[13px] text-text-3">
      {t(
        step.goal.startsWith("role:")
          ? "explore.processMap.nextSteps.goal.becausePeople"
          : "explore.processMap.nextSteps.goal.becauseSystem",
        { name },
      )}
    </span>
  );
}

function StepActions(props: StepProps & { readonly step: NextStep }) {
  const { t } = useTranslation();
  const { compiled, currentRef, step } = props;
  const { model } = compiled;
  const { access } = useDocumentAccess(currentRef);
  const isAllowed = useMay(compiled, currentRef)(step);
  if (!props.mayAct) return null;
  const process = step.process === undefined ? undefined : model.elements[step.process];
  const modes = process === undefined ? undefined : access(process.department);
  const label = t(`explore.processMap.nextSteps.action.${step.rule}`);
  const subject = nameOf(model, subjectOf(step));
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
      {!isAllowed ? (
        <span className="text-text-3">
          {step.department === undefined
            ? t("explore.processMap.nextSteps.whoCanIt")
            : t(
                step.rule === "approveInstruction"
                  ? "explore.processMap.nextSteps.whoCanApprove"
                  : "explore.processMap.nextSteps.whoCan",
                { department: nameOf(model, step.department) },
              )}
        </span>
      ) : step.rule === "nameResponsible" ? (
        <Button
          aria-label={`${label}: ${subject}`}
          onClick={() => {
            if (process !== undefined && modes !== undefined) props.onName(process, modes);
          }}
        >
          {label}
        </Button>
      ) : (
        <Button asChild>
          <StepLink currentRef={currentRef} step={step} label={`${label}: ${subject}`}>
            {label}
          </StepLink>
        </Button>
      )}
      {isAllowed && step.rule === "writeInstruction" && (
        <Link to="/r/$ref/instructions/import" params={{ ref: currentRef }}>
          {t("explore.processMap.nextSteps.bringIn")}
        </Link>
      )}
      <button
        type="button"
        aria-label={t("explore.processMap.nextSteps.putAsideNamed", { name: subject })}
        onClick={() => props.onPutAside(step)}
        className={LINK}
      >
        {t("explore.processMap.nextSteps.putAside")}
      </button>
    </span>
  );
}

/** Whether the person may do a step here; the server decides, this only leaves out what it would refuse. */
function useMay(compiled: Compiled, currentRef: string) {
  const { audience } = useAudience();
  const session = useSession().data;
  const proposal = useProposalAuthor(session, currentRef);
  const { access } = useDocumentAccess(currentRef);
  const { model } = compiled;
  return (step: NextStep): boolean => {
    const process: Process | undefined =
      step.process === undefined ? undefined : model.elements[step.process];
    if (process === undefined) return access("catalog") !== undefined;
    switch (step.rule) {
      case "describe":
        return journeyEditAccess({ session, ref: currentRef, process, model, proposal }).writable;
      case "agree":
      case "rework":
        return mayReviewStatus({
          ...{ role: session?.role, scope: session?.departments ?? [], ref: currentRef },
          ...{ audience, model, process },
        });
      case "approveInstruction":
        // Only the word of the department makes it approved; with anybody else's it is taken over (ADR-0051).
        return (
          step.department !== undefined &&
          session?.departments.includes(step.department) === true &&
          access(step.department) !== undefined
        );
      default:
        return access(step.department ?? process.department) !== undefined;
    }
  };
}

/** Where the step is done. */
function StepLink(props: {
  readonly currentRef: string;
  readonly step: NextStep;
  /** The button's words with what it is about. */
  readonly label: string;
  /** From the button around it. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { currentRef: ref, step, label, children, className, ...button } = props;
  const about = { ...button, "aria-label": label, className: cn(className, "no-underline") };
  if (step.document !== undefined)
    return (
      <Link to="/r/$ref/e/documents/$key" params={{ ref, key: step.document }} {...about}>
        {children}
      </Link>
    );
  if (step.process === undefined)
    return (
      <Link to="/r/$ref/editor" params={{ ref }} {...about}>
        {children}
      </Link>
    );
  const id = dslPath(step.process);
  if (step.rule === "describe")
    return (
      <Link to="/r/$ref/process/$id/edit" params={{ ref, id }} {...about}>
        {children}
      </Link>
    );
  if (step.rule === "writeInstruction")
    return (
      <Link
        to="/r/$ref/instructions/new"
        params={{ ref }}
        search={{ process: step.process }}
        {...about}
      >
        {children}
      </Link>
    );
  return (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref, id }}
      {...(step.rule === "reportOpen" ? { search: { rail: "instructions" as const } } : {})}
      {...about}
    >
      {children}
    </Link>
  );
}

/** A check that is judged by itself: met is the tick alone, open a word that stands out. One that does not apply never comes here, its reason stands instead. */
function CheckState({ state }: { readonly state: NextStepCheckState }) {
  const { t } = useTranslation();
  const word = t(
    `explore.processMap.nextSteps.state.${state === "notApplicable" ? "unknown" : state}`,
  );
  if (state === "open")
    return (
      <Chip tone="warning" className="border border-warning-card-border font-semibold">
        {word}
      </Chip>
    );
  if (state === "met")
    return (
      <>
        <CheckIcon aria-hidden="true" className="mx-auto size-4 text-ok-text" />
        <span className="sr-only">{word}</span>
      </>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <HelpCircleIcon aria-hidden="true" className="size-4 text-text-muted" />
      {word}
    </span>
  );
}

/** The checks of a process side by side; those with the same reason are one cell. */
function cellsOf({ checks, reasons }: ProcessStanding) {
  const cells: { readonly checks: NextStepCheck[]; readonly reason?: NextStepReason }[] = [];
  for (const check of NEXT_STEP_CHECKS) {
    const reason = reasons[check];
    const last = cells.at(-1);
    if (reason !== undefined && last?.reason === reason) last.checks.push(check);
    else cells.push({ checks: [check], ...(reason === undefined ? {} : { reason }) });
  }
  return cells.map((cell) => ({ ...cell, state: checks[cell.checks[0] as NextStepCheck] }));
}

/** One row per process in the order of the flow, and one for a stage without any. */
function StandingTable(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly next: NextSteps;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  const { model, next } = props;
  const stages = [...new Set([...next.processes.map(({ stage }) => stage), ...next.emptyStages])];
  // Stages stand in their written order, also those nobody works on.
  stages.sort((a, b) => (model.elements[a]?.order ?? 0) - (model.elements[b]?.order ?? 0));
  if (stages.length === 0) return null;
  // The columns have fixed widths: a long word breaks instead of running into the next one.
  const cell =
    "border-border border-t px-2 py-1.5 text-left align-middle font-normal [overflow-wrap:anywhere]";
  // A tick or a badge stands under its heading and in the middle of a row, however many lines the name has.
  const judged = cn(cell, "text-center");
  return (
    <details className="text-[13px]">
      <summary className="cursor-pointer text-text-2">
        {t("explore.processMap.nextSteps.table.title")}
      </summary>
      <div className="relative mt-2 overflow-x-auto overflow-y-hidden">
        <table
          aria-label={t("explore.processMap.nextSteps.table.title")}
          className="w-full min-w-[1080px] table-fixed border-collapse"
        >
          <colgroup>
            <col className="w-[9%]" />
            <col className="w-[22%]" />
            {NEXT_STEP_CHECKS.map((check) => (
              <col key={check} className="w-[11.5%]" />
            ))}
          </colgroup>
          <thead>
            <tr className="text-text-3">
              {(["stage", "process"] as const).map((column) => (
                <th
                  key={column}
                  id={`${id}${column}`}
                  scope="col"
                  className="px-2 py-1.5 text-left align-bottom font-semibold"
                >
                  {t(`explore.processMap.nextSteps.table.${column}`)}
                </th>
              ))}
              {NEXT_STEP_CHECKS.map((check) => (
                <th
                  key={check}
                  id={`${id}${check}`}
                  scope="col"
                  className="px-2 py-1.5 text-center align-bottom font-semibold"
                >
                  {t(`explore.processMap.nextSteps.check.${check}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stages.flatMap((stage) => {
              const rows = next.processes.filter((one) => one.stage === stage);
              const name = <span lang={content}>{nameOf(model, stage)}</span>;
              if (rows.length === 0)
                return [
                  <tr key={stage} data-standing={stage}>
                    <td className={cell}>{name}</td>
                    <td
                      className={`${cell} text-text-3`}
                      colSpan={1 + NEXT_STEP_CHECKS.length}
                      headers={`${id}process`}
                    >
                      {t("explore.processMap.nextSteps.table.empty")}
                    </td>
                  </tr>,
                ];
              return rows.map((row) => {
                const { process, complete } = row;
                // A process can stand on two stages.
                const header = `${id}${stage}${process}`;
                return (
                  <tr key={`${stage} ${process}`} data-standing={process}>
                    <td className={cell}>{name}</td>
                    <th scope="row" id={header} className={cell}>
                      <Link
                        to="/r/$ref/process/$id"
                        params={{ ref: props.currentRef, id: dslPath(process) }}
                        lang={content}
                        className="font-semibold"
                      >
                        {nameOf(model, process)}
                      </Link>
                      {complete && (
                        <span className="block text-ok-text">
                          {t("explore.processMap.nextSteps.table.complete")}
                        </span>
                      )}
                    </th>
                    {cellsOf(row).map(({ checks, reason, state }) =>
                      reason === undefined ? (
                        <td key={checks[0]} className={judged} data-check={state}>
                          <CheckState state={state} />
                        </td>
                      ) : (
                        <td
                          key={checks[0]}
                          className={`${judged} text-text-3`}
                          data-reason={reason}
                          colSpan={checks.length}
                          // A joined cell names the headers of all its columns, which `scope` alone does not give it.
                          headers={[header, ...checks.map((check) => `${id}${check}`)].join(" ")}
                        >
                          {t(`explore.processMap.nextSteps.reason.${reason}`)}
                        </td>
                      ),
                    )}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
