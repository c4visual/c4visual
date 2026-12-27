/**
 * „Word-Dateien einbringen“ (`/r/$ref/instructions/import`, #564): up to 50 Word files become documents in one go. The
 * table says what each becomes and what of it is lost; saving makes change proposals, for an Expert as well.
 */
import {
  hasRole,
  ROUTES,
  routeUrl,
  type Session,
  WORD_IMPORT_LIMITS,
  WritableRef,
} from "@c4visual/api-contract";

import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { FileUpIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useRefs, useSession } from "../../lib/api";
import { type SignOutGuard, useSignOutGuard } from "../../lib/drafts-context";
import { wordWritingHelp } from "../../lib/help";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { DocumentMarkdown } from "../documents/document-markdown";
import { fieldClass, LABEL } from "../edit/fields";
import { type HeldSession, useHeldSession } from "../process-edit/held-session";
import { SessionEndedNote } from "../process-edit/page-notes";
import { type Compiled, useCompiled } from "../views/compiled";
import { Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { proposedDocumentsQuery } from "./queries";
import {
  type DepartmentOption,
  departmentChoices,
  type ImportRow,
  isIncomplete,
  openProposalsOf,
  replacements,
  savedRow,
  shownNames,
  systemChoices,
} from "./rows";
import { type SentImport, useWordImport } from "./use-word-import";
import { BulkBar, kindsOf, LostList, ProblemText, WordImportTable } from "./word-import-table";

/** What the file picker offers; the server decides what it can read. */
const ACCEPT = ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * The departments the user may bring documents in for here, by role and scope; empty: the page is not for them. The
 * page follows the role, whatever mode shows it: changing the mode must not take a filled table away.
 */
function useImportDepartments(
  currentRef: string,
  compiled: Compiled | undefined,
  session: Session | undefined,
) {
  const { locale } = useLocale();
  const writable = WritableRef.safeParse(currentRef).success;
  const role = session?.role ?? undefined;
  const expert = role !== undefined && hasRole(role, "expert");
  const scope = session?.departments;
  const departments = useMemo(() => {
    if (compiled === undefined || !writable || role === undefined || !hasRole(role, "keyuser")) {
      return [];
    }
    return departmentChoices(
      compiled.model,
      (department) => expert || scope?.includes(department) === true,
      locale,
    );
  }, [compiled, writable, role, expert, scope, locale]);
  return { departments, expert, writable };
}

/** The button on „Anleitungen“ that opens the page. */
export function WordImportButton(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const { departments } = useImportDepartments(props.currentRef, props.compiled, session);
  if (departments.length === 0 || !showsEditEntries(audience)) return null;
  return (
    <Button asChild>
      <Link to="/r/$ref/instructions/import" params={{ ref: props.currentRef }}>
        <FileUpIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        {t("wordImport.page.action")}
      </Link>
    </Button>
  );
}

export function WordImportPage({ currentRef }: { readonly currentRef: string }) {
  const { t } = useTranslation();
  const compiled = useCompiled(currentRef);
  // Files in the table: then a session that ends does not take them away (`useHeldSession`).
  const working = useRef(false);
  const held = useHeldSession(working);
  const { departments, expert, writable } = useImportDepartments(
    currentRef,
    compiled.data,
    held.session,
  );
  return (
    <>
      <PageHeader
        eyebrow={t("nav.instructions")}
        title={t("wordImport.page.title")}
        subtitle={t("wordImport.page.subtitle")}
      />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined &&
        (departments.length === 0 ? (
          <Panel>
            <PanelMessage>
              {t(writable ? "wordImport.page.notAllowed" : "wordImport.page.notHere")}
            </PanelMessage>
          </Panel>
        ) : (
          <WordImport
            currentRef={currentRef}
            compiled={compiled.data}
            departments={departments}
            expert={expert}
            held={held}
            working={working}
          />
        ))}
    </>
  );
}

