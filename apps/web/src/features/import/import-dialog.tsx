import {
  type Area,
  type CommitImportRequest,
  type CommitImportResponse,
  type EditPreview,
  IMPORT_SHEET_KINDS,
  type ImportPreview,
  type ImportRowPreview,
  type ImportRowRef,
  type ImportSheetKind,
  LOCAL_IMPORT_SHEET_KINDS,
  type LocalImportSheetKind,
  type PreviewImportRequest,
  type ProposalSummary,
  type ProposeImportRequest,
  ROUTES,
} from "@c4visual/api-contract";
import type { LandscapeKey, OrgKey } from "@c4visual/model";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote, DialogSection } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import { diagnosticLabels } from "../diagnostics/render";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf } from "../views/names";
import { Chip, Segmented } from "../views/ui/panel";
import { changedPreview, type ImportProblem, importProblem, unknownOutcome } from "./errors";
import { IMPORT_ACCEPT, importFormat, readImportFile } from "./file";
import { ImportMovedDialog } from "./import-moved-dialog";
import {
  canToggle,
  changeValueText,
  hasTablesSheet,
  importProposalTitle,
  infoKey,
  issueKey,
  issueParams,
  isTaken,
  messageParams,
  rowRef,
  type SubmitBlock,
  sheetRows,
  submitBlock,
  type TableSystemOption,
  tableSystemOptions,
  withRowTaken,
} from "./rows";
import { fetchStarterFile, starterUrl, templateUrl } from "./templates";

/**
 * What the dialog starts with instead of an empty step 1: `starterCapabilities`, the starter
 * capability map, fetched and planned at once as a picked file.
 */
export type ImportStart = "starterCapabilities";

/** The file and choices every import request sends (the server is stateless, ADR-0032). */
interface ImportRequest {
  readonly file: PreviewImportRequest["file"];
  /** A CSV file's content kind, as the select chose it. */
  readonly content?: ImportSheetKind;
  /**
   * The system or container that fills the tables sheet's empty System cells, as
   * the preview's select "System der Tabellen" chose it; the catalog import's only.
   */
  readonly system?: LandscapeKey;
  /**
   * A department's import of local tools: the department chosen when the file was read. Its
   * preview, re-plans and proposal all go to this one, whatever the select shows later.
   */
  readonly department?: OrgKey;
}

type Step =
  | { readonly kind: "select" }
  | {
      readonly kind: "preview";
      readonly preview: ImportPreview;
      readonly request: ImportRequest;
      /** The rows the Expert unticked. */
      readonly excluded: readonly ImportRowRef[];
    }
  | { readonly kind: "done"; readonly result: CommitImportResponse }
  | { readonly kind: "proposed"; readonly proposal: ProposalSummary };

/** What a CSV file's first preview found: the content its headers name, and that preview. */
interface Detected {
  readonly content: ImportSheetKind | undefined;
  readonly preview: ImportPreview;
  readonly request: ImportRequest;
}

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted";

/**
 * The body of a request: the file, the content kind, the unticked rows and the tables sheet's
 * system (each left out when none). A department goes only into `localBody`.
 */
function requestBody(request: ImportRequest, excluded: readonly ImportRowRef[]) {
  return {
    file: request.file,
    ...(request.content === undefined ? {} : { content: request.content }),
    ...(excluded.length === 0 ? {} : { excludedRows: [...excluded] }),
    ...(request.system === undefined ? {} : { system: request.system }),
  };
}

/** A content kind a department's import of local tools reads; `undefined` otherwise. */
function localContent(content: ImportSheetKind | undefined): LocalImportSheetKind | undefined {
  return (LOCAL_IMPORT_SHEET_KINDS as readonly string[]).includes(content ?? "")
    ? (content as LocalImportSheetKind)
    : undefined;
}

/**
 * The body of a department's import request: the catalog import's body with the
 * department, and only a content kind the local import reads; never a system (the catalog
 * import's only).
 */
function localBody<
  B extends { readonly content?: ImportSheetKind; readonly system?: LandscapeKey | undefined },
>(body: B, department: OrgKey) {
  const { content, system: _system, ...rest } = body;
  const kind = localContent(content);
  return { ...rest, ...(kind === undefined ? {} : { content: kind }), department };
}

