/**
 * „Testfälle entwerfen“ (`/r/$ref/instructions/test-cases?process=`, #578): what is still open by the rule, what goes to the provider,
 * the proposals to pick from, and the chosen ones to correct and save together. The server keeps an answer for up to 24 hours,
 * this browser the answer with the corrections, so neither a reload nor a closed tab loses what has cost tokens.
 */
import { refKind } from "@c4visual/api-contract";
import type { Process, ProcessKey } from "@c4visual/model";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError } from "../../lib/api";
import { useDrafts } from "../../lib/drafts-context";
import { useLeaveGuard } from "../../lib/leave-guard";
import { refDisplayName } from "../../lib/refs";
import { draftProblem, draftSaveProblem, isDraftGone } from "../document-editor/ai-draft-data";
import { AiNotice } from "../document-editor/ai-notice";
import { draftSlot, useKeptDraft, useStoredDraft } from "../document-editor/document-draft";
import { useOffersAiDrafts } from "../documents/ai-draft-links";
import { useDocumentAccess } from "../documents/document-access";
import { Note } from "../editor/note";
import { useHeldSession } from "../process-edit/held-session";
import { SessionEndedNote } from "../process-edit/page-notes";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, findElement, nameOf } from "../views/text";
import { Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { CaseList } from "./case-list";
import { CaseWriter } from "./case-writer";
import {
  discardTestCaseDraft,
  noticeOf,
  startTestCaseDraft,
  testCaseBasisKey,
  testCaseBasisQuery,
  testCaseDraftKey,
  testCaseDraftQuery,
  testCaseFailure,
} from "./data";
import { OpenSteps } from "./open-steps";
import { startWriting, storedWork, type TestCaseWork, workIn } from "./written";

export function TestCasesPage(props: {
  readonly currentRef: string;
  readonly processKey: ProcessKey | undefined;
}) {
  const { t } = useTranslation();
  const { currentRef, processKey } = props;
  const compiled = useCompiled(currentRef);
  // Unsaved corrections: then a session that ends does not take them away (`useHeldSession`).
  const working = useRef(false);
  const held = useHeldSession(working);
  const { access, pending } = useDocumentAccess(currentRef, held);
  const offers = useOffersAiDrafts(currentRef);
  const drafts = useDrafts();
  const user = held.session?.user.id;
  const slot = draftSlot(currentRef, ["test-cases", processKey]);
  const stored = useStoredDraft(drafts, user, slot);
  const found =
    processKey === undefined || compiled.data === undefined
      ? undefined
      : findElement(compiled.data.model, processKey);
  // The process as the page opened with it: one that is deleted meanwhile does not take the work along.
  const opened = useRef<Process>(undefined);
  if (found?.kind === "process") opened.current ??= found;
  const process = opened.current;
  const kept = useMemo(() => (stored == null ? undefined : workIn(stored.changes)), [stored]);
  const header = (
    <PageHeader
      eyebrow={t("nav.instructions")}
      title={
        process === undefined
          ? t("testCases.page.action")
          : t("testCases.page.title", { process: process.name })
      }
      subtitle={t("testCases.page.subtitle")}
    />
  );
  const message = (text: string) => (
    <>
      {header}
      <Panel>
        <PanelMessage>{text}</PanelMessage>
      </Panel>
    </>
  );
  if (compiled.data === undefined || pending || (user !== undefined && stored === undefined))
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
  if (process === undefined) return message(t("explore.state.notFound"));
  // What is there to correct stays, also when the switch is off by now or the person may not write here any more.
  if (kept === undefined && !working.current) {
    const kind = refKind(currentRef);
    if (kind !== "main" && kind !== "scenario") return message(t("documents.aiDraft.notHere"));
    if (access(process.department) === undefined) return message(t("testCases.page.notAllowed"));
    if (!offers) return message(t("testCases.page.off"));
  }
  return (
    <>
      {header}
      <Drafting
        key={JSON.stringify([slot, user])}
        currentRef={currentRef}
        compiled={compiled.data}
        process={process}
        kept={kept}
        offers={offers}
        slot={slot}
        held={held}
        working={working}
        modes={access(process.department)}
      />
    </>
  );
}

function Drafting(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: Process;
  readonly kept: TestCaseWork | undefined;
  readonly offers: boolean;
  readonly slot: string;
  readonly held: ReturnType<typeof useHeldSession>;
  readonly working: { current: boolean };
  readonly modes: ReturnType<ReturnType<typeof useDocumentAccess>["access"]>;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const { currentRef, compiled, process, held, offers } = props;
  const place = useMemo(
    () => ({ ref: currentRef, process: process.key }),
    [currentRef, process.key],
  );
  const user = held.session?.user.id;
  const [own, setOwn] = useState(props.kept);
  // Whether the person did something here. Only then this tab writes: another one may hold corrections.
  const [touched, setTouched] = useState(false);
  const change = (next: TestCaseWork) => {
    setTouched(true);
    setOwn(next);
  };
  const [saved, setSaved] = useState(false);
  const basis = useQuery({ ...testCaseBasisQuery(place, locale), enabled: offers && !saved });
  const [begun, setBegun] = useState<string>();
  const id = begun ?? basis.data?.draft?.id;
  const draft = useQuery({
    ...testCaseDraftQuery(id ?? ""),
    enabled: id !== undefined && own === undefined,
  });
  const isGone = isDraftGone(draft.error);
  useEffect(() => {
    if (!isGone || id === undefined) return;
    // Stopped or discarded in another tab, or its time was over.
    setBegun(undefined);
    queryClient.removeQueries({ queryKey: testCaseDraftKey(id) });
    void queryClient.resetQueries({ queryKey: testCaseBasisKey(place) });
  }, [isGone, id, queryClient, place]);
  useEffect(() => {
    if (touched || saved || user === undefined) return;
    // What another tab does with the same proposals is shown here, until the person goes on in this one.
    return drafts.watch(user, props.slot, () => {
      void drafts.list(user, props.slot).then((list) => {
        const next = workIn(list?.[0]?.changes);
        setOwn(next);
        if (next !== undefined) return;
        setBegun(undefined);
        void queryClient.resetQueries({ queryKey: testCaseBasisKey(place) });
      });
    });
  }, [touched, saved, user, drafts, props.slot, queryClient, place]);
  const made = id === undefined ? undefined : (draft.data ?? basis.data?.draft ?? undefined);
  const answer = made?.state === "ready" ? (made.result ?? undefined) : undefined;
  /** Once something is picked it is the person's work, kept here; until then the answer as the server keeps it. */
  const work: TestCaseWork | undefined = useMemo(() => {
    if (own !== undefined) return own;
    if (answer === undefined || made === undefined) return undefined;
    const { cases, ...version } = answer;
    return { draft: made.id, basis: version, cases, picked: [], written: [], writing: false };
  }, [own, answer, made]);

  const hasTexts = !saved && own !== undefined && own.written.length > 0;
  props.working.current = hasTexts;
  const keep = useKeptDraft({
    drafts,
    user: touched ? user : undefined,
    slot: props.slot,
    draft: saved || own === undefined ? undefined : storedWork(own),
    stored: props.kept !== undefined,
  });
  const leave = useLeaveGuard(hasTexts, keep.stop);
  const isKept = keep.kept && leave.request?.signOut !== true;
  const forget = async () => {
    if (user !== undefined) await drafts.replace(user, props.slot, undefined);
  };

  // The version whose documents were confirmed: another one is confirmed anew.
  const [confirmedAt, setConfirmedAt] = useState<string>();
  const confirmed = confirmedAt !== undefined && confirmedAt === basis.data?.commit;
  const start = useMutation({
    mutationFn: (shown: Parameters<typeof startTestCaseDraft>[1]) =>
      startTestCaseDraft(place, shown, locale),
    onSuccess: (next) => {
      queryClient.setQueryData(testCaseDraftKey(next.id), next);
      setBegun(next.id);
    },
    onError: () => {
      // What is sent has to be read again, and what is there by now is shown.
      setConfirmedAt(undefined);
      void queryClient.invalidateQueries({ queryKey: testCaseBasisKey(place) });
    },
  });
  const discard = useMutation({
    mutationFn: discardTestCaseDraft,
    onSuccess: async (_, gone) => {
      setTouched(false);
      setOwn(undefined);
      setBegun(undefined);
      setConfirmedAt(undefined);
      start.reset();
      await forget();
      queryClient.removeQueries({ queryKey: testCaseDraftKey(gone) });
      await queryClient.resetQueries({ queryKey: testCaseBasisKey(place) });
    },
  });
  const [asked, setAsked] = useState(false);

  const toProcess = () =>
    navigate({
      to: "/r/$ref/process/$id",
      params: { ref: currentRef, id: dslPath(process.key) },
    });
  /** `then`: of a save, what to do when nobody knows whether it came in. */
  const failed = (error: unknown, then?: "again" | "page") => (
    <DialogNote role="alert">
      {error instanceof ApiRequestError && error.code === "ref_changed"
        ? t("testCases.run.changed")
        : then === undefined
          ? draftProblem(t, error)
          : draftSaveProblem(t, error, then)}
    </DialogNote>
  );

  const dialogs = (
    <>
      <LeaveDialog
        open={asked}
        title={t("testCases.discard.title")}
        description={t("testCases.discard.help")}
        leaveLabel={t("documents.aiDraft.discard.confirm")}
        keepLabel={t("documents.aiDraft.discard.keep")}
        onLeave={() => {
          setAsked(false);
          if (work !== undefined) discard.mutate(work.draft);
        }}
        onKeep={() => setAsked(false)}
      />
      <LeaveDialog
        open={leave.request !== undefined}
        title={t(isKept ? "documents.write.leave.title" : "editor.leave.discardTitle")}
        description={t(
          isKept
            ? "documents.write.leave.kept"
            : leave.request?.signOut === true
              ? "documents.write.leave.signOut"
              : "documents.write.leave.lost",
        )}
        leaveLabel={t(isKept ? "editor.leave.leave" : "editor.leave.discard")}
        keepLabel={t("editor.leave.keep")}
        onLeave={() => {
          if (held.lost) held.release();
          leave.request?.proceed();
        }}
        onKeep={() => leave.request?.stay()}
      />
    </>
  );

  if (work !== undefined) {
    return (
      <div className="flex flex-col gap-4">
        {held.ended && hasTexts && <SessionEndedNote text={t("documents.write.sessionEnded")} />}
        {keep.replaced && !saved && (
          <Note>
            <b className="text-text">{t("editor.drafts.replaced.label")}</b>{" "}
            {t("documents.write.draft.replaced")}
          </Note>
        )}
        {work.writing ? (
          <CaseWriter
            currentRef={currentRef}
            compiled={compiled}
            process={process}
            work={work}
            onWork={change}
            modes={props.modes}
            held={held}
            saved={saved}
            onSaved={() => {
              if (saved) return;
              setSaved(true);
              keep.stop();
              void forget();
              // Saved: the answer is not needed any more. One that is left goes by itself.
              void discardTestCaseDraft(work.draft).catch(() => undefined);
            }}
            onClose={() => {
              if (held.lost) held.release();
              void toProcess();
            }}
          />
        ) : (
          <>
            {/* As it is now; the proposals keep the version they were made of. */}
            <OpenSteps
              coverage={basis.data?.coverage ?? work.basis.coverage}
              model={compiled.model}
            />
            <CaseList
              cases={work.cases}
              basis={work.basis}
              picked={new Set(work.picked)}
              onPick={(picked) => change({ ...work, picked: [...picked].sort((a, b) => a - b) })}
              onEdit={() => change(startWriting(work, process.key, process.department, t))}
            />
            {discard.isError && failed(discard.error, "again")}
            <div>
              <Button disabled={discard.isPending} onClick={() => setAsked(true)}>
                {t("testCases.discard.action")}
              </Button>
            </div>
          </>
        )}
        {dialogs}
      </div>
    );
  }
  if (basis.data === undefined)
    return (
      <StateMessage
        loading={!basis.isError}
        error={basis.error}
        step="model"
        currentRef={currentRef}
      />
    );
  const { blocked, commit, coverage, documents, others } = basis.data;
  const running = made?.state === "running" && made.id !== undefined;
  const notice = noticeOf(documents, t, locale);
  let form: ReactNode;
  if (running) {
    form = (
      <Panel bodyClassName="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="status" className="m-0 font-semibold text-base">
          {t("testCases.run.running")}
        </p>
        <p className="m-0 text-sm text-text-2">{t("testCases.run.help")}</p>
        <Button disabled={discard.isPending} onClick={() => discard.mutate(made.id)}>
          {t("documents.aiDraft.running.stop")}
        </Button>
        {discard.isError && failed(discard.error, "again")}
        {draft.isError && !isGone && failed(draft.error)}
      </Panel>
    );
  } else if (coverage.steps === 0) {
    form = (
      <Panel>
        <PanelMessage>{t("testCases.page.noSteps")}</PanelMessage>
      </Panel>
    );
  } else {
    form = (
      <>
        {made?.state === "failed" && made.failure !== null && !start.isPending && (
          <Note>
            <b className="text-text">{t("testCases.run.failed")}</b>{" "}
            {testCaseFailure(t, made.failure)}
          </Note>
        )}
        {others.length > 0 && (
          <Note>
            {t("testCases.run.others")}{" "}
            {others.map((other, index) => (
              <Fragment key={other.id}>
                {index > 0 && ", "}
                <Link
                  to="/r/$ref/instructions/test-cases"
                  params={{ ref: other.ref }}
                  search={{ process: other.process }}
                >
                  {nameOf(compiled.model, other.process)}
                  {other.ref !== currentRef && ` (${refDisplayName(other.ref)})`}
                </Link>
              </Fragment>
            ))}
          </Note>
        )}
        <AiNotice
          sent={notice.sent}
          leftOut={notice.leftOut}
          confirm={t("testCases.notice.confirm")}
          confirmed={confirmed}
          disabled={start.isPending || blocked !== null}
          onConfirm={(isConfirmed) => setConfirmedAt(isConfirmed ? commit : undefined)}
        />
        {start.isError && failed(start.error, "page")}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {(blocked !== null || !confirmed) && (
            <span id="test-cases-start" className="text-[13px] text-text-3">
              {blocked === null
                ? t("testCases.run.needs")
                : t(`documents.aiDraft.blocked.${blocked}`)}
            </span>
          )}
          <Button
            variant="primary"
            disabled={blocked !== null || !confirmed || start.isPending || basis.isFetching}
            aria-describedby={blocked !== null || !confirmed ? "test-cases-start" : undefined}
            onClick={() => start.mutate({ commit, documents })}
          >
            {t(start.isPending ? "documents.aiDraft.starting" : "testCases.run.start")}
          </Button>
        </div>
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {coverage.steps > 0 && <OpenSteps coverage={coverage} model={compiled.model} />}
      {form}
      {dialogs}
    </div>
  );
}