function WordImport(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly departments: readonly DepartmentOption[];
  readonly expert: boolean;
  readonly held: HeldSession;
  readonly working: { current: boolean };
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, compiled, departments, expert, held } = props;
  const work = useWordImport();
  const { rows, saving } = work;
  props.working.current = rows.length > 0;
  const names = useMemo(() => shownNames(rows), [rows]);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [previewed, setPreviewed] = useState<ImportRow>();
  const picker = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLDivElement>(null);
  // The row whose button gets the focus of one that is gone; `null`: none is left.
  const focusNext = useRef<string | null>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: after the rows were drawn anew
  useEffect(() => {
    const next = focusNext.current;
    if (next === undefined) return;
    focusNext.current = undefined;
    const button =
      next === null
        ? null
        : table.current?.querySelector<HTMLElement>(`[data-file="${next}"] [data-remove]`);
    (button ?? chooser.current)?.focus();
  }, [rows]);
  const choices = useMemo(
    () => ({
      departments,
      systems: expert ? systemChoices(compiled.model, locale) : [],
      kinds: kindsOf(expert),
    }),
    [departments, expert, compiled.model, locale],
  );
  const proposed = useQuery({ ...proposedDocumentsQuery(currentRef), enabled: rows.length > 0 });
  const replaced = useMemo(() => replacements(compiled.model, rows), [compiled.model, rows]);
  const inProposals = useMemo(
    () =>
      new Map(
        rows.map((row) => [
          row.key,
          openProposalsOf(row, replaced.get(row.key), proposed.data?.documents ?? []),
        ]),
      ),
    [rows, replaced, proposed.data],
  );

  const readable = rows.filter(({ state }) => state !== "failed");
  const reading = rows.filter(({ state }) => state === "waiting" || state === "reading").length;
  const incomplete = readable.filter(isIncomplete).length;
  const ready = rows.filter(({ state }) => state === "ready");
  const busy = saving !== undefined;
  const markedRows = rows.filter(({ key }) => marked.has(key));

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      rows.length > 0 && !signedOut.current && current.pathname !== next.pathname,
    enableBeforeUnload: () => rows.length > 0,
    withResolver: true,
  });

  // Signing out asks as leaving does; then nothing more is asked.
  const signedOut = useRef(false);
  const [signingOut, setSigningOut] = useState<(leave: boolean) => void>();
  const hasRows = rows.length > 0;
  const { discard, resume } = work;
  const guard = useMemo(
    (): SignOutGuard | undefined =>
      hasRows
        ? {
            confirm: () => new Promise<boolean>((resolve) => setSigningOut(() => resolve)),
            release: () => {
              signedOut.current = true;
            },
            failed: resume,
          }
        : undefined,
    [hasRows, resume],
  );
  useSignOutGuard(guard);

  const [only] = departments;
  const choose = (files: FileList | null) => {
    const list = [...(files ?? [])];
    // The same file again is a new choice.
    if (picker.current !== null) picker.current.value = "";
    if (list.length > 0) work.add(list, departments.length === 1 && only ? only.key : "");
  };
  const remove = (keys: ReadonlySet<string>) => {
    const last = rows.findLastIndex(({ key }) => keys.has(key));
    const next =
      rows.slice(last + 1).find(({ key }) => !keys.has(key)) ??
      rows.findLast(({ key }) => !keys.has(key));
    focusNext.current = next?.key ?? null;
    work.remove(keys);
    setMarked(new Set([...marked].filter((key) => !keys.has(key))));
  };
  const save = () => {
    const files = ready.flatMap((row) => savedRow(row, replaced.get(row.key)) ?? []);
    setMarked(new Set());
    const request = { target: currentRef, base: compiled.commit, locale, files };
    // After the session ended: the person may be signed in again by now, in another tab.
    void (held.lost ? held.check() : Promise.resolve()).then(() => work.save(request));
  };
  const leaving = blocker.status === "blocked" || signingOut !== undefined;
  const ended = held.ended && signingOut === undefined;
  const leave = () => {
    if (!ended) discard();
    if (signingOut === undefined) {
      if (held.lost) held.release();
      blocker.proceed?.();
      return;
    }
    signingOut(true);
    setSigningOut(undefined);
  };
  const stay = () => {
    if (signingOut === undefined) return blocker.reset?.();
    signingOut(false);
    setSigningOut(undefined);
  };

  return (
    <div className="flex flex-col gap-4">
      {work.sent !== undefined && !busy && (
        <Sent currentRef={currentRef} sent={work.sent} rest={ready.length} />
      )}
      <Panel bodyClassName="flex flex-col gap-4 px-[18px] py-4">
        <Target currentRef={currentRef} fixed={rows.length > 0} />
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={picker}
            type="file"
            multiple
            accept={ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            data-word-files=""
            onChange={(event) => choose(event.currentTarget.files)}
          />
          <Button
            ref={chooser}
            variant={rows.length === 0 ? "primary" : "secondary"}
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <FileUpIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
            {t(rows.length === 0 ? "wordImport.page.choose" : "wordImport.page.chooseMore")}
          </Button>
          <span className="text-[13px] text-text-3">
            {t("wordImport.page.limits", { files: WORD_IMPORT_LIMITS.files })}
          </span>
          <span role="status" className="text-[13px] text-text-2">
            {reading > 0 &&
              t("wordImport.page.reading", { done: rows.length - reading, count: rows.length })}
          </span>
        </div>
        <WritingHelp />
        {work.leftOut.length > 0 && (
          <DialogNote role="alert">
            {t("wordImport.page.tooMany", {
              max: WORD_IMPORT_LIMITS.files,
              names: work.leftOut.join(", "),
            })}
          </DialogNote>
        )}
      </Panel>
      {held.ended && rows.length > 0 && (
        <SessionEndedNote text={t("wordImport.save.sessionEnded")} />
      )}
      {rows.length > 0 && (
        <Panel>
          {markedRows.length > 0 && (
            <BulkBar
              rows={markedRows}
              choices={choices}
              busy={busy}
              onApply={(next) => {
                for (const { key } of markedRows)
                  work.change(key, (row) => ({ ...row, value: next(row.value) }));
              }}
              onRemove={() => remove(marked)}
            />
          )}
          <div ref={table}>
            <WordImportTable
              currentRef={currentRef}
              compiled={compiled}
              rows={rows}
              names={names}
              choices={choices}
              marked={marked}
              onMark={setMarked}
              replacements={replaced}
              openProposals={inProposals}
              busy={busy}
              onChange={work.change}
              onPreview={setPreviewed}
              onRemove={remove}
            />
          </div>
          <div className="flex flex-col gap-3 border-border border-t px-[18px] py-4">
            <DialogNote>{t("wordImport.page.privacy")}</DialogNote>
            {work.problem !== undefined && (
              <DialogNote role="alert">
                <ProblemText problem={work.problem} />
              </DialogNote>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                disabled={busy || reading > 0 || incomplete > 0 || ready.length === 0}
                onClick={save}
              >
                {t("wordImport.page.save", { count: readable.length })}
              </Button>
              <span role="status" className="flex-[1_1_320px] text-[13px] text-text-3">
                {saving !== undefined
                  ? t("wordImport.page.saving", { ...saving })
                  : incomplete > 0
                    ? t("wordImport.page.missing", { count: incomplete })
                    : t("wordImport.page.saveHelp")}
              </span>
            </div>
          </div>
        </Panel>
      )}
      {previewed?.file !== undefined && work.importId !== undefined && (
        <Preview
          wordImport={work.importId}
          name={previewed.fileName}
          file={previewed.file}
          onClose={() => setPreviewed(undefined)}
        />
      )}
      <LeaveDialog
        open={leaving}
        title={t(ended ? "wordImport.page.sessionTitle" : "wordImport.page.leaveTitle")}
        description={t(
          ended
            ? "wordImport.page.sessionText"
            : busy
              ? "wordImport.page.leaveSaving"
              : "wordImport.page.leaveText",
        )}
        leaveLabel={t(ended ? "wordImport.page.sessionLeave" : "wordImport.page.leave")}
        keepLabel={t("wordImport.page.keep")}
        onLeave={leave}
        onKeep={stay}
      />
    </div>
  );
}

/** For who writes a new instruction: the Word template and the one-page guide. */
function WritingHelp() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { guide, template } = wordWritingHelp(locale);
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-text-3">
      {t("wordImport.page.writing")}
      <a href={template} download className="text-accent underline">
        {t("wordImport.page.template")}
      </a>
      <a href={guide} target="_blank" rel="noopener noreferrer" className="text-accent underline">
        {t("wordImport.page.guide")}
      </a>
    </p>
  );
}