/**
 * "Aus Tabelle übernehmen" (ADR-0032): an 800px dialog with the
 * upload dialog's header and footer. Step 1 picks a workbook or `.csv` file (for a CSV a select
 * "Inhalt", preselected from its headers by a first preview) and offers the templates. Step 2
 * "Vorschau" shows one tab per content sheet with its row count, a table Zeile · ID · Name · Aktion
 * · Details with an "übernehmen" checkbox per row (unticking re-plans), then the findings delta.
 * The footer names the operations, the ref and the head, and offers "Übernehmen" (one commit) and
 * "Als Vorschlag speichern"; both are disabled with a 12px reason while the plan introduces an
 * error, plans nothing or plans more than the import's limit. A moved head opens the "ref moved"
 * dialog with the new preview. The content (and its state) is mounted only while it is open.
 *
 * A preview with a tables sheet (a filtered schema list) offers above the rows the
 * select "System der Tabellen": a catalog system or container that fills the sheet's empty System
 * cells, so a raw `INFORMATION_SCHEMA` export needs no System column. Choosing re-plans, as
 * unticking does, and the commit or proposal sends the same system.
 *
 * On a `main` without a commit (an empty install) the same screens start the workspace:
 * the templates hold the columns only, the preview's first note says that the import becomes the
 * first commit with `c4visual.json` and the company (`new_workspace`), the footer reads "N
 * Änderungen als erster Stand von main" and offers "Übernehmen" alone.
 *
 * With `departments` (a KeyUser's) the same screens import a department's local tools:
 * "Lokale Werkzeuge aus Tabelle übernehmen", a select "Abteilung" when there are several, the
 * content Systeme or Schnittstellen, the columns it reads instead of the catalog's template, and
 * only "Als Vorschlag speichern" (a department's import is always a proposal).
 *
 * With `start` (the capability map's "Standard-Fähigkeitenlandkarte für die Fertigung
 * hinzufügen") step 1 holds the starter capability map, fetched from the template route, and
 * goes on to its preview at once; from there everything is as for a picked file.
 */
