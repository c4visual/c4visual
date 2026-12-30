import {
  type CommitUploadResponse,
  type ProposalSummary,
  type ProposeUploadRequest,
  ROUTES,
  type UploadPreview,
  type UploadRequest,
} from "@c4visual/api-contract";
import { type CompanyModel, type Diagnostic, elementsOfKind } from "@c4visual/model";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogAnswer, DialogNote, DialogSection } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import {
  countSeverities,
  type DiagnosticLabels,
  diagnosticLabels,
  diagnosticMessage,
} from "../diagnostics/render";
import { SeverityCountChips } from "../diagnostics/severity";
import { useApprovingDepartment } from "../proposals/approving-department";
import { ElementChangeList } from "../proposals/element-changes";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { useCompiled } from "../views/compiled";
import { dslPath } from "../views/text";
import { Chip } from "../views/ui/panel";
import { type SkippedDocuments, type UploadProblem, uploadProblem } from "./errors";
import {
  classifySelection,
  duplicatePath,
  normalizeFolder,
  plannedFiles,
  readUploadRequest,
  UPLOAD_ACCEPT,
} from "./files";
import {
  canProposeUpload,
  isProposalTitle,
  type ProposalFields,
  proposeUploadRequest,
  type UploadMode,
} from "./propose";

type Step =
  | { readonly kind: "select" }
  | { readonly kind: "preview"; readonly preview: UploadPreview; readonly request: UploadRequest }
  | { readonly kind: "done"; readonly result: CommitUploadResponse }
  /** Sent as a new proposal, or (`appended`) added to the proposal of the ref. */
  | { readonly kind: "proposed"; readonly proposal: ProposalSummary; readonly appended: boolean };

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted";

/** Longest proposal title (`ProposalTitle`) and description (`ProposalDescription`). */
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 4000;
/** Longest commit message (`CommitMessage`: the commit and the propose route alike). */
const MESSAGE_MAX = 4000;

/**
 * Upload (overview §7) in one dialog: pick `.c4v`/`.bpmn`/`.md` files (placed into a workspace
 * folder) or a zip → the server stages and compiles them → preview of diagnostics, file changes and the
 * element diff (with field lines under "Geändert") → send it, as `mode` allows: Experts and
 * admins commit to `main` or a scenario ("Übernehmen") or send it as a proposal ("Als Vorschlag
 * senden"), KeyUsers send it as a proposal ("Vorschlag senden", the title required), and on a
 * proposal ref it becomes one more commit of that proposal ("Zum Vorschlag hinzufügen"). Errors
 * the upload introduces block every send (ADR-0021; the branch's own errors do not). The dialog's
 * content (and so its state) is mounted only while it is open.
 */
