/**
 * The data dictionary of a system in the list of its sources (#664): bringing a list in, what a new one would change, and what the one in use holds. Its
 * tables are read elsewhere (#666).
 */
import type { DictionaryReport, DictionarySummary, KnowledgeSource } from "@c4visual/api-contract";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DialogAnswer,
  DialogNote,
  DialogSection,
  LONG_DIALOG,
  LONG_DIALOG_BODY,
  useFirstMissing,
} from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { FieldError, fieldClass } from "../edit/fields";
import { NOTHING_SEEN } from "./as-seen";
import { AnsweredNote, NoIsSaid, useSeenForm } from "./changed-since";
import {
  AnsweredSince,
  FileLost,
  FileUnsure,
  saysOtherAnswers,
  useDictionaryUpload,
} from "./knowledge-data";
import { Field, givenAnswers, KnowledgeQuestions } from "./questions";

const FILES = ".csv,.gz,.tsv,.txt,.xlsx,.xls,.ods";
/** Databases and schemas a line names. */
const PLACES = 5;
/** Tables and rows a list names before it only counts. */
const NAMED = 20;

export function DictionaryUploadDialog(props: {
  readonly source: KnowledgeSource;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { source } = props;
  const upload = useDictionaryUpload();
  const [file, setFile] = useState<File>();
  const form = useSeenForm(source);
  const { answers } = form;
  const [tries, setTries] = useState(0);
  const tried = tries > 0;
  const body = useFirstMissing(tries);
  const busy = upload.isPending;
  const noFile = tried && file === undefined ? t("knowledge.dictionary.noFile") : undefined;
  const submit = () => {
    setTries((times) => times + 1);
    const given = givenAnswers("dictionary", answers);
    const no = form.no();
    const isWhole = file !== undefined && given !== undefined;
    if (!isWhole && no === undefined) return;
    form.forget();
    const { basis, ai } = form.seen() ?? NOTHING_SEEN;
    const seen = { basis, ai: no === undefined ? ai : false };
    upload.mutate(
      { source: source.id, no, list: isWhole ? { file, answers: given, seen } : undefined },
      { onSuccess: (sent) => sent && props.onClose(), onError: form.refused },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogContent className={cn(LONG_DIALOG, "w-[640px]")}>
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("knowledge.dictionary.bringIn")}</DialogTitle>
          <DialogDescription>{t("knowledge.dictionary.help")}</DialogDescription>
        </div>
        <div ref={body} className={cn(LONG_DIALOG_BODY, "flex flex-col gap-5 px-[18px] py-4")}>
          <DialogSection title={t("knowledge.dictionary.file")}>
            <Field
              id={`${id}-file`}
              label={t("knowledge.dictionary.choose")}
              required
              help={t("knowledge.dictionary.fileHelp")}
            >
              <input
                id={`${id}-file`}
                type="file"
                required
                accept={FILES}
                disabled={busy}
                aria-invalid={noFile !== undefined}
                aria-describedby={`${id}-file-help${noFile === undefined ? "" : ` ${id}-file-error`}`}
                onChange={(event) => setFile(event.currentTarget.files?.[0])}
                className={fieldClass(noFile, "min-h-10 px-2.5 py-2")}
              />
              <FieldError id={`${id}-file-error`} text={noFile} />
            </Field>
            <DialogNote>{t("knowledge.dictionary.notWhole")}</DialogNote>
          </DialogSection>
          <DialogNote>{t("knowledge.dictionary.answersHold")}</DialogNote>
          <KnowledgeQuestions
            of="dictionary"
            answers={answers}
            tried={tried}
            busy={busy}
            onChange={form.setAnswers}
          />
          {busy && <DialogNote role="status">{t("knowledge.dictionary.sending")}</DialogNote>}
        </div>
        {form.since !== undefined && (
          <AnsweredNote
            since={form.since}
            title={t("knowledge.since.notRead")}
            of={["ai", "basis"]}
            model={undefined}
          >
            {t("knowledge.since.uploadAgain")}
          </AnsweredNote>
        )}
        {upload.isError && !(upload.error instanceof AnsweredSince) && (
          <DialogAnswer>
            <DialogNote role="alert">
              <UploadProblem error={upload.error} />
            </DialogNote>
          </DialogAnswer>
        )}
        {form.isNoSaid && !busy && (
          <NoIsSaid
            isUnsure={isOutcomeUnknown(upload.error) || upload.error instanceof FileUnsure}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || form.isPaused}>
            {t("knowledge.dictionary.send")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Why the file did not get to the container: what a person can do about it. */
function UploadProblem({ error }: { readonly error: Error }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (error instanceof FileLost) return t("knowledge.dictionary.error.lost");
  if (saysOtherAnswers(error)) return t("knowledge.since.notLoaded");
  if (error instanceof FileUnsure) return t("knowledge.dictionary.error.unsure");
  if (!(error instanceof ApiRequestError)) return t("knowledge.dictionary.error.other");
  switch (error.code) {
    case "knowledge_no_container":
      return t("knowledge.dictionary.error.noContainer");
    case "knowledge_busy":
      return t("knowledge.dictionary.error.busy");
    case "knowledge_state_open":
      return t("knowledge.dictionary.error.open");
    case "payload_too_large": {
      const { maxBytes } = (error.details ?? {}) as { readonly maxBytes?: number };
      return maxBytes === undefined
        ? t("knowledge.dictionary.error.proxy")
        : t("knowledge.dictionary.error.tooLarge", {
            size: new Intl.NumberFormat(locale).format(Math.floor(maxBytes / 2 ** 20)),
          });
    }
    default:
      return t("knowledge.dictionary.error.other");
  }
}

/** What the list in use holds, for everybody: it need not be complete, so its databases and schemas stand there. */
export function DictionaryInUse(props: {
  readonly tables: number;
  readonly summary: DictionarySummary;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const number = new Intl.NumberFormat(locale);
  const { tables, summary } = props;
  return (
    <>
      {t("knowledge.dictionary.live", {
        count: tables,
        tables: number.format(tables),
        columns: number.format(summary.columns),
        date: formatDate(locale, summary.uploadedAt),
      })}{" "}
      <Places places={summary.places} count={summary.placeCount} />
    </>
  );
}

function Places(props: { readonly places: DictionarySummary["places"]; readonly count: number }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const number = new Intl.NumberFormat(locale);
  const named = props.places
    .slice(0, PLACES)
    .map(
      (place) =>
        `${placeName(place, t("knowledge.dictionary.unnamed"))} (${number.format(place.tables)})`,
    );
  const more = props.count - named.length;
  return (
    <>
      {t("knowledge.dictionary.places", { places: named.join(", ") })}
      {more > 0 &&
        ` ${t("knowledge.dictionary.more", { count: more, number: number.format(more) })}`}
    </>
  );
}

const placeName = (
  { database, schema }: { readonly database: string | null; readonly schema: string | null },
  unnamed: string,
) => [database, schema].filter((name) => name !== null).join(".") || unnamed;

/** What a new list changes against the one in use, in numbers. */
export function DictionaryChanges(props: {
  readonly report: DictionaryReport;
  readonly tables: number;
  /** What is gone and which databases there are is known at the end only. */
  readonly done: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { report, done } = props;
  const number = new Intl.NumberFormat(locale);
  const counts = { tables: number.format(props.tables), columns: number.format(report.columns) };
  if (!done) return <p className="m-0 mt-1">{t("knowledge.dictionary.soFar", counts)}</p>;
  return (
    <div className="mt-1 flex flex-col gap-2">
      <p className="m-0">
        {t("knowledge.dictionary.holds", counts)}{" "}
        <Places places={report.places} count={report.placeCount} />
      </p>
      <table className="w-fit border-collapse text-left tabular-nums">
        <thead>
          <tr className="text-text-muted text-xs">
            <th scope="col" className="py-0.5 pr-6 font-normal" />
            <th scope="col" className="py-0.5 pr-6 text-right font-normal">
              {t("knowledge.dictionary.tables")}
            </th>
            <th scope="col" className="py-0.5 text-right font-normal">
              {t("knowledge.dictionary.columns")}
            </th>
          </tr>
        </thead>
        <tbody>
          {(["added", "changed", "gone"] as const).map((what) => (
            <tr key={what}>
              <th scope="row" className="py-0.5 pr-6 font-normal">
                {t(`knowledge.dictionary.${what}`)}
              </th>
              <td className="py-0.5 pr-6 text-right">{number.format(report[what].tables)}</td>
              <td className="py-0.5 text-right">{number.format(report[what].columns)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Which tables these are, which rows were not read and what else was left out: below the decision, because the counts often say enough. */
export function DictionaryDetails({ report }: { readonly report: DictionaryReport }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const number = new Intl.NumberFormat(locale);
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const unreadRows = Object.values(report.unread).reduce((sum, count) => sum + count, 0);
  return (
    <div className="mt-2 flex flex-col gap-2">
      {(["added", "changed", "gone"] as const).map((what) => (
        <Named
          key={what}
          title={t(`knowledge.dictionary.which.${what}`)}
          names={report[what].examples
            .map((table) =>
              [table.database, table.schema, table.name].filter((name) => name !== null).join("."),
            )
            .sort(compare)}
          count={report[what].tables}
        />
      ))}
      {unreadRows > 0 && (
        <Named
          title={t("knowledge.dictionary.unread", {
            count: unreadRows,
            number: number.format(unreadRows),
          })}
          names={report.unreadExamples.map(({ sheet, row, code }) =>
            t(sheet === null ? "knowledge.dictionary.row" : "knowledge.dictionary.sheetRow", {
              sheet,
              row: number.format(row),
              why: t(`knowledge.dictionary.why.${code}`),
            }),
          )}
          count={unreadRows}
        />
      )}
      {report.cut > 0 && (
        <p className="m-0">
          {t("knowledge.dictionary.cut", { count: report.cut, number: number.format(report.cut) })}
        </p>
      )}
      {report.ignoredColumns.length > 0 && (
        <p className="m-0 break-words">
          {t("knowledge.dictionary.ignoredColumns", { names: report.ignoredColumns.join(", ") })}
        </p>
      )}
      {report.ignoredSheets.length > 0 && (
        <p className="m-0 break-words">
          {t("knowledge.dictionary.ignoredSheets", { names: report.ignoredSheets.join(", ") })}
        </p>
      )}
    </div>
  );
}

/** The first of many names, closed until somebody wants them. */
function Named(props: {
  readonly title: string;
  readonly names: readonly string[];
  readonly count: number;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (props.names.length === 0) return null;
  const names = props.names.slice(0, NAMED);
  const more = props.count - names.length;
  return (
    <details>
      <summary className="min-h-6 cursor-pointer">{props.title}</summary>
      <ul className="m-0 mt-1 list-disc pl-5">
        {names.map((name) => (
          <li key={name} className="break-words">
            {name}
          </li>
        ))}
        {more > 0 && (
          <li className="list-none text-text-muted">
            {t("knowledge.dictionary.more", {
              count: more,
              number: new Intl.NumberFormat(locale).format(more),
            })}
          </li>
        )}
      </ul>
    </details>
  );
}
