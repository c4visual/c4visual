/**
 * „Was hilft als Nächstes?“ (#727, #826), a line that is always there above the process map (#928) and unfolds: at most three real problems by fixed rules (`valueStreamNextSteps`), one line
 * about entries that are missing, and a table with six checks per process. It has no grade and no share, and changes nothing of the score beside it. A
 * step leads to the very place. Management mode has neither buttons to act nor putting aside, and so has a version that is fixed.
 */
import { refKind, takesReports } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DataWay,
  NEXT_STEP_CHECKS,
  type NextStep,
  type NextStepCheck,
  type NextStepCheckState,
  type NextStepPlace,
  type NextStepReason,
  type NextSteps,
  type NextStepsInput,
  type ProcessKey,
  type ProcessStanding,
  type ValueStreamKey,
  valueStreamNextSteps,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  HelpCircleIcon,
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { readPreference, writePreference } from "../../preferences/storage";
import { useDocumentAccess } from "../documents/document-access";
import { documentStatesQuery } from "../documents/queries";
import { openReportsQuery } from "../reader-reports/reports-data";
import type { Compiled } from "../views/compiled";
import { dslPath, nameOf, qualifiedName, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { placeOf, readPutAside, reportsOf, standingOf, writePutAside } from "./next-steps-data";
import {
  isPlaceInTitle,
  missingText,
  placeNames,
  type StepText,
  stepTexts,
  stepTitles,
} from "./next-steps-text";
import { mayReviewStatus } from "./review-status";

export function NextStepsSection(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly valueStream: ValueStreamKey;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const session = useSession().data;
  const titleId = useId();
  const lineId = useId();
  const bodyId = useId();
  const { compiled, currentRef, valueStream, isOpen } = props;
  const { model } = compiled;
  const states = useQuery(documentStatesQuery(currentRef));
  // Nobody can report on a version that is fixed, nor in the public demo: there nothing is open.
  const canBeReported = takesReports(currentRef) && session?.publicDemo !== true;
  const reports = useQuery({ ...openReportsQuery(currentRef), enabled: canBeReported });
  const isLoading = states.isPending || (canBeReported && reports.isPending);
  // Failed with an older answer at hand, too: then that one is shown, and that it is one.
  const lost = { states: states.isError, reports: canBeReported && reports.isError };
  const hasFailed = lost.states || lost.reports;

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
  /** The step somebody acts on goes away: the focus goes to the title, and what has happened is said. */
  const heading = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLDetailsElement>(null);
  const [said, setSaid] = useState("");
  const settle = (text: string) => {
    setSaid(text);
    heading.current?.focus({ preventScroll: true });
  };

  const input = useMemo(
    (): NextStepsInput => ({
      stepSequences: compiled.stepSequences,
      ...(states.data === undefined ? {} : { documents: standingOf(states.data) }),
      ...(!canBeReported
        ? { reports: new Map() }
        : reports.data === undefined
          ? {}
          : { reports: reportsOf(reports.data) }),
      ...(mayAct ? { putAside: new Set(putAside) } : {}),
    }),
    [compiled.stepSequences, states.data, canBeReported, reports.data, mayAct, putAside],
  );
  const next = useMemo(
    () => (isLoading ? undefined : valueStreamNextSteps(model, valueStream, input)),
    [isLoading, model, valueStream, input],
  );
  // What can be said for certain just now: without the older answer of a question that has failed since.
  const { states: noStates, reports: noReports } = lost;
  const certain = useMemo(() => {
    if (next === undefined || !(noStates || noReports)) return next;
    const { documents, reports: known, ...rest } = input;
    return valueStreamNextSteps(model, valueStream, {
      ...rest,
      ...(noStates || documents === undefined ? {} : { documents }),
      ...(noReports || known === undefined ? {} : { reports: known }),
    });
  }, [next, noStates, noReports, model, valueStream, input]);

  // What was put aside and is no step any more is settled: should it come up again one day, it is a new one.
  const marks = mayAct && certain?.unknown === false ? certain.marks : undefined;
  useEffect(() => {
    if (marks === undefined || putAside.every((mark) => marks.includes(mark))) return;
    const left = putAside.filter((mark) => marks.includes(mark));
    writePutAside(user, place, left);
    setPutAside(left);
  }, [marks, putAside, user, place]);

  // The room its content took on the last visit is kept while it loads, or what stands below would jump for whoever leaves it open.
  const body = useRef<HTMLDivElement>(null);
  const [room] = useState(() => Number(readPreference(HEIGHT_PREFERENCE)) || 0);
  const isLoaded = next !== undefined;
  useEffect(() => {
    if (!isOpen || !isLoaded) return;
    // To the fraction of a pixel, which `offsetHeight` rounds away.
    const measure = () => body.current?.getBoundingClientRect().height ?? 0;
    // Drawn once, it asks for its fonts; in the fallback font it is another height.
    measure();
    let isGone = false;
    void document.fonts?.ready.then(() => {
      const height = isGone ? 0 : measure();
      if (height > 0) writePreference(HEIGHT_PREFERENCE, String(height));
    });
    return () => {
      isGone = true;
    };
  }, [isOpen, isLoaded]);

  const missing =
    next === undefined ? undefined : missingText(pt, next.missing, next.steps.length > 0);
  return (
    <section
      aria-labelledby={titleId}
      className="border-border border-b"
      data-next-steps={isOpen ? "open" : "closed"}
    >
      {/* The whole line can be clicked; the button is its title, and what the line says describes it. It is as high while it loads as with its answer, on a
          phone two lines below the title, or the map would jump on every visit; what does not fit stands in what it opens. */}
      <div className="relative flex items-start gap-x-2.5 px-[18px] py-3 hover:bg-surface-subtle">
        {isOpen ? (
          <ChevronDownIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-text-3" />
        ) : (
          <ChevronRightIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-text-3" />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-1 md:flex-row md:items-center">
          <h2 id={titleId} className="m-0 shrink-0 font-semibold text-[15px] leading-6">
            <button
              type="button"
              ref={heading}
              aria-expanded={isOpen}
              aria-controls={isOpen ? bodyId : undefined}
              aria-describedby={lineId}
              onClick={props.onToggle}
              className="cursor-pointer text-left after:absolute after:inset-0"
            >
              {t("explore.processMap.nextSteps.title")}
            </button>
          </h2>
          <span
            id={lineId}
            className={cn(
              "min-w-0 text-[14px] text-text-2 leading-6 md:line-clamp-1 md:h-6",
              isOpen ? "line-clamp-1 h-6" : "line-clamp-2 h-12",
            )}
            data-next-steps-line=""
          >
            <Line model={model} next={next} certain={certain} isOpen={isOpen} missing={missing} />
          </span>
        </div>
        <span role="status" className="sr-only">
          {said}
        </span>
      </div>
      {!isOpen ? null : next === undefined || certain === undefined ? (
        <div id={bodyId} style={{ height: room }} />
      ) : (
        <div id={bodyId} ref={body} className="flex flex-col gap-3 px-[18px] pt-1 pb-4">
          {next.steps.length > 0 ? (
            <Steps
              compiled={compiled}
              currentRef={currentRef}
              next={next}
              mayAct={mayAct}
              onPutAside={(step, name) => {
                keep([...putAside, ...step.marks]);
                settle(t("explore.processMap.nextSteps.nowAside", { name }));
              }}
            />
          ) : certain.unknown ? null : next.putAside > 0 ? (
            <p className="m-0 text-[14px]">{t("explore.processMap.nextSteps.allAside")}</p>
          ) : (
            <NoProblem currentRef={currentRef} next={certain} />
          )}
          {(hasFailed || next.unknown) && (
            <DialogNote role="status">
              {(!hasFailed
                ? (["someUnknown"] as const)
                : [
                    ...(!lost.states
                      ? []
                      : ([states.data === undefined ? "unknown" : "lastKnown"] as const)),
                    ...(!lost.reports
                      ? []
                      : ([
                          reports.data === undefined ? "unknownReports" : "lastKnownReports",
                        ] as const)),
                  ]
              ).map((text) => (
                <Fragment key={text}>{t(`explore.processMap.nextSteps.${text}`)} </Fragment>
              ))}
              {hasFailed && (
                <button
                  type="button"
                  onClick={() => {
                    settle("");
                    if (lost.states) void states.refetch();
                    if (lost.reports) void reports.refetch();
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
          {missing !== undefined && (
            <p className="m-0 max-w-[860px] text-[13px] text-text-3" data-next-steps-missing="">
              {missing}{" "}
              <button
                type="button"
                onClick={() => {
                  if (table.current === null) return;
                  table.current.open = true;
                  table.current.querySelector("summary")?.focus();
                }}
                className={LINK}
              >
                {t("explore.processMap.nextSteps.toTable")}
              </button>
            </p>
          )}
          <StandingTable
            ref={table}
            model={model}
            currentRef={currentRef}
            next={next}
            complete={
              new Set(certain.processes.flatMap((one) => (one.complete ? [one.process] : [])))
            }
          />
        </div>
      )}
    </section>
  );
}

const LINK = "min-h-6 cursor-pointer font-semibold text-accent underline-offset-2 hover:underline";

const HEIGHT_PREFERENCE = "nextSteps.height";

/** What the line says while it is closed: how many problems there are and the first of them, or why there is none; open, only the number. */
function Line(props: {
  readonly model: CompanyModel;
  readonly next: NextSteps | undefined;
  readonly certain: NextSteps | undefined;
  readonly isOpen: boolean;
  readonly missing: string | undefined;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { model, next, certain, isOpen } = props;
  if (next === undefined || certain === undefined)
    return <span className="text-text-3">{t("explore.processMap.nextSteps.loading")}</span>;
  const all = [...next.steps, ...next.more];
  const unsure = certain.unknown && (
    <span className="text-text-3">{t("explore.processMap.nextSteps.line.unsure")}</span>
  );
  if (all.length > 0) {
    // Among the others, so that the title is the one that stands in the list.
    const [first] = stepTitles({ t: pt, locale, model, mark: markName }, all);
    return (
      <>
        <Chip tone="warning" className="mr-1.5 border border-warning-card-border font-semibold">
          {t("explore.processMap.nextSteps.line.count", { count: all.length })}
        </Chip>
        {/* First what the number is worth: the title may be cut off. */}
        {!isOpen && unsure && <> {unsure}</>}
        {!isOpen && first !== undefined && (
          <>
            {" "}
            <Named text={t("explore.processMap.nextSteps.line.first", { title: first })} />
          </>
        )}
      </>
    );
  }
  if (isOpen) return null;
  if (certain.unknown) return unsure;
  if (next.putAside > 0) return t("explore.processMap.nextSteps.allAside");
  if (certain.processes.every(({ complete }) => complete))
    return t("explore.processMap.nextSteps.line.allDone");
  return [t("explore.processMap.nextSteps.noProblem"), props.missing].filter(Boolean).join(" ");
}

/** No step and nothing put aside: either every point is met, or no problem is known; what is missing is said below. */
function NoProblem({ currentRef, next }: { currentRef: string; next: NextSteps }) {
  const { t } = useTranslation();
  if (!next.processes.every(({ complete }) => complete))
    return (
      <p className="m-0 text-[14px]" data-next-steps-none="">
        {t("explore.processMap.nextSteps.noProblem")}
      </p>
    );
  return (
    <p className="m-0 max-w-[720px] text-[14px]" data-next-steps-met="">
      {t("explore.processMap.nextSteps.allMet")}{" "}
      <Link to="/r/$ref/instructions" params={{ ref: currentRef }} search={{ list: "tests" }}>
        {t("explore.processMap.nextSteps.testCases")}
      </Link>
    </p>
  );
}

/** Around a name in a sentence; no text of a company holds these two. */
const [OPENS, CLOSES] = ["\uE000", "\uE001"];
const markName = (name: string) => `${OPENS}${name}${CLOSES}`;
const NAMED = /[„“”]?\uE000([^\uE001]*)\uE001[„“”]?/;

/** A sentence whose names stand out by their weight, without the quotation marks around them. */
function Named(props: { readonly text: string; readonly className?: string }) {
  const content = useContentLocale();
  return props.text.split(NAMED).map((part, at) =>
    at % 2 === 0 ? (
      part
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed sentence.
      <b key={at} lang={content} className={props.className ?? "font-semibold"}>
        {part}
      </b>
    ),
  );
}

interface StepProps {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly mayAct: boolean;
  readonly onPutAside: (step: NextStep, name: string) => void;
}

function Steps(props: StepProps & { readonly next: NextSteps }) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { model } = props.compiled;
  const { steps, more } = props.next;
  const all = [...steps, ...more];
  // Once with the names marked for the eye, once as plain text for the names of the buttons.
  const texts = stepTexts({ t: pt, locale, model, mark: markName }, all);
  const plain = stepTexts({ t: pt, locale, model }, all);
  return (
    <>
      <ol className="m-0 flex max-w-[860px] list-none flex-col gap-2 p-0">
        {steps.map((step, at) => (
          <Step
            {...props}
            key={step.marks[0]}
            step={step}
            text={texts[at] as StepText}
            name={(plain[at] as StepText).title.replace(/\.$/, "")}
          />
        ))}
      </ol>
      {more.length > 0 && (
        <details className="text-[13px]" data-next-steps-more={more.length}>
          <summary className="cursor-pointer text-text-2">
            {t("explore.processMap.nextSteps.more", { count: more.length })}
          </summary>
          <ul className="m-0 mt-2 flex max-w-[860px] list-disc flex-col gap-1.5 pl-5">
            {more.map((step, at) => (
              <li key={step.marks[0]}>
                <Named text={(texts[steps.length + at] as StepText).title} />
                {!isPlaceInTitle(step) && (
                  <span className="block text-text-3">
                    <PlaceList model={model} step={step} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** Where it is, in one line: for the list of those that wait. */
function PlaceList({ model, step }: { readonly model: CompanyModel; readonly step: NextStep }) {
  const { locale } = useLocale();
  const content = useContentLocale();
  const names = step.places.map(({ process, stage }) => nameOf(model, process ?? stage));
  return (
    <span lang={content}>
      {new Intl.ListFormat(locale, { type: "conjunction" }).format([...new Set(names)])}
    </span>
  );
}

function Step(
  props: StepProps & {
    readonly step: NextStep;
    readonly text: StepText;
    /** The title as plain text. */
    readonly name: string;
  },
) {
  const { t } = useTranslation();
  const { compiled, currentRef, step, text, name, mayAct } = props;
  const { model } = compiled;
  const may = useMay(compiled, currentRef);
  const { rule, places } = step;
  const [only, ...others] = places;
  const isOne = others.length === 0;
  const isAllowed = isOne && only !== undefined && mayAct && may(step, only);
  const isLooking = rule === "handover" || rule === "localTool" || rule === "undelivered";
  // Whoever may not do it here still gets to the place.
  const label =
    isAllowed || isLooking
      ? t(`explore.processMap.nextSteps.action.${rule}`)
      : t("explore.processMap.nextSteps.seeProcess");
  const about = `${label}: ${name}`;
  return (
    <li
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-3 text-[14px]"
      data-next-step={rule}
      data-next-step-of={places.map(({ process, stage }) => process ?? stage).join(" ")}
    >
      <span className="max-w-[720px] text-[15px]">
        <Named text={text.title} />
      </span>
      {!isPlaceInTitle(step) && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px] text-text-2">
          {places.map((place) => (
            <li key={JSON.stringify(place)}>
              <PlaceName
                model={model}
                currentRef={currentRef}
                step={step}
                place={place}
                // With one place the button or the link below leads there.
                isLink={!isOne}
                isAllowed={mayAct && may(step, place)}
              />
            </li>
          ))}
        </ul>
      )}
      {step.ways.map((way) => (
        <Way key={JSON.stringify(way)} model={model} way={way} isByHand={rule === "handover"} />
      ))}
      <span className="max-w-[720px] text-text-2">
        {/* Quieter than in the title, which says the same names. */}
        <Named text={[text.help, ...text.besides].join(" ")} className="font-medium text-text" />
      </span>
      <span className="text-[13px] text-text-3">
        {t("explore.processMap.nextSteps.whoCan", { who: text.who })}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] empty:hidden">
        {only !== undefined && isAllowed && (
          <Button asChild>
            <PlaceLink {...{ currentRef, step }} place={only} isAllowed aria-label={about}>
              {label}
            </PlaceLink>
          </Button>
        )}
        {only?.process !== undefined && isOne && !isAllowed && (
          <PlaceLink {...{ currentRef, step }} place={only} isAllowed={false} aria-label={about}>
            {label}
          </PlaceLink>
        )}
        {mayAct && rule === "writeInstruction" && places.some((place) => may(step, place)) && (
          <Link to="/r/$ref/instructions/import" params={{ ref: currentRef }}>
            {t("explore.processMap.nextSteps.bringIn")}
          </Link>
        )}
        {mayAct && (
          <button
            type="button"
            aria-label={t("explore.processMap.nextSteps.putAsideNamed", { name })}
            onClick={() => props.onPutAside(step, name)}
            className={LINK}
          >
            {t("explore.processMap.nextSteps.putAside")}
          </button>
        )}
      </span>
    </li>
  );
}

/** The process with the step it is about; before it the instruction or the tool, where the title does not name it. */
function PlaceName(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly step: NextStep;
  readonly place: NextStepPlace;
  readonly isLink: boolean;
  readonly isAllowed: boolean;
}) {
  const content = useContentLocale();
  const text = (
    <span lang={content}>{placeNames(props.model, props.step, props.place).join(" › ")}</span>
  );
  // A stage has no page of its own.
  if (!props.isLink || (props.place.process === undefined && !props.isAllowed)) return text;
  return (
    <PlaceLink
      currentRef={props.currentRef}
      step={props.step}
      place={props.place}
      isAllowed={props.isAllowed}
    >
      {text}
    </PlaceLink>
  );
}

/** System, data, system. The arrows are drawn; read aloud it is a short sentence. */
function Way(props: {
  readonly model: CompanyModel;
  readonly way: DataWay;
  readonly isByHand: boolean;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { model, way, isByHand } = props;
  const end = "rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-semibold";
  const arrow = <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0 text-text-muted" />;
  // On a narrow page a line begins with its arrow and never ends with one.
  const part = "inline-flex min-w-0 items-center gap-x-2";
  return (
    <span
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]"
      data-way={`${way.from ?? ""} ${way.data} ${way.to}`}
    >
      {way.from !== undefined && (
        <span lang={content} className={end}>
          {nameOf(model, way.from)}
        </span>
      )}
      <span className={part}>
        {way.from !== undefined && arrow}
        <span>
          <span lang={content}>{qualifiedName(model, way.data)}</span>
          {isByHand && `, ${t("explore.processMap.nextSteps.byHand")}`}
        </span>
      </span>
      <span className={part}>
        {arrow}
        <span className="sr-only">{t("explore.processMap.nextSteps.wayTo")}</span>
        <span lang={content} className={end}>
          {nameOf(model, way.to)}
        </span>
      </span>
    </span>
  );
}

/** Whether the person may do a step at a place; the server decides, this only leaves out what it would refuse. */
function useMay(compiled: Compiled, currentRef: string) {
  const { audience } = useAudience();
  const session = useSession().data;
  const { access } = useDocumentAccess(currentRef);
  const { model } = compiled;
  return ({ rule }: NextStep, place: NextStepPlace): boolean => {
    const process = place.process === undefined ? undefined : model.elements[place.process];
    if (process === undefined) return access("catalog") !== undefined;
    switch (rule) {
      // Looking at the place is for everybody.
      case "handover":
      case "localTool":
      case "undelivered":
        return true;
      case "rework":
        return mayReviewStatus({
          ...{ role: session?.role, scope: session?.departments ?? [], ref: currentRef },
          ...{ audience, model, process },
        });
      default:
        return access(place.department ?? process.department) !== undefined;
    }
  };
}

/** Where the step is done; for those who may not, the process it is about. */
function PlaceLink(props: {
  readonly currentRef: string;
  readonly step: NextStep;
  readonly place: NextStepPlace;
  readonly isAllowed: boolean;
  /** The button's words with what it is about. */
  readonly "aria-label"?: string;
  /** From the button around it. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { currentRef: ref, step, place, isAllowed, children, className, ...rest } = props;
  const about = { ...rest, className: cn(className, className !== undefined && "no-underline") };
  if (isAllowed && place.document !== undefined)
    return (
      <Link to="/r/$ref/e/documents/$key" params={{ ref, key: place.document }} {...about}>
        {children}
      </Link>
    );
  if (place.process === undefined)
    return (
      <Link to="/r/$ref/editor" params={{ ref }} {...about}>
        {children}
      </Link>
    );
  if (isAllowed && step.rule === "writeInstruction")
    return (
      <Link
        to="/r/$ref/instructions/new"
        params={{ ref }}
        search={{ process: place.process }}
        {...about}
      >
        {children}
      </Link>
    );
  return (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref, id: dslPath(place.process) }}
      search={{
        ...(place.step === undefined ? {} : { step: place.step }),
        ...(step.rule === "reportOpen" ? { rail: "instructions" as const } : {}),
      }}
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
  readonly ref: Ref<HTMLDetailsElement>;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly next: NextSteps;
  /** The processes of which it is certain that nothing is left open. */
  readonly complete: ReadonlySet<ProcessKey>;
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
    <details ref={props.ref} className="text-[13px]">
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
                const { process } = row;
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
                      {props.complete.has(process) && (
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
