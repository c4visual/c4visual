/**
 * The writing page of a document (#568): a new one (`/r/$ref/instructions/new`) or the text and the declaration of one
 * that is there (`/r/$ref/e/documents/$key/edit`). It follows the role, whatever mode shows it, and keeps its work: in
 * this browser as a draft, through an ended session, against another person's change of the same text, and when nothing can
 * be saved here any more: then the text stays to be copied.
 */
import {
  type DocumentDraft as AiDraft,
  type DocumentPicture,
  pictureUrl,
  ROUTES,
  refKind,
} from "@c4visual/api-contract";
import { type Block, picturesIn } from "@c4visual/markdown";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentTarget,
  MAX_DOCUMENT_BYTES,
  type ModelDocument,
  newDocumentPlace,
  type ProcessKey,
  picturesOf,
  takenByDocuments,
  textBytes,
} from "@c4visual/model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import type { Node } from "prosemirror-model";
import {
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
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
import { ApiRequestError, callApi } from "../../lib/api";
import { useDrafts } from "../../lib/drafts-context";
import { useLeaveGuard } from "../../lib/leave-guard";
import { refDisplayName } from "../../lib/refs";
import { fullTime } from "../../lib/relative-time";
import { CopyButton } from "../account/dialog-parts";
import { useOffersAiDrafts } from "../documents/ai-draft-links";
import { approvesDocuments, useDocumentAccess } from "../documents/document-access";
import { openPoints } from "../documents/open-points";
import { settleInWorker, WorkerNotLoaded } from "../documents/parse-markdown";
import { documentTextQuery } from "../documents/queries";
import { TextDifference } from "../documents/text-difference-view";
import { type SettledText, writeMarkdown } from "../documents/write-markdown";
import { NOTHING_SINCE } from "../edit/since-note";
import type { EditSubmitted } from "../edit/submit";
import { editPreviewsKey } from "../edit/use-edit";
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
import {
  documentDraftQuery,
  draftPictureUrl,
  draftProblem,
  isDraftGone,
  picturesOfDraft,
} from "./ai-draft-data";
import { useDiscardDraft } from "./ai-draft-discard";
import { AiDraftPanel } from "./ai-draft-panel";
import { besideQuery, pathsOf } from "./beside";
import { ChangedDialog } from "./changed-dialog";
import { insertPicture, insertTable } from "./commands";
import { DetailsForm } from "./details-form";
import {
  addOperation,
  changedDetails,
  changeOperations,
  type DetailField,
  type DocumentValue,
  lacksExpectedResults,
  missingIn,
  newValue,
  type Place,
  replacedDetails,
  sameValue,
  type TouchedDetails,
  valueOfDocument,
} from "./document-change";
import {
  aiDraftSlot,
  type DocumentDraft,
  draftSlot,
  type FoundDraft,
  presentKey,
  renamedDraftQuery,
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
  /** The draft of the AI the page opens with (#577), instead of the text that is stored. */
  readonly aiDraft?: string | undefined;
}

/** Why nothing can be saved here (any more): the proposal is closed, the version gone, or the right to write there. */
type Ended = "proposal" | "version" | "rights";

const isGone = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "ref_not_found";

export function WriteDocumentPage(props: PageProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const queryClient = useQueryClient();
  const { currentRef, documentKey, start } = props;
  const compiled = useCompiled(currentRef);
  // Unsaved work: then a session that ends does not take it away (`useHeldSession`).
  const working = useRef(false);
  const held = useHeldSession(working);
  const { access, pending, failed } = useDocumentAccess(currentRef, held);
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
  const { aiDraft } = props;
  const slot =
    aiDraft !== undefined
      ? aiDraftSlot(currentRef, aiDraft)
      : draftSlot(
          currentRef,
          documentKey === undefined
            ? ["new", start.system, start.process, start.step]
            : ["edit", documentKey],
        );
  const ai = useQuery({
    ...documentDraftQuery(aiDraft ?? ""),
    enabled: aiDraft !== undefined,
    // Once: it does not change any more, and the page holds what it opened with.
    staleTime: Number.POSITIVE_INFINITY,
  });
  const own = useFoundDraft(drafts, user, slot);
  const renamed = useQuery(
    renamedDraftQuery({
      queryClient,
      drafts,
      user: own === null && aiDraft === undefined ? user : undefined,
      currentRef,
      model: compiled.data?.model,
      document,
    }),
  );
  const draft =
    own === null && document !== undefined && aiDraft === undefined
      ? renamed.isError
        ? null
        : renamed.data
      : own;
  const hasText = document?.file !== undefined;
  const text = useQuery({
    ...documentTextQuery(currentRef, document?.key ?? "document:none"),
    enabled: hasText,
  });
  const title =
    documentKey === undefined
      ? t("documents.write.title")
      : t("documents.write.editTitle", { name: document?.name ?? draft?.draft.value.name ?? "" });
  const header = (actions?: ReactNode) => (
    <PageHeader
      eyebrow={t("nav.instructions")}
      title={title}
      {...(documentKey === undefined ? { subtitle: t("documents.write.subtitle") } : {})}
      actions={actions}
    />
  );
  const candidates: Place[] =
    document !== undefined
      ? [document.department ?? "catalog"]
      : compiled.data === undefined
        ? []
        : placesOf(compiled.data.model, start, locale);
  const places = candidates.filter((place) => access(place) !== undefined);
  const inProposal = refKind(currentRef) === "proposal";
  const ended: Ended | undefined =
    isGone(compiled.error) || isGone(text.error)
      ? inProposal
        ? "proposal"
        : "version"
      : // Without an answer nothing has ended: a draft is not offered to be thrown away then.
        compiled.data === undefined || pending || failed || places.length > 0
        ? undefined
        : // Still a Key-User there: then only the proposal can have ended.
          inProposal &&
            candidates.some(
              (place) => place !== "catalog" && held.session?.departments.includes(place) === true,
            )
          ? "proposal"
          : "rights";
  const missing =
    documentKey !== undefined && compiled.data !== undefined && document === undefined;
  // What the editor opened with. Once it is there it stays, whatever ends meanwhile: only its page holds the work.
  const started = useRef<{ readonly places: readonly Place[]; readonly found: FoundDraft | null }>(
    undefined,
  );
  const [dropped, setDropped] = useState(false);
  if (
    started.current === undefined &&
    (missing || ended !== undefined) &&
    user !== undefined &&
    !dropped &&
    draft != null &&
    draft.draft.text.trim() !== ""
  ) {
    return (
      <KeptDraft
        header={header()}
        currentRef={currentRef}
        why={ended ?? "gone"}
        documentKey={missing ? documentKey : undefined}
        user={user}
        found={draft}
        onDrop={() => {
          setDropped(true);
          void drafts.replace(user, slot, undefined);
        }}
      />
    );
  }
  const message = (key: "notAllowed" | "gone" | "aiGone") => (
    <>
      {header()}
      <Panel>
        <PanelMessage>
          {key === "gone"
            ? t("explore.state.notFound")
            : key === "aiGone"
              ? t("documents.aiDraft.errors.gone")
              : t("documents.write.notAllowed")}
        </PanelMessage>
      </Panel>
    </>
  );
  // Nobody knows yet whether the server still has it: opened now, its pictures and its notes would be missing.
  if (started.current === undefined && ai.isError && !isDraftGone(ai.error))
    return (
      <>
        {header()}
        <Panel>
          <PanelMessage
            action={
              <Button disabled={ai.isFetching} onClick={() => void ai.refetch()}>
                {t("documents.aiDraft.again")}
              </Button>
            }
          >
            {draftProblem(t, ai.error)}
          </PanelMessage>
        </Panel>
      </>
    );
  if (
    compiled.data === undefined ||
    (started.current === undefined &&
      (pending ||
        draft === undefined ||
        (hasText && text.data === undefined) ||
        (aiDraft !== undefined && ai.isPending)))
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
  if (missing) return message("gone");
  if (started.current === undefined) {
    if (places.length === 0) return message("notAllowed");
    if (aiDraft !== undefined && draft == null) {
      if (ai.data === undefined) return message("aiGone");
      // Not ready yet, or failed: its own page says so.
      if (ai.data.result === null)
        return (
          <Navigate
            to="/r/$ref/instructions/draft"
            params={{ ref: currentRef }}
            search={{ draft: aiDraft }}
            replace
          />
        );
    }
    started.current = { places, found: draft ?? null };
  }
  return (
    <Loaded
      {...props}
      key={slot}
      header={header}
      compiled={compiled.data}
      document={document}
      gone={document !== undefined && found?.kind !== "document"}
      ended={ended}
      places={places.length === 0 ? started.current.places : places}
      modesOf={access}
      stored={hasText ? (text.data?.text ?? null) : null}
      pictures={text.data?.pictures ?? []}
      found={started.current.found}
      ai={ai.data}
      slot={slot}
      held={held}
      working={working}
    />
  );
}

/** What this browser kept of a text whose page is no more: to be copied, or taken to where its document is now. */
function KeptDraft(props: {
  readonly header: ReactNode;
  readonly currentRef: string;
  readonly why: Ended | "gone";
  /** The document that is not in this version (any more) under this key. */
  readonly documentKey: string | undefined;
  readonly user: string;
  readonly found: FoundDraft;
  readonly onDrop: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const content = useContentLocale();
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const { currentRef, documentKey, found, user, why } = props;
  const today = useQuery({
    queryKey: ["document-draft", user, currentRef, documentKey, "today"],
    queryFn: async () => {
      const key = await presentKey(queryClient, currentRef, documentKey ?? "");
      if (key === undefined) return null;
      // A draft that is there already is not overwritten.
      const there = await drafts.list(user, draftSlot(currentRef, ["edit", key]));
      return there?.length === 0 ? key : null;
    },
    enabled: documentKey !== undefined,
    networkMode: "always",
    gcTime: 0,
  });
  if (today.data != null) {
    return (
      <Navigate
        to="/r/$ref/e/documents/$key/edit"
        params={{ ref: currentRef, key: today.data }}
        search={(before) => before}
        replace
      />
    );
  }
  const { text } = found.draft;
  return (
    <>
      {props.header}
      {documentKey !== undefined && today.isPending ? (
        <p role="status" className="text-sm text-text-muted">
          {t("documents.text.loading")}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Note>
            <b className="text-text">
              {why === "gone" ? t("documents.write.gone.label") : t("documents.write.ended.label")}
            </b>{" "}
            {why !== "gone" &&
              `${t(`documents.write.ended.${why}`, { ref: refDisplayName(currentRef) })} `}
            {t("documents.write.draft.toCopy", {
              time: fullTime(new Date(found.savedAt), locale),
            })}
          </Note>
          <section
            aria-label={t("documents.write.text")}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <div className="px-[18px] py-4">
              <textarea
                readOnly
                aria-label={t("documents.write.text")}
                lang={content}
                value={text}
                className={MARKDOWN_FIELD}
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={props.onDrop}>{t("documents.write.draft.discard")}</Button>
              <CopyButton text={text} name={t("documents.write.text")} />
            </div>
          </section>
        </div>
      )}
    </>
  );
}

const MARKDOWN_FIELD =
  "min-h-[420px] w-full resize-y rounded-lg border border-border-input bg-surface p-3 font-mono text-sm text-text leading-6";

const DETAIL_LABELS = {
  name: "documents.write.details.name",
  kind: "documents.link.kind",
  url: "documents.link.url",
} as const satisfies Record<DetailField, string>;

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
  /** Nothing can be saved here any more: why. */
  readonly ended: Ended | undefined;
  readonly places: readonly Place[];
  readonly modesOf: ReturnType<typeof useDocumentAccess>["access"];
  /** The text as it is stored now; `null` for a new document, one with an address, and a file nobody can read. */
  readonly stored: string | null;
  readonly pictures: readonly DocumentPicture[];
  readonly found: FoundDraft | null;
  /** The draft of the AI, while the server has it. */
  readonly ai: AiDraft | undefined;
  readonly slot: string;
  readonly held: HeldSession;
  readonly working: { current: boolean };
};

/** The part of the app that reads a text did not load: that says nothing about the text. */
const NOT_LOADED = "not-loaded";
/** How the visual editor takes a text; `null`: not at all. */
type Reading = SettledText | null | typeof NOT_LOADED;

const settledOf = (reading: Reading) => (reading === NOT_LOADED ? null : reading);

/** Reads a text in the worker that no text holds up. */
async function settleText(text: string, signal = NEVER): Promise<Reading> {
  if (text === "") return { tree: [], written: "" };
  try {
    return await settleInWorker(text, signal);
  } catch (error) {
    return error instanceof WorkerNotLoaded ? NOT_LOADED : null;
  }
}

/** The text the work takes the place of, and that text as the app would write it: the same again is no change. */
interface Base {
  readonly stored: string | null;
  /** Without the reader the text as it is stored: then another form of it counts as a change, and never the other way round. */
  readonly settled: string;
  readonly read: boolean;
  /** `undefined`: nobody has read it, or it cannot be read. */
  readonly tree: readonly Block[] | undefined;
}

const baseOf = (stored: string | null, reading: Reading): Base => ({
  stored,
  settled: settledOf(reading)?.written ?? stored ?? "",
  read: reading !== NOT_LOADED,
  tree: settledOf(reading)?.tree,
});

/** Reads the text the page starts with. */
function Loaded(props: LoadedProps) {
  const { t } = useTranslation();
  const [first] = useState(
    props.found?.draft.text ?? props.ai?.result?.markdown ?? props.stored ?? "",
  );
  const [base] = useState(
    // The text the AI revised: when somebody changed it since, the page asks which one stays.
    props.found !== null ? props.found.draft.base : (props.ai?.base ?? props.stored),
  );
  const [read, setRead] = useState<{ first: Reading; base: Reading }>();
  useEffect(() => {
    const controller = new AbortController();
    const settle = (text: string) => settleText(text, controller.signal);
    void Promise.all([settle(first), settle(base ?? "")]).then(([ofFirst, ofBase]) => {
      if (controller.signal.aborted) return;
      // Only together: the editor's form of a text beside the stored form of the other would look like a change.
      const missing = ofFirst === NOT_LOADED || ofBase === NOT_LOADED;
      setRead(missing ? { first: NOT_LOADED, base: NOT_LOADED } : { first: ofFirst, base: ofBase });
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

const whyMarkdown = (reading: Reading) =>
  reading === NOT_LOADED ? NOT_LOADED : reading === null ? "cannot-hold" : undefined;

/** The visual editor wherever it can hold the text. */
const writingOf = (text: string, settled: SettledText | null): Writing =>
  settled === null ? { mode: "markdown", text } : { mode: "visual", doc: docOf(settled.tree) };

function Writer(
  props: LoadedProps & {
    /** The text the page starts with. */
    readonly first: { readonly text: string; readonly settled: Reading };
    /** The text the work started from. */
    readonly from: { readonly text: string | null; readonly settled: Reading };
  },
) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const content = useContentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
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
  const { ai } = props;
  const byAi = props.aiDraft !== undefined;
  const [value, setValue] = useState<DocumentValue>(
    () => found?.draft.value ?? { ...seed, ...detailsOf(ai) },
  );
  const [touched, setTouched] = useState<TouchedDetails>(new Set());
  const writes = value.url === undefined && (document === undefined || from.text !== null);
  const [base, setBase] = useState(() => baseOf(from.text, from.settled));
  const [writing, setWriting] = useState<Writing>(() =>
    writingOf(first.text, settledOf(first.settled)),
  );
  // Another number is another editor, with the document it starts from.
  const [edition, setEdition] = useState(0);
  // „Änderungen“: what the AI changed in a text that is there, first of all.
  const comparable = byAi && document !== undefined && base.stored !== null;
  const [changesShown, setChangesShown] = useState(found === null);
  const inChanges = comparable && changesShown;
  // Why the text stands there as Markdown though nobody asked for it.
  const [asMarkdown, setAsMarkdown] = useState(() => whyMarkdown(first.settled));
  const shown = useDeferredValue(writing);
  const text = useMemo(
    () => (shown.mode === "visual" ? writeMarkdown(treeOf(shown.doc)) : shown.text),
    [shown],
  );
  // The Markdown in which „Speichern“ found nothing new beside `base`: only its form is another one.
  const [same, setSame] = useState<{ readonly text: string; readonly base: typeof base }>();
  const textChanged =
    writes &&
    text !== base.settled &&
    text !== base.stored &&
    !(same?.text === text && same.base === base);
  const valueChanged = !sameValue(value, seed);
  const [saved, setSaved] = useState(false);
  const dirty = !saved && (textChanged || valueChanged);
  props.working.current = dirty;
  const handle = useRef<EditorHandle>(undefined);

  // ----------------------------------------------------------------------------- draft and leaving
  const [draftNote, setDraftNote] = useState(found !== null && !byAi);
  // The text the page opened with, in the form it has since it could be read: nobody changed it.
  const [asOpened, setAsOpened] = useState<string>();
  const draft: DocumentDraft | undefined = dirty
    ? {
        seed,
        value,
        base: base.stored,
        text: text === asOpened ? first.text : text,
        ...(byAi && document !== undefined ? { document: document.key } : {}),
      }
    : undefined;
  const keep = useKeptDraft({
    drafts,
    user,
    slot: props.slot,
    draft,
    stored: found !== null,
    onlyChanges: byAi,
  });
  const leave = useLeaveGuard(dirty, keep.stop);
  const kept = keep.kept && leave.request?.signOut !== true;
  const start = (text: string, reading: Reading) => {
    setWriting(writingOf(text, settledOf(reading)));
    setAsMarkdown(whyMarkdown(reading));
    setEdition((number) => number + 1);
  };
  /**
   * What reads a text takes a while, and works on the text as it was when it began. So only one runs at a time, and until
   * it is done nothing else changes the text or puts another one in its place.
   */
  const [busy, setBusy] = useState<"show" | "take" | "save">();
  const reads = useRef(false);
  const alone = async (what: "show" | "take" | "save", run: () => Promise<void>) => {
    if (reads.current) return;
    reads.current = true;
    setBusy(what);
    try {
      await run();
    } finally {
      reads.current = false;
      setBusy(undefined);
    }
  };
  // -------------------------------------------------------------------- another person's change
  const { stored } = props;
  const changed = !saved && writes && document !== undefined && stored !== base.stored;
  const [comparing, setComparing] = useState(false);
  const settle = (take: "mine" | "theirs") =>
    alone("take", async () => {
      if (stored === null) return;
      const reading = await settleText(stored);
      setBase(baseOf(stored, reading));
      if (take === "theirs") start(stored, reading);
      setComparing(false);
    });
  /** Back to the document as it is now, which may have changed since the draft was written. */
  const discard = () =>
    alone("take", async () => {
      const reading = await settleText(stored ?? "");
      const next = fresh();
      setSeed(next);
      setValue(next);
      setTouched(new Set());
      setBase(baseOf(stored, reading));
      start(stored ?? "", reading);
      setDraftNote(false);
    });

  /**
   * The text, and `base` once more when the reader was not there the first time. Only together: the app's form of the one
   * beside the stored form of the other would look like a change.
   */
  const readBoth = async (text: string): Promise<{ mine: Reading; from: Base }> => {
    const [mine, from] = await Promise.all([
      settleText(text),
      base.read
        ? base
        : settleText(base.stored ?? "").then((reading) => baseOf(base.stored, reading)),
    ]);
    return mine === NOT_LOADED || !from.read ? { mine: NOT_LOADED, from: base } : { mine, from };
  };

  // --------------------------------------------------------------------------------- the two views
  const offersAi = useOffersAiDrafts(currentRef);
  // Another try from the notice, whose button goes away with it: then the focus goes to the text.
  const focusNext = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: for each new editor
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    if (writing.mode === "visual") handle.current?.run(() => true);
    else field.current?.focus();
  }, [edition]);
  const show = async (mode: Writing["mode"]) => {
    setChangesShown(false);
    if (mode === writing.mode || reads.current) return;
    if (writing.mode === "visual") {
      setWriting({ mode: "markdown", text: writeMarkdown(treeOf(writing.doc)) });
      return;
    }
    const { text } = writing;
    await alone("show", async () => {
      const { mine, from } = await readBoth(text);
      if (mine === NOT_LOADED) {
        // Neither the text nor what is known about it changes.
        focusNext.current = false;
        setAsMarkdown(NOT_LOADED);
        return;
      }
      setBase(from);
      if (text === first.text && mine !== null) setAsOpened(mine.written);
      start(text, mine);
    });
  };

  // ---------------------------------------------------------------------------------------- saving
  const modes = value.place === "" ? undefined : props.modesOf(value.place);
  const files = useQuery({
    ...commitWorkspaceQuery(compiled.commit),
    enabled: document === undefined,
  });
  // The note stays while it asks again, and the focus with its button.
  const [askedAgain, setAskedAgain] = useState(false);
  /** Where the new document goes, also beside those that wait in open proposals. */
  const placeOfNew = async () => {
    if (value.place === "" || files.data === undefined) return undefined;
    const beside = await queryClient
      .fetchQuery(besideQuery(currentRef))
      // Without an answer it goes on: two of one name are then found at the merge.
      .catch(() => undefined);
    return newDocumentPlace(
      {
        name: value.name,
        department: value.place === "catalog" ? undefined : value.place,
        kind: value.kind,
      },
      takenByDocuments(
        [model, ...(beside?.models ?? [])],
        [...pathsOf(files.data), ...(beside?.paths ?? [])],
        beside?.proposed ?? [],
      ),
      held.session?.defaultLocale,
    );
  };
  const [change, setChange] = useState<DocumentChange>();
  // The new document as it was sent: once it is saved, its place counts as taken.
  const sent = useRef<DocumentKey>(undefined);
  const tooLarge = textBytes(text) > MAX_DOCUMENT_BYTES;
  // A kept draft may name a department the person can no longer write for. The form then asks for another one, and until
  // that is chosen the draft keeps the one it has, whatever else is changed.
  const isElsewhere = document === undefined && value.place !== "" && !places.includes(value.place);
  const offered: DocumentValue = isElsewhere ? { ...value, place: "" } : value;
  const missing = missingIn(offered, !writes || text.trim() !== "");
  // What the document lacks of a text only matters for a new one: an emptied one is the person's decision.
  const lacks = missing === "text" && document !== undefined ? undefined : missing;
  /** What is saved; `undefined`: nothing. */
  const changeToSave = async (mine: Reading, from: Base): Promise<DocumentChange | undefined> => {
    // A text that could not be read is saved as it is written, and nothing is said about its open points.
    const settled = settledOf(mine);
    const written = settled?.written ?? (writing.mode === "markdown" ? writing.text : "");
    const open = settled === null || !writes ? {} : { openPoints: openPoints(settled.tree) };
    const note = mine === NOT_LOADED ? { note: t("documents.write.savedAsWritten") } : {};
    const name = value.name.trim();
    if (document === undefined) {
      const place = await placeOfNew();
      const operation = place === undefined ? undefined : addOperation(value, place);
      if (operation === undefined || place === undefined) return undefined;
      sent.current = place.key;
      return {
        name,
        document: undefined,
        operations: [operation],
        text: { path: place.file, content: written },
        base: null,
        ...open,
        ...note,
      };
    }
    const inText = writes && written !== from.settled && written !== from.stored;
    const inModel = (now: CompanyModel): DocumentValue => {
      const there = findElement(now, document.key);
      // Gone: the server says so.
      return there?.kind === "document" ? valueOfDocument(there) : seed;
    };
    const operationsIn = (now: DocumentValue) =>
      changeOperations(document.key, seed, value, now, touched);
    const operations = operationsIn(inModel(model));
    if (!inText && operations.length === 0) return undefined;
    const file = declared?.file ?? "";
    return {
      name,
      document: document.key,
      operations,
      against: (now) => {
        const there = inModel(now);
        const said = (field: DetailField, one: DocumentValue) =>
          field === "kind" ? enumLabel(pt, "documentKind", one.kind) : (one[field] ?? "");
        const replaced = replacedDetails(seed, value, there, touched).map((field) => ({
          what: t(DETAIL_LABELS[field]),
          ...{ before: said(field, seed), now: said(field, there) },
        }));
        return { operations: operationsIn(there), since: { ...NOTHING_SINCE, replaced } };
      },
      text: inText ? { path: file, content: written } : undefined,
      base: from.stored,
      ...open,
      ...(inText ? note : {}),
    };
  };
  const openSave = () =>
    alone("save", async () => {
      const tree = writing.mode === "visual" ? treeOf(writing.doc) : undefined;
      const { mine, from } =
        writing.mode === "markdown"
          ? await readBoth(writing.text)
          : { mine: { tree: tree ?? [], written: writeMarkdown(tree ?? []) }, from: base };
      const next = await changeToSave(mine, from);
      // Planned on the version as it is now, not as it was when the dialog was open before.
      queryClient.removeQueries({ queryKey: editPreviewsKey(currentRef) });
      setChange(next);
      setBase(from);
      if (next === undefined && document !== undefined && writing.mode === "markdown")
        setSame({ text: writing.text, base: from });
    });
  // What is typed while a text is read would be left out of it.
  const locked = saved || busy !== undefined;
  const { remove } = keep;
  const aiHashes = useMemo(() => new Set(ai?.files.flatMap(hashesOf)), [ai]);
  /** Before a text from the AI is saved: its pictures go into the store, and the server remembers where it came from. */
  const leaveBehind = useCallback(
    async (change: DocumentChange) => {
      const { text: saved, document: there } = change;
      const key = there ?? sent.current;
      if (saved === undefined || key === undefined) return;
      const pictures = picturesOf(saved.content).filter((hash) => aiHashes.has(hash));
      if (ai !== undefined && pictures.length > 0)
        await callApi(ROUTES.keepDraftPictures, { params: { id: ai.id }, body: { pictures } });
      await callApi(ROUTES.markAiTexts, {
        body: { texts: [{ document: key, text: saved.content }] },
      });
    },
    [ai, aiHashes],
  );
  const { mutate: discardAi } = useDiscardDraft();
  const origin = useWrittenFrom(currentRef, props.report);
  const remember = useRef(origin.sent);
  remember.current = origin.sent;
  const onSaved = useCallback(
    (submitted?: EditSubmitted) => {
      setSaved(true);
      void remove();
      // Saved: neither the files nor the draft are needed any more.
      if (props.aiDraft !== undefined) discardAi(props.aiDraft);
      if (submitted !== undefined) remember.current(submitted);
    },
    [remove, props.aiDraft, discardAi],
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
    // A draft of the AI is read from the top.
    if (document === undefined && found === null && !byAi) nameField.current?.focus();
  }, []);
  const pictures = useMemo(
    () =>
      new Map([
        ...(ai === undefined ? [] : aiPictures(ai)),
        ...props.pictures.map((picture) => [picture.hash, picture] as const),
      ]),
    [props.pictures, ai],
  );
  const tree = useMemo(() => (shown.mode === "visual" ? treeOf(shown.doc) : undefined), [shown]);
  const lacksInTest =
    value.kind === "test_case" && tree !== undefined ? lacksExpectedResults(tree) : undefined;
  // After the save its version may well be closed: that takes nothing away.
  const ended = saved ? undefined : props.ended;
  const reason =
    ended !== undefined
      ? "documents.write.reason.ended"
      : props.gone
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
  const waits = document === undefined && files.data === undefined && lacks === undefined;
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
        disabled={
          reason !== undefined || waits || modes === undefined || busy === "show" || busy === "take"
        }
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
      {/* The button that was pressed is off now: said, not only shown. */}
      <p role="status" className="sr-only">
        {same !== undefined && reason === "documents.write.reason.unchanged" ? t(reason) : ""}
      </p>
      <div className="flex flex-col gap-4">
        {held.ended && dirty && <SessionEndedNote text={t("documents.write.sessionEnded")} />}
        <WrittenFromNote report={origin.report} />
        {draftNote && found !== null && dirty && (
          <Note
            action={
              <>
                <Button disabled={locked} onClick={() => void discard()}>
                  {t("documents.write.draft.discard")}
                </Button>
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
        {ended !== undefined && (
          <Note>
            <b className="text-text">{t("documents.write.ended.label")}</b>{" "}
            {t(`documents.write.ended.${ended}`, { ref: refDisplayName(currentRef) })}{" "}
            {t("documents.write.ended.copy")}
          </Note>
        )}
        {waits && (files.isError || askedAgain) && (
          <Note
            action={
              <Button
                onClick={() => {
                  setAskedAgain(true);
                  void files.refetch();
                }}
              >
                {t("edit.panel.retry")}
              </Button>
            }
          >
            <b className="text-text">{t("documents.write.noPlace.label")}</b>{" "}
            {t("documents.write.noPlace.text")}
          </Note>
        )}
        {props.gone && ended === undefined && (
          <Note>
            <b className="text-text">{t("documents.write.gone.label")}</b>{" "}
            {t("documents.write.gone.text", { ref: refDisplayName(currentRef) })}
          </Note>
        )}
        {changed && !props.gone && ended === undefined && (
          <Note
            action={
              stored !== null && (
                <Button disabled={locked} onClick={() => setComparing(true)}>
                  {t("documents.write.changed.open")}
                </Button>
              )
            }
          >
            <b className="text-text">{t("documents.write.changed.label")}</b>{" "}
            {t("documents.write.changed.note")}
          </Note>
        )}
        {byAi && writes && (
          <AiDraftPanel
            draft={ai}
            openPoints={tree === undefined ? undefined : openPoints(tree)}
            compared={comparable ? { before: base.tree, after: tree } : undefined}
            shown={new Set(picturesIn(tree ?? []))}
            disabled={locked}
            onInsert={
              writing.mode === "visual" && !inChanges
                ? (hash) => handle.current?.run(insertPicture({ hash, alt: "" }))
                : undefined
            }
            onDiscard={() => {
              onSaved();
              void (document === undefined ? toList() : toDocument(document.key));
            }}
          />
        )}
        {details ? (
          <DetailsForm
            compiled={compiled}
            value={offered}
            onChange={(next) => {
              setTouched(new Set([...touched, ...changedDetails(offered, next)]));
              setValue(isElsewhere && next.place === "" ? { ...next, place: value.place } : next);
            }}
            places={document === undefined ? places : undefined}
            disabled={locked}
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
            {inChanges ? (
              <div className="px-[18px] py-4" lang={content}>
                <TextDifference
                  before={{
                    title: t("documents.write.changed.theirs"),
                    text: base.stored ?? "",
                    pictures: props.pictures,
                  }}
                  after={{
                    title: t("documents.write.changed.mine"),
                    text,
                    pictures: shownPictures(tree, pictures),
                  }}
                />
              </div>
            ) : writing.mode === "visual" ? (
              <VisualEditor
                key={edition}
                doc={writing.doc}
                pictures={pictures}
                disabled={locked}
                label={t("documents.write.text")}
                language={content}
                handle={handle}
                onChange={(doc) => setWriting({ mode: "visual", doc })}
                empty={
                  <Templates
                    suggested={props.report === undefined ? undefined : "error"}
                    onChoose={(name) => handle.current?.replace(docOf(templateTree(name, i18n.t)))}
                    draft={
                      offersAi && document === undefined ? (
                        <Button asChild className="min-h-9">
                          <Link
                            to="/r/$ref/instructions/draft"
                            params={{ ref: currentRef }}
                            search={{
                              process: props.start.process,
                              step: props.start.step,
                              about: props.start.system,
                            }}
                            className="no-underline"
                          >
                            {t("documents.aiDraft.fromFiles")}
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            ) : (
              <div className="flex flex-col gap-3 px-[18px] py-4">
                {asMarkdown === "cannot-hold" && (
                  <DialogNote id="write-markdown-only">
                    {t("documents.write.markdownOnly")}
                  </DialogNote>
                )}
                {asMarkdown === NOT_LOADED && (
                  <div role="alert" className="flex flex-col items-start gap-2 text-sm">
                    <p className="m-0">
                      {t("documents.text.notLoaded")} {t("documents.text.notLoadedRetry")}
                    </p>
                    <Button
                      aria-disabled={locked}
                      onClick={() => {
                        if (locked) return;
                        focusNext.current = true;
                        void show("visual");
                      }}
                    >
                      {t(busy === "show" ? "documents.text.loading" : "edit.panel.retry")}
                    </Button>
                  </div>
                )}
                <textarea
                  ref={field}
                  aria-label={t("documents.write.markdown")}
                  aria-describedby={
                    asMarkdown === "cannot-hold" ? "write-markdown-only" : undefined
                  }
                  lang={content}
                  value={writing.text}
                  disabled={locked}
                  onChange={(event) =>
                    setWriting({ mode: "markdown", text: event.currentTarget.value })
                  }
                  className={MARKDOWN_FIELD}
                />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 border-border border-t px-[18px] py-3">
              <Segmented
                label={t("documents.write.view")}
                value={inChanges ? "changes" : writing.mode}
                options={[
                  ...(comparable
                    ? [{ value: "changes" as const, label: t("documents.aiDraft.panel.changes") }]
                    : []),
                  { value: "visual", label: t("documents.write.visual") },
                  { value: "markdown", label: t("documents.write.markdown") },
                ]}
                onChange={(mode) => (mode === "changes" ? setChangesShown(true) : void show(mode))}
              />
              {lacksInTest !== undefined && !inChanges && (
                <div
                  role="status"
                  className="flex flex-[1_1_320px] flex-wrap items-center gap-3 text-[13px] text-text-2"
                  data-no-steps-table=""
                >
                  <span>
                    {t(
                      lacksInTest === "table"
                        ? "documents.write.noTable"
                        : "documents.write.noRows",
                    )}
                  </span>
                  {lacksInTest === "table" && (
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
                  )}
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
          {document !== undefined && !props.gone && ended === undefined && (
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
          writer={held.session}
          before={byAi ? leaveBehind : undefined}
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
          deletes={{ element: document.key }}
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
            ? props.gone || ended !== undefined
              ? "documents.write.leave.toCopy"
              : "documents.write.leave.kept"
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

/** The name and the kind a draft of the AI gives a new document; a revision keeps those that are there. */
const detailsOf = (ai: AiDraft | undefined): Partial<DocumentValue> =>
  ai === undefined || "document" in ai.subject
    ? {}
    : { name: ai.result?.name ?? "", kind: ai.subject.kind };

const hashesOf = ({ pictures }: AiDraft["files"][number]) => pictures.map(({ hash }) => hash);

/** The pictures of a draft as the editor shows them: from the draft, until the text is saved. */
const aiPictures = (ai: AiDraft) =>
  picturesOfDraft(ai).map(({ hash, type, width, height }): readonly [string, DocumentPicture] => [
    hash,
    { hash, state: "stored", url: draftPictureUrl(ai.id, hash), type, width, height },
  ]);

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
  /** The way to a draft by the AI, where it is offered (#577). */
  readonly draft: ReactNode;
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
        {props.draft}
      </div>
    </div>
  );
}