/** The version the documents go into: the one that is open, to be changed while no file is chosen. */
function Target(props: { readonly currentRef: string; readonly fixed: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useRefNavigation();
  const refs = useRefs().data?.refs ?? [];
  const names = refs.map(({ name }) => name).filter((name) => WritableRef.safeParse(name).success);
  return (
    <div className="flex max-w-[420px] flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {t("wordImport.page.target")}
      </label>
      <select
        id={id}
        value={props.currentRef}
        disabled={props.fixed}
        aria-describedby={props.fixed ? `${id}-help` : undefined}
        onChange={(event) => navigate(event.currentTarget.value)}
        className={fieldClass(undefined, "min-h-10 px-2.5 font-mono")}
      >
        {[...new Set([props.currentRef, ...names])].map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {props.fixed && (
        <span id={`${id}-help`} className="text-text-3 text-xs leading-[18px]">
          {t("wordImport.page.targetFixed")}
        </span>
      )}
    </div>
  );
}

/** What was sent, and the way to it. */
function Sent(props: {
  readonly currentRef: string;
  readonly sent: SentImport;
  readonly rest: number;
}) {
  const { t } = useTranslation();
  const { sent, rest } = props;
  return (
    <section
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-surface px-[18px] py-4"
    >
      <div className="flex flex-[1_1_320px] flex-col gap-1 text-[13px] leading-[19px]">
        <p className="font-semibold text-base">
          {t("wordImport.page.sent", { count: sent.proposals.length })}
        </p>
        {sent.unchanged > 0 && <p>{t("wordImport.page.unchanged", { count: sent.unchanged })}</p>}
        {rest > 0 && <p>{t("wordImport.page.rest", { count: rest })}</p>}
      </div>
      {sent.proposals.length > 0 && (
        <Button asChild variant={rest === 0 ? "primary" : "secondary"}>
          <Link to="/r/$ref/review" params={{ ref: props.currentRef }} search={{ import: sent.id }}>
            {t("wordImport.page.open")}
          </Link>
        </Button>
      )}
    </section>
  );
}

/** The text of a file as the document will show it, with its pictures from the import. */
function Preview(props: {
  readonly wordImport: string;
  readonly name: string;
  readonly file: NonNullable<ImportRow["file"]>;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { wordImport, file } = props;
  const pictures = useMemo(
    () =>
      file.pictures.map((picture) => ({
        ...picture,
        state: "stored" as const,
        url: routeUrl(ROUTES.wordImportPicture, {
          params: { id: wordImport, hash: picture.hash },
        }),
      })),
    [file, wordImport],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex w-[860px] flex-col">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle className="break-all">{props.name}</DialogTitle>
          <DialogDescription className="mt-1">{t("wordImport.page.previewHelp")}</DialogDescription>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
          {file.lost.length > 0 && (
            <div className="rounded-lg bg-surface-subtle px-3 py-2.5">
              <p className="mb-1 font-semibold text-[13px]">{t("wordImport.page.column.lost")}</p>
              <LostList file={file} />
            </div>
          )}
          <DocumentMarkdown text={file.markdown} pictures={pictures} headingLevel={3} />
        </div>
        <div className="flex justify-end border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("wordImport.page.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