export function UploadDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly currentRef: string;
  readonly mode: UploadMode;
  /** A KeyUser's departments (org keys): the only folders suggested. `undefined`: every folder. */
  readonly scope?: readonly string[] | undefined;
  /** The ref is an open interview proposal: a refusal names IT only (`uploadProblem`). */
  readonly interviewProposal?: boolean;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[800px] flex-col">
        <UploadFlow
          currentRef={props.currentRef}
          mode={props.mode}
          scope={props.scope}
          interviewProposal={props.interviewProposal === true}
          onClose={() => props.onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The header's line: what happens to the files at this ref. */
function descriptionKey(mode: UploadMode) {
  if (mode.kind === "proposal") return "review.upload.descriptionProposal" as const;
  return mode.commit
    ? ("review.upload.description" as const)
    : ("review.upload.descriptionKeyUser" as const);
}

function UploadFlow({
  currentRef,
  mode,
  scope,
  interviewProposal,
  onClose,
}: {
  readonly currentRef: string;
  readonly mode: UploadMode;
  readonly scope: readonly string[] | undefined;
  readonly interviewProposal: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { audience } = useAudience();
  const model = useCompiled(currentRef).data?.model;

  const [files, setFiles] = useState<readonly File[]>([]);
  const [folder, setFolder] = useState("");
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [step, setStep] = useState<Step>({ kind: "select" });
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const [reading, setReading] = useState(false);
  // The ref's model lacks the upload's new elements (a first upload: all of them, and no model at
  // all); the preview names them from the staged compile.
  const labels = diagnosticLabels(
    model,
    audience,
    step.kind === "preview" ? step.preview : undefined,
  );

  const stage = useMutation({
    mutationFn: (request: UploadRequest) =>
      callApi(ROUTES.stageUpload, { params: { ref: currentRef }, body: request }),
  });
  const commit = useMutation({
    mutationFn: (input: { readonly uploadId: string; readonly message: string }) =>
      callApi(ROUTES.commitUpload, {
        params: { ref: currentRef, uploadId: input.uploadId },
        body: input.message === "" ? {} : { message: input.message },
      }),
  });
  const propose = useMutation({
    mutationFn: (input: { readonly uploadId: string; readonly body: ProposeUploadRequest }) =>
      callApi(ROUTES.proposeUpload, {
        params: { ref: currentRef, uploadId: input.uploadId },
        body: input.body,
      }),
  });
  const busy = reading || stage.isPending || commit.isPending || propose.isPending;

  // Each step replaces the buttons that started it: move the focus into the new step.
  const body = useRef<HTMLDivElement>(null);
  const firstStep = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every new step, not on reads
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    body.current?.focus();
  }, [step]);

  const selection = classifySelection(files);
  const target = normalizeFolder(folder);
  const planned =
    selection.kind === "files" && target !== undefined ? plannedFiles(selection.files, target) : [];
  const duplicate = duplicatePath(planned.map((file) => file.path));
  const ready =
    selection.kind === "zip" ||
    (selection.kind === "files" && target !== undefined && duplicate === undefined);

  const runStage = async (request: UploadRequest) => {
    setProblem(null);
    try {
      const preview = await stage.mutateAsync(request);
      setStep({ kind: "preview", preview, request });
    } catch (error) {
      setProblem(uploadProblem(error, currentRef, { interviewProposal }));
    }
  };

  const validate = async () => {
    // Only single files go into the folder; a zip's entries carry their paths, and its step
    // shows no folder field, so a folder typed before cannot hold it back.
    const folderPath = selection.kind === "files" ? target : "";
    if (!ready || folderPath === undefined) return;
    setProblem(null);
    setReading(true);
    let request: UploadRequest;
    try {
      request = await readUploadRequest(selection, folderPath);
    } catch (error) {
      setProblem(uploadProblem(error, currentRef, { interviewProposal }));
      return;
    } finally {
      setReading(false);
    }
    await runStage(request);
  };

  const confirm = async (preview: UploadPreview) => {
    setProblem(null);
    try {
      const result = await commit.mutateAsync({ uploadId: preview.id, message: message.trim() });
      // The branch moved: everything compiled at it (the views' compiled model, the diagnostics
      // list) and the ref list (its commit) are stale.
      void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      setStep({ kind: "done", result });
    } catch (error) {
      setProblem(uploadProblem(error, currentRef, { interviewProposal }));
    }
  };

  const sendProposal = async (preview: UploadPreview) => {
    setProblem(null);
    const fields: ProposalFields = { title, description, message };
    try {
      const proposal = await propose.mutateAsync({
        uploadId: preview.id,
        body: proposeUploadRequest(mode, fields),
      });
      // A new proposal is a new branch (the ref list) and a new entry of the proposal lists; a
      // commit onto the proposal of this ref also moves everything compiled at it.
      if (mode.kind === "proposal") {
        void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
      }
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      setStep({ kind: "proposed", proposal, appended: mode.kind === "proposal" });
    } catch (error) {
      const save = mode.kind === "proposal" ? "commit" : "propose";
      setProblem(uploadProblem(error, currentRef, { interviewProposal, save }));
    }
  };

  const back = () => {
    setProblem(null);
    setStep({ kind: "select" });
  };

  const problemNote = problem === null ? null : <ProblemNote problem={problem} labels={labels} />;

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("review.upload.title")}</DialogTitle>
        <DialogDescription className="mt-1">
          {t(descriptionKey(mode), { ref: currentRef })}
        </DialogDescription>
      </div>
      <div
        ref={body}
        tabIndex={-1}
        className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4 outline-none"
      >
        {step.kind === "select" && (
          <SelectStep
            selection={selection}
            planned={planned}
            folder={folder}
            folderValid={target !== undefined}
            duplicate={duplicate}
            suggestions={folderSuggestions(model, scope)}
            onFiles={setFiles}
            onFolder={setFolder}
          />
        )}
        {step.kind === "preview" && (
          <PreviewStep
            preview={step.preview}
            mode={mode}
            labels={labels}
            message={message}
            onMessage={setMessage}
            title={title}
            onTitle={setTitle}
            description={description}
            onDescription={setDescription}
          />
        )}
        {step.kind === "done" && (
          <div role="status" className="flex flex-col items-start gap-2">
            <Chip tone="ok">{t("review.upload.done.title")}</Chip>
            <p className="text-sm text-text-2">
              {t("review.upload.done.description", {
                ref: step.result.ref,
                commit: shortCommit(step.result.commit),
              })}
            </p>
          </div>
        )}
        {step.kind === "proposed" && (
          <ProposedNote step={step} mode={mode} currentRef={currentRef} />
        )}
      </div>
      {problemNote !== null && <DialogAnswer>{problemNote}</DialogAnswer>}
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        {step.kind === "select" && (
          <>
            <Button onClick={onClose}>{t("review.upload.cancel")}</Button>
            <Button variant="primary" disabled={!ready || busy} onClick={() => void validate()}>
              {busy ? t("review.upload.validating") : t("review.upload.validate")}
            </Button>
          </>
        )}
        {step.kind === "preview" && (
          <>
            <Button disabled={busy} onClick={back}>
              {t("review.upload.back")}
            </Button>
            {problem?.restage === true ? (
              <Button variant="primary" disabled={busy} onClick={() => void runStage(step.request)}>
                {stage.isPending ? t("review.upload.validating") : t("review.upload.revalidate")}
              </Button>
            ) : (
              <PreviewActions
                preview={step.preview}
                mode={mode}
                titleValid={isProposalTitle(title)}
                // A refused send (new errors on the server) stays refused for this staged upload.
                busy={busy || problem?.introduced !== undefined}
                committing={commit.isPending}
                proposing={propose.isPending}
                onCommit={() => void confirm(step.preview)}
                onPropose={() => void sendProposal(step.preview)}
              />
            )}
          </>
        )}
        {step.kind === "done" && (
          <Button variant="primary" onClick={onClose}>
            {t("review.upload.close")}
          </Button>
        )}
        {step.kind === "proposed" && (
          <>
            <Button onClick={onClose}>{t("review.upload.close")}</Button>
            <Button variant="primary" asChild>
              <Link
                to="/r/$ref/review/proposals/$number"
                params={{ ref: currentRef, number: String(step.proposal.number) }}
                onClick={onClose}
              >
                {t("review.upload.sent.open")}
              </Link>
            </Button>
          </>
        )}
      </div>
    </>
  );
}

