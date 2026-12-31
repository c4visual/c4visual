/**
 * What becomes of a report (ADR-0052 §6): the writing page shows the report a text is written from, the server remembers the proposal or commit
 * made of it, and once that is in, the app offers to close the report. It never closes one by itself.
 */

import { type ReaderReport, refKind } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import type { EditSubmitted } from "../edit/submit";
import { Note } from "../editor/note";
import { useReaderReports, useReportWrites } from "./reports-data";

/** What was sent, as the server remembers it; `undefined` for a commit on a proposal without a number. */
function madeOf(submitted: EditSubmitted) {
  if (submitted.kind !== "commit") return { proposal: submitted.proposal.number };
  const { ref, commit } = submitted.commit;
  if (refKind(ref) !== "proposal") return { commit };
  const number = /^proposal\/([1-9][0-9]*)$/.exec(ref)?.[1];
  return number === undefined ? undefined : { proposal: Number(number) };
}

/** The report a text is written from, for the writing page (`?report=`). */
export function useWrittenFrom(currentRef: string, id: string | undefined) {
  const report = useReaderReports(currentRef, id !== undefined).find((one) => one.id === id);
  const { answer } = useReportWrites();
  return {
    report,
    /** Remembers what was made from it. A failure costs the offer to close it, nothing else. */
    sent: (submitted: EditSubmitted) => {
      const made = report === undefined ? undefined : madeOf(submitted);
      if (report !== undefined && made !== undefined) answer.mutate({ id: report.id, ...made });
    },
  };
}

export function WrittenFromNote(props: { readonly report: ReaderReport | undefined }) {
  const { t } = useTranslation();
  const { report } = props;
  if (report === undefined) return null;
  return (
    <Note>
      <b className="text-text">
        {t("readerReports.writtenFrom", { kind: t(`readerReports.kind.${report.kind}`) })}
      </b>{" "}
      <span className="whitespace-pre-wrap break-words">{report.text}</span>
    </Note>
  );
}

/** After an Expert saved a text written from a report straight away. */
export function CloseReportDialog(props: {
  readonly report: ReaderReport | undefined;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { setState } = useReportWrites();
  const { report } = props;
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[480px]">
        <div className="flex flex-col gap-2 px-[18px] py-3.5">
          <DialogTitle>{t("readerReports.close.title")}</DialogTitle>
          <DialogDescription>{t("readerReports.close.help")}</DialogDescription>
          {report !== undefined && (
            <p className="m-0 whitespace-pre-wrap break-words text-sm">{report.text}</p>
          )}
          {setState.isError && (
            <DialogNote role="alert">
              {t(orUnknown(setState.error, "readerReports.problem.write"))}
            </DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("readerReports.close.keep")}</Button>
          <Button
            variant="primary"
            disabled={setState.isPending || report === undefined}
            onClick={() =>
              report !== undefined &&
              setState.mutate({ id: report.id, state: "done" }, { onSuccess: props.onClose })
            }
          >
            {t("readerReports.close.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** On the page of a merged proposal: the open reports it was made from, in Management mode to read only. */
export function AnsweredReports(props: { readonly proposal: number; readonly merged: boolean }) {
  const { t } = useTranslation();
  const acts = showsEditEntries(useAudience().audience);
  const { setState } = useReportWrites();
  const reports = useReaderReports(undefined, props.merged).filter(
    ({ state, answer }) => state === "open" && answer?.proposal === props.proposal,
  );
  if (!props.merged) return null;
  return reports.map((report) => (
    <Note
      key={report.id}
      action={
        acts && (
          <Button
            disabled={setState.isPending}
            onClick={() => setState.mutate({ id: report.id, state: "done" })}
          >
            {t("readerReports.close.confirm")}
          </Button>
        )
      }
    >
      <b className="text-text">{t("readerReports.answer.fromReport", { name: report.name })}</b>{" "}
      <span className="whitespace-pre-wrap break-words">{report.text}</span>
      {setState.isError && setState.variables.id === report.id && (
        <b role="alert" className="mt-1 block text-text">
          {t(orUnknown(setState.error, "readerReports.problem.write"))}
        </b>
      )}
    </Note>
  ));
}
