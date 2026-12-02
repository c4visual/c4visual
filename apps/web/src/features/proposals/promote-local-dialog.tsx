/**
 * "In den Katalog übernehmen" (web-review-queue-promote, LocalElements design, 680px): an Expert
 * moves a confirmed local element into the catalog. The dialog offers the target file (the
 * kind's default, another catalog file or a new one), the id in the catalog (the free one the
 * planner would suggest when the local id is taken there) and the related locals with a checkbox
 * to promote them too; it previews the batch (`promoteLocal`, ADR-0022) through features/edit and
 * shows the key change (recorded as `C4visual-Renamed-Key`), the owner, the files and the
 * findings. "Übernehmen" commits the previewed plan (`commitEdits` with its `planHash`): one
 * commit with origin `review` on `main` and scenarios, one more commit of the proposal on a
 * proposal ref (ADR-0023). On `main` and scenarios "Als Vorschlag senden" sends the batch as a
 * new proposal with origin `review` instead, under the VORSCHLAG title (`review-submit`). Disabled
 * while the change would add an error.
 */
import { type EditPreview, WritableRef } from "@c4visual/api-contract";
import type { CompanyModel, ElementKey } from "@c4visual/model";
import { useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { DeltaTable, deltaRows, MAX_DELTA_ROWS } from "../diagnostics/delta-table";
import { diagnosticLabels } from "../diagnostics/render";
import { type EditProblem, editProblemText } from "../edit/errors";
import type { EditTextOptions } from "../edit/labels";
import type { EditFieldIssue } from "../edit/operations";
import { type EditPreviewChip, editPreviewText } from "../edit/preview-text";
import { editSubmitModes, operationsProposalRequest } from "../edit/submit";
import { type EditContext, useEditPreview, useEditSubmit } from "../edit/use-edit";
import { useWorkspaceFile } from "../views/compiled";
import { nameOf } from "../views/names";
import { Chip } from "../views/ui/panel";
import type { LocalElementKind, LocalReviewItem, LocalReviewQueue } from "./local-elements";
import {
  catalogFiles,
  declaresOwner,
  hasOwner,
  initialPromoteForm,
  isCatalogFile,
  localIdOf,
  type PromoteForm,
  type PromoteIdState,
  promotedKey,
  promotedKind,
  promoteIdState,
  promoteOperations,
  type RelatedLocals,
  relatedLocals,
  toggleAlong,
} from "./promote-local";
import { useReviewRetry } from "./review-resend";
import {
  ReviewFooter,
  ReviewProposalSection,
  ReviewSent,
  type ReviewSubmitKind,
  reviewBlockers,
  reviewProposalTitle,
  Section,
} from "./review-submit";

const MONO = "font-mono text-xs";
const FIELD =
  "box-border min-h-10 rounded-lg border border-border-input bg-surface px-2.5 font-mono text-text text-xs aria-[invalid=true]:border-error-line";
/** The select's value of "Neue Katalogdatei …" (no workspace path is empty). */
const NEW_FILE = "";

/** What the dialog promotes: the row's element, with the page's compile it was opened on. */
export interface PromoteTarget {
  readonly item: LocalReviewItem;
  readonly queue: LocalReviewQueue;
  readonly model: CompanyModel;
  /** The compiled commit, for the declaration's text (does it state its owner?). */
  readonly commit: string;
}

/** The issue of a field of the element's own operation, from the schema or the planner. */
function fieldIssue(
  issues: readonly EditFieldIssue[],
  index: number,
  field: "id" | "file",
): boolean {
  return issues.some((issue) => issue.index === index && issue.field === field);
}

/** The dialog, kept on what it was opened on (the element leaves the list after the commit). */
export function PromoteDialog(props: {
  readonly currentRef: string;
  readonly target: PromoteTarget;
  readonly onClose: () => void;
  /** Where the focus goes once the dialog has closed (its opener may have left the page). */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const session = useSession().data;
  const id = useId();
  const { currentRef, target } = props;
  const { item, model } = target;
  const { element } = item;
  const kind = promotedKind(element.kind);
  const related = useMemo(() => relatedLocals(target.queue, item), [target.queue, item]);
  const options = useMemo(() => catalogFiles(model, kind), [model, kind]);

  const [form, setForm] = useState<PromoteForm>(() => initialPromoteForm(model, item, related));
  const [newFile, setNewFile] = useState(false);
  const [newPath, setNewPath] = useState("");
  // The typed proposal title; until one is typed, the preview's suggestion.
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<ReviewSubmitKind>("commit");
  const file = newFile ? newPath.trim() : form.file;
  const fileInvalid = newFile && newPath.trim() !== "" && !isCatalogFile(file);
  const idState = promoteIdState(model, element.key, form.id);
  const sendable = isCatalogFile(file) && idState.status === "free";
  const batch = useMemo(
    () => promoteOperations(model, item, related, { ...form, file }),
    [model, item, related, form, file],
  );

  const context: EditContext = useMemo(
    () => ({ role: session?.role ?? null, technical: true }),
    [session?.role],
  );
  const { state, retry: retryPreview } = useEditPreview({
    ref: currentRef,
    operations: sendable ? batch.operations : [],
    context,
  });
  const submit = useEditSubmit({ ref: currentRef, context });
  const preview = state.status === "ready" ? state.preview : undefined;
  const textOptions: EditTextOptions = { t, locale, audience: "expert", model };
  const text =
    preview === undefined ? undefined : editPreviewText(preview, currentRef, textOptions);
  const problem: EditProblem | undefined =
    submit.problem ?? (state.status === "failed" ? state.problem : undefined);
  const issues = [...(state.status === "invalid" ? state.fields : []), ...(problem?.fields ?? [])];
  const idError = idState.status !== "free" || fieldIssue(issues, batch.index, "id");
  const fileError = fileInvalid || fieldIssue(issues, batch.index, "file");

  const change = (next: Partial<PromoteForm>) => {
    submit.reset();
    setForm((current) => ({ ...current, ...next }));
  };
  const toggle = (key: ElementKey, checked: boolean) => {
    change({ along: toggleAlong(related, element.key, form.along, key, checked) });
  };

  const close = () => {
    if (!submit.submitting) props.onClose();
  };
  const proposes = editSubmitModes(session?.role, currentRef)?.alternative === "propose";
  const suggestedTitle = reviewProposalTitle(preview, currentRef, textOptions);
  const shownTitle = title ?? suggestedTitle;
  const blockers = reviewBlockers(state, shownTitle);
  const send = (kind: ReviewSubmitKind) => {
    if (state.status !== "ready") return;
    setSending(kind);
    const { operations, preview: planned } = state;
    const target = WritableRef.safeParse(currentRef);
    retrying.onSend(
      kind === "propose" && target.success
        ? operationsProposalRequest({
            target: target.data,
            operations,
            preview: planned,
            title: shownTitle,
            suggested: suggestedTitle,
          })
        : undefined,
    );
    submit.submit(
      kind === "commit"
        ? { kind, operations, preview: planned }
        : { kind, operations, preview: planned, title: shownTitle, suggested: suggestedTitle },
    );
  };
  // "Erneut versuchen": a failed commit is sent again, a failed proposal only when its lost
  // create made none (`useReviewRetry`), a failed preview is fetched again.
  const retrying = useReviewRetry({
    author: session?.user.id,
    problem: submit.problem,
    sending,
    resend: () => send(sending),
    retryPreview,
  });
  const { retry } = retrying;
  const submitted = submit.submitted ?? retrying.recovered;
  const department = element.provenance.department;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        onCloseAutoFocus={props.onCloseAutoFocus}
        className="flex max-h-[calc(100vh-108px)] w-[680px] flex-col"
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("proposals.local.action.promote")}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">
            {t(`proposals.local.promote.description.${element.kind}`, {
              name: element.name,
              department: department === undefined ? "" : nameOf(model, department),
            })}
          </DialogDescription>
        </div>
        {submitted !== undefined ? (
          <ReviewSent submitted={submitted} currentRef={currentRef} onClose={props.onClose} />
        ) : (
          <>
            <div
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4"
              data-preview-state={state.status}
            >
              <Gate
                currentRef={currentRef}
                pending={state.status === "pending"}
                preview={preview}
                chip={text?.chips[0]}
              />
              <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-file`} className="font-medium text-[13px] leading-[19px]">
                    {t("proposals.local.promote.file.label")}
                  </label>
                  <select
                    id={`${id}-file`}
                    value={newFile ? NEW_FILE : form.file}
                    aria-describedby={`${id}-file-hint`}
                    aria-invalid={!newFile && fileError}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      submit.reset();
                      setNewFile(value === NEW_FILE);
                      if (value !== NEW_FILE) change({ file: value });
                    }}
                    className={FIELD}
                  >
                    {options.map((path) => (
                      <option key={path} value={path}>
                        {path}
                      </option>
                    ))}
                    <option value={NEW_FILE}>{t("proposals.local.promote.file.new")}</option>
                  </select>
                  {newFile && (
                    <>
                      <label htmlFor={`${id}-path`} className="sr-only">
                        {t("proposals.local.promote.file.newLabel")}
                      </label>
                      <input
                        id={`${id}-path`}
                        type="text"
                        value={newPath}
                        placeholder={t("proposals.local.promote.file.placeholder")}
                        aria-describedby={`${id}-file-hint`}
                        aria-invalid={fileError}
                        onChange={(event) => {
                          submit.reset();
                          setNewPath(event.currentTarget.value);
                        }}
                        className={FIELD}
                      />
                    </>
                  )}
                  <span
                    id={`${id}-file-hint`}
                    className={cn("text-xs", fileError ? "text-error-text" : "text-text-muted")}
                  >
                    {fileError
                      ? t("proposals.local.promote.file.invalid")
                      : t(`proposals.local.promote.file.hint.${kind}`)}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-id`} className="font-medium text-[13px] leading-[19px]">
                    {t("proposals.local.promote.id.label")}
                  </label>
                  <input
                    id={`${id}-id`}
                    type="text"
                    value={form.id}
                    aria-describedby={`${id}-id-hint`}
                    aria-invalid={idError}
                    onChange={(event) => change({ id: event.currentTarget.value.trim() })}
                    className={FIELD}
                  />
                  <span
                    id={`${id}-id-hint`}
                    className={cn("text-xs", idError ? "text-error-text" : "text-text-muted")}
                  >
                    <IdHint state={idState} model={model} localKey={element.key} id={form.id} />
                  </span>
                </div>
              </div>
              <Section title={t("proposals.local.promote.keys.heading")}>
                <KeyChanges
                  preview={preview}
                  fallback={
                    idState.status === "free"
                      ? { [element.key]: promotedKey(element.key, form.id) }
                      : {}
                  }
                />
                <p className="text-text-muted text-xs leading-[18px]">
                  {t("proposals.local.promote.keys.note")}
                  <OwnerSentence target={target} />
                </p>
              </Section>
              <Related
                kind={element.kind}
                name={element.name}
                related={related}
                along={form.along}
                onToggle={toggle}
              />
              {preview !== undefined && (
                <Section title={t("proposals.review.files.title")}>
                  <ul className="flex flex-col gap-2">
                    {preview.files.map((entry) => (
                      <li
                        key={entry.path}
                        data-file={entry.path}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span className={MONO}>{entry.path}</span>
                        <Chip className="whitespace-nowrap">
                          {t(`proposals.review.files.change.${entry.change}`)}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {preview !== undefined && <Findings preview={preview} model={model} />}
              {proposes && preview !== undefined && (
                <ReviewProposalSection
                  title={shownTitle}
                  onTitle={(next) => {
                    submit.reset();
                    setTitle(next);
                  }}
                  disabled={submit.submitting}
                />
              )}
              {problem !== undefined && (
                <p
                  role="alert"
                  className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
                >
                  {editProblemText(problem, textOptions, preview)}
                  {problem.retry === true && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={retry}
                        className="cursor-pointer font-semibold text-accent hover:text-accent-hover"
                      >
                        {t("proposals.local.promote.retry")}
                      </button>
                    </>
                  )}
                </p>
              )}
            </div>
            <ReviewFooter
              blockers={blockers}
              proposes={proposes}
              submitting={submit.submitting ? sending : undefined}
              commitLabel={{
                idle: t("proposals.local.promote.submit"),
                running: t("proposals.local.promote.submitting"),
              }}
              onCancel={close}
              onSubmit={send}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Geprüft gegen main, Stand 9b31e07" and the gate chip, "Vorschau wird berechnet …" while the
 * preview is on its way, nothing while there is none (a refusal says why below).
 */
export function Gate(props: {
  readonly currentRef: string;
  readonly pending: boolean;
  readonly preview: EditPreview | undefined;
  readonly chip: EditPreviewChip | undefined;
}) {
  const { t } = useTranslation();
  if (props.preview === undefined) {
    return props.pending ? (
      <p role="status" className="text-[13px] text-text-3">
        {t("edit.preview.calculating")}
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-[13px] text-text-2">
        <Trans
          i18nKey="proposals.local.promote.base"
          values={{ ref: props.currentRef, commit: shortCommit(props.preview.baseCommit) }}
          components={{ mono: <span className={MONO} /> }}
        />
      </p>
      <span className="flex-1" />
      {props.chip !== undefined && (
        <Chip tone={props.chip.tone} className="whitespace-nowrap">
          {props.chip.text}
        </Chip>
      )}
    </div>
  );
}

/**
 * The id field's 12px line: free (with "<own> ist im Katalog schon vergeben." when the local's
 * own id is taken there), the suggestion for a taken id, or the refusal (no identifier, a
 * reserved word).
 */
function IdHint(props: {
  readonly state: PromoteIdState;
  readonly model: CompanyModel;
  readonly localKey: ElementKey;
  readonly id: string;
}) {
  const { t } = useTranslation();
  const { state } = props;
  if (state.status === "invalid") return <>{t("proposals.local.promote.id.invalid")}</>;
  if (state.status === "reserved") {
    return <>{t("proposals.local.promote.id.reserved", { id: props.id })}</>;
  }
  if (state.status === "taken") {
    return <>{t("proposals.local.promote.id.taken", { suggestion: state.suggestion })}</>;
  }
  const own = localIdOf(props.localKey);
  const ownTaken =
    own !== props.id && promoteIdState(props.model, props.localKey, own).status === "taken";
  return (
    <>
      {ownTaken
        ? t("proposals.local.promote.id.suggested", { taken: own })
        : t("proposals.local.promote.id.hint")}
    </>
  );
}

/** SCHLÜSSEL: `old → new` per renamed key (the preview's, parts included); also the map dialog's. */
export function KeyChanges(props: {
  readonly preview: EditPreview | undefined;
  readonly fallback: Readonly<Record<string, string>>;
}) {
  const entries = Object.entries(props.preview?.renamedKeys ?? props.fallback);
  return (
    <ul className="flex flex-col gap-1">
      {entries.map(([before, after]) => (
        <li key={before} data-renamed={before} className="text-[13px] leading-[19px]">
          <span className={MONO}>{before}</span> →{" "}
          <span className={cn(MONO, "font-semibold")}>{after}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * " Eigentümer wird Einkauf (fehlte bisher)." when the declaration has no `owner` (the promote
 * writes it), " Eigentümer bleibt Einkauf." when it has one; nothing for transaction data or
 * while the file loads.
 */
function OwnerSentence(props: { readonly target: PromoteTarget }) {
  const { t } = useTranslation();
  const { element } = props.target.item;
  const file = useWorkspaceFile(props.target.commit, element.provenance.file);
  if (!hasOwner(element) || file.data === undefined) return null;
  const owner = ("owner" in element ? element.owner : undefined) ?? element.provenance.department;
  if (owner === undefined) return null;
  const name = nameOf(props.target.model, owner);
  return (
    <>
      {" "}
      {declaresOwner(file.data, element.provenance.range)
        ? t("proposals.local.promote.owner.kept", { owner: name })
        : t("proposals.local.promote.owner.added", { owner: name })}
    </>
  );
}

/**
 * The related locals with their checkboxes: those it requires, those that refer to it, then
 * those the latter need.
 */
function Related(props: {
  readonly kind: LocalElementKind;
  readonly name: string;
  readonly related: RelatedLocals;
  readonly along: ReadonlySet<ElementKey>;
  readonly onToggle: (key: ElementKey, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const { related } = props;
  return (
    <>
      {related.requires.length > 0 && (
        <Section title={t("proposals.local.promote.requires.heading")}>
          {related.requires.map((other) => (
            <AlongBox
              key={other.element.key}
              item={other}
              checked={props.along.has(other.element.key)}
              onToggle={props.onToggle}
              hint={t("proposals.local.promote.requires.hint", { name: props.name })}
            />
          ))}
        </Section>
      )}
      {related.dependents.length > 0 && (
        <Section title={t("proposals.local.promote.dependents.heading")}>
          {related.dependents.map((other) => (
            <AlongBox
              key={other.element.key}
              item={other}
              checked={props.along.has(other.element.key)}
              onToggle={props.onToggle}
              hint={t("proposals.local.promote.dependents.hint", {
                what: t(`proposals.local.promote.definite.${other.element.kind}`),
                target: t(`proposals.local.promote.catalogTarget.${props.kind}`),
              })}
            />
          ))}
        </Section>
      )}
      {related.needed.length > 0 && (
        <Section title={t("proposals.local.promote.needed.heading")}>
          {related.needed.map((other) => (
            <AlongBox
              key={other.element.key}
              item={other}
              checked={props.along.has(other.element.key)}
              onToggle={props.onToggle}
              hint={t("proposals.local.promote.needed.hint")}
            />
          ))}
        </Section>
      )}
    </>
  );
}

/** "Auch übernehmen: Umsätze je Lieferant interface:einkauf.erp_bewertung", with its hint. */
function AlongBox(props: {
  readonly item: LocalReviewItem;
  readonly checked: boolean;
  readonly hint: string;
  readonly onToggle: (key: ElementKey, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { element } = props.item;
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={props.checked}
        aria-describedby={`${id}-hint`}
        onChange={(event) => props.onToggle(element.key, event.currentTarget.checked)}
        className="mt-0.5 size-4 shrink-0 accent-accent-fill"
      />
      <label htmlFor={id} className="text-[13px] leading-[19px]">
        {t("proposals.local.promote.along", { name: element.name })}{" "}
        <span className={cn(MONO, "text-text-muted")}>{element.key}</span>
        <br />
        <span id={`${id}-hint`} className="text-text-muted text-xs leading-[18px]">
          {props.hint}
        </span>
      </label>
    </div>
  );
}

/**
 * DIAGNOSEN · 1 BEHOBEN: the findings the promote (or the map) brings in and the ones it
 * resolves.
 */
export function Findings(props: { readonly preview: EditPreview; readonly model: CompanyModel }) {
  const { t } = useTranslation();
  const { preview } = props;
  const rows = deltaRows(preview);
  const title = [
    t("proposals.local.promote.findings.heading"),
    ...(preview.introduced.length > 0
      ? [t("edit.preview.introduced", { number: preview.introduced.length })]
      : []),
    ...(preview.resolved.length > 0
      ? [t("edit.preview.resolved", { number: preview.resolved.length })]
      : []),
  ].join(" · ");
  return (
    <Section title={title}>
      {rows.length === 0 ? (
        <p className="text-[13px] text-text-3">{t("proposals.local.promote.findings.none")}</p>
      ) : (
        <>
          <DeltaTable
            rows={rows.slice(0, MAX_DELTA_ROWS)}
            labels={{
              before: diagnosticLabels(props.model, "expert"),
              after: diagnosticLabels(props.model, "expert", preview),
            }}
            stateText={{
              column: t("editor.save.diagnosticState"),
              introduced: t("edit.preview.finding.introduced"),
              resolved: t("edit.preview.finding.resolved"),
            }}
            className="rounded-lg border border-border"
          />
          {rows.length > MAX_DELTA_ROWS && (
            <p className="text-[13px] text-text-3">
              {t("edit.preview.more", { number: rows.length - MAX_DELTA_ROWS })}
            </p>
          )}
        </>
      )}
    </Section>
  );
}
