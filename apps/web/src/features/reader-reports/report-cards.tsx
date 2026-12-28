/**
 * The reports of a place for those who answer for them (ADR-0052 §4): the open ones first, the closed ones behind a button, each with the ways
 * to the correction and what can be done with it. Everybody else gets nothing here, not even a heading.
 */
import type { ReaderReport } from "@c4visual/api-contract";
import type { DocumentTarget, OrgKey } from "@c4visual/model";
import { elementsOfKind, isElementKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { type FocusEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { useDocumentAccess } from "../documents/document-access";
import { fieldClass, LABEL } from "../edit/fields";
import { editorSearchAt, revealState } from "../editor/editor-search";
import { formatIsoDate } from "../portfolio/portfolio";
import { diagramEntry } from "../process-edit/new-diagram";
import { type Compiled, compiledQuery, useCompiled } from "../views/compiled";
import { dslPath, findElement, nameOf } from "../views/text";
import { Chip, Panel } from "../views/ui/panel";
import { type ReportPlace, useReaderReports, useReportWrites } from "./reports-data";

/** The panel „Hinweise“ below a page. `matches`: which places the page stands for. */
export function ReportsPanel(props: {
  readonly currentRef: string;
  readonly matches: (place: ReportPlace) => boolean;
}) {
  const { t } = useTranslation();
  const reports = useReaderReports(props.currentRef).filter(props.matches);
  const focus = useFocusAfterCard(reports.length, () => document.querySelector("main"));
  if (reports.length === 0) return null;
  return (
    <Panel
      aria-label={t("readerReports.panel", { count: reports.length })}
      title={t("readerReports.panel", { count: reports.length })}
      hint={t("readerReports.panelHint")}
      className="print:hidden"
      data-reader-reports=""
      {...focus}
    >
      <ReportList currentRef={props.currentRef} reports={reports} />
    </Panel>
  );
}

/** Reports whose document or element is in this version no more: they have no page of their own (ADR-0052 §5). */
export function LostReportsPanel(props: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const lost = useReaderReports(props.currentRef).filter(({ gone }) => gone === "element");
  if (lost.length === 0) return null;
  return (
    <Panel
      aria-label={t("readerReports.lost", { count: lost.length })}
      title={t("readerReports.lost", { count: lost.length })}
      hint={t("readerReports.lostHint")}
      data-lost-reports=""
    >
      <ReportList currentRef={props.currentRef} reports={lost} named />
    </Panel>
  );
}

/**
 * A card that goes takes its button along, and with it the focus of whoever pressed it, who would start again at the top of the page. Then
 * `next` has it: only after a card, never because a list became shorter by itself.
 */
export function useFocusAfterCard(cards: number, next: () => HTMLElement | null) {
  const held = useRef(false);
  const before = useRef(cards);
  const target = useRef(next);
  target.current = next;
  useLayoutEffect(() => {
    const fewer = cards < before.current;
    before.current = cards;
    const { activeElement } = document;
    if (fewer && held.current && (activeElement === null || activeElement === document.body)) {
      target.current()?.focus({ preventScroll: true });
    }
  }, [cards]);
  return {
    onFocusCapture: () => {
      held.current = true;
    },
    // Without a next element the focused one went away, or somebody clicked beside it.
    onBlurCapture: (event: FocusEvent) => {
      if (event.relatedTarget !== null) held.current = false;
    },
  };
}

export function ReportList(props: {
  readonly currentRef: string;
  readonly reports: readonly ReaderReport[];
  /** Say what each is about: several places in one list. */
  readonly named?: boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const open = props.reports.filter(({ state }) => state === "open");
  const closed = props.reports.filter(({ state }) => state !== "open");
  const shown = open.length + (all ? closed.length : 0);
  const root = useRef<HTMLDivElement>(null);
  const focus = useFocusAfterCard(shown, () => root.current);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group that can have the focus, no form
    <div
      ref={root}
      role="group"
      aria-label={t("readerReports.panel", { count: props.reports.length })}
      tabIndex={-1}
      className={cn("outline-none", props.className)}
      {...focus}
    >
      <ul className="m-0 list-none p-0">
        {[...open, ...(all ? closed : [])].map((report) => (
          <ReportCard
            key={report.id}
            currentRef={props.currentRef}
            report={report}
            named={props.named === true}
          />
        ))}
      </ul>
      {closed.length > 0 && (
        <div className="border-border border-t px-[18px] py-2.5 first:border-t-0">
          <Button className="min-h-9" aria-expanded={all} onClick={() => setAll(!all)}>
            {all
              ? t("readerReports.hideClosed")
              : t("readerReports.showClosed", { count: closed.length })}
          </Button>
        </div>
      )}
    </div>
  );
}

function ReportCard(props: {
  readonly currentRef: string;
  readonly report: ReaderReport;
  readonly named: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const { audience } = useAudience();
  const { currentRef, report } = props;
  const writes = useReportWrites();
  const compiled = useCompiled(currentRef).data;
  const [asking, setAsking] = useState<"pass" | "delete">();
  const menu = useRef<HTMLButtonElement>(null);
  const busy = writes.setState.isPending;
  const setState = (state: ReaderReport["state"]) =>
    writes.setState.mutate({ id: report.id, state });
  const { answer } = report;
  const open = report.state === "open";
  // Management mode reads.
  const acts = showsEditEntries(audience);
  return (
    <li
      data-reader-report={report.id}
      className="flex flex-col gap-2 border-border border-t px-[18px] py-3 first:border-t-0"
    >
      <p className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-text-muted">
        <Chip tone={open ? "warning" : "neutral"}>
          {open ? t(`readerReports.kind.${report.kind}`) : t(`readerReports.state.${report.state}`)}
        </Chip>
        {(props.named || report.step !== undefined) && (
          <span lang={content} className="font-semibold text-text">
            {[
              // Beside its process the step says enough; without it, only both do.
              ...(report.step === undefined || report.gone === "element" ? [report.name] : []),
              ...(report.step === undefined
                ? []
                : [t("documents.process.step", { step: report.stepName ?? report.step })]),
            ].join(" · ")}
          </span>
        )}
        <span>
          {t("readerReports.read", {
            day: formatIsoDate(report.day, locale),
            version:
              audience === "expert"
                ? `${refDisplayName(report.read.ref)} (${shortCommit(report.read.commit)})`
                : refDisplayName(report.read.ref),
          })}
        </span>
        <span>
          {report.department === null
            ? t("readerReports.toExperts")
            : t("readerReports.toDepartment", {
                name:
                  compiled === undefined
                    ? dslPath(report.department)
                    : nameOf(compiled.model, report.department),
              })}
        </span>
      </p>
      <p className="m-0 whitespace-pre-wrap break-words text-sm">{report.text}</p>
      {report.gone !== null && (
        <p className="m-0 text-[13px] text-text-2">
          {t(`readerReports.gone.${report.gone}`, { ref: refDisplayName(currentRef) })}
        </p>
      )}
      {open && answer !== null && (
        <p className="m-0 text-[13px] text-text-2" data-report-answer={String(answer.merged)}>
          {answer.merged ? (
            <b className="text-text">{t("readerReports.answer.merged")}</b>
          ) : (
            t("readerReports.answer.open")
          )}{" "}
          {answer.proposal !== undefined && (
            <Link
              to="/r/$ref/review/proposals/$number"
              params={{ ref: "main", number: String(answer.proposal) }}
            >
              {t("readerReports.answer.proposal", { number: answer.proposal })}
            </Link>
          )}
        </p>
      )}
      {acts && (
        <div className="flex flex-wrap items-center gap-2">
          {open && compiled !== undefined && answer?.merged !== true && (
            <Corrections currentRef={currentRef} report={report} compiled={compiled} />
          )}
          {open ? (
            <>
              <Button
                className="min-h-9"
                {...(answer?.merged === true ? { variant: "primary" as const } : {})}
                disabled={busy}
                onClick={() => setState("done")}
              >
                {t("readerReports.action.done")}
              </Button>
              <Button className="min-h-9" disabled={busy} onClick={() => setState("dismissed")}>
                {t("readerReports.action.dismiss")}
              </Button>
            </>
          ) : (
            <Button className="min-h-9" disabled={busy} onClick={() => setState("open")}>
              {t("readerReports.action.reopen")}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menu}
                size="icon"
                className="size-9"
                aria-label={t("readerReports.action.more")}
                title={t("readerReports.action.more")}
              >
                <EllipsisIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {open && (
                <DropdownMenuItem onSelect={() => setAsking("pass")}>
                  {t("readerReports.action.pass")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setAsking("delete")}>
                {t("readerReports.action.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {writes.setState.isError && (
        <DialogNote role="alert">{t("readerReports.problem.write")}</DialogNote>
      )}
      <PassDialog
        open={asking === "pass"}
        report={report}
        writes={writes}
        onClose={() => setAsking(undefined)}
        back={menu}
      />
      <DeleteDialog
        open={asking === "delete"}
        report={report}
        writes={writes}
        onClose={() => setAsking(undefined)}
        back={menu}
      />
    </li>
  );
}

const ACTION = "no-underline";

/** From a report to the correction: the text of the document, a new one at this place, the drawing or the element's declaration. */
function Corrections(props: {
  readonly currentRef: string;
  readonly report: ReaderReport;
  readonly compiled: Compiled;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { currentRef: ref, report, compiled } = props;
  const { access } = useDocumentAccess(ref);
  const element = findElement(compiled.model, report.element);
  if (element === undefined || report.gone === "element") return null;
  const step = report.gone === "step" ? undefined : report.step;
  if (element.kind === "document") {
    if (access(element.department ?? "catalog") === undefined) return null;
    return (
      <Button asChild className="min-h-9">
        <Link
          to="/r/$ref/e/documents/$key/edit"
          params={{ ref, key: element.key }}
          search={{ report: report.id }}
          className={ACTION}
        >
          {t("readerReports.action.correct")}
        </Link>
      </Button>
    );
  }
  if (element.kind === "process") {
    if (access(element.department) === undefined) return null;
    return (
      <>
        <WriteLink currentRef={ref} report={report.id} process={element.key} step={step} />
        {diagramEntry(element) !== "generator" && (
          <Button asChild className="min-h-9">
            <Link
              to="/r/$ref/process/$id/edit"
              params={{ ref, id: dslPath(element.key) }}
              search={step === undefined ? {} : { task: step }}
              className={ACTION}
            >
              {t("readerReports.action.process")}
            </Link>
          </Button>
        )}
      </>
    );
  }
  if (access("catalog") === undefined) return null;
  // Only what stands in the catalog can have a document there (ADR-0049 §4).
  const about =
    (element.kind === "system" || element.kind === "module" || element.kind === "interface") &&
    !element.provenance.local
      ? element.key
      : undefined;
  return (
    <>
      {about !== undefined && <WriteLink currentRef={ref} report={report.id} about={about} />}
      {audience === "expert" && (
        <Button asChild className="min-h-9">
          <Link
            to="/r/$ref/editor"
            params={{ ref }}
            search={editorSearchAt(element.provenance)}
            state={revealState}
            className={ACTION}
          >
            {t("readerReports.action.element")}
          </Link>
        </Button>
      )}
    </>
  );
}

function WriteLink(props: {
  readonly currentRef: string;
  readonly report: string;
  readonly process?: `process:${string}`;
  readonly step?: string | undefined;
  readonly about?: DocumentTarget["target"];
}) {
  const { t } = useTranslation();
  const { currentRef, ...search } = props;
  return (
    <Button asChild className="min-h-9">
      <Link
        to="/r/$ref/instructions/new"
        params={{ ref: currentRef }}
        search={search}
        className={ACTION}
      >
        {t("documents.write.action")}
      </Link>
    </Button>
  );
}

interface AskProps {
  readonly open: boolean;
  readonly report: ReaderReport;
  readonly writes: ReturnType<typeof useReportWrites>;
  readonly onClose: () => void;
  /** The menu's button, which gets the focus back while the report is still there. */
  readonly back: { readonly current: HTMLButtonElement | null };
}

const focusBack = (back: AskProps["back"]) => (event: Event) => {
  if (back.current === null) return;
  event.preventDefault();
  back.current.focus();
};

const EXPERTS = "";

/** „Weitergeben“: to another department of `main`, or to the Experts. */
function PassDialog({ open, report, writes, onClose, back }: AskProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  // Every card holds this dialog, closed: only an open one asks for the departments of `main`.
  const main = useQuery({ ...compiledQuery("main"), enabled: open }).data;
  const [to, setTo] = useState<string>();
  const departments =
    main === undefined
      ? []
      : elementsOfKind(main.model, "department")
          .filter(({ key }) => key !== report.department)
          .toSorted((a, b) => a.name.localeCompare(b.name, locale));
  const choices = [
    ...(report.department === null
      ? []
      : [{ key: EXPERTS, name: t("readerReports.pass.experts") }]),
    ...departments,
  ];
  const chosen = choices.find(({ key }) => key === to)?.key ?? choices[0]?.key;
  const close = () => {
    if (writes.pass.isPending) return;
    writes.pass.reset();
    setTo(undefined);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="w-[480px]" onCloseAutoFocus={focusBack(back)}>
        <div className="flex flex-col gap-2 px-[18px] py-3.5">
          <DialogTitle>{t("readerReports.pass.title")}</DialogTitle>
          <DialogDescription>{t("readerReports.pass.help")}</DialogDescription>
          <label htmlFor={`pass-${report.id}`} className={cn(LABEL, "mt-2")}>
            {t("readerReports.pass.to")}
          </label>
          <select
            id={`pass-${report.id}`}
            value={chosen}
            onChange={(event) => setTo(event.target.value)}
            className={fieldClass(undefined, "h-10 px-3")}
          >
            {choices.map(({ key, name }) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          {writes.pass.isError && (
            <DialogNote role="alert">{t("readerReports.problem.write")}</DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={writes.pass.isPending} onClick={close}>
            {t("readerReports.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={writes.pass.isPending || chosen === undefined}
            onClick={() =>
              writes.pass.mutate(
                {
                  id: report.id,
                  department:
                    chosen !== undefined && isElementKey(chosen, "org") ? (chosen as OrgKey) : null,
                },
                {
                  onSuccess: () => {
                    setTo(undefined);
                    onClose();
                  },
                },
              )
            }
          >
            {t("readerReports.pass.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ open, report, writes, onClose, back }: AskProps) {
  const { t } = useTranslation();
  const close = () => {
    if (writes.remove.isPending) return;
    writes.remove.reset();
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="w-[480px]" onCloseAutoFocus={focusBack(back)}>
        <div className="flex flex-col gap-2 px-[18px] py-3.5">
          <DialogTitle>{t("readerReports.delete.title")}</DialogTitle>
          <DialogDescription>{t("readerReports.delete.help")}</DialogDescription>
          {writes.remove.isError && (
            <DialogNote role="alert">{t("readerReports.problem.write")}</DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={writes.remove.isPending} onClick={close}>
            {t("readerReports.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={writes.remove.isPending}
            onClick={() => writes.remove.mutate(report.id, { onSuccess: onClose })}
          >
            {t("readerReports.delete.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
