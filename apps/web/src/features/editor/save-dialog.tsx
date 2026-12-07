import { type ProposalSummary, ROUTES } from "@c4visual/api-contract";
import type { ChangedElement, CompanyModel, Diagnostic, DiffEntry } from "@c4visual/model";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, type ReactNode, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { callApi, refQueryKey, refsQuery } from "../../lib/api";
import { refDisplayName, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import { type DiagnosticLabels, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { FieldLine, ScaleLine, WorkspaceSettingsChanges } from "../proposals/field-row";
import { fieldChangeKey, scaleChanges } from "../proposals/proposal-review";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { findElement } from "../views/names";
import { Chip } from "../views/ui/panel";
import type { WorkingCopy } from "../working-copy/use-working-copy";
import { useBaseSide } from "./queries";
import {
  type CompiledSide,
  canPropose,
  createProposalRequest,
  editorSaveKey,
  proposalCommitRequest,
  type SaveCheck,
  type SaveProblem,
  type SaveTarget,
  saveCheck,
  saveProblem,
  saveProblemParams,
  saveRequest,
  withCommitRenames,
} from "./save";
import { changedFiles, type WorkingCopyStore, workingCopyChange } from "./working-copy-store";

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted";

export interface SaveDialogProps {
  /** The working copy to save, as it was when the dialog opened; `undefined` closes it. */
  readonly store: WorkingCopyStore | undefined;
  readonly currentRef: string;
  /** Where "Speichern" writes (`saveTarget`): the branch, or the proposal of a proposal ref. */
  readonly target: SaveTarget;
  /** The live compile of the working copy (the page's `useWorkingCopy`). */
  readonly workingCopy: WorkingCopy;
  readonly onClose: () => void;
  /**
   * The commit landed (`ref` is at `commit` now): the page moves its working copy to it. Also
   * after the dialog was closed: `saved` is the working copy as it was sent.
   */
  readonly onSaved: (result: SavedCommit, saved: WorkingCopyStore) => void;
  /**
   * "Als Vorschlag speichern" created `proposal` from `saved`, the working copy as it was sent:
   * the page opens its review page, or keeps the work edited since.
   */
  readonly onProposed: (proposal: ProposalSummary, saved: WorkingCopyStore) => void;
  /**
   * A save was refused because `ref` is at another commit than the working copy's base
   * (`ref_changed`, `proposal_changed`): `actual` is the commit the server read, when it named it.
   */
  readonly onRefChanged: (ref: string, actual: string | null) => void;
}

/** Where a save landed: the ref and its new head. */
export interface SavedCommit {
  readonly ref: string;
  readonly commit: string;
}

/**
 * "Änderungen speichern" (Editor designs, 800px like the upload dialog): every changed file as one
 * commit on the ref (`commitChanges`, origin `editor`, ADR-0021), or on a proposal ref as one
 * more commit of the proposal (`commitToProposal`, ADR-0023). On a branch, "Als Vorschlag
 * speichern" creates a proposal against it instead (`createProposal`, origin `editor`). Before
 * anything is written it shows the base commit and the gate's verdict, DATEIEN, ÄNDERUNGEN AM
 * MODELL (the semantic diff), DIAGNOSEN (the findings delta with the renamed keys and
 * moves) and the optional message. While the gate refuses, "Speichern" and "Als Vorschlag
 * speichern" are disabled; the server runs the same gate again.
 */
export function SaveDialog(props: SaveDialogProps) {
  return (
    <Dialog open={props.store !== undefined} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[800px] flex-col">
        {props.store !== undefined && <SaveFlow {...props} store={props.store} />}
      </DialogContent>
    </Dialog>
  );
}

type Gate =
  | { readonly kind: "checking" }
  /** The browser cannot run the check (the base or the working copy did not compile). */
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly check: SaveCheck; readonly after: CompiledSide };

/**
 * The gate's run on the client once the base and the working copy's compile are both there; also
 * the base side, which names removed elements and resolved findings.
 */
function useGate(
  store: WorkingCopyStore,
  workingCopy: WorkingCopy,
): { readonly gate: Gate; readonly before: CompiledSide | undefined } {
  const base = useBaseSide(store.base);
  const { compiled, version, error, files } = workingCopy;
  // The newest compile is of these very files (an edit just before the dialog opened may still
  // be on its way to the worker).
  const current =
    compiled !== undefined &&
    compiled.version === version &&
    workingCopyChange(files(), store.files) === undefined;
  const after = current ? compiled.result : undefined;
  const before = base.side;
  const check = useMemo(
    () =>
      before === undefined || after === undefined
        ? undefined
        : {
            check: saveCheck(before, after, store),
            after: { model: after.model, diagnostics: after.diagnostics },
          },
    [before, after, store],
  );
  if (base.failed || error?.version === version) {
    return { gate: { kind: "unavailable" }, before };
  }
  return {
    gate: check === undefined ? { kind: "checking" } : { kind: "ready", ...check },
    before,
  };
}

function SaveFlow(props: SaveDialogProps & { readonly store: WorkingCopyStore }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const { audience } = useAudience();
  const { store, currentRef } = props;
  const ref = refDisplayName(currentRef);
  const { gate, before } = useGate(store, props.workingCopy);
  // The request bodies carry only renames of the loaded commit's elements.
  const sent = useMemo(
    () => (before === undefined ? store : withCommitRenames(store, before.model)),
    [before, store],
  );
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const labels: SideLabels = {
    before: diagnosticLabels(before?.model, audience),
    after: diagnosticLabels(gate.kind === "ready" ? gate.after.model : undefined, audience),
  };

  const { target } = props;
  const commit = useMutation({
    mutationKey: editorSaveKey(currentRef, "commit"),
    mutationFn: async (text: string): Promise<SavedCommit> => {
      if (target.kind === "branch") {
        return callApi(ROUTES.commitChanges, {
          params: { ref: target.ref },
          body: saveRequest(sent, text),
        });
      }
      const result = await callApi(ROUTES.commitToProposal, {
        params: { number: target.number },
        body: proposalCommitRequest(sent, text),
      });
      return { ref: result.ref, commit: result.head };
    },
  });
  const files = changedFiles(store);
  const fallbackTitle = t("editor.save.proposalTitle", {
    count: files.length,
    path: files[0]?.path ?? "",
  });
  const propose = useMutation({
    mutationKey: editorSaveKey(currentRef, "propose"),
    mutationFn: (text: string) => {
      if (target.kind !== "branch") throw new Error("Only a branch takes new proposals");
      return callApi(ROUTES.createProposal, {
        body: createProposalRequest(sent, target.ref, text, fallbackTitle),
      });
    },
  });
  // A save goes on after "Abbrechen" closed the dialog: opened again meanwhile, the dialog shows it
  // pending, so the same working copy is not sent twice.
  const committing = useIsMutating({ mutationKey: editorSaveKey(currentRef, "commit") }) > 0;
  const proposing = useIsMutating({ mutationKey: editorSaveKey(currentRef, "propose") }) > 0;
  const pending = committing || proposing;

  // Everything compiled at the ref (the views, the diagnostics list, the editor's workspace) and
  // the ref list (its head) are stale once the branch moved, by this save or by someone else; a
  // commit of a proposal changes the proposal lists as well.
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: refQueryKey(currentRef) });
    void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
    if (target.kind === "proposal") {
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
    }
  };

  const failed = (error: unknown) => {
    const next = saveProblem(error, ref);
    setProblem(next);
    // The rebase flow starts from here: the workspace query loads the new head, and
    // the working copy keeps every unsaved change while it differs from the loaded commit.
    if (next.refChanged !== undefined) {
      props.onRefChanged(currentRef, next.refChanged.actual);
      invalidate();
    }
  };

  const save = async () => {
    setProblem(null);
    try {
      const result = await commit.mutateAsync(message);
      props.onSaved(result, store);
      invalidate();
    } catch (error) {
      failed(error);
    }
  };

  // A new proposal is a new branch: the ref list (the switcher's entry) and the proposal lists
  // change; the ref the editor loaded does not.
  const saveAsProposal = async () => {
    setProblem(null);
    try {
      const result = await propose.mutateAsync(message);
      void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      props.onProposed(result, store);
    } catch (error) {
      failed(error);
    }
  };

  const delta = shownDelta(gate, problem);
  const blocked =
    gate.kind === "checking" ||
    (gate.kind === "ready" && gate.check.blocked) ||
    problem?.refChanged !== undefined ||
    problem?.introduced !== undefined;

  return (
    <>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("editor.save.title")}</DialogTitle>
        <DialogDescription className="mt-1">
          {target.kind === "proposal"
            ? t("editor.save.descriptionProposal", { number: target.number })
            : t("editor.save.description", { ref })}
        </DialogDescription>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13px] text-text-3">
            {store.base === null ? (
              t("editor.save.baseEmpty", { ref })
            ) : (
              <Trans
                i18nKey="editor.save.base"
                values={{ ref, commit: shortCommit(store.base) }}
                components={{ commit: <span className="font-mono text-xs" /> }}
              />
            )}
          </p>
          <span className="flex-1" />
          <GateChip gate={gate} />
        </div>
        <GateNote gate={gate} labels={labels.after} />

        <Section title={t("editor.save.files")}>
          <ul className="flex flex-col gap-1">
            {files.map((file) => (
              <li key={file.path} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{file.path}</span>
                <Chip>{t(`editor.save.change.${file.change}`)}</Chip>
                {file.from !== undefined && (
                  <span className="text-[13px] text-text-3">
                    <Trans
                      i18nKey="editor.save.movedFrom"
                      values={{ path: file.from }}
                      components={{ path: <span className="font-mono text-xs" /> }}
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Section>
        {gate.kind === "ready" && (
          <Section title={t("editor.save.elements")}>
            <ModelChanges
              check={gate.check}
              labels={labels}
              fieldNames={fieldLabels(labels, before?.model, gate.after.model)}
            />
          </Section>
        )}
        {delta !== undefined && (
          <Section
            title={t("editor.save.diagnostics", {
              introduced: delta.introduced.length,
              resolved: delta.resolved.length,
            })}
          >
            <SaveDelta delta={delta} labels={labels} />
          </Section>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-message`} className="font-medium text-[13px]">
            {t("editor.save.message.label")}
          </label>
          <input
            id={`${id}-message`}
            type="text"
            maxLength={4000}
            value={message}
            placeholder={t("editor.save.message.placeholder")}
            onChange={(event) => setMessage(event.currentTarget.value)}
            className={INPUT}
          />
        </div>
        {problem !== null && (
          <Note role="alert">{t(problem.key, saveProblemParams(problem, t))}</Note>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button onClick={props.onClose}>{t("editor.save.cancel")}</Button>
        {canPropose(target, store) && (
          <Button disabled={blocked || pending} onClick={() => void saveAsProposal()}>
            {proposing ? t("editor.save.proposing") : t("editor.save.propose")}
          </Button>
        )}
        <Button variant="primary" disabled={blocked || pending} onClick={() => void save()}>
          {committing ? t("editor.save.saving") : t("editor.save.submit")}
        </Button>
      </div>
    </>
  );
}

/** The verdict as a chip: checking (neutral), no new errors (OK); a refusal is `GateNote`. */
function GateChip(props: { readonly gate: Gate }) {
  const { t } = useTranslation();
  const { gate } = props;
  if (gate.kind === "checking") {
    return (
      <span role="status">
        <Chip>{t("editor.save.gate.checking")}</Chip>
      </span>
    );
  }
  if (gate.kind === "ready" && !gate.check.blocked) {
    return (
      <span role="status">
        <Chip tone="ok">{t("editor.save.gate.ok")}</Chip>
      </span>
    );
  }
  return null;
}

/**
 * The refusal (the upload dialog's error note), naming the new error; or why the browser cannot
 * check, in which case the server's check on saving decides.
 */
function GateNote(props: { readonly gate: Gate; readonly labels: DiagnosticLabels }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { gate } = props;
  if (gate.kind === "unavailable") {
    return <Note role="status">{t("editor.save.gate.unavailable")}</Note>;
  }
  if (gate.kind !== "ready" || !gate.check.blocked) return null;
  const errors = gate.check.delta.introduced.filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  const first = errors[0];
  return (
    <p
      role="alert"
      className="rounded-lg border border-error-line bg-error-bg px-3 py-2.5 text-[13px] text-error-text"
    >
      {t("editor.save.gate.blocked", {
        count: errors.length,
        message: first === undefined ? "" : diagnosticMessage(locale, first, props.labels),
      })}
    </p>
  );
}

interface SideLabels {
  /** Names at the loaded commit: removed elements, resolved findings. */
  readonly before: DiagnosticLabels;
  /** Names in the working copy: added and changed elements, new findings. */
  readonly after: DiagnosticLabels;
}

/** Chips per change group, as in the upload preview; a first save adds every element. */
const MAX_CHANGE_CHIPS = 24;

/** Field lines per changed element; the rest is counted. */
const MAX_FIELD_LINES = 3;

const CHANGE_GROUPS = [
  ["added", "editor.save.elementsAdded"],
  ["removed", "editor.save.elementsRemoved"],
  ["changed", "editor.save.elementsChanged"],
] as const;

/**
 * The names of the field lines of changed elements: the working copy's, else the loaded commit's,
 * so an item or a step the change removed still reads by its name.
 */
function fieldLabels(
  labels: SideLabels,
  before: CompanyModel | undefined,
  after: CompanyModel,
): DiagnosticLabels {
  return {
    technical: labels.after.technical,
    element: (key) =>
      findElement(after, key) === undefined &&
      before !== undefined &&
      findElement(before, key) !== undefined
        ? labels.before.element(key)
        : labels.after.element(key),
    step: (process, step) => {
      const name = labels.after.step(process, step);
      return name !== step ? name : labels.before.step(process, step);
    },
  };
}

/**
 * ÄNDERUNGEN AM MODELL: Neu, Entfernt, Geändert with the elements as chips; in every audience mode
 * a changed element is followed by a 13px line naming its changed fields (`FieldLine`). The
 * value scales the save changes (`diff.propertyScales`) are one more group, "Werteskalen":
 * each property as a chip, followed by a 13px line with its values (`ScaleLine`).
 */
function ModelChanges(props: {
  readonly check: SaveCheck;
  readonly labels: SideLabels;
  readonly fieldNames: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { diff } = props.check;
  const groups = CHANGE_GROUPS.filter(([group]) => diff[group].length > 0);
  const scales = scaleChanges(diff);
  if (groups.length === 0 && scales.length === 0 && !diff.workspaceSettings?.length) {
    return <p className="text-[13px] text-text-3">{t("editor.save.elementsNone")}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {groups.map(([group, label]) => {
        const entries: readonly (DiffEntry | ChangedElement)[] = diff[group];
        const names = group === "removed" ? props.labels.before : props.labels.after;
        return (
          <div key={group} className="flex flex-wrap items-center gap-1.5" data-changes={group}>
            <span className="mr-1 font-medium text-[13px]">
              {t(label)} · {entries.length}
            </span>
            {entries.slice(0, MAX_CHANGE_CHIPS).map((entry) => (
              <ChangeChip
                key={entry.key}
                label={names.element(entry.key)}
                entry={entry}
                names={props.fieldNames}
              />
            ))}
            {entries.length > MAX_CHANGE_CHIPS && (
              <span className="text-[13px] text-text-3">
                {t("editor.save.more", { number: entries.length - MAX_CHANGE_CHIPS })}
              </span>
            )}
          </div>
        );
      })}
      <WorkspaceSettingsChanges changes={diff.workspaceSettings} />
      {scales.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-changes="propertyScales">
          <span className="mr-1 font-medium text-[13px]">
            {t("editor.save.propertyScales")} · {scales.length}
          </span>
          {scales.map((scale) => (
            <Fragment key={scale.property}>
              <Chip className={cn(props.fieldNames.technical && "font-mono")}>
                {scale.property}
              </Chip>
              <span className="mr-1.5 text-[13px] text-text-3">
                <ScaleLine change={scale} />
              </span>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

function ChangeChip(props: {
  readonly label: string;
  readonly entry: DiffEntry | ChangedElement;
  readonly names: DiagnosticLabels;
}) {
  const { t } = useTranslation();
  const { entry } = props;
  const fields = "fields" in entry ? entry.fields : undefined;
  return (
    <>
      <Chip className={cn(props.names.technical && "font-mono")}>{props.label}</Chip>
      {fields !== undefined && fields.length > 0 && (
        <span className="mr-1.5 text-[13px] text-text-3">
          {fields.slice(0, MAX_FIELD_LINES).map((field, index) => (
            <span key={fieldChangeKey(field)}>
              {index > 0 && "; "}
              <FieldLine change={field} element={entry} names={props.names} />
            </span>
          ))}
          {fields.length > MAX_FIELD_LINES &&
            ` ${t("editor.save.more", { number: fields.length - MAX_FIELD_LINES })}`}
        </span>
      )}
    </>
  );
}

/** A findings delta as DIAGNOSEN lists it: the new findings, then the fixed ones. */
interface ShownDelta {
  readonly introduced: readonly Diagnostic[];
  readonly resolved: readonly Diagnostic[];
}

/**
 * What DIAGNOSEN lists: the browser's check of the working copy; after the server refused the
 * save for new errors (422 `compile_errors`, a gate the browser's check passed or could not run),
 * the errors the server names (`details.introduced`) take the place of the browser's new
 * errors: the browser's new warnings and infos and its fixed findings stay when its check ran (the
 * server's list holds only errors, a check that passed none). `undefined`: nothing to list yet
 * (checking, or the check is unavailable and the server has not refused).
 */
function shownDelta(gate: Gate, problem: SaveProblem | null): ShownDelta | undefined {
  const check = gate.kind === "ready" ? gate.check.delta : undefined;
  const introduced = problem?.introduced;
  if (introduced !== undefined && introduced.length > 0) {
    if (check === undefined) return { introduced, resolved: [] };
    return {
      introduced: [
        ...introduced,
        ...check.introduced.filter((diagnostic) => diagnostic.severity !== "error"),
      ],
      resolved: check.resolved,
    };
  }
  return check;
}

/**
 * DIAGNOSEN: the new findings (severity word in its colour, "neu" chip), then the fixed ones in
 * `text-3` with an OK chip "behoben"; Experts also see the code.
 */
function SaveDelta(props: { readonly delta: ShownDelta; readonly labels: SideLabels }) {
  const { t } = useTranslation();
  const rows = deltaRows(props.delta);
  if (rows.length === 0) {
    return <p className="text-[13px] text-text-3">{t("editor.save.diagnosticsNone")}</p>;
  }
  return (
    <>
      <DeltaTable
        rows={rows.slice(0, MAX_DELTA_ROWS)}
        labels={props.labels}
        stateText={{
          column: t("editor.save.diagnosticState"),
          introduced: t("editor.save.introduced"),
          resolved: t("editor.save.resolved"),
        }}
        className="rounded-lg border border-border"
      />
      {rows.length > MAX_DELTA_ROWS && (
        <p className="text-[13px] text-text-3">
          {t("editor.save.more", { number: rows.length - MAX_DELTA_ROWS })}
        </p>
      )}
    </>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/** A neutral inner note (`surface-subtle`), as in the upload dialog: these are not findings. */
function Note(props: { readonly role: "alert" | "status"; readonly children: ReactNode }) {
  return (
    <p
      role={props.role}
      className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2"
    >
      {props.children}
    </p>
  );
}
