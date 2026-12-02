/**
 * "Vorhandenem Element zuordnen" (web-review-queue-map, LocalElements design, 600px): an Expert
 * resolves a duplicate local element by mapping it onto a catalog element of its kind. The dialog
 * offers the target (the C4V-LOC-002 candidate preselected, only top-level catalog elements of the
 * same kind), lists every reference the map rewrites (a list that names the target already keeps
 * it once), and previews the `mapLocal` (ADR-0022) through features/edit: the key change
 * (recorded as `C4visual-Renamed-Key`), the files and the findings. A refusal of the planner
 * (`part_references`, `shadowed_reference`, …) is explained in its own sentence; a neutral note
 * says when a map is impossible. "Zuordnen" commits the previewed plan (`commitEdits` with its
 * `planHash`): one commit with origin `review` on `main` and scenarios, one more commit of the
 * proposal on a proposal ref (ADR-0023). On `main` and scenarios "Als Vorschlag senden" sends the
 * map as a new proposal with origin `review` instead, under the VORSCHLAG title (`review-submit`).
 * Disabled while the change would add an error.
 */
import { WritableRef } from "@c4visual/api-contract";
import type { EditFailureReason, ElementKey } from "@c4visual/model";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { type EditProblem, editProblemText } from "../edit/errors";
import { type EditTextOptions, interpolate, NO_NAMES, plannedLabels } from "../edit/labels";
import { editSubmitModes, operationsProposalRequest } from "../edit/submit";
import { type EditContext, useEditPreview, useEditSubmit } from "../edit/use-edit";
import { dslPath, nameOf } from "../views/names";
import { enumLabel, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import type { LocalElement } from "./local-elements";
import {
  initialMapTarget,
  localReferenceText,
  mapOperation,
  mapTargets,
  type RewrittenReference,
  rewrittenReferences,
} from "./map-local";
import { Findings, KeyChanges, type PromoteTarget } from "./promote-local-dialog";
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
/** The select's value while no target is chosen (no element key is empty). */
const NONE = "";

/** The planner's refusals of a `mapLocal` that the dialog explains in its own words. */
const MAP_REFUSALS = [
  "not_found",
  "not_department_owned",
  "wrong_kind",
  "part_references",
  "shadowed_reference",
  "duplicate_declaration",
] as const satisfies readonly EditFailureReason[];

type MapRefusal = (typeof MAP_REFUSALS)[number];

function isMapRefusal(reason: string): reason is MapRefusal {
  return (MAP_REFUSALS as readonly string[]).includes(reason);
}

/**
 * The sentence of a refused preview or commit: the map's own for a planner refusal
 * (`proposals.local.map.refusal.<reason>`), the guided forms' otherwise. A `shadowed_reference`
 * that names a field (a hop or a `unit` that would reach another field of the same name after
 * the map) has its own sentence.
 */
function problemText(
  problem: EditProblem,
  options: EditTextOptions,
  ref: string,
  names = NO_NAMES,
): string {
  const invalid = problem.invalid;
  if (invalid === undefined || !isMapRefusal(invalid.reason)) {
    return editProblemText(problem, options, names);
  }
  const values = interpolate(invalid.params, plannedLabels(options, names), options);
  const field =
    invalid.reason === "shadowed_reference" &&
    typeof invalid.params.element === "string" &&
    invalid.params.element.startsWith("field:");
  return options.t(`proposals.local.map.refusal.${field ? "shadowed_field" : invalid.reason}`, {
    ...values,
    ref,
  });
}

/** The dialog, kept on what it was opened on (the element leaves the list after the commit). */
export function MapDialog(props: {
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
  const { currentRef } = props;
  const { item, model } = props.target;
  const { element } = item;
  const targets = useMemo(() => mapTargets(model, element, locale), [model, element, locale]);
  const [target, setTarget] = useState<ElementKey | undefined>(() =>
    initialMapTarget(item, targets),
  );
  const references = useMemo(() => rewrittenReferences(item, target), [item, target]);
  // The typed proposal title; until one is typed, the preview's suggestion.
  const [title, setTitle] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<ReviewSubmitKind>("commit");

  const context: EditContext = useMemo(
    () => ({ role: session?.role ?? null, technical: true }),
    [session?.role],
  );
  const { state, retry: retryPreview } = useEditPreview({
    ref: currentRef,
    operations: target === undefined ? [] : [mapOperation(element.key, target)],
    context,
  });
  const submit = useEditSubmit({ ref: currentRef, context });
  const preview = state.status === "ready" ? state.preview : undefined;
  const textOptions: EditTextOptions = { t, locale, audience: "expert", model };
  const problem: EditProblem | undefined =
    submit.problem ?? (state.status === "failed" ? state.problem : undefined);
  const targetError = problem?.fields.some((issue) => issue.field === "target") ?? false;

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
  const suggested = target !== undefined && target === item.similar;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        onCloseAutoFocus={props.onCloseAutoFocus}
        className="flex max-h-[calc(100vh-108px)] w-[600px] flex-col"
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("proposals.local.action.map")}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2">
            {t("proposals.local.map.description", { name: element.name })}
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
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-target`} className="font-medium text-[13px] leading-[19px]">
                  {t("proposals.local.map.target.label")}
                </label>
                <select
                  id={`${id}-target`}
                  value={target ?? NONE}
                  disabled={targets.length === 0}
                  aria-describedby={`${id}-target-hint`}
                  aria-invalid={targetError}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    submit.reset();
                    setTarget(value === NONE ? undefined : (value as ElementKey));
                  }}
                  className="box-border min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text aria-[invalid=true]:border-error-line"
                >
                  {target === undefined && (
                    <option value={NONE}>
                      {targets.length === 0
                        ? t("proposals.local.map.target.none")
                        : t("proposals.local.map.target.placeholder")}
                    </option>
                  )}
                  {targets.map((option) => (
                    <option key={option.key} value={option.key}>
                      {t("proposals.local.map.target.option", {
                        name: option.name,
                        id: dslPath(option.key),
                      })}
                    </option>
                  ))}
                </select>
                <span id={`${id}-target-hint`} className="text-text-muted text-xs">
                  {suggested
                    ? t("proposals.local.map.target.suggested")
                    : t("proposals.local.map.target.hint")}
                </span>
              </div>
              <Section
                title={t("proposals.local.map.references.heading", { number: references.length })}
              >
                {references.length === 0 ? (
                  <p className="text-[13px] text-text-3">
                    {t("proposals.local.map.references.none")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {references.map((reference) => (
                      <ReferenceRow
                        key={`${reference.element.key} ${reference.path.join(".")}`}
                        reference={reference}
                        local={element}
                        target={target}
                        targetName={target === undefined ? undefined : nameOf(model, target)}
                      />
                    ))}
                  </ul>
                )}
              </Section>
              {target !== undefined && (
                <Section title={t("proposals.local.promote.keys.heading")}>
                  <KeyChanges preview={preview} fallback={{ [element.key]: target }} />
                </Section>
              )}
              {state.status === "pending" && (
                <p role="status" className="text-[13px] text-text-3">
                  {t("edit.preview.calculating")}
                </p>
              )}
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
                  {problemText(problem, textOptions, currentRef, preview)}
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
              <p className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
                {t("proposals.local.map.note")}
              </p>
            </div>
            <ReviewFooter
              blockers={blockers}
              proposes={proposes}
              submitting={submit.submitting ? sending : undefined}
              commitLabel={{
                idle: t("proposals.local.map.submit"),
                running: t("proposals.local.map.submitting"),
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
 * One rewritten reference (200px | rest): "Rolle Schichtführer/in · uses", then
 * `schichtplan → mes` with "MES steht dort schon; es wird nur einmal geführt." where the list
 * names the target already, or the part that refuses the map.
 */
function ReferenceRow(props: {
  readonly reference: RewrittenReference;
  readonly local: LocalElement;
  readonly target: ElementKey | undefined;
  readonly targetName: string | undefined;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { reference, local, target } = props;
  const { element } = reference;
  let note: ReactNode = null;
  if (reference.part !== undefined) {
    note = t("proposals.local.map.references.part", { part: dslPath(reference.part) });
  } else if (reference.kept && props.targetName !== undefined) {
    note = t("proposals.local.map.references.kept", { target: props.targetName });
  }
  return (
    <li
      data-reference={`${element.key} ${reference.path.join(".")}`}
      className="grid grid-cols-[200px_minmax(0,1fr)] gap-3 rounded-lg bg-surface-subtle px-3 py-1.5 text-[13px] leading-[19px]"
    >
      <span className="min-w-0 break-words text-text-2">
        {t("proposals.local.map.references.element", {
          kind: enumLabel(plain, "elementKind", element.kind),
          name: element.name,
        })}{" "}
        · <span className={MONO}>{reference.path.join(".")}</span>
      </span>
      <span className="min-w-0 break-words">
        <span className={MONO}>{localReferenceText(local, element, reference.part)}</span>
        {reference.part === undefined && target !== undefined && (
          <>
            {" "}
            → <span className={cn(MONO, "font-semibold")}>{dslPath(target)}</span>
          </>
        )}
        {note !== null && (
          <>
            <br />
            <span
              className={cn(
                "text-xs",
                reference.part === undefined ? "text-text-muted" : "text-error-text",
              )}
            >
              {note}
            </span>
          </>
        )}
      </span>
    </li>
  );
}
