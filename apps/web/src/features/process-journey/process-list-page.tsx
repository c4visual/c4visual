/**
 * The processes to pick a journey from, per department, as cards (the "Meine Prozesse" cards of
 * the KeyUser design): name and category, description, BPMN and step count, coverage and
 * Medienbruch chips, and the system path. Above them the process map (`ProcessMapSection`); the
 * cards follow its area (a department with its sub-departments). The filter „Archiviert“ lists
 * the archived processes (`lifecycle end_of_life`, #272) instead, which no other card shows, each
 * with „Wiederherstellen“ for who may change its department's processes. Each card shows the
 * process's review status (#402); „Status“ lists only the processes with one status, or „ohne
 * Status“ (`status` in the address).
 */
import type { UserRole } from "@c4visual/api-contract";
import { PALETTE_CLASSES } from "@c4visual/diagram-ui";
import {
  activeProcesses,
  type CompanyModel,
  compareElementKeys,
  elementsOfKind,
  isArchivedProcess,
  type OrgKey,
  type ProcessKey,
  processReviewStatus,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AreaOffNote } from "../../components/shell/area-gate";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { NewProcessDialog } from "../edit/new-process-dialog";
import { editPanelAccess } from "../edit/panel-access";
import type { EditSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { FilterSelect } from "../proposals/proposal-list-page";
import { type Compiled, useCompiled } from "../views/compiled";
import { PresentationFrame } from "../views/presentation";
import { dslPath, enumLabel, nameOf, qualifiedName, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { ArchiveProcessDialog } from "./archive-process-dialog";
import { type ProcessSummary, processSummary } from "./journey-data";
import { departmentsBelow, type ProcessMapSearch } from "./process-map-search";
import { ProcessMapSection } from "./process-map-section";
import {
  isReviewStatusFilter,
  matchesReviewStatus,
  REVIEW_STATUS_FILTERS,
  type ReviewStatusFilter,
  reviewStatusColour,
  reviewStatusText,
} from "./review-status";

export function ProcessListPage({
  currentRef,
  search = {},
  onSearch = () => {},
}: {
  readonly currentRef: string;
  readonly search?: ProcessMapSearch;
  readonly onSearch?: (next: ProcessMapSearch, replace?: boolean) => void;
}) {
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  // A form in the map stays while its area is switched off elsewhere (ADR-0055).
  const hasMap = useAreasOnArrival(currentRef).isOn("valueStreams");
  const area = useMemo(() => {
    // The map has the only control for it: without one nobody could undo what an old link filters.
    if (model === undefined || search.area === undefined || !hasMap) return undefined;
    const key = `org:${search.area}` as OrgKey;
    return model.elements[key]?.kind === "department" ? departmentsBelow(model, key) : undefined;
  }, [model, search.area, hasMap]);
  return (
    <PresentationFrame>
      {/* The Landscape's pattern (#265): the section as the eyebrow, the leading view as the
          title, the chosen stream's facts and the map's buttons in the header (the map section
          fills them in once the model is there). */}
      {(compiled.data === undefined || !hasMap) && <ProcessesHeader hasMap={hasMap} />}
      {!hasMap && leadsToMap(search) && <AreaOffNote area="valueStreams" />}
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined && hasMap && (
        <ProcessMapSection
          compiled={compiled.data}
          currentRef={currentRef}
          search={search}
          onSearch={onSearch}
          header={(parts) => <ProcessesHeader hasMap {...parts} />}
        />
      )}
      {compiled.data !== undefined && (
        <ProcessCards
          compiled={compiled.data}
          currentRef={currentRef}
          area={area}
          archived={search.list === "archived"}
          onArchived={(archived) => {
            const { list: _list, ...rest } = search;
            onSearch(archived ? { ...rest, list: "archived" } : rest);
          }}
          status={search.status}
          onStatus={(status) => {
            const { status: _status, ...rest } = search;
            onSearch(status === undefined ? rest : { ...rest, status });
          }}
        />
      )}
    </PresentationFrame>
  );
}

/** Whether an address was made for the map: a stream or stage, a report of the AI, „Was hilft als Nächstes?“. */
const leadsToMap = ({ stream, stage, report, goal, process }: ProcessMapSearch): boolean =>
  [stream, stage, report, goal, process].some((part) => part !== undefined);

/**
 * The Processes page's header: „Prozesse“ as the eyebrow (the navigation's section), „Wertströme“
 * as the title (the page's leading view, the process map), the browser tab named after the
 * section. The map section passes the chosen stream's facts as the subtitle and its buttons. Without
 * the map (value streams are switched off) the cards are the page.
 */
function ProcessesHeader(props: {
  readonly hasMap: boolean;
  readonly subtitle?: string;
  readonly actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <PageHeader
      eyebrow={t("nav.processes")}
      title={t(props.hasMap ? "explore.processes.title" : "explore.processes.allTitle")}
      documentTitle={t("shell.pages.processes")}
      {...(props.subtitle === undefined ? {} : { subtitle: props.subtitle })}
      {...(props.actions === undefined ? {} : { actions: props.actions })}
    />
  );
}

function ProcessCards({
  compiled,
  currentRef,
  area,
  archived = false,
  onArchived = () => {},
  status,
  onStatus = () => {},
}: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  /** The process map's area: only its departments' cards. */
  readonly area?: ReadonlySet<OrgKey>;
  /** The filter „Archiviert“: the archived processes instead of the active ones. */
  readonly archived?: boolean;
  readonly onArchived?: (archived: boolean) => void;
  /** The review status filter (#402): only the processes with that status. */
  readonly status?: ReviewStatusFilter;
  readonly onStatus?: (status: ReviewStatusFilter | undefined) => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const proposalAuthor = useProposalAuthor(session, currentRef).author;
  const modesFor = (department: OrgKey) =>
    editPanelAccess({
      role: session?.role,
      scope: session?.departments ?? [],
      department,
      ref: currentRef,
      audience,
      ownProposal: proposalAuthor !== undefined && proposalAuthor === session?.user.id,
    });
  const allGroups = useMemo(() => {
    // Editable empty departments still need an entry for their first process.
    const byDepartment = new Map<OrgKey, ProcessSummary[]>(
      elementsOfKind(compiled.model, "department").map((department) => [department.key, []]),
    );
    // An archived process (`lifecycle end_of_life`) is no card (#272).
    for (const process of activeProcesses(compiled.model)) {
      if (!matchesReviewStatus(compiled.model, process, status)) continue;
      const summary = processSummary(compiled.model, compiled.diagnostics, compiled, process);
      byDepartment.set(process.department, [
        ...(byDepartment.get(process.department) ?? []),
        summary,
      ]);
    }
    return [...byDepartment]
      .filter(([department]) => area === undefined || area.has(department))
      .sort(([a], [b]) => compareElementKeys(a, b));
  }, [compiled, area, status]);
  const archivedGroups = useMemo(() => archivedByDepartment(compiled, area), [compiled, area]);
  const archivedCount = archivedGroups.reduce((sum, [, summaries]) => sum + summaries.length, 0);
  const populated = allGroups.filter(([, summaries]) => summaries.length > 0);
  // A status filter lists processes, not the departments waiting for their first one.
  const empty = allGroups.filter(
    ([department, summaries]) =>
      status === undefined && summaries.length === 0 && modesFor(department) !== undefined,
  );
  // The restore dialog lives here, not under its card: once saved the process leaves this list,
  // and the dialog stays to say so.
  const [restoring, setRestoring] = useState<
    { readonly process: ProcessKey; readonly modes: EditSubmitModes } | undefined
  >(undefined);
  // The filter shows once there is an archived process, and stays while it is chosen.
  const filter = (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        {(archivedCount > 0 || archived) && (
          <ArchivedFilter archived={archived} count={archivedCount} onChange={onArchived} />
        )}
        {!archived && <StatusFilter status={status} onChange={onStatus} />}
      </div>
      {restoring !== undefined && (
        <ArchiveProcessDialog
          currentRef={currentRef}
          compiled={compiled}
          process={restoring.process}
          restore
          modes={restoring.modes}
          onClose={() => setRestoring(undefined)}
        />
      )}
    </>
  );

  if (archived) {
    return (
      <>
        {filter}
        {archivedGroups.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.processes.archived.empty")}</PanelMessage>
          </div>
        ) : (
          <div className="columns-[340px] gap-4">
            {archivedGroups.map(([department, summaries]) => (
              <section
                key={department}
                aria-label={nameOf(compiled.model, department)}
                className="mb-4 flex break-inside-avoid flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
              >
                <h2 className="min-w-0 break-words font-semibold text-base">
                  {nameOf(compiled.model, department)}
                </h2>
                {summaries.map((summary) => {
                  const modes = modesFor(department);
                  return (
                    <div key={summary.process.key} className="flex flex-col gap-2">
                      <ProcessCard
                        descriptionPreview
                        archived
                        summary={summary}
                        compiled={compiled}
                        currentRef={currentRef}
                      />
                      {modes !== undefined && (
                        <RestoreButton
                          name={summary.process.name}
                          onRestore={() => setRestoring({ process: summary.process.key, modes })}
                        />
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        )}
      </>
    );
  }

  if (populated.length === 0 && empty.length === 0) {
    return (
      <>
        {filter}
        <div className="rounded-xl border border-border bg-surface">
          <PanelMessage>
            {t(
              status === undefined
                ? "explore.processes.empty"
                : "explore.reviewStatus.filter.empty",
            )}
          </PanelMessage>
        </div>
      </>
    );
  }
  function createProcess(department: OrgKey) {
    return (
      <ProcessCreation
        model={compiled.model}
        department={department}
        currentRef={currentRef}
        modes={modesFor(department)}
        role={session?.role}
      />
    );
  }
  return (
    <>
      {filter}
      {populated.length > 0 && (
        <div className="columns-[340px] gap-4">
          {populated.map(([department, summaries]) => (
            <section
              key={department}
              aria-label={nameOf(compiled.model, department)}
              className="mb-4 flex break-inside-avoid flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="min-w-0 flex-1 break-words font-semibold text-base">
                  {nameOf(compiled.model, department)}
                </h2>
                {createProcess(department)}
              </div>
              {summaries.map((summary) => (
                <ProcessCard
                  key={summary.process.key}
                  descriptionPreview
                  summary={summary}
                  compiled={compiled}
                  currentRef={currentRef}
                />
              ))}
            </section>
          ))}
        </div>
      )}
      {empty.length > 0 && (
        <section
          aria-labelledby="empty-process-departments"
          className="rounded-xl border border-border bg-surface px-5 py-4"
        >
          <h2 id="empty-process-departments" className="mb-2 font-semibold">
            {t("explore.processes.emptyDepartments")}
          </h2>
          <div className="grid gap-x-6 gap-y-1 [grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))]">
            {empty.map(([department]) => (
              <section
                key={department}
                aria-label={nameOf(compiled.model, department)}
                className="flex flex-wrap items-center gap-2 py-1"
              >
                <h3 className="min-w-0 flex-1 break-words text-sm">
                  {nameOf(compiled.model, department)}
                </h3>
                {createProcess(department)}
              </section>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/** „Wiederherstellen“ under an archived process's card: opens the restore dialog (#272). */
function RestoreButton(props: { readonly name: string; readonly onRestore: () => void }) {
  const { t } = useTranslation();
  return (
    <span className="flex justify-end">
      <Button
        aria-label={t("explore.processes.archived.restoreNamed", { process: props.name })}
        onClick={props.onRestore}
        data-process-restore=""
      >
        {t("explore.processes.archived.restore")}
      </Button>
    </span>
  );
}

/** The archived processes of the area by department (key order), each department's by key. */
function archivedByDepartment(
  compiled: Compiled,
  area: ReadonlySet<OrgKey> | undefined,
): [OrgKey, ProcessSummary[]][] {
  const byDepartment = new Map<OrgKey, ProcessSummary[]>();
  for (const process of elementsOfKind(compiled.model, "process")) {
    if (!isArchivedProcess(compiled.model, process)) continue;
    if (area !== undefined && !area.has(process.department)) continue;
    const summary = processSummary(compiled.model, compiled.diagnostics, compiled, process);
    byDepartment.set(process.department, [
      ...(byDepartment.get(process.department) ?? []),
      summary,
    ]);
  }
  return [...byDepartment].sort(([a], [b]) => compareElementKeys(a, b));
}

/**
 * „Prozesse anzeigen“: the active processes or the archived ones (#272), a segmented control as
 * the findings page's severity filter.
 */
function ArchivedFilter(props: {
  readonly archived: boolean;
  readonly count: number;
  readonly onChange: (archived: boolean) => void;
}) {
  const { t } = useTranslation();
  const options = [
    { archived: false, label: t("explore.processes.archived.filterActive") },
    {
      archived: true,
      label: t("explore.processes.archived.filterArchived", { count: props.count }),
    },
  ];
  return (
    <fieldset className="m-0 inline-flex min-w-0 flex-wrap gap-0.5 self-start rounded-xl border-0 bg-track p-[3px]">
      <legend className="sr-only">{t("explore.processes.archived.filterLabel")}</legend>
      {options.map((option) => {
        const active = option.archived === props.archived;
        return (
          <button
            key={String(option.archived)}
            type="button"
            aria-pressed={active}
            data-process-filter={option.archived ? "archived" : "active"}
            onClick={() => props.onChange(option.archived)}
            className={cn(
              "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
              active
                ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                : "text-text-2 hover:text-text",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * „Status“ (#402): all processes, or only those with one review status, or „ohne Status“; a
 * select as the proposal list's filters.
 */
function StatusFilter(props: {
  readonly status: ReviewStatusFilter | undefined;
  readonly onChange: (status: ReviewStatusFilter | undefined) => void;
}) {
  const { t } = useTranslation();
  const label = t("explore.reviewStatus.filter.label");
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-text-3">
      {label}
      <FilterSelect
        label={label}
        value={props.status ?? "all"}
        options={[
          { value: "all", label: t("explore.reviewStatus.filter.all") },
          ...REVIEW_STATUS_FILTERS.map((value) => ({
            value,
            label: reviewStatusText(t, value === "none" ? null : value),
          })),
        ]}
        parse={(value) => (isReviewStatusFilter(value) || value === "all" ? value : undefined)}
        onChange={(value) => {
          if (value !== undefined) props.onChange(value === "all" ? undefined : value);
        }}
      />
    </span>
  );
}

/**
 * One process card: the "Meine Prozesse" card of the KeyUser design, a link to its journey. Its
 * texts wrap at their spaces; a single word wider than the card breaks inside it. An archived
 * process's card says so (#272).
 */
export function ProcessCard(props: {
  readonly descriptionPreview?: boolean;
  readonly archived?: boolean;
  readonly summary: ProcessSummary;
  readonly compiled: Compiled;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { process, coverage, medienbrueche, systemPath } = props.summary;
  const facts = [
    ...(props.descriptionPreview || !process.description
      ? []
      : [process.description.split("\n")[0]]),
    ...(process.bpmnFile === undefined ? [] : [t("explore.processes.bpmn")]),
    t("explore.processes.steps", { count: process.steps.length }),
  ];
  return (
    <Link
      to="/r/$ref/process/$id"
      params={{ ref: props.currentRef, id: dslPath(process.key) }}
      className="flex flex-col gap-2 rounded-lg border border-border p-3.5 text-text no-underline hover:border-border-control hover:bg-surface-subtle hover:text-text"
    >
      <span className="flex flex-wrap items-center gap-2">
        <b className="min-w-0 break-words text-[15px]">{process.name}</b>
        {process.category !== undefined && (
          <Chip tone="accent" className="px-1.5 py-0.5">
            {enumLabel(pt, "processCategory", process.category)}
          </Chip>
        )}
        {props.archived === true && (
          <Chip className="px-1.5 py-0.5">{t("explore.processes.archived.chip")}</Chip>
        )}
        <ReviewStatusTag status={processReviewStatus(props.compiled.model, process)} />
      </span>
      {props.descriptionPreview && process.description && (
        <span className="line-clamp-3 break-words text-[13px] text-text-3">
          {process.description}
        </span>
      )}
      <span className="break-words text-[13px] text-text-3">{facts.join(" · ")}</span>
      {(coverage !== undefined || medienbrueche > 0) && (
        <span className="flex flex-wrap gap-2">
          {coverage !== undefined && <CoverageChip coverage={coverage} />}
          {medienbrueche > 0 && (
            <Chip tone="warning" className="py-0.5">
              {t("explore.journey.medienbrueche", { count: medienbrueche })}
            </Chip>
          )}
        </span>
      )}
      {systemPath.length > 0 && (
        <span className="break-words text-[13px] text-text-3">
          {systemPath.map((key) => qualifiedName(props.compiled.model, key)).join(" → ")}
        </span>
      )}
    </Link>
  );
}

/** A process's review status, read-only (#402): a card's, a linked process's (#489). In Standard's colour; „ohne Status“ neutral. */
export function ReviewStatusTag(props: { readonly status: string | undefined }) {
  const { t } = useTranslation();
  const colour = reviewStatusColour(props.status);
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-xs",
        colour === undefined
          ? "bg-track text-text-2"
          : cn(PALETTE_CLASSES[colour].fill, PALETTE_CLASSES[colour].text),
      )}
      data-review-status={props.status ?? "none"}
    >
      {reviewStatusText(t, props.status)}
    </span>
  );
}

/** "6 of 6 tasks linked": passed when every BPMN task has a step, else an info chip (C4V-PR-004). */
export function CoverageChip({
  coverage,
}: {
  readonly coverage: { readonly mapped: number; readonly total: number };
}) {
  const { t } = useTranslation();
  return (
    <Chip tone={coverage.mapped === coverage.total ? "ok" : "info"} className="py-0.5">
      {t("explore.journey.coverage", { mapped: coverage.mapped, total: coverage.total })}
    </Chip>
  );
}

/** Existing department-scoped form and submit rules, also available from the process index. */
function ProcessCreation(props: {
  readonly model: CompanyModel;
  readonly department: OrgKey;
  readonly currentRef: string;
  readonly modes: EditSubmitModes | undefined;
  readonly role: UserRole | null | undefined;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  if (props.modes === undefined) return null;
  return (
    <>
      <Button onClick={() => setCreating(true)}>{t("edit.newProcess.open")}</Button>
      <NewProcessDialog
        {...props}
        modes={props.modes}
        open={creating}
        onClose={() => setCreating(false)}
      />
    </>
  );
}
