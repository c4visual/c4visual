import {
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTES_MAX,
  INTERVIEW_ORG_NOTES_MAX_BYTES,
  type InterviewBriefingResponse,
  type InterviewBriefingVersionSummary,
  utf8Bytes,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePause } from "../../components/changed-note";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown, orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { briefingOrgGuide } from "../../lib/help";
import { cn } from "../../lib/utils";
import { useOptionalAudience } from "../../preferences/audience-provider";
import { formatDateTime } from "../account/api-tokens";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { Chip, Panel } from "../views/ui/panel";
import {
  type BriefingDraft,
  type BriefingErrors,
  type BriefingFieldError,
  type BriefingFileError,
  briefingArrived,
  briefingEdited,
  briefingForm,
  briefingLost,
  briefingRefused,
  briefingRequest,
  briefingUnchanged,
  readBriefingFile,
} from "./interview-briefing";
import {
  type BriefingWrite,
  interviewBriefingQuery,
  interviewBriefingVersionQuery,
  useWriteInterviewBriefing,
} from "./interview-briefing-query";
import { ReplacedNote, type ReplacedVersion, useAuthorText } from "./interview-briefing-replaced";
import { filterOrgTree, type OrgTreeNode, orgKeyMatches, orgNodes } from "./org-tree";
import { useMainOrgTree, useMainOrgTreeState } from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-middle";

/**
 * Administration · KI-Assistent · „Projektbriefing“ (ADR-0017, 2026-11-16): the briefing the
 * interviewers get as background and focus, a note per org element of `main` along its org
 * structure (update 2026-12-12), and the version history with view and restore. Its own query and saves, outside the settings form. Rendered for admins only
 * (`AdminPage`), so a non-admin fetches nothing.
 */
