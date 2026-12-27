/**
 * The writing page of a document (#568): a new one (`/r/$ref/instructions/new`) or the text and the declaration of one
 * that is there (`/r/$ref/e/documents/$key/edit`). It follows the role, whatever mode shows it, and keeps its work: in
 * this browser as a draft, through an ended session, and against another person's change of the same text.
 */
import { type DocumentPicture, pictureUrl, refKind } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentTarget,
  MAX_DOCUMENT_BYTES,
  type ModelDocument,
  type ProcessKey,
  textBytes,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Node } from "prosemirror-model";
import {
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useDrafts } from "../../lib/drafts-context";
import { useLeaveGuard } from "../../lib/leave-guard";
import { refDisplayName } from "../../lib/refs";
import { fullTime } from "../../lib/relative-time";
import { approvesDocuments, useDocumentAccess } from "../documents/document-access";
import { type Block, picturesIn } from "../documents/markdown-tree";
import { settleInWorker } from "../documents/parse-markdown";
import { documentTextQuery } from "../documents/queries";
import { type SettledText, writeMarkdown } from "../documents/write-markdown";
import type { EditSubmitted } from "../edit/submit";
import { Note } from "../editor/note";
import { type HeldSession, useHeldSession } from "../process-edit/held-session";
import { SessionEndedNote } from "../process-edit/page-notes";
import { OperationDialog } from "../proposals/operation-dialog";
import {
  CloseReportDialog,
  useWrittenFrom,
  WrittenFromNote,
} from "../reader-reports/report-answer";
import { type Compiled, commitWorkspaceQuery, useCompiled } from "../views/compiled";
import { enumLabel, findElement, nameOf, usePlainT } from "../views/text";
import { Panel, PanelMessage, Segmented } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { departmentChoices } from "../word-import/rows";
import { ChangedDialog } from "./changed-dialog";
import { insertTable } from "./commands";
import { DetailsForm } from "./details-form";
import {
  addOperation,
  changeOperations,
  type DocumentValue,
  lacksExpectedResults,
  missingIn,
  newDocumentPlace,
  newValue,
  type Place,
  sameValue,
  valueOfDocument,
} from "./document-change";
import {
  type DocumentDraft,
  draftSlot,
  type FoundDraft,
  useFoundDraft,
  useKeptDraft,
} from "./document-draft";
import { type DocumentChange, SaveDocumentDialog } from "./save-dialog";
import { docOf, treeOf } from "./schema";
import { stepsTable, TEMPLATES, type TemplateName, templateTree } from "./templates";
import { type EditorHandle, VisualEditor } from "./visual-editor";

/** Where a new document is written for. */
export interface NewDocumentStart {
  readonly process?: ProcessKey | undefined;
  readonly step?: string | undefined;
  readonly system?: DocumentTarget["target"] | undefined;
}

interface PageProps {
  readonly currentRef: string;
  /** The document that is there; `undefined` writes a new one. */
  readonly documentKey: string | undefined;
  readonly start: NewDocumentStart;
  /** The report of a reader it is written from (ADR-0052). */
  readonly report?: string | undefined;
}

