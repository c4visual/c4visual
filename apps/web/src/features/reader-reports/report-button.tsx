/**
 * „Stimmt nicht oder fehlt?“ (ADR-0052): the button and its dialog, for every signed-in reader. The dialog says everything that is sent, and that
 * no name is stored. It is part of the page's own bundle: a file of its own, loaded on the first click, would write into the log who
 * opened it. What was typed stays while the page is open.
 */
import {
  type CreateReaderReportRequest,
  READER_REPORT_KINDS,
  READER_REPORT_LIMITS,
  type ReaderReportKind,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { MessageCircleWarningIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { choiceClass, fieldClass, LABEL } from "../edit/fields";
import { HeaderButtonIcon } from "../element/element-rail";
import { openReportsQuery, type ReportPlace, useMayReport, useSendReport } from "./reports-data";

/** A place that can be chosen, with its name; the first is the one the dialog opens with. */
export interface NamedPlace extends ReportPlace {
  readonly label: string;
}

interface Props {
  readonly currentRef: string;
  /** The commit the page shows. */
  readonly commit: string;
  readonly places: readonly [NamedPlace, ...NamedPlace[]];
  /** A text link inside a card, instead of a button. */
  readonly inline?: boolean;
}

export function ReportButton(props: Props) {
  // Another place starts over: what was typed belongs to the one it was typed for.
  return useMayReport(props.currentRef) ? (
    <ReportEntry key={JSON.stringify(props.places)} {...props} />
  ) : null;
}

const NOTHING = { kind: undefined, text: "", place: 0 } as {
  readonly kind: ReaderReportKind | undefined;
  readonly text: string;
  readonly place: number;
};

function ReportEntry(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(NOTHING);
  const send = useSendReport(props.currentRef);
  const close = () => {
    if (send.isPending) return;
    if (send.isSuccess) setDraft(NOTHING);
    send.reset();
    setOpen(false);
  };
  const label = t("readerReports.button");
  return (
    <>
      {props.inline === true ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-[13px] text-accent hover:text-accent-hover hover:underline"
        >
          {label}
        </button>
      ) : (
        <Button onClick={() => setOpen(true)}>
          <HeaderButtonIcon icon={MessageCircleWarningIcon} />
          {label}
        </Button>
      )}
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="w-[520px]">
          {send.isSuccess ? (
            <Sent onClose={close} />
          ) : (
            <ReportForm {...props} draft={draft} onDraft={setDraft} send={send} onCancel={close} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Sent(props: { readonly onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex flex-col gap-2 px-[18px] py-3.5" role="status">
        <DialogTitle>{t("readerReports.sent.title")}</DialogTitle>
        <DialogDescription className="text-text-2">
          {t("readerReports.sent.text")}
        </DialogDescription>
      </div>
      <div className="flex justify-end border-border border-t px-[18px] py-3">
        <Button variant="primary" onClick={props.onClose}>
          {t("readerReports.sent.close")}
        </Button>
      </div>
    </>
  );
}

function ReportForm(
  props: Props & {
    readonly draft: typeof NOTHING;
    readonly onDraft: (draft: typeof NOTHING) => void;
    readonly send: ReturnType<typeof useSendReport>;
    readonly onCancel: () => void;
  },
) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const id = useId();
  const { draft, onDraft, send, places, currentRef, commit } = props;
  // Loaded with the page: the dialog itself must ask for nothing.
  const help = useQuery({ ...openReportsQuery(currentRef), enabled: false }).data?.help;
  const { audience } = useAudience();
  // The commit is sent as well; as every technical id it shows to Experts.
  const version = [
    refDisplayName(currentRef),
    ...(audience === "expert" ? [shortCommit(commit)] : []),
  ].join(", ");
  const place = places[draft.place] ?? places[0];
  const ready = draft.kind !== undefined && draft.text.trim() !== "" && !send.isPending;
  const submit = () => {
    if (!ready || draft.kind === undefined) return;
    const body: CreateReaderReportRequest = {
      kind: draft.kind,
      text: draft.text,
      element: place.element,
      ...(place.step === undefined ? {} : { step: place.step }),
      commit,
    };
    send.mutate(body);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-2 border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("readerReports.title")}</DialogTitle>
        <DialogDescription className="text-text-2">
          {t("readerReports.noSupport")}{" "}
          <span className="font-semibold text-text">{t("readerReports.noName")}</span>
        </DialogDescription>
        {help != null && (help.text !== null || help.link !== null) && (
          <p className="m-0 text-sm" data-report-help="">
            {t("readerReports.help")} {help.text}{" "}
            {help.link !== null && (
              <a href={help.link} target="_blank" rel="noopener noreferrer" className="break-all">
                {help.link.replace(/^mailto:/, "")}
              </a>
            )}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-4 px-[18px] py-4">
        {places.length === 1 ? (
          <p className="m-0 text-sm">
            {t("readerReports.about")}{" "}
            <span lang={content} className="font-semibold">
              {place.label}
            </span>
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-place`} className={LABEL}>
              {t("readerReports.about")}
            </label>
            <select
              id={`${id}-place`}
              value={draft.place}
              disabled={send.isPending}
              onChange={(event) => onDraft({ ...draft, place: Number(event.target.value) })}
              className={fieldClass(undefined, "h-10 px-3")}
            >
              {places.map(({ label }, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the places of one dialog never change their order
                <option key={index} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        )}
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
          <legend className={cn(LABEL, "mb-1.5 p-0")}>{t("readerReports.kindQuestion")}</legend>
          {READER_REPORT_KINDS.map((kind) => (
            <label key={kind} className={choiceClass(draft.kind === kind)}>
              <input
                type="radio"
                name={`${id}-kind`}
                className="sr-only"
                checked={draft.kind === kind}
                disabled={send.isPending}
                onChange={() => onDraft({ ...draft, kind })}
              />
              {t(`readerReports.kind.${kind}`)}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className={LABEL}>
            {t("readerReports.text")}
          </label>
          <textarea
            id={`${id}-text`}
            aria-describedby={`${id}-names`}
            value={draft.text}
            maxLength={READER_REPORT_LIMITS.text}
            disabled={send.isPending}
            onChange={(event) => onDraft({ ...draft, text: event.target.value })}
            className={fieldClass(undefined, "min-h-28 resize-y p-3 leading-[21px]")}
          />
          <p
            id={`${id}-names`}
            className="m-0 flex flex-wrap justify-between gap-x-4 text-[13px] text-text-muted"
          >
            <span>{t("readerReports.noPersonalData")}</span>
            {draft.text.length > READER_REPORT_LIMITS.text - 200 && (
              <span>
                {t("readerReports.left", { count: READER_REPORT_LIMITS.text - draft.text.length })}
              </span>
            )}
          </p>
        </div>
        <p className="m-0 text-[13px] text-text-muted">
          {t("readerReports.whatIsSent", { version })}
        </p>
        {send.isError && <DialogNote role="alert">{t(problemOf(send.error))}</DialogNote>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={send.isPending} onClick={props.onCancel}>
          {t("readerReports.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={!ready}>
          {t(send.isPending ? "readerReports.sending" : "readerReports.send")}
        </Button>
      </div>
    </form>
  );
}

function problemOf(error: unknown) {
  const code = error instanceof ApiRequestError ? error.code : undefined;
  switch (code) {
    case "rate_limited":
      return "readerReports.problem.tooMany";
    case "conflict":
      return "readerReports.problem.placeFull";
    case "ref_changed":
    case "ref_not_found":
    case "element_not_found":
      return "readerReports.problem.outdated";
    case "unauthenticated":
      return "readerReports.problem.signedOut";
    default:
      return "readerReports.problem.failed";
  }
}
