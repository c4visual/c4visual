/**
 * „Mit KI entwerfen“ (`/r/$ref/instructions/draft`, #577): what the text is about, up to five files, the pictures it may show, a
 * note, and what goes to the provider. Uploading sends nothing there; only „Entwurf erstellen“ does. The server makes the draft in the
 * background, and a finished one opens unsaved on the writing page.
 */
import {
  type DocumentDraft,
  type DocumentDraftSubject,
  type DocumentDraftSummary,
  draftPicturesSent,
  DOCUMENT_DRAFT_LIMITS as LIMITS,
  lossesOf,
  ROUTES,
  refKind,
  WritableRef,
} from "@c4visual/api-contract";
import {
  DEPARTMENT_DOCUMENT_KINDS,
  type DocumentKey,
  type DocumentKind,
  type DocumentTarget,
  isElementKey,
} from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import { FileUpIcon, XIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { callApi, isOutcomeUnknown, refQueryKey, useSession } from "../../lib/api";
import { refDisplayName } from "../../lib/refs";
import { fullTime } from "../../lib/relative-time";
import { useOffersAiDrafts } from "../documents/ai-draft-links";
import { useDocumentAccess } from "../documents/document-access";
import { processChoices, stepChoices } from "../documents/link-document";
import { fieldClass, LABEL } from "../edit/fields";
import { toBase64 } from "../upload/files";
import { type Compiled, useCompiled } from "../views/compiled";
import { enumLabel, findElement, nameOf, usePlainT } from "../views/text";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import {
  documentDraftKey,
  documentDraftQuery,
  documentDraftsQuery,
  draftPictureUrl,
  draftProblem,
  draftSaveProblem,
  failureText,
  isConflict,
  isDraftGone,
  picturesOfDraft,
  placeSearch,
  subjectName,
  tooLarge,
} from "./ai-draft-data";
import { DiscardDialog, useDiscardDraft, useKeptAiDrafts } from "./ai-draft-discard";
import { AiNotice } from "./ai-notice";
import { catalogChoices } from "./details-form";
import type { KeptAiDraft } from "./document-draft";

const ACCEPT =
  ".docx,.pdf,.png,.jpg,.jpeg,.webp,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,image/png,image/jpeg,image/webp";
const CONTROL = "min-h-10 w-full px-2.5";
const MIB = 1024 * 1024;

/** Where a draft is asked for: a document to revise, or a place for a new one. */
export interface AiDraftStart {
  readonly document?: DocumentKey | undefined;
  readonly target?: DocumentTarget["target"] | undefined;
  readonly step?: string | undefined;
}

export function AiDraftPage(props: {
  readonly currentRef: string;
  readonly start: AiDraftStart;
  /** The draft that is there already. */
  readonly draftId: string | undefined;
  /** Puts the draft into the address, so that a reload finds it. */
  readonly onDraft: (id: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { currentRef, start, draftId } = props;
  const compiled = useCompiled(currentRef);
  const offers = useOffersAiDrafts(currentRef);
  const [made, setMade] = useState<string>();
  const kind = refKind(currentRef);
  const draft = useQuery({ ...documentDraftQuery(draftId ?? ""), enabled: draftId !== undefined });
  const inThisKind = kind === "main" || kind === "scenario";
  // Also while drafts are switched off: files that wait can be deleted before their time is over.
  const mayHave = useSession().data?.role !== "viewer";
  const drafts = useQuery({ ...documentDraftsQuery, enabled: inThisKind && mayHave });
  const kept = useKeptAiDrafts();
  const subject = draft.data?.subject;
  const document =
    subject !== undefined && "document" in subject ? subject.document : start.document;
  const name =
    compiled.data === undefined || document === undefined
      ? ""
      : nameOf(compiled.data.model, document);
  const header = (
    <PageHeader
      eyebrow={t("nav.instructions")}
      title={
        document === undefined
          ? t("documents.aiDraft.title")
          : t("documents.aiDraft.titleRevise", { name })
      }
      subtitle={t(
        document === undefined ? "documents.aiDraft.subtitle" : "documents.aiDraft.subtitleRevise",
      )}
    />
  );
  const message = (text: string, action?: ReactNode) => (
    <>
      {header}
      <Panel>
        <PanelMessage action={action}>{text}</PanelMessage>
      </Panel>
    </>
  );
  if (!inThisKind) return message(t("documents.aiDraft.notHere"));
  // The version its text and process are confirmed in is the draft's own.
  if (draft.data !== undefined && draft.data.ref !== currentRef)
    return (
      <Navigate
        to="/r/$ref/instructions/draft"
        params={{ ref: draft.data.ref }}
        search={{ draft: draft.data.id }}
        replace
      />
    );
  const onServer = drafts.data?.drafts ?? [];
  const known = new Set(onServer.map(({ id }) => id));
  // Without the server's list nobody knows which ones only this browser has.
  const keptHere = drafts.isSuccess ? (kept.data ?? []).filter(({ id }) => !known.has(id)) : [];
  if (!offers && draft.data?.state !== "ready")
    return (
      <>
        {header}
        <div className="flex flex-col gap-4">
          <Panel>
            <PanelMessage>{t("documents.aiDraft.off")}</PanelMessage>
          </Panel>
          {compiled.data !== undefined && onServer.length + keptHere.length > 0 && (
            <OwnDrafts
              drafts={onServer}
              kept={keptHere}
              compiled={compiled.data}
              currentRef={currentRef}
              off
            />
          )}
        </div>
      </>
    );
  // One that was read before stays when it cannot be read again: its form holds what the person typed, and says itself what did not work (#1020).
  if (draft.isError && (draft.data === undefined || isDraftGone(draft.error)))
    return message(
      isDraftGone(draft.error) ? t("documents.aiDraft.errors.gone") : draftProblem(t, draft.error),
      <Button onClick={() => props.onDraft(undefined)}>{t("documents.aiDraft.newDraft")}</Button>,
    );
  if (
    compiled.data === undefined ||
    (mayHave && drafts.isPending) ||
    (draftId !== undefined && draft.data === undefined)
  )
    return (
      <>
        {header}
        <StateMessage
          loading={!compiled.isError}
          error={compiled.error}
          step="model"
          currentRef={currentRef}
        />
      </>
    );
  if (draft.data?.state === "ready") return <OpenDraft draft={draft.data} />;
  const others = onServer.filter(({ id }) => id !== draftId);
  return (
    <>
      {header}
      <div className="flex flex-col gap-4">
        {others.length + keptHere.length > 0 && (
          <OwnDrafts
            drafts={others}
            kept={keptHere}
            compiled={compiled.data}
            currentRef={currentRef}
          />
        )}
        {draft.data?.state === "running" ? (
          <Running draft={draft.data} onStopped={() => props.onDraft(undefined)} />
        ) : (
          <DraftForm
            // The form that made a draft stays when the address names it: with what it says about the files.
            key={draftId === undefined || draftId === made ? "new" : draftId}
            {...props}
            onDraft={(id) => {
              setMade(id);
              props.onDraft(id);
            }}
            compiled={compiled.data}
            draft={draft.data}
            maxWordBytes={drafts.data?.maxWordBytes}
            blocked={drafts.data?.blocked ?? null}
          />
        )}
      </div>
    </>
  );
}

/** A finished draft is read and corrected where every text is written. */
function OpenDraft({ draft }: { readonly draft: DocumentDraftSummary }) {
  const { ref, subject, id } = draft;
  return "document" in subject ? (
    <Navigate
      to="/r/$ref/e/documents/$key/edit"
      params={{ ref, key: subject.document }}
      search={{ draft: id }}
      replace
    />
  ) : (
    <Navigate
      to="/r/$ref/instructions/new"
      params={{ ref }}
      search={{ ...placeSearch(subject), draft: id }}
      replace
    />
  );
}

function Running(props: { readonly draft: DocumentDraft; readonly onStopped: () => void }) {
  const { t } = useTranslation();
  const discard = useDiscardDraft();
  return (
    <Panel bodyClassName="flex flex-col items-start gap-3 px-[18px] py-6">
      <p role="status" className="m-0 font-semibold text-base">
        {t("documents.aiDraft.running.title")}
      </p>
      <p className="m-0 text-sm text-text-2">{t("documents.aiDraft.running.help")}</p>
      <Button
        disabled={discard.isPending}
        onClick={() => discard.mutate(props.draft.id, { onSuccess: props.onStopped })}
      >
        {t("documents.aiDraft.running.stop")}
      </Button>
      {discard.isError && (
        <DialogNote role="alert">{draftSaveProblem(t, discard.error, "again")}</DialogNote>
      )}
    </Panel>
  );
}

function OwnDrafts(props: {
  readonly drafts: readonly DocumentDraftSummary[];
  /** Of these the server has deleted the draft; what the person changed is still here. */
  readonly kept: readonly KeptAiDraft[];
  readonly compiled: Compiled;
  readonly currentRef: string;
  /** Drafts are switched off: one that is not ready cannot go on and is only discarded. */
  readonly off?: boolean;
}) {
  const { t } = useTranslation();
  const discard = useDiscardDraft();
  const [asked, setAsked] = useState<string>();
  return (
    <Panel title={t("documents.aiDraft.list.title")} hint={t("documents.aiDraft.list.help")}>
      <ul className="m-0 flex list-none flex-col p-0">
        {props.drafts.map((draft) => {
          const name = subjectName(props.compiled, draft.subject);
          return (
            <DraftRow
              key={draft.id}
              id={draft.id}
              name={name}
              currentRef={props.currentRef}
              draftRef={draft.ref}
              time={draft.createdAt}
              state={draft.state}
              onDiscard={() => setAsked(draft.id)}
              open={
                props.off === true && draft.state !== "ready"
                  ? undefined
                  : (label, shown) => (
                      <Link
                        to="/r/$ref/instructions/draft"
                        params={{ ref: draft.ref }}
                        search={{ draft: draft.id }}
                        aria-label={label}
                        className="no-underline"
                      >
                        {shown}
                      </Link>
                    )
              }
            />
          );
        })}
        {props.kept.map((found) => {
          const { id, draft } = found;
          const name =
            draft.document === undefined
              ? draft.value.name || t("documents.write.title")
              : nameOf(props.compiled.model, draft.document) || draft.value.name;
          return (
            <DraftRow
              key={id}
              id={id}
              name={name}
              currentRef={props.currentRef}
              draftRef={found.currentRef}
              time={found.savedAt}
              state="browser"
              onDiscard={() => setAsked(id)}
              open={(label, shown) => <OpenKept found={found} label={label} shown={shown} />}
            />
          );
        })}
      </ul>
      {discard.isError && (
        <DialogNote role="alert">{draftSaveProblem(t, discard.error, "again")}</DialogNote>
      )}
      <DiscardDialog
        open={asked !== undefined}
        onDiscard={() => {
          if (asked !== undefined) discard.mutate(asked);
          setAsked(undefined);
        }}
        onKeep={() => setAsked(undefined)}
      />
    </Panel>
  );
}

function DraftRow(props: {
  readonly id: string;
  readonly name: string;
  readonly currentRef: string;
  readonly draftRef: string;
  readonly time: string;
  readonly state: DocumentDraftSummary["state"] | "browser";
  /** The link to it, by its accessible name and what it shows. */
  readonly open: ((label: string, shown: string) => ReactElement) | undefined;
  readonly onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { name, state, draftRef } = props;
  return (
    <li
      data-own-draft={props.id}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-[18px] py-3 text-sm last:border-b-0"
    >
      <span className="min-w-0 flex-[1_1_260px] break-words">
        <span className="font-semibold">{name}</span>{" "}
        <span className="text-text-muted">
          {draftRef !== props.currentRef &&
            `${t("documents.aiDraft.list.in", { ref: refDisplayName(draftRef) })} · `}
          {fullTime(new Date(props.time), locale)}
        </span>
      </span>
      <Chip tone={state === "ready" ? "ok" : "neutral"}>
        {t(`documents.aiDraft.list.state.${state}`)}
      </Chip>
      {props.open !== undefined && (
        <Button asChild className="min-h-9">
          {props.open(
            t("documents.aiDraft.list.openNamed", { name }),
            t("documents.aiDraft.list.open"),
          )}
        </Button>
      )}
      <Button
        className="min-h-9"
        aria-label={t("documents.aiDraft.list.discardNamed", { name })}
        onClick={props.onDiscard}
      >
        {t("documents.aiDraft.list.discard")}
      </Button>
    </li>
  );
}

/** To the writing page, which opens with what this browser kept. */
function OpenKept({
  found,
  label,
  shown,
  ...slot
}: {
  readonly found: KeptAiDraft;
  readonly label: string;
  readonly shown: string;
}) {
  const { currentRef: ref, draft, id } = found;
  const [first] = draft.value.targets;
  return draft.document === undefined ? (
    <Link
      {...slot}
      to="/r/$ref/instructions/new"
      params={{ ref }}
      search={{
        ...(first === undefined || first.target === ""
          ? {}
          : placeSearch({
              kind: draft.value.kind,
              target: first.target,
              ...(first.step === "" ? {} : { step: first.step }),
            })),
        draft: id,
      }}
      aria-label={label}
    >
      {shown}
    </Link>
  ) : (
    <Link
      {...slot}
      to="/r/$ref/e/documents/$key/edit"
      params={{ ref, key: draft.document }}
      search={{ draft: id }}
      aria-label={label}
    >
      {shown}
    </Link>
  );
}

/** What was chosen before there is a draft. */
interface Chosen {
  readonly target: DocumentTarget["target"] | "";
  readonly step: string;
  readonly kind: DocumentKind;
}

/** Whether a draft that was started stands otherwise than the page shows it: it runs, is ready, or has failed for a reason it does not show. */
const hasMoved = (shown: DocumentDraft | undefined, now: DocumentDraft): boolean =>
  now.state !== "open" &&
  (now.state !== shown?.state || JSON.stringify(now.failure) !== JSON.stringify(shown.failure));

function DraftForm(props: {
  readonly currentRef: string;
  readonly start: AiDraftStart;
  readonly onDraft: (id: string) => void;
  readonly compiled: Compiled;
  readonly draft: DocumentDraft | undefined;
  readonly maxWordBytes: number | undefined;
  readonly blocked: "draft" | "draft_month" | "month" | null;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const queryClient = useQueryClient();
  const noteId = useId();
  const { start, compiled, draft, currentRef } = props;
  const [chosen, setChosen] = useState<Chosen>(() => ({
    target: start.target ?? "",
    step: start.step ?? "",
    kind:
      start.target === undefined || start.target.startsWith("process:")
        ? "work_instruction"
        : "system_guide",
  }));
  const [note, setNote] = useState(draft?.note ?? "");
  // After a start that failed, the choice of that start.
  const [without, setWithout] = useState<ReadonlySet<string>>(
    () => new Set(draft === undefined ? [] : hashesLeftOut(draft)),
  );
  // The version whose text and process were confirmed, with the files: another one, or other files, are confirmed anew.
  const { commit } = compiled;
  const shown = JSON.stringify([commit, draft?.files.map(({ id }) => id) ?? []]);
  const [confirmedFor, setConfirmedFor] = useState<string>();
  const confirmed = confirmedFor === shown;
  const setConfirmed = (yes: boolean) => setConfirmedFor(yes ? shown : undefined);
  const [reading, setReading] = useState<string>();
  const [problems, setProblems] = useState<readonly string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const files = draft?.files ?? [];
  const pictures = useMemo(() => (draft === undefined ? [] : picturesOfDraft(draft)), [draft]);
  const sentPictures = useMemo(
    () => draftPicturesSent(draft?.files ?? [], (hash) => !without.has(hash)),
    [draft, without],
  );
  // A picture file that is not ticked stays here altogether.
  const sendsFile = files.some(
    (file) => file.type !== "picture" || file.pictures.some(({ hash }) => !without.has(hash)),
  );
  const subject: DocumentDraftSubject | undefined =
    draft?.subject ??
    (start.document !== undefined
      ? { document: start.document }
      : chosen.target === ""
        ? undefined
        : {
            kind: chosen.kind,
            target: chosen.target,
            ...(chosen.step === "" ? {} : { step: chosen.step }),
          });
  const revises = subject !== undefined && "document" in subject;
  // The first file or the start makes the draft: a page somebody only looks at leaves nothing on the server.
  const opened = useRef(draft?.id);
  const open = async (): Promise<string> => {
    if (opened.current !== undefined) return opened.current;
    if (subject === undefined) throw new Error("no subject");
    const created = await callApi(ROUTES.createDocumentDraft, {
      body: { ref: WritableRef.parse(currentRef), subject },
    });
    opened.current = created.id;
    queryClient.setQueryData(documentDraftKey(created.id), created);
    return created.id;
  };
  const refresh = (id: string) =>
    queryClient.fetchQuery({ ...documentDraftQuery(id), staleTime: 0 });

  const add = async (list: readonly File[]) => {
    if (picker.current !== null) picker.current.value = "";
    if (list.length === 0) return;
    const said: string[] = [];
    let id: string | undefined;
    for (const file of list) {
      setReading(file.name);
      // Before the browser loads all of it; the server decides by the content.
      const max = /\.docx?$/i.test(file.name) ? props.maxWordBytes : LIMITS.sentBytes;
      if (max !== undefined && file.size > max) {
        said.push(tooLarge(t, file.name, max));
        continue;
      }
      try {
        id = await open();
        await callApi(ROUTES.addDocumentDraftFile, {
          params: { id },
          body: {
            name: file.name.replaceAll(/\p{Cc}/gu, " ").slice(-LIMITS.fileName),
            data: toBase64(new Uint8Array(await file.arrayBuffer())),
          },
        });
      } catch (error) {
        // The list below is loaded again; a draft of which nobody knows stands among one's own.
        said.push(draftSaveProblem(t, error, id === undefined ? "page" : "list", file.name));
      }
    }
    if (id !== undefined) await refresh(id).catch(() => undefined);
    setProblems([...new Set(said)]);
    setReading(undefined);
    // What is sent has changed, so it is confirmed anew.
    setConfirmed(false);
    if (id !== undefined && draft === undefined) props.onDraft(id);
  };
  const remove = useMutation({
    mutationFn: async (file: string) => {
      const id = await open();
      await callApi(ROUTES.removeDocumentDraftFile, { params: { id, file } });
      await refresh(id);
    },
    onError: async (error) => {
      setProblems([draftSaveProblem(t, error, "list")]);
      if (isOutcomeUnknown(error) && opened.current !== undefined)
        await refresh(opened.current).catch(() => undefined);
    },
    onSuccess: () => {
      setProblems([]);
      setConfirmed(false);
    },
  });
  /** The answer to a start got lost, and nobody has seen since how the draft stands. */
  const lostStart = useRef(false);
  /** The draft as it stood at the last click. */
  const [clicked, setClicked] = useState<DocumentDraft>();
  const send = useMutation({
    mutationFn: async () => {
      const id = await open();
      setClicked(draft);
      if (lostStart.current) {
        // It may have come in late, and be done or have failed by now: that is shown before another one is paid for (#1041).
        const now = await refresh(id);
        lostStart.current = false;
        if (hasMoved(draft, now)) return now;
      }
      return callApi(ROUTES.startDocumentDraft, {
        params: { id },
        body: {
          commit,
          note,
          files: files.map((file) => file.id),
          pictures: pictures.map(({ hash }) => hash).filter((hash) => !without.has(hash)),
          locale: content,
          confirmed: true,
        },
      }).catch((error: unknown) => {
        lostStart.current = isOutcomeUnknown(error);
        throw error;
      });
    },
    onSuccess: (started) => {
      queryClient.setQueryData(documentDraftKey(started.id), started);
      // Named again, the form would be made anew, without what was typed in it.
      if (started.id !== draft?.id) props.onDraft(started.id);
    },
    onError: async (error) => {
      // Other files or another version than this page showed, or it runs already: shown as it is now, and confirmed anew.
      if ((isConflict(error) || isOutcomeUnknown(error)) && opened.current !== undefined) {
        setConfirmed(false);
        await Promise.all([
          refresh(opened.current).catch(() => undefined),
          queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) }),
        ]);
      }
      // Made, but not started: the next click goes on with it.
      if (opened.current !== undefined && draft === undefined) props.onDraft(opened.current);
    },
  });
  const busy = reading !== undefined || remove.isPending || send.isPending;
  const missing =
    subject === undefined
      ? "place"
      : !revises && !sendsFile
        ? "file"
        : reading !== undefined
          ? "uploading"
          : confirmed
            ? undefined
            : "confirm";
  const about = subject === undefined || "document" in subject ? undefined : subject.target;
  const document = revises ? findElement(compiled.model, subject.document) : undefined;
  const describes =
    document?.kind === "document" ? document.describes.map(({ target }) => target) : [about ?? ""];
  const isAbout = (test: (key: string) => boolean) =>
    describes.some((key) => key !== "" && test(key));
  const sent = [
    ...(!sendsFile
      ? []
      : [
          t(
            pictures.length === 0
              ? "documents.aiDraft.notice.files"
              : "documents.aiDraft.notice.filesTicked",
          ),
        ]),
    ...(files.some(({ type }) => type === "pdf") ? [t("documents.aiDraft.notice.pdf")] : []),
    ...(note.trim() === "" ? [] : [t("documents.aiDraft.notice.note")]),
    ...(revises ? [t("documents.aiDraft.notice.text")] : []),
    ...(isAbout((key) => key.startsWith("process:"))
      ? [t("documents.aiDraft.notice.process")]
      : []),
    ...(isAbout((key) => !key.startsWith("process:"))
      ? [t("documents.aiDraft.notice.element")]
      : []),
    ...(revises ? [t("documents.aiDraft.notice.changes")] : []),
  ];
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (missing === undefined && !busy && props.blocked === null) send.mutate();
      }}
    >
      {props.blocked !== null && (
        <DialogNote>{t(`documents.aiDraft.blocked.${props.blocked}`)}</DialogNote>
      )}
      {draft?.failure != null && !send.isPending && (
        <DialogNote role="alert">
          <b className="text-text">{t("documents.aiDraft.failed.label")}</b>{" "}
          {failureText(t, draft.failure)}
        </DialogNote>
      )}
      {!revises && (
        <About
          compiled={compiled}
          currentRef={currentRef}
          chosen={
            draft === undefined || "document" in draft.subject
              ? chosen
              : { step: "", ...draft.subject }
          }
          fixed={draft !== undefined}
          disabled={busy || draft !== undefined}
          onChange={setChosen}
        />
      )}
      <Panel
        title={t("documents.aiDraft.files.title")}
        bodyClassName="flex flex-col gap-3 px-[18px] py-4"
      >
        <p className="m-0 text-[13px] text-text-2">
          {t("documents.aiDraft.files.help", {
            count: LIMITS.files,
            max: LIMITS.sentBytes / MIB,
            word: Math.floor((props.maxWordBytes ?? 0) / MIB),
          })}{" "}
          {t("documents.aiDraft.files.pages")} {revises && t("documents.aiDraft.files.optional")}
        </p>
        {files.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {files.map((file) => (
              <li
                key={file.id}
                data-draft-file={file.type}
                className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-sm"
              >
                <Chip className="shrink-0">{t(`documents.aiDraft.files.type.${file.type}`)}</Chip>
                <span className="min-w-0 flex-1 break-words">
                  {file.name}
                  {lossesOf(file).length > 0 && (
                    <span className="block text-[13px] text-text-muted">
                      {t("documents.aiDraft.files.lost", {
                        list: lossesOf(file)
                          .map(({ kind, count }) =>
                            t("wordImport.page.lostEntry", {
                              count,
                              what: t(`wordImport.lost.${kind}`),
                            }),
                          )
                          .join(", "),
                      })}
                    </span>
                  )}
                </span>
                <Button
                  size="icon"
                  disabled={busy}
                  aria-label={t("documents.aiDraft.files.remove", { name: file.name })}
                  title={t("documents.aiDraft.files.remove", { name: file.name })}
                  onClick={() => remove.mutate(file.id)}
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={picker}
            type="file"
            multiple
            accept={ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            data-ai-files=""
            onChange={(event) => void add([...(event.currentTarget.files ?? [])])}
          />
          <Button
            disabled={busy || subject === undefined || files.length >= LIMITS.files}
            onClick={() => picker.current?.click()}
          >
            <FileUpIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            {t("documents.aiDraft.files.choose")}
          </Button>
          <span role="status" className="text-[13px] text-text-2">
            {reading === undefined
              ? subject === undefined && t("documents.aiDraft.needs.place")
              : t("documents.aiDraft.files.uploading", { name: reading })}
          </span>
        </div>
        {problems.map((problem) => (
          <DialogNote key={problem} role="alert">
            {problem}
          </DialogNote>
        ))}
        {files.some(({ type }) => type === "pdf") && (
          <p className="m-0 text-[13px] text-text-2">{t("documents.aiDraft.pictures.pdf")}</p>
        )}
      </Panel>
      {draft !== undefined && pictures.length > 0 && (
        <Panel
          title={t("documents.aiDraft.pictures.title")}
          bodyClassName="flex flex-col gap-3 px-[18px] py-4"
        >
          <p className="m-0 text-[13px] text-text-2">{t("documents.aiDraft.pictures.help")}</p>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-0">
            {pictures.map(({ hash, file, number }) => (
              <li key={hash} data-draft-picture={hash}>
                <label className="flex h-full cursor-pointer flex-col gap-2 rounded-lg border border-border p-2 text-[13px]">
                  <span className="flex h-24 items-center justify-center rounded bg-surface-subtle">
                    <img
                      src={draftPictureUrl(draft.id, hash)}
                      alt=""
                      loading="lazy"
                      className="max-h-24 max-w-full object-contain"
                    />
                  </span>
                  <span className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={!without.has(hash)}
                      disabled={busy}
                      onChange={(event) => {
                        const next = new Set(without);
                        if (event.currentTarget.checked) next.delete(hash);
                        else next.add(hash);
                        setWithout(next);
                        // What is sent has changed, so it is confirmed anew.
                        setConfirmed(false);
                      }}
                    />
                    <span className="min-w-0 break-words">
                      {t("documents.aiDraft.pictures.of", { number, file })}
                      {!without.has(hash) &&
                        !sentPictures.has(hash) &&
                        ` (${t("documents.aiDraft.pictures.notSent")})`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel bodyClassName="flex flex-col gap-1.5 px-[18px] py-4">
        <label htmlFor={noteId} className={LABEL}>
          {t("documents.aiDraft.note.title")}
        </label>
        <textarea
          id={noteId}
          value={note}
          maxLength={LIMITS.note}
          disabled={send.isPending}
          placeholder={t("documents.aiDraft.note.example")}
          aria-describedby={`${noteId}-help`}
          onChange={(event) => {
            setNote(event.currentTarget.value);
            setConfirmed(false);
          }}
          className={fieldClass(undefined, "min-h-20 w-full resize-y px-3 py-2")}
        />
        <p id={`${noteId}-help`} className="m-0 text-[13px] text-text-3">
          {t("documents.aiDraft.note.help")}
        </p>
      </Panel>
      <AiNotice
        sent={sent}
        confirm={t(
          !revises
            ? "documents.aiDraft.notice.confirm"
            : sendsFile
              ? "documents.aiDraft.notice.confirmTextFiles"
              : note.trim() === ""
                ? "documents.aiDraft.notice.confirmText"
                : "documents.aiDraft.notice.confirmTextNote",
        )}
        confirmed={confirmed}
        disabled={busy}
        onConfirm={setConfirmed}
      />
      {/* Not once the draft itself says what came of the start. */}
      {send.isError && !(isOutcomeUnknown(send.error) && draft && hasMoved(clicked, draft)) && (
        <DialogNote role="alert">
          {/* The server refuses to start one that runs or is ready, and the page then shows it. One that was not made yet would be a second one. */}
          {isOutcomeUnknown(send.error) && opened.current !== undefined
            ? t("documents.aiDraft.errors.startUnknown")
            : draftSaveProblem(t, send.error, "page")}
        </DialogNote>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {missing !== undefined && (
          <span id={`${noteId}-missing`} className="text-[13px] text-text-3">
            {t(`documents.aiDraft.needs.${missing}`)}
          </span>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={missing !== undefined || busy || props.blocked !== null}
          aria-describedby={missing === undefined ? undefined : `${noteId}-missing`}
        >
          {send.isPending
            ? t("documents.aiDraft.starting")
            : draft?.failure != null
              ? t("documents.aiDraft.again")
              : t("documents.aiDraft.start")}
        </Button>
      </div>
    </form>
  );
}

const hashesLeftOut = (draft: DocumentDraft) =>
  picturesOfDraft(draft).flatMap(({ hash, chosen }) => (chosen ? [] : [hash]));

/** The process with its step, or the system, and the kind of the document; fixed once a file is there. */
function About(props: {
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly chosen: Chosen;
  readonly fixed: boolean;
  readonly disabled: boolean;
  readonly onChange: (chosen: Chosen) => void;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const content = useContentLocale();
  const id = useId();
  const { compiled, chosen, disabled } = props;
  const { model } = compiled;
  const { access } = useDocumentAccess(props.currentRef);
  const processes = useMemo(
    () => processChoices(model, (department) => access(department) !== undefined, locale),
    [model, access, locale],
  );
  const systems = useMemo(
    () => (access("catalog") === undefined ? [] : catalogChoices(model, locale)),
    [model, access, locale],
  );
  const process = findElement(model, chosen.target);
  const steps = process?.kind === "process" ? stepChoices(process, compiled.stepSequences) : [];
  const offered =
    processes.some((group) => group.processes.some(({ key }) => key === chosen.target)) ||
    systems.some(({ key }) => key === chosen.target);
  return (
    <Panel
      title={t("documents.aiDraft.about.title")}
      {...(props.fixed ? { hint: t("documents.aiDraft.about.fixed") } : {})}
      bodyClassName="grid gap-4 px-[18px] py-4 md:grid-cols-3"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-target`} className={LABEL}>
          {t("documents.aiDraft.about.place")}
        </label>
        <select
          id={`${id}-target`}
          value={chosen.target}
          disabled={disabled}
          onChange={(event) => {
            const target = event.currentTarget.value as Chosen["target"];
            props.onChange({
              target,
              step: "",
              kind:
                target !== "" && !isElementKey(target, "process")
                  ? "system_guide"
                  : chosen.kind === "system_guide"
                    ? "work_instruction"
                    : chosen.kind,
            });
          }}
          className={fieldClass(undefined, CONTROL)}
        >
          <option value="">{t("documents.aiDraft.about.choose")}</option>
          {chosen.target !== "" && !offered && (
            <option value={chosen.target}>{nameOf(model, chosen.target)}</option>
          )}
          {processes.map((group) => (
            <optgroup
              key={group.department}
              label={`${t("documents.aiDraft.about.processes")} · ${group.name}`}
            >
              {group.processes.map(({ key, name }) => (
                <option key={key} value={key} lang={content}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
          {systems.length > 0 && (
            <optgroup label={t("documents.aiDraft.about.systems")}>
              {systems.map(({ key, name }) => (
                <option key={key} value={key} lang={content}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      {process?.kind === "process" && (
        <>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-step`} className={LABEL}>
              {t("documents.aiDraft.about.step")}
            </label>
            <select
              id={`${id}-step`}
              value={chosen.step}
              disabled={disabled}
              onChange={(event) => props.onChange({ ...chosen, step: event.currentTarget.value })}
              className={fieldClass(undefined, CONTROL)}
            >
              <option value="">{t("documents.aiDraft.about.whole")}</option>
              {steps.map((step) => (
                <option key={step.id} value={step.id} lang={content}>
                  {step.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-kind`} className={LABEL}>
              {t("documents.aiDraft.about.kind")}
            </label>
            <select
              id={`${id}-kind`}
              value={chosen.kind}
              disabled={disabled}
              onChange={(event) =>
                props.onChange({ ...chosen, kind: event.currentTarget.value as DocumentKind })
              }
              className={fieldClass(undefined, CONTROL)}
            >
              {DEPARTMENT_DOCUMENT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {enumLabel(pt, "documentKind", kind)}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </Panel>
  );
}
