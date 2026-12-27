/**
 * The reports beside a process's diagram, at the foot of „Anleitungen“ (ADR-0052): for the chosen step, also one without any document, else for the
 * whole process. What is reported can be the step or one of its documents; the person chooses.
 */
import type { Process } from "@c4visual/model";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ProcessDocuments } from "../documents/process-documents";
import type { InstructionStep } from "../documents/process-instructions";
import type { Compiled } from "../views/compiled";
import { OpenReportsLine } from "./open-reports";
import { type NamedPlace, ReportButton } from "./report-button";
import { ReportList, useFocusAfterCard } from "./report-cards";
import { type ReportPlace, useReaderReports } from "./reports-data";

export function StepReports(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: Process;
  readonly documents: ProcessDocuments;
  readonly step: InstructionStep["chosen"];
  /** Somebody came for the reports: they come into view once they are there. */
  readonly reveal?: boolean;
}) {
  const { t } = useTranslation();
  const { currentRef, compiled, process, documents, step } = props;
  const inGroups = documents.groups
    .filter((group) => step === undefined || group.step?.id === step.id)
    .flatMap((group) => group.documents.map(({ document }) => document));
  const at: NamedPlace = {
    element: process.key,
    ...(step === undefined ? {} : { step: step.id }),
    label: step === undefined ? process.name : t("documents.process.step", { step: step.name }),
  };
  const listed = [...new Map(inGroups.map((document) => [document.key, document])).values()];
  const [only, ...others] = listed;
  const texts = listed.map(({ key, name }): NamedPlace => ({ element: key, label: name }));
  // The one text of a step is what somebody just read; without one, or with several, the step itself.
  const places: [NamedPlace, ...NamedPlace[]] =
    step !== undefined && only !== undefined && others.length === 0
      ? [{ element: only.key, label: only.name }, at]
      : [at, ...texts];
  const ofProcess = (place: ReportPlace) =>
    place.element === process.key && (step === undefined || place.step === step.id);
  const here = (place: ReportPlace) =>
    ofProcess(place) || listed.some(({ key }) => key === place.element);
  const reports = useReaderReports(currentRef).filter(here);
  const root = useRef<HTMLDivElement>(null);
  const focus = useFocusAfterCard(reports.length, () => root.current);
  const heading = useRef<HTMLHeadingElement>(null);
  const revealed = useRef(props.reveal !== true);
  const isThere = reports.length > 0;
  useEffect(() => {
    if (revealed.current || !isThere) return;
    revealed.current = true;
    heading.current?.scrollIntoView?.({ block: "nearest" });
    heading.current?.focus({ preventScroll: true });
  }, [isThere]);
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex flex-col gap-3 border-border border-t pt-3 outline-none"
      data-step-reports=""
      {...focus}
    >
      <OpenReportsLine currentRef={currentRef} matches={here} className="mx-[18px]" />
      <div className="px-[18px] pb-3 empty:hidden">
        <ReportButton currentRef={currentRef} commit={compiled.commit} places={places} inline />
      </div>
      {reports.length > 0 && (
        <section aria-label={t("readerReports.panel", { count: reports.length })}>
          <h3
            ref={heading}
            tabIndex={-1}
            className="m-0 outline-none border-border border-t px-[18px] pt-3 font-semibold text-sm"
          >
            {t("readerReports.panel", { count: reports.length })}
          </h3>
          {/* Another step is another list, not a shorter one. */}
          <ReportList key={step?.id ?? ""} currentRef={currentRef} reports={reports} named />
        </section>
      )}
    </div>
  );
}