export function WriteDocumentPage(props: PageProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, documentKey, start } = props;
  const compiled = useCompiled(currentRef);
  // Unsaved work: then a session that ends does not take it away (`useHeldSession`).
  const working = useRef(false);
  const held = useHeldSession(working);
  const { access, pending } = useDocumentAccess(currentRef, held);
  // The document as the page opened with it: one that is deleted meanwhile does not take the work along.
  const opened = useRef<ModelDocument>(undefined);
  const found =
    documentKey === undefined || compiled.data === undefined
      ? undefined
      : findElement(compiled.data.model, documentKey);
  if (found?.kind === "document") opened.current ??= found;
  const document = opened.current;
  const drafts = useDrafts();
  const user = held.session?.user.id;
  const slot = draftSlot(
    currentRef,
    documentKey === undefined
      ? ["new", start.system, start.process, start.step]
      : ["edit", documentKey],
  );
  const draft = useFoundDraft(drafts, user, slot);
  const hasText = document?.file !== undefined;
  const text = useQuery({
    ...documentTextQuery(currentRef, document?.key ?? "document:none"),
    enabled: hasText,
  });
  const title =
    documentKey === undefined
      ? t("documents.write.title")
      : t("documents.write.editTitle", { name: document?.name ?? "" });
  const header = (actions?: ReactNode) => (
    <PageHeader
      eyebrow={t("nav.instructions")}
      title={title}
      {...(documentKey === undefined ? { subtitle: t("documents.write.subtitle") } : {})}
      actions={actions}
    />
  );
  const message = (key: "notAllowed" | "gone") => (
    <>
      {header()}
      <Panel>
        <PanelMessage>
          {key === "gone" ? t("explore.state.notFound") : t("documents.write.notAllowed")}
        </PanelMessage>
      </Panel>
    </>
  );
  if (
    compiled.data === undefined ||
    pending ||
    draft === undefined ||
    (hasText && text.data === undefined)
  ) {
    return (
      <>
        {header()}
        <StateMessage
          loading={!(compiled.isError || text.isError)}
          error={compiled.error ?? text.error}
          step="model"
          currentRef={currentRef}
        />
      </>
    );
  }
  if (documentKey !== undefined && document === undefined) return message("gone");
  const { model } = compiled.data;
  const places: Place[] =
    document === undefined
      ? placesOf(model, start, locale).filter((place) => access(place) !== undefined)
      : [document.department ?? "catalog"];
  if (places.length === 0 || (document !== undefined && access(places[0] as Place) === undefined))
    return message("notAllowed");
  return (
    <Loaded
      {...props}
      key={slot}
      header={header}
      compiled={compiled.data}
      document={document}
      gone={document !== undefined && found?.kind !== "document"}
      places={places}
      modesOf={access}
      stored={hasText ? (text.data?.text ?? null) : null}
      pictures={text.data?.pictures ?? []}
      found={draft}
      slot={slot}
      held={held}
      working={working}
    />
  );
}

/** Who can answer for a new document: every department with something in it, and IT when it is about a system. */
function placesOf(model: CompanyModel, start: NewDocumentStart, locale: string): Place[] {
  if (start.system !== undefined) return ["catalog"];
  const departments = departmentChoices(model, () => true, locale).map(({ key }) => key);
  return [...departments, "catalog"];
}

type LoadedProps = PageProps & {
  readonly header: (actions?: ReactNode) => ReactNode;
  readonly compiled: Compiled;
  readonly document: ModelDocument | undefined;
  /** The document is not in this version any more. */
  readonly gone: boolean;
  readonly places: readonly Place[];
  readonly modesOf: ReturnType<typeof useDocumentAccess>["access"];
  /** The text as it is stored now; `null` for a new document, one with an address, and a file nobody can read. */
  readonly stored: string | null;
  readonly pictures: readonly DocumentPicture[];
  readonly found: FoundDraft | null;
  readonly slot: string;
  readonly held: HeldSession;
  readonly working: { current: boolean };
};

/** Reads the text the page starts with, in the worker that no text holds up. */
function Loaded(props: LoadedProps) {
  const { t } = useTranslation();
  const [first] = useState(props.found?.draft.text ?? props.stored ?? "");
  const [base] = useState(props.found === null ? props.stored : props.found.draft.base);
  const [read, setRead] = useState<{ first: SettledText | null; base: SettledText | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const settle = (text: string) => settleInWorker(text, controller.signal).catch(() => null);
    void Promise.all([settle(first), settle(base ?? "")]).then(([ofFirst, ofBase]) => {
      if (!controller.signal.aborted) setRead({ first: ofFirst, base: ofBase });
    });
    return () => controller.abort();
  }, [first, base]);
  if (read === undefined) {
    return (
      <>
        {props.header()}
        <p role="status" className="text-sm text-text-muted">
          {t("documents.text.loading")}
        </p>
      </>
    );
  }
  return (
    <Writer
      {...props}
      first={{ text: first, settled: read.first }}
      from={{ text: base, settled: read.base }}
    />
  );
}

/** For a text that is read to its end, or until its time is over. */
const NEVER = new AbortController().signal;

/** What is being written, in the one way or the other. */
type Writing =
  | { readonly mode: "visual"; readonly doc: Node }
  | { readonly mode: "markdown"; readonly text: string };

/** The visual editor wherever it can hold the text. */
const writingOf = (text: string, settled: SettledText | null): Writing =>
  settled === null ? { mode: "markdown", text } : { mode: "visual", doc: docOf(settled.tree) };