/**
 * The footer's send buttons for the preview (docs/design/README.md "Upload „Vorschlag senden“"):
 * Experts and admins on a branch "Als Vorschlag senden" (secondary) and "Übernehmen" (primary),
 * KeyUsers the primary "Vorschlag senden" (with its 12px reason while the title is missing), and
 * on a proposal ref the primary "Zum Vorschlag hinzufügen". Nothing proposes onto a branch
 * without a commit (an empty `main`): its first upload is an Expert commit.
 */
function PreviewActions(props: {
  readonly preview: UploadPreview;
  readonly mode: UploadMode;
  readonly titleValid: boolean;
  readonly busy: boolean;
  readonly committing: boolean;
  readonly proposing: boolean;
  readonly onCommit: () => void;
  readonly onPropose: () => void;
}) {
  const { t } = useTranslation();
  const { preview, mode, busy } = props;
  const proposable = canProposeUpload(preview);
  if (mode.kind === "proposal") {
    return (
      <Button variant="primary" disabled={!proposable || busy} onClick={props.onPropose}>
        {props.proposing ? t("review.upload.appending") : t("review.upload.append")}
      </Button>
    );
  }
  if (mode.commit) {
    return (
      <>
        {preview.baseCommit !== null && (
          <Button disabled={!proposable || !props.titleValid || busy} onClick={props.onPropose}>
            {props.proposing ? t("review.upload.proposing") : t("review.upload.proposeAlso")}
          </Button>
        )}
        <Button variant="primary" disabled={!preview.canCommit || busy} onClick={props.onCommit}>
          {props.committing ? t("review.upload.committing") : t("review.upload.commit")}
        </Button>
      </>
    );
  }
  if (preview.baseCommit === null) return null;
  return (
    <>
      <Button
        variant="primary"
        disabled={!proposable || !props.titleValid || busy}
        onClick={props.onPropose}
      >
        {props.proposing ? t("review.upload.proposing") : t("review.upload.propose")}
      </Button>
      {proposable && !props.titleValid && (
        <span className="basis-full text-right text-text-muted text-xs">
          {t("review.upload.proposal.titleMissing")}
        </span>
      )}
    </>
  );
}

