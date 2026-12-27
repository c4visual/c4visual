/**
 * „Word-Dateien einbringen“ (`/r/$ref/instructions/import`, #564): up to 50 Word files become documents in one go. The
 * table says what each becomes and what of it is lost; saving makes change proposals, for an Expert as well.
 */
import { hasRole, ROUTES, routeUrl, WORD_IMPORT_LIMITS, WritableRef } from "@c4visual/api-contract";

import { useQuery } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { FileUpIcon } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { LeaveDialog } from "../../components/leave-dialog";
import { PageHeader } from "../../components/shell/page-header";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useRefs, useSession } from "../../lib/api";
import { DocumentMarkdown } from "../documents/document-markdown";
import { useDepartmentAccess } from "../documents/link-document-dialog";
import { fieldClass, LABEL } from "../edit/fields";
import { type Compiled, useCompiled } from "../views/compiled";
import { Panel, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { proposedDocumentsQuery } from "./queries";
import {
  departmentChoices,
  type ImportRow,
  isIncomplete,
  openProposalsOf,
  replacements,
  savedRow,
  systemChoices,
} from "./rows";
import { type SentImport, useWordImport } from "./use-word-import";
import { BulkBar, kindsOf, LostList, ProblemText, WordImportTable } from "./word-import-table";

/** What the file picker offers; the server decides what it can read. */
const ACCEPT = ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The departments the user may bring documents in for here; empty: the page and its button are not for them. */
export function useImportDepartments(currentRef: string, compiled: Compiled | undefined) {
  const { locale } = useLocale();
  const access = useDepartmentAccess(currentRef);
  const session = useSession().data;
  const writable = WritableRef.safeParse(currentRef).success;
  const expert = session?.role != null && hasRole(session.role, "expert");
  const departments = useMemo(
    () =>
      compiled === undefined || !writable
        ? []
        : departmentChoices(
            compiled.model,
            (department) => access(department) !== undefined,
            locale,
          ),
    [compiled, writable, access, locale],
  );
  return { departments, expert, writable };
}

/** The button on „Anleitungen“ that opens the page. */
export function WordImportButton(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
}) {
  const { t } = useTranslation();
  const { departments } = useImportDepartments(props.currentRef, props.compiled);
  if (departments.length === 0) return null;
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
  const { departments, writable } = useImportDepartments(currentRef, compiled.data);
  // What was there when the page opened: a save that refetches the model must not take the table away.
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
          <WordImport currentRef={currentRef} compiled={compiled.data} />
        ))}
    </>
  );
}

function WordImport(props: { readonly currentRef: string; readonly compiled: Compiled }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { currentRef, compiled } = props;
  const { departments, expert } = useImportDepartments(currentRef, compiled);
  const work = useWordImport();
  const { rows, saving } = work;
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [previewed, setPreviewed] = useState<ImportRow>();
  const picker = useRef<HTMLInputElement>(null);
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
    shouldBlockFn: ({ current, next }) => rows.length > 0 && current.pathname !== next.pathname,
    enableBeforeUnload: () => rows.length > 0,
    withResolver: true,
  });

  const [only] = departments;
  const choose = (files: FileList | null) => {
    const list = [...(files ?? [])];
    // The same file again is a new choice.
    if (picker.current !== null) picker.current.value = "";
    if (list.length > 0) work.add(list, departments.length === 1 && only ? only.key : "");
  };
  const remove = (keys: ReadonlySet<string>) => {
    work.remove(keys);
    setMarked(new Set([...marked].filter((key) => !keys.has(key))));
  };
  const save = () => {
    const files = ready.flatMap((row) => savedRow(row, replaced.get(row.key)) ?? []);
    setMarked(new Set());
    void work.save({ target: currentRef, base: compiled.commit, locale, files });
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
        {work.leftOut.length > 0 && (
          <DialogNote role="alert">
            {t("wordImport.page.tooMany", {
              max: WORD_IMPORT_LIMITS.files,
              names: work.leftOut.join(", "),
            })}
          </DialogNote>
        )}
      </Panel>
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
          <WordImportTable
            currentRef={currentRef}
            compiled={compiled}
            rows={rows}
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
                {t("wordImport.page.save", { count: ready.length })}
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
        open={blocker.status === "blocked"}
        title={t("wordImport.page.leaveTitle")}
        description={t("wordImport.page.leaveText")}
        leaveLabel={t("wordImport.page.leave")}
        keepLabel={t("wordImport.page.keep")}
        onLeave={() => {
          work.discard();
          blocker.proceed?.();
        }}
        onKeep={() => blocker.reset?.()}
      />
    </div>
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
      <DialogContent className="flex max-h-[calc(100dvh-32px)] w-[860px] flex-col">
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