export function ImportDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly currentRef: string;
  readonly departments?: readonly OrgKey[];
  readonly start?: ImportStart;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[800px] flex-col">
        <ImportFlow
          currentRef={props.currentRef}
          departments={props.departments}
          start={props.start}
          onClose={() => props.onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function ImportFlow(props: {
  readonly currentRef: string;
  readonly departments: readonly OrgKey[] | undefined;
  readonly start: ImportStart | undefined;
  readonly onClose: () => void;
}) {
  const { currentRef, onClose, departments } = props;
  const { t } = useTranslation();
  const { locale } = useLocale();
  const queryClient = useQueryClient();
  const model = useCompiled(currentRef).data?.model;
  const local = departments !== undefined;
  const [department, setDepartment] = useState<OrgKey | undefined>(departments?.[0]);
  const departmentName = (key: OrgKey) => (model === undefined ? dslPath(key) : nameOf(model, key));
  const problemOf = (error: unknown) =>
    importProblem(
      error,
      currentRef,
      local && department !== undefined ? departmentName(department) : undefined,
    );

  const [file, setFile] = useState<File | undefined>(undefined);
  const [content, setContent] = useState<ImportSheetKind | undefined>(undefined);
  const [detected, setDetected] = useState<Detected | undefined>(undefined);
  const [detecting, setDetecting] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "select" });
  const [problem, setProblem] = useState<ImportProblem | null>(null);
  const [moved, setMoved] = useState<ImportPreview | undefined>(undefined);
  // The latest pick and the latest re-plan: an older answer is dropped.
  const pickSeq = useRef(0);
  const planSeq = useRef(0);

  // A department's requests go to the department of their `ImportRequest`, never to the one the
  // select shows when they are sent.
  const preview = useMutation({
    mutationFn: (input: {
      readonly request: ImportRequest;
      readonly excluded: readonly ImportRowRef[];
    }) => {
      const body: PreviewImportRequest = requestBody(input.request, input.excluded);
      const to = input.request.department;
      return to !== undefined
        ? callApi(ROUTES.previewLocalImport, {
            params: { ref: currentRef },
            body: localBody(body, to),
          })
        : callApi(ROUTES.previewImport, { params: { ref: currentRef }, body });
    },
  });
  const commit = useMutation({
    mutationFn: (body: CommitImportRequest) =>
      callApi(ROUTES.commitImport, { params: { ref: currentRef }, body }),
  });
  const propose = useMutation({
    mutationFn: (input: { readonly body: ProposeImportRequest; readonly department?: OrgKey }) =>
      input.department !== undefined
        ? callApi(ROUTES.proposeLocalImport, {
            params: { ref: currentRef },
            body: localBody(input.body, input.department),
          })
        : callApi(ROUTES.proposeImport, { params: { ref: currentRef }, body: input.body }),
  });
  const busy = detecting || preview.isPending || commit.isPending || propose.isPending;

  // Each step replaces the buttons that started it: move the focus into the new step.
  const body = useRef<HTMLDivElement>(null);
  const shown = step.kind;
  const firstStep = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step kind changes
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    body.current?.focus();
  }, [shown]);

  const format = file === undefined ? undefined : importFormat(file.name);

  /** A request for a file read now: in a department's import, with the department chosen now. */
  const fileRequest = (data: ImportRequest["file"]): ImportRequest =>
    local && department !== undefined ? { file: data, department } : { file: data };

  /** A picked file: a CSV file is previewed at once, so the select shows what its headers name. */
  const pick = async (picked: File | undefined) => {
    const seq = ++pickSeq.current;
    setProblem(null);
    setFile(picked);
    setContent(undefined);
    setDetected(undefined);
    // An earlier pick's detection or the starter's load may still run: their answers are
    // dropped, so this pick alone decides whether anything is being checked.
    setDetecting(false);
    if (picked === undefined) return;
    if (picked.size === 0) {
      setProblem({ key: "import.errors.empty", params: {}, replan: false });
      return;
    }
    if (importFormat(picked.name) !== "csv") return;
    setDetecting(true);
    try {
      const request = fileRequest(await readImportFile(picked));
      const answer = await preview.mutateAsync({ request, excluded: [] });
      if (seq !== pickSeq.current) return;
      const kind = answer.sheets[0]?.kind;
      setContent(kind);
      setDetected({ content: kind, preview: answer, request });
    } catch (error) {
      if (seq === pickSeq.current) setProblem(problemOf(error));
    } finally {
      if (seq === pickSeq.current) setDetecting(false);
    }
  };

  const validate = async () => {
    if (file === undefined || file.size === 0) return;
    // Another pick (or department) while this check runs: its answer is dropped.
    const seq = pickSeq.current;
    setProblem(null);
    // The CSV file's first preview already is the answer for the kind its headers name.
    if (detected !== undefined && content === detected.content) {
      setStep({
        kind: "preview",
        preview: detected.preview,
        request: { ...detected.request, ...(content === undefined ? {} : { content }) },
        excluded: [],
      });
      return;
    }
    try {
      const request: ImportRequest = {
        ...(detected?.request ?? fileRequest(await readImportFile(file))),
        ...(format === "csv" && content !== undefined ? { content } : {}),
      };
      const answer = await preview.mutateAsync({ request, excluded: [] });
      if (seq === pickSeq.current) {
        setStep({ kind: "preview", preview: answer, request, excluded: [] });
      }
    } catch (error) {
      if (seq === pickSeq.current) setProblem(problemOf(error));
    }
  };

  // The starter capability map: fetched once when the dialog opens, then planned as a
  // picked `.xlsx` (no content select). A failure is step 1's note; the file picker stays.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, when the dialog opens
  useEffect(() => {
    if (props.start !== "starterCapabilities") return;
    const seq = ++pickSeq.current;
    setDetecting(true);
    void (async () => {
      try {
        const starter = await fetchStarterFile(currentRef, locale);
        if (seq !== pickSeq.current) return;
        setFile(starter);
        const request = fileRequest(await readImportFile(starter));
        const answer = await preview.mutateAsync({ request, excluded: [] });
        if (seq === pickSeq.current) {
          setStep({ kind: "preview", preview: answer, request, excluded: [] });
        }
      } catch (error) {
        if (seq === pickSeq.current) setProblem(problemOf(error));
      } finally {
        if (seq === pickSeq.current) setDetecting(false);
      }
    })();
  }, []);

  /**
   * Plans the file again with these unticked rows (or again on the head: "Erneut prüfen"), or with
   * another system for the tables sheet (`request`).
   */
  const replan = async (
    current: Extract<Step, { kind: "preview" }>,
    excluded: readonly ImportRowRef[],
    request: ImportRequest = current.request,
  ) => {
    const seq = ++planSeq.current;
    setProblem(null);
    try {
      const answer = await preview.mutateAsync({ request, excluded });
      if (seq === planSeq.current) setStep({ ...current, request, preview: answer, excluded });
    } catch (error) {
      if (seq === planSeq.current) setProblem(problemOf(error));
    }
  };

  const confirm = async (current: Extract<Step, { kind: "preview" }>) => {
    const plan = current.preview.plan;
    if (plan === null) return;
    setProblem(null);
    try {
      const result = await commit.mutateAsync({
        ...requestBody(current.request, current.excluded),
        expectedHead: current.preview.baseCommit,
        planHash: plan.planHash,
      });
      // The branch moved: everything compiled at it and the ref list (its commit) are stale.
      void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      setStep({ kind: "done", result });
    } catch (error) {
      const next = changedPreview(error);
      if (next === undefined) {
        setProblem(unknownOutcome(error, currentRef, "commit") ?? problemOf(error));
      } else setMoved(next);
    }
  };

  const sendProposal = async (current: Extract<Step, { kind: "preview" }>) => {
    const base = current.preview.baseCommit;
    // An empty main has nothing to propose onto; the footer offers no proposal then.
    if (base === null) return;
    setProblem(null);
    try {
      const department = current.request.department;
      const proposal = await propose.mutateAsync({
        body: {
          ...requestBody(current.request, current.excluded),
          base,
          title: importProposalTitle(
            t("import.dialog.proposalTitle", { file: current.request.file.name }),
          ),
        },
        ...(department === undefined ? {} : { department }),
      });
      // A new proposal is a new branch (the ref list) and a new entry of the proposal lists.
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      setStep({ kind: "proposed", proposal });
    } catch (error) {
      setProblem(unknownOutcome(error, currentRef, "propose") ?? problemOf(error));
    }
  };

  const back = () => {
    planSeq.current += 1;
    setProblem(null);
    setStep({ kind: "select" });
  };

  /** Another system for the tables sheet: the same rows, planned again with it. */
  const chooseSystem = (
    current: Extract<Step, { kind: "preview" }>,
    system: LandscapeKey | undefined,
  ) => {
    const { system: _previous, ...rest } = current.request;
    void replan(current, current.excluded, system === undefined ? rest : { ...rest, system });
  };

  /** Another department: a CSV file's first preview was planned for the one before. */
  const chooseDepartment = (next: OrgKey) => {
    pickSeq.current += 1;
    setDepartment(next);
    setDetected(undefined);
    setDetecting(false);
    setProblem(null);
  };

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{local ? t("import.local.title") : t("import.dialog.title")}</DialogTitle>
        <DialogDescription className="mt-1">
          {local && department !== undefined
            ? t("import.local.description", {
                ref: currentRef,
                department: departmentName(department),
              })
            : t("import.dialog.description", { ref: currentRef })}
        </DialogDescription>
      </div>
      <div
        ref={body}
        tabIndex={-1}
        className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4 outline-none"
      >
        {step.kind === "select" && (
          <SelectStep
            currentRef={currentRef}
            local={
              departments === undefined || department === undefined
                ? undefined
                : {
                    departments: departments.map((key) => ({
                      key,
                      name: departmentName(key),
                    })),
                    department,
                    onDepartment: chooseDepartment,
                  }
            }
            file={file}
            csv={format === "csv"}
            content={content}
            detecting={detecting}
            busy={busy}
            onFile={(picked) => void pick(picked)}
            onContent={setContent}
          />
        )}
        {step.kind === "preview" && (
          <PreviewStep
            step={step}
            refName={currentRef}
            model={model}
            replanning={preview.isPending}
            disabled={busy}
            namesSystem={!local}
            onTake={(row, take) =>
              void replan(step, withRowTaken(step.excluded, rowRef(row), take))
            }
            onSystem={(system) => chooseSystem(step, system)}
          />
        )}
        {step.kind === "done" && (
          <div role="status" className="flex flex-col items-start gap-2">
            <Chip tone="ok">{t("import.dialog.done.title")}</Chip>
            <p className="text-sm text-text-2">
              {t("import.dialog.done.description", {
                count: step.result.operations,
                ref: step.result.ref,
                commit: shortCommit(step.result.commit),
              })}
            </p>
          </div>
        )}
        {step.kind === "proposed" && (
          <div role="status" className="flex flex-col items-start gap-2">
            <Chip tone="ok">{t("import.dialog.sent.title")}</Chip>
            <p className="text-sm text-text-2">
              {t("import.dialog.sent.description", {
                number: step.proposal.number,
                title: step.proposal.title,
              })}
            </p>
          </div>
        )}
      </div>
      {/* Beside the scrolled rows, not at their end: nobody would see it under a long list. */}
      {problem !== null && (
        <div className="px-[18px] pt-1 pb-3">
          <DialogNote className="leading-normal" role="alert">
            {t(problem.key, problem.params)}
          </DialogNote>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
        {step.kind === "select" && (
          <>
            <Button onClick={onClose}>{t("import.dialog.cancel")}</Button>
            <Button
              variant="primary"
              disabled={file === undefined || file.size === 0 || busy}
              onClick={() => void validate()}
            >
              {busy ? t("import.dialog.validating") : t("import.dialog.validate")}
            </Button>
          </>
        )}
        {step.kind === "preview" && (
          <PreviewFooter
            step={step}
            currentRef={currentRef}
            local={local}
            problem={problem}
            busy={busy}
            committing={commit.isPending}
            proposing={propose.isPending}
            onBack={back}
            onReplan={() => void replan(step, step.excluded)}
            onCommit={() => void confirm(step)}
            onPropose={() => void sendProposal(step)}
          />
        )}
        {step.kind === "done" && (
          <Button variant="primary" onClick={onClose}>
            {t("import.dialog.close")}
          </Button>
        )}
        {step.kind === "proposed" && (
          <>
            <Button onClick={onClose}>{t("import.dialog.close")}</Button>
            <Button variant="primary" asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: currentRef, number: String(step.proposal.number) }}
                onClick={onClose}
              >
                {t("import.dialog.sent.open")}
              </Link>
            </Button>
          </>
        )}
      </div>
      <ImportMovedDialog
        currentRef={currentRef}
        previous={step.kind === "preview" ? step.preview : undefined}
        next={moved}
        onCancel={() => {
          setMoved(undefined);
          setProblem({
            key: "import.errors.refChanged",
            params: { ref: currentRef },
            replan: true,
          });
        }}
        onUpdate={(next) => {
          setMoved(undefined);
          setProblem(null);
          if (step.kind === "preview") setStep({ ...step, preview: next });
        }}
      />
    </>
  );
}

