/**
 * The processes to pick a journey from, per department, as cards (the "Meine Prozesse" cards of
 * the KeyUser design): name and category, description, BPMN and step count, coverage and
 * Medienbruch chips, and the system path.
 */
import type { UserRole } from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareElementKeys,
  elementsOfKind,
  type OrgKey,
  type Process,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAudience } from "../../preferences/audience-provider";
import { NewProcessDialog } from "../edit/new-process-dialog";
import { editPanelAccess } from "../edit/panel-access";
import type { EditSubmitModes } from "../edit/submit";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, enumLabel, nameOf, qualifiedName, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { type ProcessSummary, processSummary } from "./journey-data";

export function ProcessListPage({ currentRef }: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const compiled = useCompiled(currentRef);
  return (
    <>
      <PageHeader
        eyebrow={t("nav.processes")}
        title={t("shell.pages.processes")}
        subtitle={t("explore.processes.subtitle")}
      />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined && (
        <ProcessCards compiled={compiled.data} currentRef={currentRef} />
      )}
    </>
  );
}

function ProcessCards({
  compiled,
  currentRef,
}: {
  readonly compiled: Compiled;
  readonly currentRef: string;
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
    const byDepartment = new Map<string, ProcessSummary[]>(
      elementsOfKind(compiled.model, "department").map((department) => [department.key, []]),
    );
    for (const process of elementsOfKind(compiled.model, "process")) {
      const summary = processSummary(compiled.model, compiled.diagnostics, compiled, process);
      byDepartment.set(process.department, [
        ...(byDepartment.get(process.department) ?? []),
        summary,
      ]);
    }
    return [...byDepartment].sort(([a], [b]) =>
      compareElementKeys(a as Process["department"], b as Process["department"]),
    );
  }, [compiled]);
  const groups = allGroups.filter(
    ([department, summaries]) =>
      summaries.length > 0 || modesFor(department as OrgKey) !== undefined,
  );

  if (groups.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface">
        <PanelMessage>{t("explore.processes.empty")}</PanelMessage>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] items-start gap-4">
      {groups.map(([department, summaries]) => (
        <section
          key={department}
          aria-label={nameOf(compiled.model, department)}
          className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 flex-1 break-words font-semibold text-base">
              {nameOf(compiled.model, department)}
            </h2>
            <ProcessCreation
              model={compiled.model}
              department={department as OrgKey}
              currentRef={currentRef}
              modes={modesFor(department as OrgKey)}
              role={session?.role}
            />
          </div>
          {summaries.map((summary) => (
            <ProcessCard
              key={summary.process.key}
              summary={summary}
              compiled={compiled}
              currentRef={currentRef}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

/**
 * One process card: the "Meine Prozesse" card of the KeyUser design, a link to its journey. Its
 * texts wrap at their spaces; a single word wider than the card breaks inside it.
 */
export function ProcessCard(props: {
  readonly summary: ProcessSummary;
  readonly compiled: Compiled;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { process, coverage, medienbrueche, systemPath } = props.summary;
  const facts = [
    ...(process.description === undefined ? [] : [process.description.split("\n")[0] ?? ""]),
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
      </span>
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