/** The sent state: OK chip "Vorschlag gesendet" (or "Zum Vorschlag hinzugefügt") and the line. */
function ProposedNote(props: {
  readonly step: Extract<Step, { kind: "proposed" }>;
  readonly mode: UploadMode;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { proposal, appended } = props.step;
  const values = { number: proposal.number, title: proposal.title };
  const { currentRef } = props;
  const department = useApprovingDepartment(appended ? undefined : proposal, currentRef);
  const text = appended
    ? t("review.upload.sent.appendedDescription", values)
    : department !== undefined
      ? t("proposals.documents.sent", { ...values, ref: proposal.target, department })
      : props.mode.kind === "branch" && !props.mode.commit
        ? t("review.upload.sent.descriptionKeyUser", values)
        : t("review.upload.sent.description", values);
  return (
    <div role="status" className="flex flex-col items-start gap-2">
      <Chip tone="ok">
        {appended ? t("review.upload.sent.appendedTitle") : t("review.upload.sent.title")}
      </Chip>
      <p className="text-sm text-text-2">{text}</p>
    </div>
  );
}

/** How many new errors or skipped texts a refusal names; the rest is counted. */
const NAMED_ERRORS = 5;

/**
 * Why a call failed: a neutral note, which names the texts that cannot be stored when the upload
 * held nothing else; a refused send for new errors (`compile_errors`) is the error note naming
 * them, as the blocked preview and the save dialog do.
 */
function ProblemNote(props: {
  readonly problem: UploadProblem;
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { problem } = props;
  const params =
    problem.scope === undefined
      ? problem.params
      : { ...problem.params, scope: t(`scope.${problem.scope}`) };
  if (problem.skipped !== undefined) {
    const more = problem.skipped.length - NAMED_ERRORS;
    return (
      <div
        role="alert"
        className="flex flex-col gap-1 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-normal"
      >
        <p>{t(problem.key, params)}</p>
        <SkippedDocumentList documents={problem.skipped.slice(0, NAMED_ERRORS)} />
        {more > 0 && <p>{t("review.upload.preview.more", { number: more })}</p>}
      </div>
    );
  }
  if (problem.introduced === undefined) {
    return (
      <DialogNote className="leading-normal" role="alert">
        {t(problem.key, params)}
      </DialogNote>
    );
  }
  return (
    <IntroducedNote
      text={t(problem.key, params)}
      errors={problem.introduced}
      labels={props.labels}
    />
  );
}

/** The texts of documents the upload leaves out, each with why it cannot be stored (ADR-0049). */
function SkippedDocumentList(props: { readonly documents: SkippedDocuments }) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-1">
      {props.documents.map(({ path, reason }) => (
        <li key={path} className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-xs">{path}</span>
          <span className="text-[13px] text-text-3">
            {t(`review.upload.preview.skippedReason.${reason}`)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function IntroducedNote(props: {
  readonly text: string;
  readonly errors: readonly Diagnostic[];
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const named = props.errors.slice(0, NAMED_ERRORS);
  const more = props.errors.length - named.length;
  return (
    <div
      role="alert"
      className="rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text leading-[19px]"
    >
      <p>{props.text}</p>
      {named.length > 0 && (
        <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5">
          {named.map((error, index) => (
            // Findings carry no id; their order is the server's (`compareDiagnostics`).
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, sorted list
            <li key={index} data-introduced-error={error.code}>
              {diagnosticMessage(locale, error, props.labels)}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <p className="mt-1">{t("review.upload.preview.more", { number: more })}</p>}
    </div>
  );
}

/**
 * Folders offered for single files: the catalog and every department of the model; for a KeyUser
 * (`scope`) only their own departments.
 */
function folderSuggestions(
  model: CompanyModel | undefined,
  scope: readonly string[] | undefined,
): readonly string[] {
  if (scope !== undefined) return scope.map((department) => `departments/${dslPath(department)}`);
  const departments =
    model === undefined
      ? []
      : elementsOfKind(model, "department").map(
          (department) => `departments/${dslPath(department.key)}`,
        );
  return ["catalog", ...departments];
}

function SelectStep(props: {
  readonly selection: ReturnType<typeof classifySelection>;
  readonly planned: ReturnType<typeof plannedFiles>;
  readonly folder: string;
  readonly folderValid: boolean;
  readonly duplicate: string | undefined;
  readonly suggestions: readonly string[];
  readonly onFiles: (files: readonly File[]) => void;
  readonly onFolder: (folder: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const { selection } = props;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-files`} className="font-medium text-[13px]">
          {t("review.upload.files.label")}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            tabIndex={-1}
            aria-labelledby={`${id}-files`}
            className="sr-only"
            onChange={(event) => props.onFiles([...(event.currentTarget.files ?? [])])}
          />
          <Button aria-describedby={`${id}-files-hint`} onClick={() => input.current?.click()}>
            {t("review.upload.files.choose")}
          </Button>
          <span id={`${id}-files-hint`} className="text-[13px] text-text-3">
            {t("review.upload.files.hint")}
          </span>
        </div>
      </div>

      {selection.kind === "none" && (
        <p className="text-[13px] text-text-3">{t("review.upload.files.none")}</p>
      )}
      {selection.kind === "mixed" && (
        <DialogNote className="leading-normal" role="alert">
          {t("review.upload.errors.mixed")}
        </DialogNote>
      )}
      {selection.kind === "zip" && (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs">{selection.file.name}</span>
          <span className="text-[13px] text-text-3">{t("review.upload.files.zip")}</span>
        </div>
      )}
      {selection.kind === "files" && (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-folder`} className="font-medium text-[13px]">
              {t("review.upload.folder.label")}
            </label>
            <input
              id={`${id}-folder`}
              type="text"
              list={`${id}-folders`}
              value={props.folder}
              onChange={(event) => props.onFolder(event.currentTarget.value)}
              aria-describedby={`${id}-folder-hint`}
              aria-invalid={!props.folderValid}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className={cn(INPUT, "font-mono")}
            />
            <datalist id={`${id}-folders`}>
              {props.suggestions.map((suggestion) => (
                <option key={suggestion} value={suggestion} />
              ))}
            </datalist>
            <p id={`${id}-folder-hint`} className="text-[13px] text-text-3">
              {props.folderValid
                ? t("review.upload.folder.hint")
                : t("review.upload.folder.invalid")}
            </p>
          </div>
          {props.planned.length > 0 && (
            <ul className="flex flex-col gap-1">
              {props.planned.map((file) => (
                <li key={file.path} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono text-xs">{file.path}</span>
                  {!file.inWorkspace && (
                    <span className="text-[13px] text-text-3">
                      {t("review.upload.files.outside")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {props.duplicate !== undefined && (
            <DialogNote className="leading-normal" role="alert">
              {t("review.upload.errors.duplicatePath", { path: props.duplicate })}
            </DialogNote>
          )}
        </>
      )}
    </>
  );
}

function PreviewStep(props: {
  readonly preview: UploadPreview;
  readonly mode: UploadMode;
  readonly labels: DiagnosticLabels;
  readonly message: string;
  readonly onMessage: (message: string) => void;
  readonly title: string;
  readonly onTitle: (title: string) => void;
  readonly description: string;
  readonly onDescription: (description: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { preview, labels, mode } = props;
  const counts = countSeverities(preview.diagnostics);
  // An older server names no texts: they stay among the ignored paths.
  const skipped = preview.skippedDocuments ?? [];
  const skippedPaths = new Set(skipped.map(({ path }) => path));
  const ignored = preview.ignored.filter((path) => !skippedPaths.has(path));
  // KeyUsers send a proposal: its title and description stand in for the commit message.
  const commits = mode.kind === "branch" && mode.commit;
  const showMessage = preview.canCommit && (commits || mode.kind === "proposal");
  const showProposal = mode.kind === "branch" && canProposeUpload(preview);
  const needsBase =
    mode.kind === "branch" && !mode.commit && preview.canCommit && preview.baseCommit === null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[13px] text-text-3">
          {preview.baseCommit === null
            ? t("review.upload.preview.baseEmpty", { ref: preview.ref })
            : t("review.upload.preview.base", {
                ref: preview.ref,
                commit: shortCommit(preview.baseCommit),
              })}
        </p>
        <span className="flex-1" />
        <SeverityCountChips counts={counts} />
      </div>
      {!preview.canCommit &&
        // Only the errors the upload brings block it (ADR-0021): the branch's own do not count.
        (preview.introduced.length > 0 ? (
          <p
            role="alert"
            className="rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text"
          >
            {commits
              ? t("review.upload.preview.blocked", { count: preview.introduced.length })
              : t("review.upload.preview.blockedProposal", { count: preview.introduced.length })}
          </p>
        ) : (
          <DialogNote className="leading-normal" role="status">
            {/* No file is left when every text differs from another only in letter case. */}
            {preview.files.length === 0
              ? t("review.upload.errors.noneStorable")
              : t("review.upload.errors.noChanges", { ref: preview.ref })}
          </DialogNote>
        ))}

      {preview.files.length > 0 && (
        <DialogSection title={t("review.upload.preview.files")}>
          <ul className="flex flex-col gap-1">
            {preview.files.map((file) => (
              <li key={file.path} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{file.path}</span>
                <Chip>{t(`review.upload.preview.change.${file.change}`)}</Chip>
              </li>
            ))}
          </ul>
        </DialogSection>
      )}
      {skipped.length > 0 && (
        <DialogSection title={t("review.upload.preview.skipped")}>
          <SkippedDocumentList documents={skipped} />
        </DialogSection>
      )}
      {ignored.length > 0 && (
        <DialogSection title={t("review.upload.preview.ignored")}>
          <ul className="flex flex-col gap-1">
            {ignored.map((path) => (
              <li key={path} className="font-mono text-text-3 text-xs">
                {path}
              </li>
            ))}
          </ul>
        </DialogSection>
      )}
      <DialogSection title={t("review.upload.preview.elements")}>
        <ElementChangeList
          changes={preview.elements}
          diff={preview.diff}
          added={preview.addedElements}
          steps={preview.steps}
          labels={labels}
        />
      </DialogSection>
      <DialogSection title={t("review.upload.preview.diagnostics")}>
        <PreviewFindings preview={preview} labels={labels} />
      </DialogSection>
      {needsBase && (
        <DialogNote className="leading-normal" role="status">
          {t("review.upload.proposal.needsBase", { ref: preview.ref })}
        </DialogNote>
      )}
      {showMessage && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-message`} className="font-medium text-[13px]">
            {t("review.upload.message.label")}
          </label>
          <input
            id={`${id}-message`}
            type="text"
            maxLength={MESSAGE_MAX}
            value={props.message}
            placeholder={t("review.upload.message.placeholder")}
            onChange={(event) => props.onMessage(event.currentTarget.value)}
            className={INPUT}
          />
        </div>
      )}
      {showProposal && (
        <DialogSection title={t("review.upload.proposal.section")} className="gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-title`} className="font-medium text-[13px]">
              {t("review.upload.proposal.title")}
            </label>
            <input
              id={`${id}-title`}
              type="text"
              maxLength={TITLE_MAX}
              value={props.title}
              required={!commits}
              aria-describedby={`${id}-title-hint`}
              onChange={(event) => props.onTitle(event.currentTarget.value)}
              className={INPUT}
            />
            <span id={`${id}-title-hint`} className="text-text-muted text-xs">
              {commits
                ? t("review.upload.proposal.titleHintExpert", { max: TITLE_MAX })
                : t("review.upload.proposal.titleHint", { max: TITLE_MAX })}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-description`} className="font-medium text-[13px]">
              {t("review.upload.proposal.description")}
            </label>
            <textarea
              id={`${id}-description`}
              rows={2}
              maxLength={DESCRIPTION_MAX}
              value={props.description}
              onChange={(event) => props.onDescription(event.currentTarget.value)}
              className="resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5"
            />
          </div>
        </DialogSection>
      )}
    </>
  );
}

/**
 * DIAGNOSEN (the ProposalKeyUser design): the findings the upload brings, then the ones it fixes
 * (`text-3`, OK chip "behoben", as the save dialog's delta table marks them), then one line
 * for the branch's own ("und 8 weitere wie bisher in main"). The severity chips above count the
 * staged workspace's findings, so not the fixed ones.
 */
function PreviewFindings(props: {
  readonly preview: UploadPreview;
  readonly labels: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { preview } = props;
  const added = preview.delta.introduced;
  const fixed = preview.delta.resolved;
  const inherited = preview.diagnostics.length - added.length;
  if (added.length === 0 && fixed.length === 0) {
    if (preview.diagnostics.length === 0) {
      return <p className="text-[13px] text-text-3">{t("review.diagnostics.empty")}</p>;
    }
    return (
      <p className="text-[13px] text-text-3">
        {t("review.upload.preview.inheritedOnly", { number: inherited, ref: preview.ref })}
      </p>
    );
  }
  const rows = deltaRows({ introduced: added, resolved: fixed });
  // The rows past the limit: the new findings come first, so they are cut last.
  const hiddenNew = Math.max(0, added.length - MAX_DELTA_ROWS);
  const hiddenFixed = Math.max(0, rows.length - MAX_DELTA_ROWS) - hiddenNew;
  const remainder = [
    ...(hiddenNew > 0 ? [t("review.upload.preview.moreNew", { number: hiddenNew })] : []),
    ...(hiddenFixed > 0 ? [t("review.upload.preview.moreResolved", { number: hiddenFixed })] : []),
    ...(inherited > 0
      ? [t("review.upload.preview.inherited", { number: inherited, ref: preview.ref })]
      : []),
  ];
  return (
    <DeltaTable
      rows={rows.slice(0, MAX_DELTA_ROWS)}
      labels={{ before: props.labels, after: props.labels }}
      stateText={{ resolved: t("review.upload.preview.resolved") }}
      source
      remainder={remainder}
      className="rounded-lg border border-border"
    />
  );
}