/**
 * Step 1: the file ("Datei auswählen", ".xlsx, .xls, .ods oder .csv"), for a CSV file the select "Inhalt"
 * (preselected from its headers), and "Vorlage herunterladen (.xlsx · .csv)" (filled
 * with the ref's catalog).
 */
function SelectStep(props: {
  readonly currentRef: string;
  /** A department's import of local tools: its departments and the chosen one. */
  readonly local:
    | {
        readonly departments: readonly { readonly key: OrgKey; readonly name: string }[];
        readonly department: OrgKey;
        readonly onDepartment: (department: OrgKey) => void;
      }
    | undefined;
  readonly file: File | undefined;
  readonly csv: boolean;
  readonly content: ImportSheetKind | undefined;
  readonly detecting: boolean;
  /** A check runs: the department stays the one its file was read for. */
  readonly busy: boolean;
  readonly onFile: (file: File | undefined) => void;
  readonly onContent: (content: ImportSheetKind | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const csvContent = props.content ?? "systems";
  const { local } = props;
  const areas = useAreas(props.currentRef);
  const contentOrder = CONTENT_ORDER.filter(
    (kind) =>
      (local === undefined || localContent(kind) !== undefined) &&
      // What a chosen file holds stays named, whatever is switched off (ADR-0055).
      (areas.isOn(areaOfSheet(kind)) || kind === props.content),
  );
  return (
    <>
      {local !== undefined && local.departments.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-department`} className="font-medium text-[13px]">
            {t("import.local.department")}
          </label>
          <select
            id={`${id}-department`}
            value={local.department}
            disabled={props.busy}
            onChange={(event) => {
              const chosen = local.departments.find(
                (item) => item.key === event.currentTarget.value,
              );
              if (chosen !== undefined) local.onDepartment(chosen.key);
            }}
            className={cn(INPUT, "self-start text-[13px]")}
          >
            {local.departments.map((item) => (
              <option key={item.key} value={item.key}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-file`} className="font-medium text-[13px]">
          {t("import.dialog.file.label")}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            accept={IMPORT_ACCEPT}
            tabIndex={-1}
            aria-labelledby={`${id}-file`}
            className="sr-only"
            onChange={(event) => props.onFile(event.currentTarget.files?.[0])}
          />
          <Button aria-describedby={`${id}-file-hint`} onClick={() => input.current?.click()}>
            {t("import.dialog.file.choose")}
          </Button>
          <span id={`${id}-file-hint`} className="text-[13px] text-text-3">
            {t("import.dialog.file.hint")}
          </span>
        </div>
        {props.file === undefined ? (
          <p className="text-[13px] text-text-3">{t("import.dialog.file.none")}</p>
        ) : (
          <span className="font-mono text-xs">{props.file.name}</span>
        )}
      </div>
      {props.csv && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-content`} className="font-medium text-[13px]">
            {t("import.dialog.content.label")}
          </label>
          <select
            id={`${id}-content`}
            value={props.content ?? ""}
            disabled={props.busy}
            aria-describedby={`${id}-content-hint`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              props.onContent(
                (IMPORT_SHEET_KINDS as readonly string[]).includes(value)
                  ? (value as ImportSheetKind)
                  : undefined,
              );
            }}
            className={cn(INPUT, "self-start text-[13px]")}
          >
            <option value="">{t("import.dialog.content.placeholder")}</option>
            {contentOrder.map((kind) => (
              <option key={kind} value={kind}>
                {t(`import.sheet.${kind}`)}
              </option>
            ))}
          </select>
          <p id={`${id}-content-hint`} className="text-[13px] text-text-3">
            {props.detecting
              ? t("import.dialog.content.detecting")
              : props.content === undefined
                ? t("import.dialog.content.choose")
                : t("import.dialog.content.hint")}
          </p>
        </div>
      )}
      {local !== undefined ? (
        <p className="text-[13px] text-text-2">{t("import.local.columns")}</p>
      ) : (
        <TemplateLinks currentRef={props.currentRef} content={csvContent} />
      )}
    </>
  );
}

/**
 * "Vorlage herunterladen (.xlsx · .csv)": the catalog import's templates, and under it
 * the starter capability map as a second download, a line of the same kind.
 */
function TemplateLinks(props: { readonly currentRef: string; readonly content: ImportSheetKind }) {
  const { locale } = useLocale();
  const areas = useAreas(props.currentRef);
  const link = "text-accent underline hover:text-accent-hover";
  const csvContent = props.content;
  return (
    <>
      <p className="text-[13px] text-text-2">
        <Trans
          i18nKey="import.dialog.template"
          components={{
            xlsx: (
              // biome-ignore lint/a11y/useAnchorContent: the text comes from the translation
              <a
                className={link}
                href={templateUrl(props.currentRef, "xlsx", csvContent, locale)}
                download
              />
            ),
            csv: (
              // biome-ignore lint/a11y/useAnchorContent: the text comes from the translation
              <a
                className={link}
                href={templateUrl(props.currentRef, "csv", csvContent, locale)}
                download
              />
            ),
          }}
        />
      </p>
      {areas.isOn("capabilities") && (
        <p className="text-[13px] text-text-2">
          <Trans
            i18nKey="import.dialog.starter"
            components={{
              map: (
                // biome-ignore lint/a11y/useAnchorContent: the text comes from the translation
                <a className={link} href={starterUrl(props.currentRef, locale)} download />
              ),
            }}
          />
        </p>
      )}
    </>
  );
}

/**
 * The select's order, as the approved words list it: Systeme, Schnittstellen, Stammdaten; then
 * the capability map, the Kennzahlenhandbuch and the fields (ADR-0032 update 2026-11-28),
 * and the tables (a filtered schema list, ADR-0032 update 2026-11-29).
 */
const CONTENT_ORDER = [
  "systems",
  "interfaces",
  "masterData",
  "capabilities",
  "measures",
  "fields",
  "tables",
] as const satisfies readonly ImportSheetKind[];

/** The area a sheet of a table file belongs to. */
const areaOfSheet = (kind: ImportSheetKind): Area | undefined =>
  kind === "capabilities" ? "capabilities" : kind === "measures" ? "kpis" : undefined;

/**
 * Step 2 "Vorschau": the file's notes, for a tables sheet the select "System der Tabellen",
 * one tab per content sheet ("Systeme 42"), the rows of the chosen sheet, then the
 * findings delta of the plan.
 */
function PreviewStep(props: {
  readonly step: Extract<Step, { kind: "preview" }>;
  readonly refName: string;
  readonly model: Parameters<typeof diagnosticLabels>[0];
  readonly replanning: boolean;
  readonly disabled: boolean;
  /** Whether a tables sheet's system can be named: the catalog import, not a department's. */
  readonly namesSystem: boolean;
  readonly onTake: (row: ImportRowPreview, take: boolean) => void;
  readonly onSystem: (system: LandscapeKey | undefined) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { preview } = props.step;
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  // Only a tables sheet names a system: the choices come from the model when there is one.
  const systems =
    props.namesSystem && props.model !== undefined && hasTablesSheet(preview)
      ? tableSystemOptions(props.model, locale)
      : [];
  const sheet =
    preview.sheets.find((item) => item.name === chosen)?.name ?? preview.sheets[0]?.name;
  return (
    <>
      {preview.infos.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2">
          {preview.infos.map((info) => (
            <li key={JSON.stringify([info.code, info.sheet, info.column, info.params])}>
              {t(infoKey(info), { ...messageParams(info), ref: props.refName })}
            </li>
          ))}
        </ul>
      )}
      {systems.length > 0 && (
        <TableSystemSelect
          systems={systems}
          value={props.step.request.system}
          disabled={props.disabled}
          onChange={props.onSystem}
        />
      )}
      <DialogSection title={t("import.dialog.preview.title")}>
        {preview.sheets.length > 1 && (
          <div className="self-start">
            <Segmented
              label={t("import.dialog.preview.sheets")}
              options={preview.sheets.map((item) => ({
                value: item.name,
                label: t("import.dialog.preview.sheet", {
                  sheet: t(`import.sheet.${item.kind}`),
                  count: item.rows,
                }),
              }))}
              value={sheet}
              onChange={setChosen}
            />
          </div>
        )}
        {preview.sheets.length === 1 && preview.sheets[0] !== undefined && (
          <p className="font-semibold text-[13px]">
            {t("import.dialog.preview.sheet", {
              sheet: t(`import.sheet.${preview.sheets[0].kind}`),
              count: preview.sheets[0].rows,
            })}
          </p>
        )}
        {sheet !== undefined && (
          <RowTable
            rows={sheetRows(preview, sheet)}
            refName={props.refName}
            disabled={props.disabled}
            onTake={props.onTake}
          />
        )}
        {props.replanning && (
          <p role="status" className="text-[13px] text-text-3">
            {t("import.dialog.preview.replanning")}
          </p>
        )}
      </DialogSection>
      {preview.plan !== null && <Findings plan={preview.plan} model={props.model} />}
    </>
  );
}

/**
 * "System der Tabellen", in the look of step 1's selects: the system or container
 * that fills the tables sheet's empty System cells; "Aus der Datei" sends none, so only the
 * file's System column counts. A filled System cell wins either way.
 */
function TableSystemSelect(props: {
  readonly systems: readonly TableSystemOption[];
  readonly value: LandscapeKey | undefined;
  readonly disabled: boolean;
  readonly onChange: (system: LandscapeKey | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-system`} className="font-medium text-[13px]">
        {t("import.dialog.system.label")}
      </label>
      <select
        id={`${id}-system`}
        value={props.value ?? ""}
        disabled={props.disabled}
        aria-describedby={`${id}-system-hint`}
        onChange={(event) => {
          const value = event.currentTarget.value;
          props.onChange(props.systems.find((option) => option.key === value)?.key);
        }}
        className={cn(INPUT, "max-w-full self-start text-[13px]")}
      >
        <option value="">{t("import.dialog.system.none")}</option>
        {props.systems.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
      <p id={`${id}-system-hint`} className="text-[13px] text-text-3">
        {t("import.dialog.system.hint", { sheet: t("import.sheet.tables") })}
      </p>
    </div>
  );
}

const HEAD = "py-2 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2 align-top";

/** The rows of one sheet: Zeile · ID · Name · Aktion · Details · übernehmen. */
function RowTable(props: {
  readonly rows: readonly ImportRowPreview[];
  readonly refName: string;
  readonly disabled: boolean;
  readonly onTake: (row: ImportRowPreview, take: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden rounded-lg border border-border">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-3")}>
              {t("import.dialog.table.row")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("import.dialog.table.id")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("import.dialog.table.name")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("import.dialog.table.action")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("import.dialog.table.details")}
            </th>
            <th scope="col" className={cn(HEAD, "px-3 text-right")}>
              {t("import.dialog.table.take")}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr
              key={`${row.sheet}:${row.row}`}
              className="border-border border-b last:border-b-0"
              data-row={row.row}
              data-action={row.action}
            >
              <td className={cn(CELL, "whitespace-nowrap px-3 text-text-3 tabular-nums")}>
                {row.row}
              </td>
              <td className={cn(CELL, "whitespace-nowrap px-2 font-mono text-xs leading-5")}>
                {row.element === undefined ? "" : dslPath(row.element)}
              </td>
              <td className={cn(CELL, "px-2")}>{row.name ?? ""}</td>
              <td className={cn(CELL, "whitespace-nowrap px-2")}>
                <ActionChip row={row} />
              </td>
              <td className={cn(CELL, "px-2")}>
                <RowDetails row={row} refName={props.refName} />
              </td>
              <td className={cn(CELL, "px-3 text-right")}>
                <input
                  type="checkbox"
                  checked={isTaken(row)}
                  disabled={props.disabled || !canToggle(row)}
                  aria-label={t("import.dialog.table.takeRow", { row: row.row })}
                  onChange={(event) => props.onTake(row, event.currentTarget.checked)}
                  className="size-4 accent-accent-fill"
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A row's action in the scenario diff's neutral look, never severity colours: Neu (`accent-tint`),
 * Ändern (neutral chip), Unverändert and Übersprungen (`text-3`).
 */
function ActionChip(props: { readonly row: ImportRowPreview }) {
  const { t } = useTranslation();
  const { action } = props.row;
  const label = t(`import.dialog.action.${action}`);
  if (action === "new") return <Chip tone="accent">{label}</Chip>;
  if (action === "changed") return <Chip>{label}</Chip>;
  return <span className="text-text-3 text-xs">{label}</span>;
}

/**
 * The details: an unticked row says so; a skipped row its issues (each names its column); a new
 * or changed row its fields ("Hersteller: alt → neu"); then the row's notes.
 */
function RowDetails(props: { readonly row: ImportRowPreview; readonly refName: string }) {
  const { t } = useTranslation();
  const { row, refName } = props;
  const lines: { readonly key: string; readonly text: string; readonly muted: boolean }[] = [];
  if (row.excluded) {
    lines.push({ key: "excluded", text: t("import.dialog.table.excluded"), muted: true });
  }
  for (const [index, issue] of row.issues.entries()) {
    lines.push({
      key: `issue:${index}`,
      text: t(issueKey(issue), issueParams(issue, refName, t)),
      muted: true,
    });
  }
  if (row.action === "new" || row.action === "changed") {
    for (const change of row.changes) {
      lines.push({
        key: `change:${change.field}:${change.column}`,
        text:
          change.old === undefined
            ? t("import.dialog.table.changeNew", {
                column: change.column,
                value: changeValueText(change.new),
              })
            : t("import.dialog.table.change", {
                column: change.column,
                old: changeValueText(change.old),
                value: changeValueText(change.new),
              }),
        muted: false,
      });
    }
  }
  for (const [index, info] of row.infos.entries()) {
    lines.push({ key: `info:${index}`, text: t(infoKey(info), messageParams(info)), muted: true });
  }
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5">
      {lines.map((line) => (
        <li key={line.key} className={line.muted ? "text-text-3" : "text-text-2"}>
          {line.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * DIAGNOSEN: the findings delta of the plan (introduced / resolved), the table of the save dialog
 * and the promote dialog.
 */
function Findings(props: {
  /** The plan's findings delta; its base commit is not read (`null` on an empty main). */
  readonly plan: Omit<EditPreview, "baseCommit">;
  readonly model: Parameters<typeof diagnosticLabels>[0];
}) {
  const { t } = useTranslation();
  const { plan } = props;
  const rows = deltaRows(plan);
  const title = [
    t("import.dialog.findings.heading"),
    ...(plan.introduced.length > 0
      ? [t("import.dialog.findings.introduced", { number: plan.introduced.length })]
      : []),
    ...(plan.resolved.length > 0
      ? [t("import.dialog.findings.resolved", { number: plan.resolved.length })]
      : []),
  ].join(" · ");
  return (
    <DialogSection title={title}>
      {rows.length === 0 ? (
        <p className="text-[13px] text-text-3">{t("import.dialog.findings.none")}</p>
      ) : (
        <>
          <DeltaTable
            rows={rows.slice(0, MAX_DELTA_ROWS)}
            labels={{
              before: diagnosticLabels(props.model, "expert"),
              after: diagnosticLabels(props.model, "expert", plan),
            }}
            stateText={{
              column: t("import.dialog.findings.state"),
              introduced: t("import.dialog.findings.stateIntroduced"),
              resolved: t("import.dialog.findings.stateResolved"),
            }}
            source
            className="rounded-lg border border-border"
          />
          {rows.length > MAX_DELTA_ROWS && (
            <p className="text-[13px] text-text-3">
              {t("import.dialog.findings.more", { number: rows.length - MAX_DELTA_ROWS })}
            </p>
          )}
        </>
      )}
    </DialogSection>
  );
}

/** The 12px reason under the disabled send buttons. */
function BlockReason(props: { readonly block: SubmitBlock; readonly currentRef: string }) {
  const { t } = useTranslation();
  const { block } = props;
  const text =
    block.kind === "introduced"
      ? t("import.dialog.blocked.introduced", { count: block.count })
      : block.kind === "tooMany"
        ? t("import.dialog.blocked.tooMany", { count: block.count, max: block.max })
        : t("import.dialog.blocked.nothing", { ref: props.currentRef });
  return <span className="basis-full text-right text-text-muted text-xs">{text}</span>;
}

/**
 * The preview's footer: "N Änderungen auf <ref>, Stand <commit>", "Zurück", the secondary "Als
 * Vorschlag speichern" and the primary "Übernehmen" (or "Erneut prüfen" after the ref moved), the
 * 12px reason while they are disabled.
 */
function PreviewFooter(props: {
  readonly step: Extract<Step, { kind: "preview" }>;
  readonly currentRef: string;
  /** A department's import: only "Als Vorschlag speichern", as the primary action. */
  readonly local: boolean;
  readonly problem: ImportProblem | null;
  readonly busy: boolean;
  readonly committing: boolean;
  readonly proposing: boolean;
  readonly onBack: () => void;
  readonly onReplan: () => void;
  readonly onCommit: () => void;
  readonly onPropose: () => void;
}) {
  const { t } = useTranslation();
  const { preview } = props.step;
  const block = submitBlock(preview);
  const blocked = block !== undefined || props.busy;
  return (
    <>
      <span className="mr-auto text-[13px] text-text-3">
        {preview.baseCommit === null
          ? t("import.dialog.footerFirst", { count: preview.operations, ref: props.currentRef })
          : t("import.dialog.footer", {
              count: preview.operations,
              ref: props.currentRef,
              commit: shortCommit(preview.baseCommit),
            })}
      </span>
      <Button disabled={props.busy} onClick={props.onBack}>
        {t("import.dialog.back")}
      </Button>
      {props.problem?.replan === true ? (
        <Button variant="primary" disabled={props.busy} onClick={props.onReplan}>
          {props.busy ? t("import.dialog.validating") : t("import.dialog.revalidate")}
        </Button>
      ) : (
        <>
          {/* An empty main has no commit a proposal could stand on: only "Übernehmen". */}
          {preview.baseCommit !== null && (
            <Button
              variant={props.local ? "primary" : undefined}
              disabled={blocked}
              onClick={props.onPropose}
            >
              {props.proposing ? t("import.dialog.proposing") : t("import.dialog.propose")}
            </Button>
          )}
          {!props.local && (
            <Button variant="primary" disabled={blocked} onClick={props.onCommit}>
              {props.committing ? t("import.dialog.committing") : t("import.dialog.commit")}
            </Button>
          )}
          {block !== undefined && <BlockReason block={block} currentRef={props.currentRef} />}
        </>
      )}
    </>
  );
}