function Writer(
  props: LoadedProps & {
    /** The text the page starts with, and how the visual editor takes it (`null`: not at all). */
    readonly first: { readonly text: string; readonly settled: SettledText | null };
    /** The text the work started from. */
    readonly from: { readonly text: string | null; readonly settled: SettledText | null };
  },
) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const content = useContentLocale();
  const navigate = useNavigate();
  const drafts = useDrafts();
  const { compiled, currentRef, document, held, found, places, first, from } = props;
  const { model } = compiled;
  const user = held.session?.user.id;

  // ------------------------------------------------------------------------------ what is written
  const current = document === undefined ? undefined : findElement(model, document.key);
  const declared = current?.kind === "document" ? current : document;
  const fresh = () =>
    declared === undefined ? newValue(model, props.start, places) : valueOfDocument(declared);
  const [seed, setSeed] = useState<DocumentValue>(() => found?.draft.seed ?? fresh());
  const [value, setValue] = useState(found?.draft.value ?? seed);
  const writes = value.url === undefined && (document === undefined || from.text !== null);
  // The text it takes the place of, and that text as the app would write it: the same again is no change.
  const [base, setBase] = useState({
    stored: from.text,
    settled: from.settled?.written ?? from.text ?? "",
  });
  const [writing, setWriting] = useState<Writing>(() => writingOf(first.text, first.settled));
  // Another number is another editor, with the document it starts from.
  const [edition, setEdition] = useState(0);
  const [refused, setRefused] = useState(first.settled === null);
  const shown = useDeferredValue(writing);
  const text = useMemo(
    () => (shown.mode === "visual" ? writeMarkdown(treeOf(shown.doc)) : shown.text),
    [shown],
  );
  const textChanged = writes && text !== base.settled && text !== base.stored;
  const valueChanged = !sameValue(value, seed);
  const [saved, setSaved] = useState(false);
  const dirty = !saved && (textChanged || valueChanged);
  props.working.current = dirty;
  const handle = useRef<EditorHandle>(undefined);

  // ----------------------------------------------------------------------------- draft and leaving
  const [draftNote, setDraftNote] = useState(found !== null);
  const draft: DocumentDraft | undefined = dirty
    ? { seed, value, base: base.stored, text }
    : undefined;
  const keep = useKeptDraft({
    drafts,
    user,
    slot: props.slot,
    draft,
    stored: found !== null,
  });
  const leave = useLeaveGuard(dirty, keep.stop);
  const kept = keep.kept && leave.request?.signOut !== true;
  const start = (text: string, settled: SettledText | null) => {
    setWriting(writingOf(text, settled));
    setRefused(settled === null);
    setEdition((number) => number + 1);
  };
  // -------------------------------------------------------------------- another person's change
  const { stored } = props;
  const changed = !saved && writes && document !== undefined && stored !== base.stored;
  const [comparing, setComparing] = useState(false);
  const settle = async (take: "mine" | "theirs") => {
    if (stored === null) return;
    const settled = await settleInWorker(stored, NEVER).catch(() => null);
    setBase({ stored, settled: settled?.written ?? stored });
    if (take === "theirs") start(stored, settled);
    setComparing(false);
  };
  /** Back to the document as it is now, which may have changed since the draft was written. */
  const discard = async () => {
    const settled = await settleInWorker(stored ?? "", NEVER).catch(() => null);
    const next = fresh();
    setSeed(next);
    setValue(next);
    setBase({ stored, settled: settled?.written ?? stored ?? "" });
    start(stored ?? "", settled);
    setDraftNote(false);
  };

  // --------------------------------------------------------------------------------- the two views
  const [switching, setSwitching] = useState(false);
  const show = async (mode: Writing["mode"]) => {
    if (mode === writing.mode || switching) return;
    if (writing.mode === "visual") {
      setWriting({ mode: "markdown", text: writeMarkdown(treeOf(writing.doc)) });
      return;
    }
    setSwitching(true);
    const settled = await settleInWorker(writing.text, NEVER).catch(() => null);
    setSwitching(false);
    start(writing.text, settled);
  };

  // ---------------------------------------------------------------------------------------- saving
  const modes = value.place === "" ? undefined : props.modesOf(value.place);
  const files = useQuery({
    ...commitWorkspaceQuery(compiled.commit),
    enabled: document === undefined,
  });
  const place = useMemo(() => {
    if (document !== undefined || files.data === undefined) return undefined;
    const paths = [
      ...files.data.files.keys(),
      ...(files.data.documents ?? []).map(({ path }) => path),
    ];
    return newDocumentPlace(value, model, paths, locale);
  }, [document, files.data, value, model, locale]);
  const [change, setChange] = useState<DocumentChange>();
  // The new document as it was sent: once it is saved, its place counts as taken.
  const sent = useRef<DocumentKey>(undefined);
  const tooLarge = textBytes(text) > MAX_DOCUMENT_BYTES;
  const missing = missingIn(value, !writes || text.trim() !== "");
  // What the document lacks of a text only matters for a new one: an emptied one is the person's decision.
  const lacks = missing === "text" && document !== undefined ? undefined : missing;
  const openSave = async () => {
    const written =
      writing.mode === "visual"
        ? writeMarkdown(treeOf(writing.doc))
        : ((await settleInWorker(writing.text, NEVER).catch(() => null))?.written ?? writing.text);
    const name = value.name.trim();
    if (document === undefined) {
      const operation = place === undefined ? undefined : addOperation(value, place);
      if (operation === undefined || place === undefined) return;
      sent.current = place.key;
      setChange({
        name,
        document: undefined,
        operations: [operation],
        text: { path: place.file, content: written },
        base: null,
      });
      return;
    }
    const inText = writes && written !== base.settled && written !== base.stored;
    const operations = changeOperations(
      document.key,
      seed,
      value,
      declared && valueOfDocument(declared),
    );
    if (!inText && operations.length === 0) return;
    const file = declared?.file ?? "";
    setChange({
      name,
      document: document.key,
      operations,
      text: inText ? { path: file, content: written } : undefined,
      base: base.stored,
    });
  };
  const { remove } = keep;
  const origin = useWrittenFrom(currentRef, props.report);
  const remember = useRef(origin.sent);
  remember.current = origin.sent;
  const onSaved = useCallback(
    (submitted?: EditSubmitted) => {
      setSaved(true);
      void remove();
      if (submitted !== undefined) remember.current(submitted);
    },
    [remove],
  );
  // Saved without a proposal: the report can be closed at once, if the person says so.
  const [closing, setClosing] = useState<{ readonly goOn: () => void }>();
  const onChanged = useCallback(() => setChange(undefined), []);
  const toDocument = (key: DocumentKey) =>
    navigate({
      to: "/r/$ref/e/documents/$key",
      params: { ref: currentRef, key },
      search: { scenario: undefined },
    });
  const toList = () => navigate({ to: "/r/$ref/instructions", params: { ref: currentRef } });
  const closed = (submitted: EditSubmitted | undefined) => {
    setChange(undefined);
    if (submitted === undefined) return;
    if (held.lost) held.release();
    const goOn = () => {
      if (document !== undefined) void toDocument(document.key);
      else if (submitted.kind === "proposal" || sent.current === undefined) void toList();
      else void toDocument(sent.current);
    };
    const isIn =
      submitted.kind === "approved" ||
      (submitted.kind === "commit" && refKind(submitted.commit.ref) !== "proposal");
    if (origin.report?.state === "open" && isIn) setClosing({ goOn });
    else goOn();
  };
  const [removing, setRemoving] = useState(false);

  // ------------------------------------------------------------------------------------------ page
  const nameField = useRef<HTMLInputElement>(null);
  const [details, setDetails] = useState(document === undefined || !writes || valueChanged);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the page opens
  useEffect(() => {
    if (document === undefined && found === null) nameField.current?.focus();
  }, []);
  const pictures = useMemo(
    () => new Map(props.pictures.map((picture) => [picture.hash, picture])),
    [props.pictures],
  );
  const tree = useMemo(() => (shown.mode === "visual" ? treeOf(shown.doc) : undefined), [shown]);
  const noTable = value.kind === "test_case" && tree !== undefined && lacksExpectedResults(tree);
  const reason = props.gone
    ? "documents.write.reason.gone"
    : tooLarge
      ? "documents.write.reason.tooLarge"
      : changed
        ? "documents.write.reason.changed"
        : lacks !== undefined
          ? (`documents.write.reason.${lacks}` as const)
          : document !== undefined && !dirty
            ? "documents.write.reason.unchanged"
            : undefined;
  const waits = document === undefined && place === undefined && lacks === undefined;
  const buttons = (id: string) => (
    <>
      {reason !== undefined && (
        <span id={id} className="text-[13px] text-text-3">
          {t(reason, { ref: refDisplayName(currentRef) })}
        </span>
      )}
      <Button onClick={() => void (document === undefined ? toList() : toDocument(document.key))}>
        {t("documents.write.close")}
      </Button>
      <Button
        variant="primary"
        disabled={reason !== undefined || waits || modes === undefined || switching}
        aria-describedby={reason === undefined ? undefined : id}
        onClick={() => void openSave()}
      >
        {t("documents.write.saveButton")}
      </Button>
    </>
  );
  const about = [
    enumLabel(pt, "documentKind", value.kind),
    value.place === "" || value.place === "catalog"
      ? t("documents.write.details.systems")
      : nameOf(model, value.place),
    ...value.targets.flatMap(({ target }) => (target === "" ? [] : [nameOf(model, target)])),
  ];
  return (
    <>
      {props.header(buttons("write-reason"))}
      <div className="flex flex-col gap-4">
        {held.ended && dirty && <SessionEndedNote text={t("documents.write.sessionEnded")} />}
        <WrittenFromNote report={origin.report} />
        {draftNote && found !== null && dirty && (
          <Note
            action={
              <>
                <Button onClick={() => void discard()}>{t("documents.write.draft.discard")}</Button>
                <Button onClick={() => setDraftNote(false)}>{t("editor.drafts.dismiss")}</Button>
              </>
            }
          >
            <b className="text-text">{t("editor.drafts.restored.label")}</b>{" "}
            {t("documents.write.draft.restored", {
              time: fullTime(new Date(found.savedAt), locale),
            })}
          </Note>
        )}
        {keep.replaced && dirty && (
          <Note>
            <b className="text-text">{t("editor.drafts.replaced.label")}</b>{" "}
            {t("documents.write.draft.replaced")}
          </Note>
        )}
        {props.gone && (
          <Note>
            <b className="text-text">{t("documents.write.gone.label")}</b>{" "}
            {t("documents.write.gone.text", { ref: refDisplayName(currentRef) })}
          </Note>
        )}
        {changed && !props.gone && (
          <Note
            action={
              stored !== null && (
                <Button onClick={() => setComparing(true)}>
                  {t("documents.write.changed.open")}
                </Button>
              )
            }
          >
            <b className="text-text">{t("documents.write.changed.label")}</b>{" "}
            {t("documents.write.changed.note")}
          </Note>
        )}
        {details ? (
          <DetailsForm
            compiled={compiled}
            value={value}
            onChange={setValue}
            places={document === undefined ? places : undefined}
            disabled={saved}
            nameField={nameField}
          />
        ) : (
          <section
            aria-label={t("documents.write.details.title")}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface px-[18px] py-3 text-sm"
          >
            <p className="m-0 min-w-0 flex-[1_1_320px] break-words">
              <span lang={content} className="font-semibold">
                {value.name}
              </span>{" "}
              <span className="text-text-muted">{about.join(" · ")}</span>
            </p>
            <Button className="min-h-9" onClick={() => setDetails(true)}>
              {t("documents.write.details.change")}
            </Button>
          </section>
        )}
        {writes && (
          <section
            aria-label={t("documents.write.text")}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            {writing.mode === "visual" ? (
              <VisualEditor
                key={edition}
                doc={writing.doc}
                pictures={pictures}
                disabled={saved}
                label={t("documents.write.text")}
                language={content}
                handle={handle}
                onChange={(doc) => setWriting({ mode: "visual", doc })}
                empty={
                  <Templates
                    suggested={props.report === undefined ? undefined : "error"}
                    onChoose={(name) => handle.current?.replace(docOf(templateTree(name, i18n.t)))}
                  />
                }
              />
            ) : (
              <div className="flex flex-col gap-3 px-[18px] py-4">
                {refused && <DialogNote>{t("documents.write.markdownOnly")}</DialogNote>}
                <textarea
                  aria-label={t("documents.write.markdown")}
                  lang={content}
                  value={writing.text}
                  disabled={saved}
                  onChange={(event) =>
                    setWriting({ mode: "markdown", text: event.currentTarget.value })
                  }
                  className="min-h-[420px] w-full resize-y rounded-lg border border-border-input bg-surface p-3 font-mono text-sm text-text leading-6"
                />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 border-border border-t px-[18px] py-3">
              <Segmented
                label={t("documents.write.view")}
                value={writing.mode}
                options={[
                  { value: "visual", label: t("documents.write.visual") },
                  { value: "markdown", label: t("documents.write.markdown") },
                ]}
                onChange={(mode) => void show(mode)}
              />
              {noTable && (
                <div
                  role="status"
                  className="flex flex-[1_1_320px] flex-wrap items-center gap-3 text-[13px] text-text-2"
                  data-no-steps-table=""
                >
                  <span>{t("documents.write.noTable")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const table = stepsTable(t);
                      if (table.kind !== "table") return;
                      const head = [
                        t("documents.write.template.step"),
                        t("documents.write.template.expected"),
                      ];
                      handle.current?.run(insertTable(head, table.rows.length));
                    }}
                    className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-accent hover:text-accent-hover"
                  >
                    {t("documents.write.insertTable")}
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
        {!writes && value.url === undefined && (
          <Panel>
            <PanelMessage>{t("documents.page.noText")}</PanelMessage>
          </Panel>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {document !== undefined && !props.gone && (
            <Button className="mr-auto" disabled={saved} onClick={() => setRemoving(true)}>
              {t("documents.write.remove.action")}
            </Button>
          )}
          {/* A long text ends far below the header. */}
          {buttons("write-reason-below")}
        </div>
      </div>
      {change !== undefined && modes !== undefined && (
        <SaveDocumentDialog
          currentRef={currentRef}
          compiled={compiled}
          change={change}
          modes={modes}
          approves={approvesDocuments(value.place, modes, held.session?.departments)}
          role={held.session?.role ?? null}
          ready={() => (held.lost ? held.check() : Promise.resolve())}
          onChanged={onChanged}
          onSaved={onSaved}
          onClose={closed}
        />
      )}
      {comparing && stored !== null && (
        <ChangedDialog
          theirs={{ text: stored, pictures: props.pictures }}
          mine={{ text, pictures: shownPictures(tree, pictures) }}
          onMine={() => void settle("mine")}
          onTheirs={() => void settle("theirs")}
          onClose={() => setComparing(false)}
        />
      )}
      {removing && document !== undefined && modes !== undefined && (
        <OperationDialog
          currentRef={currentRef}
          compiled={compiled}
          operation={{ op: "removeDocument", document: document.key }}
          title={t("documents.write.remove.title")}
          description={t("documents.write.remove.help")}
          changesTitle={t("explore.removeProcess.changes")}
          modes={modes}
          onClose={() => setRemoving(false)}
          onSentClosed={(submitted) => {
            onSaved();
            void (submitted.kind === "proposal" ? toDocument(document.key) : toList());
          }}
        />
      )}
      <CloseReportDialog
        report={origin.report}
        open={closing !== undefined}
        onClose={() => {
          closing?.goOn();
          setClosing(undefined);
        }}
      />
      <LeaveDialog
        open={leave.request !== undefined}
        title={t(kept ? "documents.write.leave.title" : "editor.leave.discardTitle")}
        description={t(
          kept
            ? "documents.write.leave.kept"
            : leave.request?.signOut === true
              ? "documents.write.leave.signOut"
              : "documents.write.leave.lost",
        )}
        leaveLabel={t(kept ? "editor.leave.leave" : "editor.leave.discard")}
        keepLabel={t("editor.leave.keep")}
        onLeave={() => {
          if (held.lost) held.release();
          leave.request?.proceed();
        }}
        onKeep={() => leave.request?.stay()}
      />
    </>
  );
}

/** The pictures of the text as it is now: also those that were put in and are in no version yet. */
function shownPictures(
  tree: readonly Block[] | undefined,
  known: ReadonlyMap<string, DocumentPicture>,
): DocumentPicture[] {
  return picturesIn(tree ?? []).map(
    (hash) => known.get(hash) ?? { hash, state: "stored", url: pictureUrl(hash) },
  );
}

/** Over an empty text: three beginnings, or none. */
function Templates(props: {
  /** The one that fits where the person comes from. */
  readonly suggested: TemplateName | undefined;
  readonly onChoose: (name: TemplateName) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 flex flex-col gap-2 rounded-lg bg-surface-subtle px-4 py-3">
      <p className="m-0 text-[13px] text-text-2">{t("documents.write.template.question")}</p>
      <div className="flex flex-wrap gap-2">
        {TEMPLATES.map((name) => (
          <Button
            key={name}
            className="min-h-9"
            {...(name === props.suggested ? { variant: "primary" as const } : {})}
            onClick={() => props.onChoose(name)}
          >
            {t(`documents.write.template.names.${name}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}