export function InterviewBriefingSection(props: { readonly onForbidden: () => void }) {
  const { t } = useTranslation();
  const query = useQuery(interviewBriefingQuery);
  const org = useMainOrgTreeState(true);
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
        tree={org.tree}
        treeFailed={org.failed}
        onRetryTree={org.retry}
        onForbidden={props.onForbidden}
        reloadFailed={query.isError}
        onReload={async () => {
          const read = await query.refetch();
          return read.isError ? undefined : read.data;
        }}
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

const STALE_TEXTS = {
  other: "saveStale",
  own: "saveStaleOwn",
  unread: "saveStaleUnread",
} as const;

type Done = "saved" | "reset" | { readonly restored: number };

/** A save refused because another admin saved since the draft's version (#428). */
const isStale = (error: unknown) => error instanceof ApiRequestError && error.code === "conflict";

function BriefingForm(props: {
  readonly data: InterviewBriefingResponse;
  /** `main`'s org structure; `undefined` while it loads or when it failed, `[]` without one. */
  readonly tree: readonly OrgTreeNode[] | undefined;
  /** `main` could not be read: every stored note is listed by its id (#428). */
  readonly treeFailed: boolean;
  readonly onRetryTree: () => void;
  readonly onForbidden: () => void;
  /** A background reload failed; the form keeps the draft and offers another try. */
  readonly reloadFailed: boolean;
  /** Reads the briefing again; `undefined` when that failed. */
  readonly onReload: () => Promise<InterviewBriefingResponse | undefined>;
}) {
  const { t, i18n } = useTranslation();
  const { data } = props;
  // The rules by which the draft and the version it was made of move are `BriefingForm`'s.
  const [form, setForm] = useState(() => briefingForm(data.current));
  if (form.seen !== data.current) setForm((old) => briefingArrived(old, data.current));
  const { draft, loaded } = form;
  const setDraft = (change: (old: BriefingDraft) => BriefingDraft) =>
    setForm((old) => briefingEdited(old, change));
  const newer =
    (data.current?.version ?? 0) > (loaded?.version ?? 0) ? data.current?.version : undefined;
  const [errors, setErrors] = useState<BriefingErrors>({ notes: {} });
  const [done, setDone] = useState<Done>();
  /**
   * Why the server refused the last save: somebody has saved, `own` when that may be a write of one's own whose answer got lost (#1020), `unread` when that
   * version could not be loaded, so that nothing of it is in the draft.
   */
  const [refused, setRefused] = useState<"other" | "own" | "unread">();
  /** The version is read after a refusal; until then nothing is saved. */
  const [isSettling, setIsSettling] = useState(false);
  const [fileError, setFileError] = useState<BriefingFileError>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [viewing, setViewing] = useState<number>();
  /** The version that restoring or resetting replaces, as the open question names it (#1047): a newer one is never replaced before it was named. */
  const [replaced, setReplaced] = useState<ReplacedVersion>({ of: data.current });
  const isPaused = usePause(replaced.since);
  const ask = (open: () => void) => {
    setReplaced({ of: data.current });
    open();
  };
  const [filter, setFilter] = useState("");
  /** The control that takes the focus after a note is added or removed. */
  const [focusAfter, setFocusAfter] = useState<{ key: string; on: "note" | "add" | "invalid" }>();
  /** The note last removed, for the status line when its entry is gone with it. */
  const [removed, setRemoved] = useState<string>();
  const write = useWriteInterviewBriefing();
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const statusLine = useRef<HTMLSpanElement>(null);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const pending = write.isPending || isSettling;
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
    setRemoved(undefined);
    setRefused(undefined);
    if (write.isError) write.reset();
  };
  const changeBriefing = (briefing: string) => {
    setDraft((old) => ({ ...old, briefing }));
    setErrors((old) => ({ notes: old.notes }));
    touched();
  };
  const clearNoteError = (department: string) =>
    setErrors((old) => {
      const notes = { ...old.notes };
      delete notes[department];
      return { ...old, notes, tooMany: undefined };
    });
  const changeNote = (department: string, note: string) => {
    setDraft((old) => ({ ...old, notes: { ...old.notes, [department]: note } }));
    clearNoteError(department);
    touched();
  };
  const addNote = (department: string) => {
    changeNote(department, draft.notes[department] ?? "");
    setFocusAfter({ key: department, on: "note" });
  };
  const removeNote = (department: string) => {
    setDraft((old) => {
      const notes = { ...old.notes };
      delete notes[department];
      return { ...old, notes };
    });
    clearNoteError(department);
    touched();
    setFocusAfter({ key: department, on: "add" });
  };
  useEffect(() => {
    if (focusAfter === undefined) return;
    setFocusAfter(undefined);
    const section = document.getElementById(`${id}-section`);
    const target = section?.querySelector<HTMLElement>(
      focusAfter.on === "note"
        ? `textarea[data-org-note="${focusAfter.key}"]`
        : focusAfter.on === "invalid"
          ? "[aria-invalid=true]"
          : `button[data-org-add="${focusAfter.key}"]`,
    );
    if (target) return target.focus();
    if (focusAfter.on !== "add") return;
    // A removed note of „Nicht mehr im Hauptstand“ leaves no entry behind: the focus goes to
    // the group's next note, else to the status line, which says what happened (#428).
    const next = section?.querySelector<HTMLElement>("[data-org-orphans] textarea");
    if (next) return next.focus();
    setRemoved(focusAfter.key);
    statusLine.current?.focus();
  }, [focusAfter, id]);
  async function run(
    input: Parameters<typeof write.mutateAsync>[0],
    after: Done,
  ): Promise<boolean> {
    setRefused(undefined);
    try {
      const result = await write.mutateAsync(input);
      setForm(briefingForm(result.current));
      setErrors({ notes: {} });
      setFileError(undefined);
      setDone(after);
      return true;
    } catch (error) {
      if (isForbidden(error)) props.onForbidden();
      if (isOutcomeUnknown(error)) setForm(briefingLost);
      if (isStale(error)) {
        if (input.kind === "save") await settle(form.isLost ? "own" : "other");
        else await nameNewer();
      }
      return false;
    }
  }
  /** Restoring or resetting would have replaced a version the question did not name: it names that one now. */
  async function nameNewer() {
    setIsSettling(true);
    const now = await props.onReload();
    setIsSettling(false);
    setReplaced(({ of }) =>
      now === undefined ? { of, since: "unread" } : { of: now.current, since: now },
    );
  }
  /** Another admin saved meanwhile: what is there now comes into the untouched texts, and it is told with it, also when somebody has typed on. */
  async function settle(by: "own" | "other") {
    setIsSettling(true);
    const now = await props.onReload();
    setIsSettling(false);
    if (now === undefined) return setRefused("unread");
    setForm((old) => briefingRefused(old, now.current));
    setRefused(by);
  }
  function save() {
    if (pending) return;
    const result = briefingRequest(draft);
    if (result.errors) {
      setErrors(result.errors);
      setDone(undefined);
      // The first refused field takes the focus, once rendered: the filter is cleared, so a
      // refused note it hid is shown (#428).
      if (Object.keys(result.errors.notes).length > 0) setFilter("");
      setFocusAfter({ key: "", on: "invalid" });
      return;
    }
    // The version the draft was edited from: another admin's save since is refused (#428).
    const body = { ...result.body, baseVersion: loaded?.version ?? null };
    void run({ kind: "save", body }, "saved");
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

  // `main`'s org structure, then every note on a key `main` no longer declares.
  const { locale } = useLocale();
  const technical = useOptionalAudience() === "expert";
  const help = briefingOrgGuide(locale);
  const known = new Set(orgNodes(props.tree ?? []).map((node) => node.key as string));
  const visible = filterOrgTree(props.tree ?? [], filter, locale);
  // While `main` loads, nothing; when it failed, every note (by its id, as with an empty `main`).
  const orphans =
    props.tree === undefined && !props.treeFailed
      ? []
      : Object.keys(draft.notes)
          .filter((key) => !known.has(key))
          .filter((key) => orgKeyMatches(key, filter, locale))
          .sort();
  const full = Object.keys(draft.notes).length >= INTERVIEW_DEPARTMENT_NOTES_MAX;
  const noteProps = {
    draft,
    errors,
    pending,
    full,
    technical,
    idPrefix: id,
    errorText: (error: BriefingFieldError | undefined) =>
      errorText(error, INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES),
    onAdd: addNote,
    onChange: changeNote,
    onRemove: removeNote,
  };
  const used = utf8Bytes(draft.briefing);
  const unchanged = briefingUnchanged(draft, loaded);
  const { cameIn } = form;
  const empty =
    data.current === null || (data.current.briefing === "" && data.current.noteCount === 0);

  return (
    <>
      <Panel
        id={`${id}-section`}
        title={t("admin.aiSettings.briefing.title")}
        lead={
          loaded !== null && (
            <Chip>{t("admin.aiSettings.briefing.versionChip", { version: loaded.version })}</Chip>
          )
        }
        bodyClassName="flex flex-col gap-4 p-[18px]"
      >
        {props.reloadFailed && (
          <div className="flex flex-col items-start gap-3 text-sm">
            <p role="alert">{t("admin.aiSettings.briefing.reloadError")}</p>
            <Button onClick={() => void props.onReload()}>{t("admin.aiSettings.retry")}</Button>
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
          <p className="text-sm text-text-2" data-org-rule="">
            {t("admin.aiSettings.briefing.orgRule")}{" "}
            <a
              href={help.href}
              hrefLang={help.language}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline"
            >
              {t("admin.aiSettings.briefing.orgRuleHelp")}
            </a>
          </p>
          <p className="text-sm text-text-2">
            {t("admin.aiSettings.briefing.notesHint", {
              max: number.format(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES),
              total: number.format(INTERVIEW_ORG_NOTES_MAX_BYTES),
            })}
          </p>
          {props.treeFailed ? (
            <div className="flex flex-col items-start gap-3 text-sm">
              <p role="alert">{t("admin.aiSettings.briefing.orgError")}</p>
              <Button onClick={props.onRetryTree}>{t("admin.aiSettings.retry")}</Button>
            </div>
          ) : props.tree === undefined ? (
            <p role="status" className="text-sm text-text-3">
              {t("admin.aiSettings.briefing.orgLoading")}
            </p>
          ) : props.tree.length === 0 ? (
            <p className="text-sm text-text-3" data-org-empty="">
              {t("admin.aiSettings.briefing.orgEmpty")}
            </p>
          ) : (
            <>
              <div className="flex max-w-[24rem] flex-col gap-1.5">
                <label htmlFor={`${id}-filter`} className={LABEL}>
                  {t("admin.aiSettings.briefing.filter")}
                </label>
                <input
                  id={`${id}-filter`}
                  type="search"
                  value={filter}
                  onChange={(event) => setFilter(event.currentTarget.value)}
                  placeholder={t("admin.aiSettings.briefing.filterPlaceholder")}
                  className={fieldClass(undefined, "h-9 px-3")}
                />
              </div>
              {visible.length === 0 ? (
                <p role="status" className="text-sm text-text-3">
                  {t("admin.aiSettings.briefing.filterEmpty")}
                </p>
              ) : (
                <OrgNoteList nodes={visible} {...noteProps} />
              )}
            </>
          )}
          {full && (
            <p className="text-sm text-text-3">
              {t("admin.aiSettings.briefing.tooMany", { max: INTERVIEW_DEPARTMENT_NOTES_MAX })}
            </p>
          )}
          {errors.tooMany && (
            <p role="alert" className="text-error-text text-sm">
              {t("admin.aiSettings.briefing.tooMany", { max: INTERVIEW_DEPARTMENT_NOTES_MAX })}
            </p>
          )}
          {orphans.length > 0 && (
            <section
              aria-labelledby={`${id}-orphans`}
              data-org-orphans=""
              className="flex flex-col gap-2 pt-2"
            >
              <h4 id={`${id}-orphans`} className="font-semibold text-sm">
                {t("admin.aiSettings.briefing.orphansTitle")}
              </h4>
              <p className="text-sm text-text-2">{t("admin.aiSettings.briefing.orphansHint")}</p>
              <ul className="flex flex-col gap-3">
                {orphans.map((key) => (
                  <li key={key}>
                    <OrgNoteEntry
                      entry={{ key, name: key.slice("org:".length), gone: true }}
                      {...noteProps}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-border border-t pt-4">
          <Button
            variant="primary"
            disabled={pending || (unchanged && newer === undefined)}
            onClick={save}
          >
            {t(pending ? "admin.aiSettings.briefing.saving" : "admin.aiSettings.briefing.save")}
          </Button>
          <Button
            ref={resetButton}
            disabled={pending || empty}
            onClick={() => {
              // An earlier failed reset is not this one's; a failed save stays shown.
              if (failed("reset")) write.reset();
              ask(() => setConfirmReset(true));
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
            {done === undefined && !cameIn
              ? removed === undefined
                ? ""
                : t("admin.aiSettings.briefing.removedNote", {
                    name: removed.slice("org:".length),
                  })
              : done === "saved" || done === undefined
                ? t("admin.aiSettings.briefing.saved")
                : done === "reset"
                  ? t("admin.aiSettings.briefing.resetDone")
                  : t("admin.aiSettings.briefing.restored", { version: done.restored })}
          </span>
        </div>
        {newer !== undefined && !pending && (
          <p role="status" className="text-sm text-text-2">
            {t("admin.aiSettings.briefing.newer", { newer })}
          </p>
        )}
        {(refused !== undefined ||
          (failed("save") &&
            (isOutcomeUnknown(write.error) ? form.isLost : !isStale(write.error)))) && (
          <p role="alert" className="text-error-text text-sm">
            {t(
              refused === undefined
                ? orUnknown(write.error, "admin.aiSettings.briefing.saveError")
                : `admin.aiSettings.briefing.${STALE_TEXTS[refused]}`,
            )}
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
            onView={(version) => ask(() => setViewing(version))}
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
          {failed("reset") && !isStale(write.error) && (
            <div className="px-[18px] py-4">
              <DialogNote role="alert">
                {t(orUnknown(write.error, "admin.aiSettings.briefing.saveError"))}
              </DialogNote>
            </div>
          )}
          <div className="flex flex-col gap-3 px-[18px] pt-4 pb-4 text-sm">
            <ReplacedNote {...replaced} title="notReset" hasUnsaved={!unchanged} />
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button disabled={pending} onClick={() => setConfirmReset(false)}>
              {t("admin.aiSettings.back")}
            </Button>
            <Button
              variant="primary"
              disabled={pending || isPaused}
              onClick={() =>
                void run({ kind: "reset", replaces: replaced.of?.version }, "reset").then(
                  (ok) => ok && setConfirmReset(false),
                )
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
        isPaused={isPaused}
        failed={failed("restore") && !isStale(write.error) ? write.error : null}
        replaced={<ReplacedNote {...replaced} title="notRestored" hasUnsaved={!unchanged} />}
        onClose={() => {
          if (!pending) {
            if (failed("restore")) write.reset();
            setViewing(undefined);
          }
        }}
        onRestore={(version) =>
          void run(
            { kind: "restore", version, replaces: replaced.of?.version },
            { restored: version },
          ).then((ok) => ok && setViewing(undefined))
        }
      />
    </>
  );
}

interface NoteProps {
  readonly draft: BriefingDraft;
  readonly errors: BriefingErrors;
  readonly pending: boolean;
  /** At most `INTERVIEW_DEPARTMENT_NOTES_MAX` notes: no further one can be added. */
  readonly full: boolean;
  /** Expert mode: each entry shows its id. */
  readonly technical: boolean;
  readonly idPrefix: string;
  readonly errorText: (error: BriefingFieldError | undefined) => string | undefined;
  readonly onAdd: (key: string) => void;
  readonly onChange: (key: string, note: string) => void;
  readonly onRemove: (key: string) => void;
}

/** One level of the org tree as a list; each entry with its children nested below it. */
function OrgNoteList(props: NoteProps & { readonly nodes: readonly OrgTreeNode[] }) {
  const { nodes, ...noteProps } = props;
  return (
    <ul className="flex flex-col gap-3">
      {nodes.map((node) => (
        <li key={node.key} className="flex flex-col gap-3">
          <OrgNoteEntry entry={node} {...noteProps} />
          {node.children.length > 0 && (
            <div className="ml-2 border-border border-l pl-4">
              <OrgNoteList nodes={node.children} {...noteProps} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One entry of the tree (or of the group „Nicht mehr im Hauptstand“): its name as a heading, its
 * kind, its id in Expert mode, and „Hinweis hinzufügen“ or its open note with the byte counter and
 * „Entfernen“.
 */
function OrgNoteEntry(
  props: NoteProps & {
    readonly entry: {
      readonly key: string;
      readonly name: string;
      readonly kind?: OrgTreeNode["kind"];
      readonly id?: string;
      readonly gone?: boolean;
    };
  },
) {
  const { t } = useTranslation();
  const { entry } = props;
  const open = Object.hasOwn(props.draft.notes, entry.key);
  const note = props.draft.notes[entry.key] ?? "";
  const error = props.errors.notes[entry.key];
  const field = `${props.idPrefix}-note-${entry.key.slice("org:".length)}`;
  const kind = entry.kind === undefined ? "" : t(`admin.aiSettings.briefing.kind.${entry.kind}`);
  // A company and its legal entity often share a name: the kind tells them apart.
  const named = entry.kind === undefined ? entry.name : `${entry.name} (${kind})`;
  const label = entry.gone
    ? t("admin.aiSettings.briefing.noteGone", { department: entry.name })
    : t("admin.aiSettings.briefing.noteLabel", { department: named });
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-org-entry={entry.key}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h4 className="font-medium text-sm">{entry.name}</h4>
        {kind !== "" && <span className="text-text-3 text-xs">{kind}</span>}
      </div>
      {props.technical && entry.id !== undefined && (
        <span className="font-mono text-text-3 text-xs">{entry.id}</span>
      )}
      {open ? (
        <>
          <label htmlFor={field} className="sr-only">
            {label}
          </label>
          <textarea
            id={field}
            value={note}
            onChange={(event) => props.onChange(entry.key, event.currentTarget.value)}
            disabled={props.pending}
            rows={3}
            data-org-note={entry.key}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${field}-count${error ? ` ${field}-error` : ""}`}
            className={fieldClass(error, "min-h-[5rem] max-w-[48rem] resize-y px-3 py-2 leading-5")}
          />
          <div className="flex flex-wrap items-center gap-3">
            <ByteCount
              id={`${field}-count`}
              used={utf8Bytes(note)}
              max={INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES}
            />
            <Button
              className="min-h-8"
              disabled={props.pending}
              aria-label={t("admin.aiSettings.briefing.removeNoteNamed", { name: named })}
              onClick={() => props.onRemove(entry.key)}
            >
              {t("admin.aiSettings.briefing.removeNote")}
            </Button>
          </div>
          <FieldError id={`${field}-error`} text={props.errorText(error)} />
        </>
      ) : (
        <div>
          <Button
            className="min-h-8"
            disabled={props.pending || props.full}
            data-org-add={entry.key}
            aria-label={t("admin.aiSettings.briefing.addNoteNamed", { name: named })}
            onClick={() => props.onAdd(entry.key)}
          >
            {t("admin.aiSettings.briefing.addNote")}
          </Button>
        </div>
      )}
    </div>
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
  /** The question names another version since a moment. */
  readonly isPaused: boolean;
  readonly failed: Error | null;
  /** What restoring replaces. */
  readonly replaced: ReactNode;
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
            isPaused={props.isPaused}
            replaced={props.replaced}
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
  /** The question names another version since a moment. */
  readonly isPaused: boolean;
  readonly failed: Error | null;
  /** What restoring replaces. */
  readonly replaced: ReactNode;
  readonly onClose: () => void;
  readonly onRestore: (version: number) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const authorText = useAuthorText();
  const actionText = useActionText();
  const query = useQuery(interviewBriefingVersionQuery(props.version));
  const version = query.data;
  const tree = useMainOrgTree(true);
  const nodes = new Map(orgNodes(tree ?? []).map((node) => [node.key as string, node]));
  /** The kind of a note's element, „nicht mehr im Hauptstand“ once `main` is known without it. */
  const kindOf = (key: string) => {
    const node = nodes.get(key);
    if (node !== undefined) return t(`admin.aiSettings.briefing.kind.${node.kind}`);
    return tree === undefined ? "" : t("admin.aiSettings.briefing.versionNoteGone");
  };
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
                  <dt className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">
                      {nodes.get(note.department)?.name ?? note.department.slice("org:".length)}
                    </span>
                    <span className="text-text-3 text-xs">{kindOf(note.department)}</span>
                  </dt>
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
        {!props.current && version !== undefined && (
          <div className="flex flex-col gap-3 text-sm">{props.replaced}</div>
        )}
        {props.failed !== null && (
          <DialogNote role="alert">
            {t(orUnknown(props.failed, "admin.aiSettings.briefing.restoreError"))}
          </DialogNote>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={props.pending} onClick={props.onClose}>
          {t("admin.aiSettings.briefing.close")}
        </Button>
        {!props.current && version !== undefined && (
          <Button
            variant="primary"
            disabled={props.pending || props.isPaused}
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
