import {
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  type InterviewBriefingAuthor,
  type InterviewBriefingResponse,
  type InterviewBriefingVersionSummary,
  utf8Bytes,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { isForbidden } from "../../lib/auth";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { DialogNote } from "../account/dialog-parts";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { Chip, Panel } from "../views/ui/panel";
import {
  type BriefingDraft,
  type BriefingErrors,
  type BriefingFieldError,
  type BriefingFileError,
  briefingDraft,
  briefingRequest,
  briefingUnchanged,
  readBriefingFile,
  rebaseBriefingDraft,
} from "./interview-briefing";
import {
  type BriefingWrite,
  interviewBriefingQuery,
  interviewBriefingVersionQuery,
  useWriteInterviewBriefing,
} from "./interview-briefing-query";
import type { DepartmentChoice } from "./role-mappings";
import { useMainDepartments } from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * Administration · KI-Assistent · „Projektbriefing“ (ADR-0017, 2026-11-16): the briefing the
 * interviewers get as background and focus, a note per department, and the version history with
 * view and restore. Its own query and saves, outside the settings form. Rendered for admins only
 * (`AdminPage`), so a non-admin fetches nothing.
 */
export function InterviewBriefingSection(props: { readonly onForbidden: () => void }) {
  const { t } = useTranslation();
  const query = useQuery(interviewBriefingQuery);
  const departments = useMainDepartments(true);
  const forbidden = isForbidden(query.error);
  const { onForbidden } = props;
  useEffect(() => {
    if (forbidden) onForbidden();
  }, [forbidden, onForbidden]);
  // Once loaded, the form stays: a failed background reload (TanStack keeps the data) must not
  // unmount it and drop the draft, which lives only in the form.
  if (query.data !== undefined)
    return (
      <BriefingForm
        data={query.data}
        departments={departments}
        onForbidden={props.onForbidden}
        reloadFailed={query.isError}
        onRetry={() => void query.refetch()}
      />
    );
  if (query.isError)
    return (
      <Panel
        title={t("admin.aiSettings.briefing.title")}
        bodyClassName="flex flex-col items-start gap-3 p-[18px] text-sm"
      >
        <p role="alert">{t("admin.aiSettings.briefing.loadError")}</p>
        <Button onClick={() => void query.refetch()}>{t("admin.aiSettings.retry")}</Button>
      </Panel>
    );
  return (
    <Panel title={t("admin.aiSettings.briefing.title")} bodyClassName="p-[18px] text-sm">
      <p role="status">{t("admin.aiSettings.briefing.loading")}</p>
    </Panel>
  );
}

type Done = "saved" | "reset" | { readonly restored: number };

function BriefingForm(props: {
  readonly data: InterviewBriefingResponse;
  readonly departments: readonly DepartmentChoice[] | undefined;
  readonly onForbidden: () => void;
  /** A background reload failed; the form keeps the draft and offers another try. */
  readonly reloadFailed: boolean;
  readonly onRetry: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data } = props;
  const [draft, setDraft] = useState<BriefingDraft>(() => briefingDraft(data.current));
  // The saved version the draft starts from. When it changes (a reload, a retry after a failed
  // one, another admin's save), the untouched texts follow, so a save never writes old ones back.
  const [loaded, setLoaded] = useState(data.current);
  if (loaded !== data.current) {
    setLoaded(data.current);
    setDraft((old) => rebaseBriefingDraft(old, loaded, data.current));
  }
  const [errors, setErrors] = useState<BriefingErrors>({ notes: {} });
  const [done, setDone] = useState<Done>();
  const [fileError, setFileError] = useState<BriefingFileError>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [viewing, setViewing] = useState<number>();
  const write = useWriteInterviewBriefing();
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const statusLine = useRef<HTMLSpanElement>(null);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const pending = write.isPending;
  /** Whether the last write failed and was a `kind` one: each action shows only its own error. */
  const failed = (kind: BriefingWrite["kind"]) => write.isError && write.variables?.kind === kind;
  const errorText = (error: BriefingFieldError | undefined, max: number) =>
    error === undefined
      ? undefined
      : error === "nul"
        ? t("admin.aiSettings.briefing.errors.nul")
        : t("admin.aiSettings.briefing.errors.tooLong", { max: number.format(max) });

  const touched = () => {
    setDone(undefined);
    if (write.isError) write.reset();
  };
  const changeBriefing = (briefing: string) => {
    setDraft((old) => ({ ...old, briefing }));
    setErrors((old) => ({ notes: old.notes }));
    touched();
  };
  const changeNote = (department: string, note: string) => {
    setDraft((old) => ({ ...old, notes: { ...old.notes, [department]: note } }));
    setErrors((old) => {
      const notes = { ...old.notes };
      delete notes[department];
      return { ...old, notes };
    });
    touched();
  };
  async function run(
    input: Parameters<typeof write.mutateAsync>[0],
    after: Done,
  ): Promise<boolean> {
    try {
      const result = await write.mutateAsync(input);
      setDraft(briefingDraft(result.current));
      setErrors({ notes: {} });
      setFileError(undefined);
      setDone(after);
      return true;
    } catch (error) {
      if (isForbidden(error)) props.onForbidden();
      return false;
    }
  }
  function save() {
    if (pending) return;
    const result = briefingRequest(draft);
    if (result.errors) {
      setErrors(result.errors);
      setDone(undefined);
      // The first refused field takes the focus.
      queueMicrotask(() =>
        document
          .getElementById(`${id}-section`)
          ?.querySelector<HTMLTextAreaElement>("[aria-invalid=true]")
          ?.focus(),
      );
      return;
    }
    void run({ kind: "save", body: result.body }, "saved");
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (chosen === undefined) return;
    const read = await readBriefingFile(chosen);
    if ("error" in read) return setFileError(read.error);
    setFileError(undefined);
    changeBriefing(read.text);
  }

  // `main`'s departments, then any department with a note that `main` no longer declares.
  const known = new Map((props.departments ?? []).map((choice) => [`org:${choice.id}`, choice]));
  const extra = Object.keys(draft.notes)
    .filter((key) => !known.has(key))
    .sort();
  const rows: { key: string; label: string }[] = [
    ...[...known].map(([key, choice]) => ({
      key,
      label: t("admin.aiSettings.briefing.noteLabel", { department: choice.name }),
    })),
    ...extra.map((key) => ({
      key,
      label:
        props.departments === undefined
          ? t("admin.aiSettings.briefing.noteLabel", { department: key.slice("org:".length) })
          : t("admin.aiSettings.briefing.noteGone", { department: key.slice("org:".length) }),
    })),
  ];
  const used = utf8Bytes(draft.briefing);
  const unchanged = briefingUnchanged(draft, data.current);
  const empty =
    data.current === null || (data.current.briefing === "" && data.current.noteCount === 0);

  return (
    <>
      <Panel
        id={`${id}-section`}
        title={t("admin.aiSettings.briefing.title")}
        lead={
          data.current !== null && (
            <Chip>
              {t("admin.aiSettings.briefing.versionChip", { version: data.current.version })}
            </Chip>
          )
        }
        bodyClassName="flex flex-col gap-4 p-[18px]"
      >
        {props.reloadFailed && (
          <div className="flex flex-col items-start gap-3 text-sm">
            <p role="alert">{t("admin.aiSettings.briefing.reloadError")}</p>
            <Button onClick={props.onRetry}>{t("admin.aiSettings.retry")}</Button>
          </div>
        )}
        <div className="flex flex-col gap-2 text-sm text-text-2">
          <p>{t("admin.aiSettings.briefing.intro")}</p>
          <p>{t("admin.aiSettings.briefing.participants")}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-briefing`} className={LABEL}>
            {t("admin.aiSettings.briefing.text")}
          </label>
          <textarea
            id={`${id}-briefing`}
            value={draft.briefing}
            onChange={(event) => changeBriefing(event.currentTarget.value)}
            disabled={pending}
            spellCheck
            aria-invalid={errors.briefing ? true : undefined}
            aria-describedby={`${id}-briefing-count${errors.briefing ? ` ${id}-briefing-error` : ""}`}
            placeholder={t("admin.aiSettings.briefing.placeholder")}
            className={fieldClass(errors.briefing, "min-h-[16rem] resize-y px-3 py-2 leading-5")}
          />
          <ByteCount id={`${id}-briefing-count`} used={used} max={INTERVIEW_BRIEFING_MAX_BYTES} />
          <FieldError
            id={`${id}-briefing-error`}
            text={errorText(errors.briefing, INTERVIEW_BRIEFING_MAX_BYTES)}
          />
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <input
            ref={file}
            type="file"
            accept=".md,.txt,text/markdown,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-briefing-file=""
            onChange={(event) => void upload(event)}
          />
          <Button disabled={pending} onClick={() => file.current?.click()}>
            {t("admin.aiSettings.briefing.upload")}
          </Button>
          <p className="text-text-3 text-xs">
            {t("admin.aiSettings.briefing.uploadHint", {
              max: number.format(INTERVIEW_BRIEFING_MAX_BYTES),
            })}
          </p>
          {fileError !== undefined && (
            <p role="alert" className="text-error-text text-sm">
              {t(`admin.aiSettings.briefing.fileError.${fileError}`, {
                max: number.format(INTERVIEW_BRIEFING_MAX_BYTES),
              })}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 border-border border-t pt-4">
          <h3 className="font-semibold text-sm">{t("admin.aiSettings.briefing.notesTitle")}</h3>
          <p className="text-sm text-text-2">
            {t("admin.aiSettings.briefing.notesHint", {
              max: number.format(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES),
            })}
          </p>
          {props.departments === undefined && (
            <p role="status" className="text-sm text-text-3">
              {t("admin.aiSettings.briefing.departmentsLoading")}
            </p>
          )}
          {props.departments !== undefined && rows.length === 0 && (
            <p className="text-sm text-text-3">{t("admin.aiSettings.briefing.noDepartments")}</p>
          )}
          {rows.length > 0 && (
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              {rows.map((row, index) => {
                const note = draft.notes[row.key] ?? "";
                const error = errors.notes[row.key];
                const field = `${id}-note-${index}`;
                return (
                  <div key={row.key} className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor={field} className={LABEL}>
                      {row.label}
                    </label>
                    <textarea
                      id={field}
                      value={note}
                      onChange={(event) => changeNote(row.key, event.currentTarget.value)}
                      disabled={pending}
                      rows={3}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={`${field}-count${error ? ` ${field}-error` : ""}`}
                      className={fieldClass(error, "min-h-[5rem] resize-y px-3 py-2 leading-5")}
                    />
                    <ByteCount
                      id={`${field}-count`}
                      used={utf8Bytes(note)}
                      max={INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES}
                    />
                    <FieldError
                      id={`${field}-error`}
                      text={errorText(error, INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-border border-t pt-4">
          <Button variant="primary" disabled={pending || unchanged} onClick={save}>
            {t(pending ? "admin.aiSettings.briefing.saving" : "admin.aiSettings.briefing.save")}
          </Button>
          <Button
            ref={resetButton}
            disabled={pending || empty}
            onClick={() => {
              // An earlier failed reset is not this one's; a failed save stays shown.
              if (failed("reset")) write.reset();
              setConfirmReset(true);
            }}
          >
            {t("admin.aiSettings.briefing.reset")}
          </Button>
          {/* Takes the focus after a reset, when „Zurücksetzen“ has nothing left to reset. */}
          <span
            ref={statusLine}
            role="status"
            tabIndex={-1}
            className="text-sm text-text-2 outline-none"
          >
            {done === undefined
              ? ""
              : done === "saved"
                ? t("admin.aiSettings.briefing.saved")
                : done === "reset"
                  ? t("admin.aiSettings.briefing.resetDone")
                  : t("admin.aiSettings.briefing.restored", { version: done.restored })}
          </span>
        </div>
        {failed("save") && (
          <p role="alert" className="text-error-text text-sm">
            {t("admin.aiSettings.briefing.saveError")}
          </p>
        )}
      </Panel>
      <Panel
        title={t("admin.aiSettings.briefing.versions")}
        bodyClassName={data.versions.length === 0 ? "p-[18px] text-sm" : undefined}
      >
        {data.versions.length === 0 ? (
          <p className="text-text-3">{t("admin.aiSettings.briefing.versionsEmpty")}</p>
        ) : (
          <VersionTable
            versions={data.versions}
            current={data.current?.version}
            onView={setViewing}
          />
        )}
      </Panel>
      <Dialog
        open={confirmReset}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirmReset(false);
        }}
      >
        <DialogContent
          className="w-[520px]"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // After a reset the button is disabled (nothing left to reset): the status says what
            // happened and takes the focus instead.
            const button = resetButton.current;
            if (button !== null && !button.disabled) button.focus();
            else statusLine.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>{t("admin.aiSettings.briefing.resetTitle")}</DialogTitle>
            <DialogDescription className="mt-1">
              {t("admin.aiSettings.briefing.resetDescription")}
            </DialogDescription>
          </div>
          {failed("reset") && (
            <div className="px-[18px] py-4">
              <DialogNote role="alert">{t("admin.aiSettings.briefing.saveError")}</DialogNote>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button disabled={pending} onClick={() => setConfirmReset(false)}>
              {t("admin.aiSettings.back")}
            </Button>
            <Button
              variant="primary"
              disabled={pending}
              onClick={() =>
                void run({ kind: "reset" }, "reset").then((ok) => ok && setConfirmReset(false))
              }
            >
              {t(
                pending
                  ? "admin.aiSettings.briefing.resetting"
                  : "admin.aiSettings.briefing.resetConfirm",
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <VersionDialog
        version={viewing}
        summary={data.versions.find((version) => version.version === viewing)}
        current={data.current?.version === viewing}
        pending={pending}
        failed={failed("restore")}
        onClose={() => {
          if (!pending) {
            if (failed("restore")) write.reset();
            setViewing(undefined);
          }
        }}
        onRestore={(version) =>
          void run({ kind: "restore", version }, { restored: version }).then(
            (ok) => ok && setViewing(undefined),
          )
        }
      />
    </>
  );
}

function ByteCount(props: { readonly id: string; readonly used: number; readonly max: number }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  return (
    <span
      id={props.id}
      className={cn("text-xs", props.used > props.max ? "text-error-text" : "text-text-3")}
    >
      {t("admin.aiSettings.briefing.bytes", {
        used: number.format(props.used),
        max: number.format(props.max),
      })}
    </span>
  );
}

function useAuthorText() {
  const { t } = useTranslation();
  return (author: InterviewBriefingAuthor) =>
    author.deleted
      ? t("admin.audit.deletedUser")
      : (author.displayName ?? author.id ?? t("admin.aiSettings.briefing.unknownAuthor"));
}

function useActionText() {
  const { t } = useTranslation();
  return (version: InterviewBriefingVersionSummary) =>
    version.action === "restore"
      ? t("admin.aiSettings.briefing.action.restore", { from: version.restoredFrom ?? 0 })
      : t(`admin.aiSettings.briefing.action.${version.action}`);
}

function VersionTable(props: {
  readonly versions: readonly InterviewBriefingVersionSummary[];
  readonly current: number | undefined;
  readonly onView: (version: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { locale } = useLocale();
  const authorText = useAuthorText();
  const actionText = useActionText();
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[720px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.aiSettings.briefing.column.version")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.aiSettings.briefing.column.at")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.aiSettings.briefing.column.author")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.aiSettings.briefing.column.action")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.aiSettings.briefing.column.size")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              <span className="sr-only">{t("admin.aiSettings.briefing.column.view")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.versions.map((version) => (
            <tr key={version.version} className="border-border border-b last:border-b-0">
              <td className={cn(CELL, "whitespace-nowrap px-[18px]")}>
                <span className="flex flex-wrap items-center gap-2">
                  {version.version}
                  {version.version === props.current && (
                    <Chip>{t("admin.aiSettings.briefing.current")}</Chip>
                  )}
                </span>
              </td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>
                <time dateTime={version.at}>{formatDateTime(locale, version.at)}</time>
              </td>
              <td className={cn(CELL, "px-2")}>{authorText(version.author)}</td>
              <td className={cn(CELL, "px-2")}>{actionText(version)}</td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>
                {t("admin.aiSettings.briefing.size", {
                  bytes: number.format(version.briefingBytes),
                  count: version.noteCount,
                })}
              </td>
              <td className={cn(CELL, "px-[18px] text-right")}>
                <Button
                  className="min-h-9"
                  aria-label={t("admin.aiSettings.briefing.viewNamed", {
                    version: version.version,
                  })}
                  onClick={() => props.onView(version.version)}
                >
                  {t("admin.aiSettings.briefing.view")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VersionDialog(props: {
  readonly version: number | undefined;
  readonly summary: InterviewBriefingVersionSummary | undefined;
  readonly current: boolean;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly onClose: () => void;
  readonly onRestore: (version: number) => void;
}) {
  return (
    <Dialog
      open={props.version !== undefined}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        className="max-h-[calc(100vh-108px)] w-[720px] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          if (props.pending) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (props.pending) event.preventDefault();
        }}
      >
        {props.version !== undefined && (
          <VersionBody
            version={props.version}
            summary={props.summary}
            current={props.current}
            pending={props.pending}
            failed={props.failed}
            onClose={props.onClose}
            onRestore={props.onRestore}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function VersionBody(props: {
  readonly version: number;
  readonly summary: InterviewBriefingVersionSummary | undefined;
  readonly current: boolean;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly onClose: () => void;
  readonly onRestore: (version: number) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const authorText = useAuthorText();
  const actionText = useActionText();
  const query = useQuery(interviewBriefingVersionQuery(props.version));
  const version = query.data;
  const departments = useMainDepartments(true);
  const nameOf = (key: string) =>
    departments?.find((choice) => `org:${choice.id}` === key)?.name ?? key.slice("org:".length);
  let body: ReactNode;
  if (query.isPending) body = <p role="status">{t("admin.aiSettings.briefing.versionLoading")}</p>;
  else if (query.isError || version === undefined)
    body = <DialogNote role="alert">{t("admin.aiSettings.briefing.versionLoadError")}</DialogNote>;
  else
    body = (
      <>
        <section className="flex flex-col gap-1.5">
          <h3 className="font-semibold text-sm">{t("admin.aiSettings.briefing.text")}</h3>
          {version.briefing === "" ? (
            <p className="text-sm text-text-3">{t("admin.aiSettings.briefing.versionEmpty")}</p>
          ) : (
            <div className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-subtle px-3 py-2 text-sm leading-5">
              {version.briefing}
            </div>
          )}
        </section>
        <section className="flex flex-col gap-1.5">
          <h3 className="font-semibold text-sm">{t("admin.aiSettings.briefing.notesTitle")}</h3>
          {version.departmentNotes.length === 0 ? (
            <p className="text-sm text-text-3">{t("admin.aiSettings.briefing.versionNoNotes")}</p>
          ) : (
            <dl className="flex flex-col gap-2 text-sm">
              {version.departmentNotes.map((note) => (
                <div key={note.department}>
                  <dt className="font-medium">{nameOf(note.department)}</dt>
                  <dd className="whitespace-pre-wrap break-words text-text-2">{note.note}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </>
    );
  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>
          {t("admin.aiSettings.briefing.versionTitle", { version: props.version })}
        </DialogTitle>
        <DialogDescription className="mt-1">
          {props.summary === undefined
            ? t("admin.aiSettings.briefing.versionNoSummary")
            : t("admin.aiSettings.briefing.versionMeta", {
                action: actionText(props.summary),
                at: formatDateTime(locale, props.summary.at),
                author: authorText(props.summary.author),
              })}
        </DialogDescription>
      </div>
      <div className="flex flex-col gap-4 px-[18px] py-4">
        {body}
        {props.failed && (
          <DialogNote role="alert">{t("admin.aiSettings.briefing.restoreError")}</DialogNote>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={props.pending} onClick={props.onClose}>
          {t("admin.aiSettings.briefing.close")}
        </Button>
        {!props.current && version !== undefined && (
          <Button
            variant="primary"
            disabled={props.pending}
            onClick={() => props.onRestore(props.version)}
          >
            {t(
              props.pending
                ? "admin.aiSettings.briefing.restoring"
                : "admin.aiSettings.briefing.restore",
            )}
          </Button>
        )}
      </div>
    </>
  );
}
