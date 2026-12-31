/**
 * The files of one upload into a source (#661): choosing them with both answers, what became of each, and what a person can do about it before the new
 * state is used.
 */
import {
  changedValues,
  type KnowledgeConfirmation,
  type KnowledgeFile,
  type KnowledgeFileReason,
  type KnowledgeFilesResponse,
  type KnowledgeSource,
  type KnowledgeStateResponse,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Changes, usePause } from "../../components/changed-note";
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
import { ApiRequestError, isOutcomeUnknown, orUnknown } from "../../lib/api";
import { mayHaveComeIn } from "../../lib/changed-meanwhile";
import { cn } from "../../lib/utils";
import { formatDate } from "../account/api-tokens";
import { LINK_LOOK } from "../documents/document-look";
import { FieldError, fieldClass } from "../edit/fields";
import { NOTHING_SEEN } from "./as-seen";
import { AnsweredNote, NoIsSaid, useSeenForm } from "./changed-since";
import type { Asked } from "./file-queue";
import { isFormer, isMissing, isToBeReplaced, isUsable, willGo } from "./file-state";
import {
  AnsweredSince,
  knowledgeFilesQuery,
  saysOtherAnswers,
  useFileQueue,
  useKnowledgeFileWrites,
} from "./knowledge-data";
import { Field, givenAnswers, KnowledgeQuestions } from "./questions";

const ACCEPT = ".pdf,.pptx,.docx,.zip";
/** More files than these in use are folded into one line, or the questions stand below a hundred ticks. */
const MANY = 10;
const TITLE_MAX = 300;
const LABEL_MAX = 255;

/** Read once more it would fail once more: somebody has to do something about the file first. */
const NEEDS_ANOTHER: ReadonlySet<KnowledgeFileReason> = new Set([
  "type",
  "damaged",
  "encrypted",
  "too-many-pages",
  "too-many-files",
  "macros",
  "old-word",
  "old-slides",
  "old-help",
  "unpacked-too-large",
  "unsafe-zip",
  "zip-without-pages",
  "empty",
]);
const mayHelp = (reason: KnowledgeFileReason | null) =>
  reason === null || (reason !== "restricted" && !NEEDS_ANOTHER.has(reason));

const withoutEnding = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, "") || name;

export function FilesDialog(props: {
  readonly source: KnowledgeSource;
  readonly limits: KnowledgeFilesResponse["limits"];
  /** The files in use, which may stay. */
  readonly inUse: KnowledgeFilesResponse["inUse"];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { source, limits, inUse } = props;
  const queue = useFileQueue(source.id);
  const { open } = useKnowledgeFileWrites(source.id);
  const [files, setFiles] = useState<readonly File[]>([]);
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [pictures, setPictures] = useState(true);
  const form = useSeenForm(source);
  const { answers } = form;
  const holder = form.facts.rightsHolder ?? "";
  const [tries, setTries] = useState(0);
  const tried = tries > 0;
  const body = useFirstMissing(tries);
  const busy = open.isPending;
  const number = new Intl.NumberFormat(locale);
  const megabytes = number.format(Math.floor(limits.bytes / 2 ** 20));
  const noHolder = tried && holder.trim() === "" ? t("knowledge.dialog.required") : undefined;
  const names = new Set(files.map(({ name }) => name));
  const stay = inUse.flatMap(({ name }) => (names.has(name) || dropped.has(name) ? [] : [name]));
  const large = files.filter(({ size }) => size > limits.bytes);
  const problem =
    files.length === 0 && (stay.length === 0 || stay.length === inUse.length)
      ? tried
        ? t("knowledge.files.none")
        : undefined
      : files.length + stay.length > limits.files
        ? t("knowledge.files.tooMany", {
            number: number.format(limits.files),
            chosen: number.format(files.length),
            stay: number.format(stay.length),
          })
        : names.size < files.length
          ? t("knowledge.files.sameName")
          : files.some(({ size }) => size === 0)
            ? t("knowledge.files.emptyFile")
            : large.length > 0
              ? t("knowledge.files.tooLarge", {
                  size: megabytes,
                  names: large.map(({ name }) => name).join(", "),
                })
              : undefined;
  const submit = () => {
    setTries((times) => times + 1);
    const given = givenAnswers("files", answers);
    const rightsHolder = holder.trim();
    const isNothing = files.length === 0 && (stay.length === 0 || stay.length === inUse.length);
    const isWhole =
      !isNothing && problem === undefined && given !== undefined && rightsHolder !== "";
    const no = form.no();
    if (!isWhole && no === undefined) return;
    form.forget();
    const { basis, ai, facts } = form.seen() ?? NOTHING_SEEN;
    open.mutate(
      {
        no,
        body: isWhole
          ? {
              ...{ ...given, rightsHolder, stay },
              seen: {
                ...{ basis, ai: no === undefined ? ai : false },
                rightsHolder: facts.rightsHolder,
              },
              files: files.map(({ name, size }) => ({
                ...{ name, bytes: size, title: withoutEnding(name).slice(0, TITLE_MAX) },
                ...{ version: null, edition: null, pictures },
              })),
            }
          : undefined,
      },
      {
        onSuccess: (sent) => {
          if (sent === undefined) return;
          queue.end();
          if (sent.open !== null) queue.add(files, sent.open.state);
          props.onClose();
        },
        onError: form.refused,
      },
    );
  };
  const staying = (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={`${id}-stay-help`}>
      <legend className="mb-1 p-0 font-medium text-[13px]">{t("knowledge.files.stay")}</legend>
      <p id={`${id}-stay-help`} className="m-0 mb-1.5 text-[12px] text-text-2">
        {t("knowledge.files.stayHelp")}
      </p>
      <ul className="m-0 list-none p-0">
        {inUse.map(({ name, restricted, ...file }) => (
          <li key={name} className="py-0.5 text-[13px]">
            <label className="flex min-h-6 items-start gap-2">
              <input
                type="checkbox"
                checked={stay.includes(name)}
                disabled={busy || names.has(name)}
                onChange={(event) => {
                  const next = new Set(dropped);
                  if (event.currentTarget.checked) next.delete(name);
                  else next.add(name);
                  setDropped(next);
                }}
                className="mt-0.5"
              />
              <span className="min-w-0 break-words">
                {name}
                <Named file={file} />
                {names.has(name) && ` (${t("knowledge.files.stayReplaced")})`}
                {restricted && stay.includes(name) && (
                  <span className="block text-text-2">{t("knowledge.files.stayRestricted")}</span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !busy && props.onClose()}>
      <DialogContent className={cn(LONG_DIALOG, "w-[640px]")}>
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("knowledge.files.bringIn")}</DialogTitle>
          <DialogDescription>{t("knowledge.files.help")}</DialogDescription>
        </div>
        <div ref={body} className={cn(LONG_DIALOG_BODY, "flex flex-col gap-5 px-[18px] py-4")}>
          <DialogSection title={t("knowledge.files.title")}>
            <Field
              id={`${id}-files`}
              label={t("knowledge.files.choose")}
              required={inUse.length === 0}
              help={t("knowledge.files.chooseHelp", {
                number: number.format(limits.files),
                size: megabytes,
              })}
            >
              <input
                id={`${id}-files`}
                type="file"
                multiple
                required={inUse.length === 0}
                accept={ACCEPT}
                disabled={busy}
                aria-invalid={problem !== undefined}
                aria-describedby={`${id}-files-help${problem === undefined ? "" : ` ${id}-files-error`}`}
                onChange={(event) => setFiles([...(event.currentTarget.files ?? [])])}
                className={fieldClass(problem, "min-h-10 px-2.5 py-2")}
              />
              <FieldError id={`${id}-files-error`} text={problem} />
            </Field>
            <label className="flex min-h-6 items-start gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={pictures}
                disabled={busy}
                onChange={(event) => setPictures(event.currentTarget.checked)}
                className="mt-0.5"
              />
              {t("knowledge.files.withPictures")}
            </label>
            {inUse.length > MANY ? (
              <details className="text-[13px]" data-knowledge-stay="">
                <summary className="min-h-6 cursor-pointer">
                  {t("knowledge.files.stayCount", {
                    count: inUse.length,
                    stay: number.format(stay.length),
                    all: number.format(inUse.length),
                  })}
                </summary>
                <div className="mt-2">{staying}</div>
              </details>
            ) : (
              inUse.length > 0 && staying
            )}
          </DialogSection>
          <DialogNote>
            {t("knowledge.files.answersHold")} {t("knowledge.files.sameRights")}
          </DialogNote>
          <Field id={`${id}-holder`} label={t("knowledge.files.rightsHolder")} required>
            <input
              id={`${id}-holder`}
              required
              value={holder}
              maxLength={LABEL_MAX}
              disabled={busy}
              aria-invalid={noHolder !== undefined}
              aria-describedby={noHolder === undefined ? undefined : `${id}-holder-error`}
              onChange={(event) => form.setFacts({ rightsHolder: event.currentTarget.value })}
              className={fieldClass(noHolder, "min-h-10 px-2.5")}
            />
            <FieldError id={`${id}-holder-error`} text={noHolder} />
          </Field>
          <KnowledgeQuestions
            of="files"
            answers={answers}
            tried={tried}
            busy={busy}
            onChange={form.setAnswers}
          />
          <DialogNote>{t("knowledge.files.look")}</DialogNote>
        </div>
        {form.since !== undefined && (
          <AnsweredNote
            since={form.since}
            title={t("knowledge.since.notRead")}
            of={["ai", "basis", "rightsHolder"]}
            model={undefined}
          >
            {t("knowledge.since.uploadAgain")}
          </AnsweredNote>
        )}
        {open.isError && !(open.error instanceof AnsweredSince) && (
          <DialogAnswer>
            <DialogNote role="alert">
              {t(
                open.error instanceof ApiRequestError && open.error.code === "knowledge_state_open"
                  ? "knowledge.files.error.open"
                  : saysOtherAnswers(open.error)
                    ? "knowledge.since.notLoaded"
                    : orUnknown(open.error, "knowledge.files.error.other", "page"),
              )}
            </DialogNote>
          </DialogAnswer>
        )}
        {form.isNoSaid && !busy && <NoIsSaid isUnsure={isOutcomeUnknown(open.error)} />}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || form.isPaused}>
            {t("knowledge.files.send")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Every file of the prepared state with what was read of it. */
export function PreparedFiles(props: {
  readonly currentRef: string;
  readonly source: string;
  readonly open: NonNullable<KnowledgeFilesResponse["open"]>;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const id = useId();
  const { source, open } = props;
  const queue = useFileQueue(source, open.state);
  const { here, sending, wait, stuck, problems } = queue.state;
  const number = new Intl.NumberFormat(locale);
  const { files } = open;
  const missing = files.filter((file) => !here.has(file.name) && isMissing(file));
  // One the server refused goes nowhere before a person does something about it.
  const refused = files.filter(
    ({ name, status }) => problems.has(name) && status !== "reading" && status !== "left-out",
  );
  const isUnderWay =
    sending !== null ||
    wait !== null ||
    files.some((file) => file.status === "reading" || willGo(file, queue.state));
  // The page has the files, nobody else: closing it now would leave the rest unsent.
  useEffect(() => {
    if (!isUnderWay) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isUnderWay]);
  const done = files.filter(
    (file) => file.status !== "waiting" && file.status !== "reading" && !willGo(file, queue.state),
  ).length;
  return (
    <div className="mt-2 flex flex-col gap-2" data-knowledge-files="">
      <p role="status" className="m-0">
        {isUnderWay
          ? t("knowledge.files.underWay", {
              done: number.format(done),
              all: number.format(files.length),
            })
          : refused.length > 0
            ? t("knowledge.files.refused", {
                count: refused.length,
                number: number.format(refused.length),
              })
            : t("knowledge.files.done", {
                count: files.length,
                number: number.format(files.length),
              })}
        {wait !== null && ` ${t(`knowledge.files.wait.${wait}`)}`}
      </p>
      {stuck && (
        <DialogNote role="alert">
          {t("knowledge.files.stuck")}
          <Button className="mt-2 block min-h-9" onClick={queue.goOn}>
            {t("knowledge.files.goOn")}
          </Button>
        </DialogNote>
      )}
      {missing.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {queue.isOther && <DialogNote>{t("knowledge.files.replaced")}</DialogNote>}
          <label htmlFor={`${id}-more`} className="font-medium">
            {t("knowledge.files.chooseAgain", {
              count: missing.length,
              number: number.format(missing.length),
            })}
          </label>
          <input
            id={`${id}-more`}
            type="file"
            multiple
            accept={ACCEPT}
            className={fieldClass(undefined, "min-h-10 px-2.5 py-2")}
            onChange={(event) => {
              const known = new Set(files.map(({ name }) => name));
              queue.add(
                [...(event.currentTarget.files ?? [])].filter(({ name }) => known.has(name)),
                open.state,
              );
              event.currentTarget.value = "";
            }}
          />
        </div>
      )}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {files.map((file) => (
          <FileRow
            key={file.id}
            currentRef={props.currentRef}
            source={source}
            state={open.state}
            file={file}
            isSending={sending === file.name}
            isLocked={files.some(({ status }) => status === "reading")}
          />
        ))}
      </ul>
    </div>
  );
}

function FileRow(props: {
  readonly currentRef: string;
  readonly source: string;
  /** The prepared state the file belongs to. */
  readonly state: string;
  readonly file: KnowledgeFile;
  readonly isSending: boolean;
  /** A file is being read: nothing of the state can be changed meanwhile. */
  readonly isLocked: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { source, state, file, isSending, isLocked } = props;
  const queue = useFileQueue(source, state);
  const { change } = useKnowledgeFileWrites(source);
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const { name, status, reason } = file;
  const again = (choice: Omit<Asked, "leftOut"> = {}) =>
    queue.again(name, { ...choice, leftOut: status === "left-out" });
  const isHere = queue.state.here.has(name);
  const problem = queue.state.problems.get(name);
  const isRead = isUsable(file);
  /** One that was read stays, whatever became of the next one. */
  const isWaitedFor = isToBeReplaced(file, queue.state) && !isSending;
  /** What the server says of the name is about the file before, until this one was sent; also when that did not work. */
  const isPending = status !== "reading" && queue.state.pending.has(name);
  /** Whether what was sent last was not taken. */
  const isRefused = (status === "failed" || isFormer(file)) && !isPending;
  /** Two versions are spoken of at the row, and leaving out takes the one that was read as well. */
  const goesWhole = isWaitedFor || isFormer(file);
  // A tick was about the file that stood there when it was set.
  if (isPending && confirmed) setConfirmed(false);
  const isTooLarge = problem === "too-large" || problem === "proxy";
  const needsBetter = isRefused && reason !== null && NEEDS_ANOTHER.has(reason);
  const isPictures = isRefused && (reason === "limit-pictures" || reason === "limit-all-pictures");
  const isRestricted = isRead ? isRefused && reason === "restricted" : file.restricted;
  /** The page was loaded again since, and the file can be read once more: by itself as soon as it is chosen, but at a limit of pictures the person says how. */
  const isLost =
    !isHere &&
    !isLocked &&
    !isPending &&
    (status === "left-out" || (isRefused && reason !== "needed-again" && mayHelp(reason)));
  const isUnsure = isRead && queue.state.unsure.has(name);
  const number = new Intl.NumberFormat(locale);
  const facts = [
    ...(file.pages > 0
      ? [t("knowledge.files.pages", { count: file.pages, number: number.format(file.pages) })]
      : []),
    ...(isRead && file.textless > 0
      ? [
          t("knowledge.files.textless", {
            count: file.textless,
            number: number.format(file.textless),
            all: number.format(file.pages),
          }),
        ]
      : []),
    ...(isRead && file.tables > 0
      ? [t("knowledge.files.tables", { count: file.tables, number: number.format(file.tables) })]
      : []),
    ...(isRead && file.pictureCount > 0
      ? [
          t("knowledge.files.pictures", {
            count: file.pictureCount,
            number: number.format(file.pictureCount),
          }),
        ]
      : []),
  ];
  // Pages that are only a picture are named above.
  const lost = file.lost.filter(({ code }) => code !== "scanned");
  return (
    <li className="py-2.5" data-knowledge-file={status}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="min-w-0 break-words font-medium">{name}</span>
        <span className="text-text-2">
          {isSending
            ? t("knowledge.files.sending")
            : isPending && problem === undefined
              ? t(`knowledge.files.status.${isRead ? "read" : "waiting"}`)
              : (status === "waiting" || isPending) && !isRead && (!isHere || problem !== undefined)
                ? t(`knowledge.files.status.${isHere ? "refused" : "notSent"}`)
                : t(`knowledge.files.status.${status}`)}
        </span>
      </div>
      {isRead && (
        <p className="m-0 mt-0.5 break-words text-text-2">
          {t("knowledge.files.named", { title: file.title })}
          <Named file={file} />
        </p>
      )}
      {facts.length > 0 && <p className="m-0 mt-0.5 text-text-2">{facts.join(", ")}</p>}
      {lost.length > 0 && (
        <p className="m-0 mt-0.5 text-text-2">
          {t("knowledge.page.lostList", {
            parts: lost
              .map(({ code, count }) =>
                t(`knowledge.page.lost.${code}`, { count, number: number.format(count) }),
              )
              .join(", "),
          })}
        </p>
      )}
      {isWaitedFor && (
        <p className="m-0 mt-0.5">
          {t(`knowledge.files.pending.${queue.state.pending.get(name) ?? "other"}`)}
        </p>
      )}
      {isUnsure && <p className="m-0 mt-0.5">{t("knowledge.files.unsure")}</p>}
      {status === "no-text" && !isPending && (
        <p className="m-0 mt-0.5">{t("knowledge.files.onlyPictures")}</p>
      )}
      {isRefused && reason !== null && (isRead || reason !== "restricted") && (
        <p className="m-0 mt-0.5">
          {isRead && `${t("knowledge.files.former")} `}
          {reason !== "restricted" && t(`knowledge.files.reason.${reason}`)}
          {isRead && reason === "limit-all-pictures" && ` ${t("knowledge.files.formerPictures")}`}
        </p>
      )}
      {problem !== undefined && (
        <p role="alert" className="m-0 mt-0.5">
          {t(
            isRead && (problem === "too-large" || problem === "proxy")
              ? `knowledge.files.problemKept.${problem}`
              : `knowledge.files.problem.${problem}`,
          )}
        </p>
      )}
      {file.restricted && isRead && !isRestricted && !isPending && (
        <p className="m-0 mt-1">
          {t("knowledge.files.restricted")}
          {file.copyConfirmed && ` ${t("knowledge.files.copyConfirmed")}`}
        </p>
      )}
      {isRestricted && !isPending && (
        <div className="mt-1 flex flex-col items-start gap-1.5">
          <p className="m-0">{t("knowledge.files.restricted")}</p>
          {reason === "restricted" &&
            (isHere ? (
              <>
                <label className="flex min-h-6 items-start gap-2">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.currentTarget.checked)}
                    className="mt-0.5"
                  />
                  {t("knowledge.files.mayCopy")}
                </label>
                <Button
                  className="min-h-9"
                  disabled={!confirmed || isLocked}
                  aria-label={t("knowledge.files.readNamed", { name })}
                  onClick={() => again({ copyConfirmed: true })}
                >
                  {t("knowledge.files.read")}
                </Button>
              </>
            ) : (
              <ChooseOne
                source={source}
                state={state}
                name={name}
                label={t("knowledge.files.chooseOne", { name })}
              />
            ))}
        </div>
      )}
      {(needsBetter || isTooLarge) && !isLocked && (
        <div className="mt-1">
          <ChooseOne
            source={source}
            state={state}
            name={name}
            label={t(needsBetter ? "knowledge.files.chooseBetter" : "knowledge.files.chooseOther", {
              name,
            })}
            onChosen={() => again()}
          />
        </div>
      )}
      {isLost && (
        <div className="mt-1">
          <ChooseOne
            source={source}
            state={state}
            name={name}
            label={t("knowledge.files.chooseOne", { name })}
            onChosen={isPictures ? undefined : () => again()}
          />
        </div>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {isWaitedFor && (
          <Button
            className="min-h-9"
            aria-label={t("knowledge.files.keepReadNamed", { name })}
            onClick={() => queue.takeBack(name)}
          >
            {t("knowledge.files.keepRead")}
          </Button>
        )}
        {isUnsure && (
          <Button
            className="min-h-9"
            disabled={isLocked}
            aria-label={t("knowledge.files.sendAnywayNamed", { name })}
            onClick={() => again()}
          >
            {t("knowledge.files.sendAnyway")}
          </Button>
        )}
        {file.page !== null && (
          <Link
            to="/r/$ref/e/knowledge/$source/$page"
            params={{ ref: props.currentRef, source, page: file.page }}
            search={{ prepared: true }}
            className={LINK_LOOK}
            aria-label={t("knowledge.files.lookNamed", { name })}
          >
            {t("knowledge.files.lookAt")}
          </Link>
        )}
        {isRead && (
          <Button
            className="min-h-9"
            disabled={isLocked}
            aria-label={t("knowledge.files.correctNamed", { name })}
            onClick={() => setEditing(true)}
          >
            {t("knowledge.files.correct")}
          </Button>
        )}
        {((isRead && file.pictureCount > 0) || isPictures) && isHere && !isWaitedFor && (
          <Button
            className="min-h-9"
            disabled={isLocked}
            aria-label={t("knowledge.files.withoutPicturesNamed", { name })}
            onClick={() => again({ pictures: false })}
          >
            {t("knowledge.files.withoutPictures")}
          </Button>
        )}
        {(status === "left-out" || (isRefused && mayHelp(reason))) && isHere && (
          <Button
            className="min-h-9"
            disabled={isLocked}
            aria-label={t("knowledge.files.againNamed", { name })}
            onClick={() => again()}
          >
            {t("knowledge.files.again")}
          </Button>
        )}
        {(status === "waiting" || isPending) &&
          problem !== undefined &&
          problem !== "too-large" && (
            <Button
              className="min-h-9"
              disabled={isLocked}
              aria-label={t("knowledge.files.sendAgainNamed", { name })}
              onClick={() => again()}
            >
              {t("knowledge.files.sendAgain")}
            </Button>
          )}
        {status !== "left-out" && status !== "reading" && (
          <Button
            className="min-h-9"
            disabled={isLocked || change.isPending}
            aria-label={t(`knowledge.files.${goesWhole ? "leaveOutWholeNamed" : "leaveOutNamed"}`, {
              name,
            })}
            onClick={() =>
              change.mutate({
                ...{ file: file.id, name, title: file.title, leftOut: true },
                ...{ version: file.version, edition: file.edition },
                // Its words stay as they are stored.
                was: { title: file.title, version: file.version, edition: file.edition },
              })
            }
          >
            {t(`knowledge.files.${goesWhole ? "leaveOutWhole" : "leaveOut"}`)}
          </Button>
        )}
      </div>
      {change.isError && !editing && (
        <DialogNote role="alert" className="mt-1">
          {t(orUnknown(change.error, "knowledge.files.error.change"))}
        </DialogNote>
      )}
      {editing && <CorrectDialog source={source} file={file} onClose={() => setEditing(false)} />}
    </li>
  );
}

/** The page does not have this file any more, or another version of it is needed: the person chooses it. */
function ChooseOne(props: {
  readonly source: string;
  readonly state: string;
  readonly name: string;
  readonly label: string;
  readonly onChosen?: (() => void) | undefined;
}) {
  const { source, name } = props;
  const { t } = useTranslation();
  const id = useId();
  const queue = useFileQueue(source);
  const [other, setOther] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type="file"
        accept={ACCEPT}
        aria-invalid={other}
        aria-describedby={other ? `${id}-error` : undefined}
        className={fieldClass(undefined, "min-h-10 px-2.5 py-2")}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file === undefined) return;
          setOther(file.name !== name);
          if (file.name !== name) return;
          queue.add([file], props.state);
          props.onChosen?.();
        }}
      />
      <FieldError
        id={`${id}-error`}
        text={other ? t("knowledge.files.otherName", { name }) : undefined}
      />
    </div>
  );
}

type FileWords = Pick<KnowledgeFile, "title" | "version" | "edition">;

function CorrectDialog(props: {
  readonly source: string;
  /** As it is stored now: after a refusal that is what somebody else has written. Another `id` than before: the file has gone, or a new edition stands there. */
  readonly file: Pick<KnowledgeFile, "id" | "name" | "title" | "version" | "edition">;
  /** Everybody reads it already, and others may correct it, too. */
  readonly isInUse?: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { file, isInUse = false, onClose } = props;
  const { change } = useKnowledgeFileWrites(props.source);
  /** The file and its words when the dialog was opened: another edition may take its place meanwhile. */
  const [opened] = useState(file);
  const [title, setTitle] = useState(file.title);
  const [version, setVersion] = useState(file.version ?? "");
  const [edition, setEdition] = useState(file.edition ?? "");
  /** What was typed, also when it is the same as before (#1040). */
  const [touched, setTouched] = useState<ReadonlySet<keyof FileWords>>(new Set());
  const touch = (name: keyof FileWords) => setTouched((was) => new Set([...was, name]));
  /** Sent with a save that may have come in although it failed here: stored just so they are this person's own words, and seen. */
  const [sent, setSent] = useState<FileWords>();
  /** What is stored instead of a word that was typed back to what it was. */
  const [passedOver, setPassedOver] = useState<FileWords>();
  const busy = change.isPending;
  const missing = title.trim() === "" ? t("knowledge.dialog.required") : undefined;
  const code = change.error instanceof ApiRequestError ? change.error.code : undefined;
  const isReplaced = isInUse && (file.id !== opened.id || code === "not_found");
  // Of a prepared one `conflict` says that a file is being read.
  const isChanged =
    !isReplaced &&
    (passedOver !== undefined || code === (isInUse ? "conflict" : "changed_meanwhile"));
  const wordsOf = ({ title, version, edition }: FileWords): FileWords => ({
    ...{ title, version, edition },
  });
  /** What the dialog names as stored now. */
  const held = passedOver ?? wordsOf(file);
  const isPaused = usePause(isChanged ? (passedOver ?? change.error) : undefined);
  const submit = () => {
    if (missing !== undefined || isReplaced || isPaused) return;
    const said = {
      ...{ title: title.trim(), version: version.trim() || null, edition: edition || null },
    };
    const isOwn = sent !== undefined && changedValues(sent, held).length === 0;
    change.mutate(
      {
        ...{ file: file.id, name: file.name, ...said, leftOut: false },
        // Once the words of somebody else stand in the dialog, saving again replaces those.
        was: isChanged || isOwn ? held : wordsOf(opened),
      },
      {
        onSuccess: ({ open, inUse }) => {
          const now = (isInUse ? inUse : open?.files)?.find(({ id }) => id === file.id);
          const isKept = now && changedValues(wordsOf(now), said).some((name) => touched.has(name));
          if (isKept) setPassedOver(wordsOf(now));
          else onClose();
        },
        onError: (error) => {
          setPassedOver(undefined);
          if (mayHaveComeIn(error)) setSent(said);
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="w-[480px]">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("knowledge.files.correct")}</DialogTitle>
          <DialogDescription className="break-words">{file.name}</DialogDescription>
        </div>
        <div className="flex flex-col gap-4 px-[18px] py-4">
          <Field id={`${id}-title`} label={t("knowledge.files.titleField")} required>
            <input
              id={`${id}-title`}
              required
              value={title}
              maxLength={TITLE_MAX}
              disabled={busy}
              aria-invalid={missing !== undefined}
              aria-describedby={missing === undefined ? undefined : `${id}-title-error`}
              onChange={(event) => {
                setTitle(event.currentTarget.value);
                touch("title");
              }}
              className={fieldClass(missing, "min-h-10 px-2.5")}
            />
            <FieldError id={`${id}-title-error`} text={missing} />
          </Field>
          <Field id={`${id}-version`} label={t("knowledge.files.versionField")}>
            <input
              id={`${id}-version`}
              value={version}
              maxLength={LABEL_MAX}
              disabled={busy}
              onChange={(event) => {
                setVersion(event.currentTarget.value);
                touch("version");
              }}
              className={fieldClass(undefined, "min-h-10 px-2.5")}
            />
          </Field>
          <Field
            id={`${id}-edition`}
            label={t("knowledge.files.editionField")}
            help={t("knowledge.files.editionHelp")}
          >
            <input
              id={`${id}-edition`}
              type="date"
              value={edition}
              disabled={busy}
              aria-describedby={`${id}-edition-help`}
              onChange={(event) => {
                setEdition(event.currentTarget.value);
                touch("edition");
              }}
              className={fieldClass(undefined, "min-h-10 px-2.5")}
            />
          </Field>
          {isInUse && <DialogNote>{t("knowledge.files.atOnce")}</DialogNote>}
        </div>
        {(isReplaced || isChanged || change.isError) && (
          <DialogAnswer>
            {isReplaced ? (
              <DialogNote role="alert">{t("knowledge.files.error.replaced")}</DialogNote>
            ) : isChanged ? (
              <DialogNote role="alert">
                <p className="m-0">{t("knowledge.files.error.changed")}</p>
                <p className="m-0 my-1 break-words">
                  {t("knowledge.files.named", { title: held.title })}
                  <Named file={held} />
                </p>
                <p className="m-0">{t("knowledge.files.error.replaces")}</p>
              </DialogNote>
            ) : (
              change.isError && (
                <DialogNote role="alert">
                  {t(
                    code === "knowledge_texts_full"
                      ? "knowledge.files.error.full"
                      : orUnknown(
                          change.error,
                          isInUse ? "knowledge.files.error.other" : "knowledge.files.error.change",
                        ),
                  )}
                </DialogNote>
              )
            )}
          </DialogAnswer>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={onClose} disabled={busy}>
            {t("knowledge.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={busy || isReplaced || isPaused}>
            {t("knowledge.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Version and day of the edition, when somebody said them. */
function Named({ file }: { readonly file: Pick<KnowledgeFile, "version" | "edition"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  return (
    <>
      {file.version !== null && `, ${t("knowledge.files.version", { version: file.version })}`}
      {file.edition !== null &&
        `, ${t("knowledge.files.edition", { day: formatDate(locale, file.edition) })}`}
    </>
  );
}

/** The same before the name of the file, on a line of its own. */
function Words({ file }: { readonly file: Pick<KnowledgeFile, "version" | "edition"> }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const words = [
    ...(file.version === null ? [] : [t("knowledge.files.version", { version: file.version })]),
    ...(file.edition === null
      ? []
      : [t("knowledge.files.edition", { day: formatDate(locale, file.edition) })]),
  ];
  return words.map((word) => (
    <Fragment key={word}>
      <span className="inline-block first-letter:uppercase">{word}</span>
      {" · "}
    </Fragment>
  ));
}

/** Which files in use are not among the new ones, each by its name. */
export function FallingAway({ names }: { readonly names: readonly string[] }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (names.length === 0) return null;
  return (
    <DialogNote data-knowledge-falling-away="">
      <p className="m-0">
        {t("knowledge.files.fallingAway", {
          count: names.length,
          number: new Intl.NumberFormat(locale).format(names.length),
        })}
      </p>
      <Names names={names} />
    </DialogNote>
  );
}

/** Of which files the one before comes into use, because another one was not read: whoever uses the state says so. */
export function FormerFiles({ files }: { readonly files: readonly KnowledgeFile[] }) {
  const { t } = useTranslation();
  const names = files.filter(isFormer).map(({ name }) => name);
  if (names.length === 0) return null;
  return (
    <DialogNote>
      <p className="m-0">{t("knowledge.files.formerUsed", { count: names.length })}</p>
      <Names names={names} />
    </DialogNote>
  );
}

function Names({ names }: { readonly names: readonly string[] }) {
  return (
    <ul className="m-0 mt-1 max-h-40 list-disc overflow-y-auto pl-5">
      {names.map((name) => (
        <li key={name} className="break-words">
          {name}
        </li>
      ))}
    </ul>
  );
}

/** That a new edition leaves the version of the source as it is: it stands on every page whose file names none of its own. */
export function VersionStays(props: {
  readonly source: KnowledgeSource;
  readonly files: readonly KnowledgeFile[];
}) {
  const { t } = useTranslation();
  const { details } = props.source;
  const isNew = props.files.some((file) => isUsable(file) && file.status !== "kept");
  if (details == null || details.version === null || details.live === null || !isNew) return null;
  return (
    <DialogNote data-knowledge-version-stays="">
      {t("knowledge.files.versionStays", { version: details.version })}
    </DialogNote>
  );
}

/**
 * What the person confirms once more with „Neuen Stand verwenden“: for which files, and the answers that hold for them from then on. Those of `state` are sent along, so ask with no
 * others.
 */
export function useFilesQuestion(
  state: Pick<KnowledgeStateResponse, "answers"> | undefined,
  open: KnowledgeFilesResponse["open"] | undefined,
): string | undefined {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (state?.answers == null) return undefined;
  const { basis, text, ai, rightsHolder } = state.answers;
  const answers = {
    ...{ basis: t(`knowledge.basis.${basis}`), text },
    ai: t(ai ? "knowledge.ai.yes" : "knowledge.ai.no"),
  };
  if (rightsHolder === undefined) return t("knowledge.dictionary.useText", answers);
  if (open == null) return undefined;
  const count = open.files.filter(isUsable).length;
  return t("knowledge.files.useText", {
    ...{ count, number: new Intl.NumberFormat(locale).format(count) },
    ...{ ...answers, holder: rightsHolder },
  });
}

type Holding = NonNullable<KnowledgeStateResponse["answers"]>;

/** Which answers are others by now. The basis and its text are one: a text alone does not say what it is about. */
export function changedAnswers(before: Holding, now: Holding): ("ai" | "basis" | "rightsHolder")[] {
  return [
    ...(before.ai !== now.ai ? (["ai"] as const) : []),
    ...(before.basis !== now.basis || before.text !== now.text ? (["basis"] as const) : []),
    ...(before.rightsHolder !== now.rightsHolder ? (["rightsHolder"] as const) : []),
  ];
}

/** Which answer somebody has changed since the person saw it, from what to what: in the question „Nein“ and „Ja“ stand in the same place and are read over. */
export function ChangedAnswers(props: { readonly before: Holding; readonly now: Holding }) {
  const { t } = useTranslation();
  const { before, now } = props;
  const changed = changedAnswers(before, now);
  const said = (what: (typeof changed)[number], of: Holding) =>
    what === "ai"
      ? t(of.ai ? "knowledge.ai.yes" : "knowledge.ai.no")
      : what === "basis"
        ? `${t(`knowledge.basis.${of.basis}`)} (${of.text})`
        : (of.rightsHolder ?? "");
  return (
    <Changes
      all={changed.map((what) => ({
        what: t(`knowledge.field.${what}`),
        ...{ before: said(what, before), now: said(what, now) },
      }))}
    >
      {t(changed.length === 0 ? "knowledge.state.answersBack" : "knowledge.state.notUsedYet")}
    </Changes>
  );
}

/**
 * That the new answers hold for the files that stay, too, when they were confirmed with other ones. The answers are those of the source, so there is one set for
 * all of its files.
 */
export function AnswersChange(props: {
  readonly source: KnowledgeSource;
  readonly answers: KnowledgeStateResponse["answers"];
  readonly files: KnowledgeFilesResponse | undefined;
}) {
  const { t } = useTranslation();
  const { open, confirmed } = props.files ?? {};
  const { answers, source } = props;
  const { details } = source;
  if (open == null || confirmed == null || !open.files.some(({ status }) => status === "kept"))
    return null;
  if (answers === null) return null;
  // Somebody may have changed an answer of the source since, and a „Nein“ on AI holds for it at once.
  const was = confirmed.answers;
  const now = details?.maintenance?.basis ?? was;
  const { basis, text } = was.basis !== answers.basis || was.text !== answers.text ? was : now;
  const holder =
    was.rightsHolder !== answers.rightsHolder
      ? was.rightsHolder
      : (details?.rightsHolder ?? was.rightsHolder);
  const ai = was.ai !== answers.ai ? was.ai : source.ai;
  const isSame =
    basis === answers.basis &&
    text === answers.text &&
    holder === answers.rightsHolder &&
    ai === answers.ai;
  if (isSame) return null;
  return (
    <DialogNote data-knowledge-answers-change="">
      {t("knowledge.files.answersChange", {
        before: t("knowledge.files.answersBefore", {
          ...{ basis: t(`knowledge.basis.${basis}`), text, holder },
          ai: t(ai ? "knowledge.ai.yes" : "knowledge.ai.no"),
        }),
      })}
    </DialogNote>
  );
}

type FileInUse = KnowledgeFilesResponse["inUse"][number];

/** Who confirmed the files in use, for those who maintain sources, and what is said of each today: that can be corrected as long as the file is in use. */
export function ConfirmedFiles(props: { readonly source: string; readonly edits: boolean }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { data } = useQuery(knowledgeFilesQuery(props.source));
  /** Held here and not at the file: when that falls away meanwhile, the dialog stays and says so. */
  const [editing, setEditing] = useState<FileInUse & { readonly id: string }>();
  const confirmed: KnowledgeConfirmation | null = data?.confirmed ?? null;
  if (data === undefined || confirmed === null) return null;
  const by = confirmed.by ?? t("knowledge.state.someone");
  const inUse = new Map(data.inUse.map((file) => [file.name, file]));
  const now = editing && inUse.get(editing.name);
  return (
    <>
      {/* A single file has nothing to fold away, and whoever looks for the way to correct it finds it. */}
      <details
        className="mt-2 text-[13px]"
        open={props.edits && confirmed.files.length === 1}
        data-knowledge-confirmed=""
      >
        <summary className="min-h-6 cursor-pointer">
          {t("knowledge.files.confirmed", {
            count: confirmed.files.length,
            number: new Intl.NumberFormat(locale).format(confirmed.files.length),
            ...{ by, date: formatDate(locale, confirmed.at) },
          })}
        </summary>
        <ul className="m-0 mt-1 list-none divide-y divide-border p-0">
          {confirmed.files.map(({ copyConfirmed, ...file }) => {
            const { name } = file;
            const today = inUse.get(name);
            const id = today?.id;
            return (
              <li
                key={name}
                className="flex items-center justify-between gap-3 py-1.5 max-sm:flex-col max-sm:items-start max-sm:gap-1.5"
              >
                <div className="min-w-0 break-words">
                  <p className="m-0 font-medium">{today?.title ?? name}</p>
                  <p className="m-0 text-text-2">
                    <Words file={today ?? file} />
                    {name}
                  </p>
                  {copyConfirmed && (
                    <p className="m-0 text-text-2">
                      {t("knowledge.files.restricted")}{" "}
                      {t("knowledge.files.copyConfirmedBy", { by })}
                    </p>
                  )}
                </div>
                {props.edits && today !== undefined && id !== undefined && (
                  <Button
                    className="min-h-9 shrink-0"
                    aria-label={t("knowledge.files.correctNamed", { name })}
                    onClick={() => setEditing({ ...today, id })}
                  >
                    {t("knowledge.files.correct")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </details>
      {editing !== undefined && (
        <CorrectDialog
          source={props.source}
          file={{ ...(now ?? editing), id: now?.id ?? "" }}
          isInUse
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
