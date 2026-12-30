import {
  CorrectInterviewDraftRequest,
  EDIT_LIMITS,
  type InterviewDraftPreview,
  type InterviewWriter,
  ROUTES,
} from "@c4visual/api-contract";
import type { DataKey, EditOperation, LandscapeKey, OrgKey } from "@c4visual/model";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DialogNote,
  LONG_DIALOG,
  LONG_DIALOG_BODY,
  useFirstMissing,
} from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, callApi } from "../../lib/api";
import { cn } from "../../lib/utils";
import { editProblem, editProblemText } from "../edit/errors";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { stepLinkValue } from "../process-edit/link-options";
import { ChipsField } from "../process-edit/step-link-form";
import { stepLinkOperations } from "../process-journey/step-links";
import { usePlainT } from "../views/text";
import type { DraftSelection } from "./draft-cards";
import { interviewElementName, interviewPreviewNames } from "./draft-names";
import { interviewReviewProblem } from "./use-review";

const detailOf = (error: ApiRequestError, key: string): unknown =>
  error.details !== null && typeof error.details === "object"
    ? Reflect.get(error.details, key)
    : undefined;

export interface DraftCorrectionSelection {
  readonly selection: DraftSelection;
  readonly revision: number;
  readonly operationCount: number;
}
/** Fields produce the existing semantic vocabulary; no DSL/XML editor or company query. */
export function DraftCorrection(props: {
  readonly id: string;
  readonly selected: DraftCorrectionSelection;
  readonly preview: InterviewDraftPreview;
  readonly writer: InterviewWriter | null;
  readonly revision: number;
  readonly disabled: boolean;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const { locale } = useLocale();
  const { selection } = props.selected;
  const element = selection.kind === "element" ? selection.element : undefined;
  const step = selection.kind === "step" ? selection.step : undefined;
  // The step names of a diagram drawn before the interview are its labels (the engine copies
  // them into unnamed steps): a correction never writes them into the DSL, so the name is shown,
  // not edited. A diagram this interview generated follows its steps: the server generates it
  // again after a rename, so that name stays editable.
  const drawn =
    selection.kind === "step" &&
    selection.process.bpmnFile !== undefined &&
    !(props.preview.generated ?? []).includes(selection.process.key);
  const [name, setName] = useState(element?.name ?? step?.name ?? "");
  const [count, setCount] = useState(
    element?.kind === "role" && element.count !== undefined ? String(element.count) : "",
  );
  // A KPI, a report or a field: its business statements only (ADR-0041 for a field).
  const described =
    selection.kind === "measure"
      ? selection.measure
      : selection.kind === "report"
        ? selection.report
        : selection.kind === "field"
          ? selection.field
          : element;
  const [description, setDescription] = useState(described?.description ?? "");
  const [unit, setUnit] = useState(
    selection.kind === "measure" ? (selection.measure.unit ?? "") : "",
  );
  const [target, setTarget] = useState(
    selection.kind === "measure" ? (selection.measure.targetValue ?? "") : "",
  );
  const [purpose, setPurpose] = useState(
    selection.kind === "usage" ? (selection.purpose ?? "") : "",
  );
  const [system, setSystem] = useState(
    step?.system ?? (selection.kind === "usage" ? selection.target : ""),
  );
  const [manual, setManual] = useState(step?.manual ?? false);
  const [reads, setReads] = useState<readonly string[]>(step?.reads ?? []);
  const [writes, setWrites] = useState<readonly string[]>(step?.writes ?? []);
  const [maintains, setMaintains] = useState(
    selection.kind === "maintenance" ? selection.maintains : true,
  );
  const nameHint = useId();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [failure, setFailure] = useState<unknown>();
  const [uncertain, setUncertain] = useState(false);
  const frozen = useRef<ReturnType<typeof CorrectInterviewDraftRequest.parse> | null>(null);
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  // Save pressed while every field still shows the selection: a neutral note, no field marks.
  const [unchanged, setUnchanged] = useState(false);
  const [tries, setTries] = useState(0);
  const body = useFirstMissing(tries);
  // Without a field to go to, what is wrong stands at the top alone.
  useEffect(() => {
    if (tries > 0 && body.current?.querySelector("[aria-invalid=true]") === null)
      body.current.scrollTop = 0;
  }, [tries, body]);
  const changed = props.selected.revision !== props.revision;
  const locked = props.disabled || !props.writer || pending || uncertain || changed;
  const label = (key: string) =>
    interviewElementName(props.preview, key, t("interview.chat.unknownName"));
  const choices = [
    ...new Map(
      [...props.preview.catalog, ...props.preview.elements].map((item) => [item.key, item]),
    ).values(),
  ];
  const systems = choices.filter((item) =>
    ["system", "module", "container", "component", "asset"].includes(item.kind),
  );
  const data = choices.filter((item) =>
    ["masterData", "attributeGroup", "transactionData"].includes(item.kind),
  );
  const operations = (): EditOperation[] => {
    if (selection.kind === "element") {
      const edits: EditOperation[] = [];
      if (
        selection.element.kind === "role" &&
        (name !== selection.element.name ||
          count !== (selection.element.count === undefined ? "" : String(selection.element.count)))
      )
        edits.push({
          op: "updateRole",
          role: selection.element.key,
          name,
          count: count.trim() === "" ? null : Number(count),
        });
      if (description !== (selection.element.description ?? ""))
        edits.push({
          op: "setDescription",
          element: selection.element.key,
          description: description.trim() === "" ? null : description,
        });
      return edits;
    }
    if (selection.kind === "step") {
      // Only the fields that differ from the step, as the journey's step form sends them.
      const before = stepLinkValue(selection.step);
      const { system: _, ...kept } = before;
      const [link] = stepLinkOperations(selection.process.key, selection.step.id, before, {
        ...kept,
        ...(system ? { system: system as LandscapeKey } : {}),
        manual,
        reads: reads as readonly DataKey[],
        writes: writes as readonly DataKey[],
      });
      const renamed = !drawn && name !== (selection.step.name ?? "");
      if (!renamed) return link === undefined ? [] : [link];
      return [
        {
          ...(link ?? {
            op: "linkStep" as const,
            process: selection.process.key,
            step: selection.step.id,
          }),
          name,
        },
      ];
    }
    if (selection.kind === "measure") {
      const { measure } = selection;
      const text = (value: string) => (value.trim() === "" ? null : value);
      return [
        ...(description !== (measure.description ?? "")
          ? [
              {
                op: "setMeasureField" as const,
                measure: measure.key,
                description: text(description),
              },
            ]
          : []),
        ...(unit !== (measure.unit ?? "")
          ? [{ op: "setMeasureField" as const, measure: measure.key, unit: text(unit) }]
          : []),
        ...(target !== (measure.targetValue ?? "")
          ? [{ op: "setMeasureField" as const, measure: measure.key, target: text(target) }]
          : []),
      ];
    }
    if (selection.kind === "report")
      return description === (selection.report.description ?? "")
        ? []
        : [
            {
              op: "setReportField",
              report: selection.report.key,
              description: description.trim() === "" ? null : description,
            },
          ];
    if (selection.kind === "field")
      return description === (selection.field.description ?? "")
        ? []
        : [
            {
              op: "setElementField",
              element: selection.field.key,
              description: description.trim() === "" ? null : description,
            },
          ];
    if (selection.kind === "maintenance")
      return maintains === selection.maintains
        ? []
        : [
            {
              op: "setMaintainedBy",
              department: props.preview.department as OrgKey,
              group: selection.group,
              maintains,
            },
          ];
    if (system === selection.target && purpose === (selection.purpose ?? "")) return [];
    const by = props.preview.elements.find((item) => item.key === selection.by);
    // Removing a target removes ALL its purposes. Re-add the other actual statements unchanged.
    const other =
      by !== undefined && (by.kind === "role" || by.kind === "department")
        ? by.uses.filter(
            (usage) => usage.target === selection.target && usage.purpose !== selection.purpose,
          )
        : [];
    return [
      { op: "removeUsage", by: selection.by, target: selection.target },
      ...other.map((usage) => ({ op: "addUsage" as const, by: selection.by, ...usage })),
      {
        op: "addUsage",
        by: selection.by,
        target: system as LandscapeKey,
        ...(purpose.trim() ? { purpose } : {}),
      },
    ];
  };
  const save = async () => {
    if (
      pendingRef.current ||
      props.disabled ||
      !props.writer ||
      (changed && frozen.current === null)
    )
      return;
    const edits = frozen.current?.operations ?? operations();
    const stop = () => setTries((times) => times + 1);
    if (edits.length === 0) {
      setInvalid([]);
      setFailure(undefined);
      setUnchanged(true);
      stop();
      return;
    }
    // A step of a process without a diagram needs a name (C4V-PR-006), and so does a step of a
    // diagram the interview generated: a cleared one is marked here, not refused by the server.
    if (
      frozen.current === null &&
      selection.kind === "step" &&
      !drawn &&
      name.trim() === "" &&
      name !== (selection.step.name ?? "")
    ) {
      setInvalid(["name"]);
      stop();
      return;
    }
    const parsed = CorrectInterviewDraftRequest.safeParse(
      frozen.current ?? {
        writer: props.writer,
        revision: props.selected.revision,
        requestId: crypto.randomUUID(),
        operations: edits,
      },
    );
    if (!parsed.success) {
      setInvalid(
        parsed.error.issues.flatMap((issue) =>
          typeof issue.path.at(-1) === "string" ? [String(issue.path.at(-1))] : [],
        ),
      );
      stop();
      return;
    }
    frozen.current = parsed.data;
    pendingRef.current = true;
    setPending(true);
    setFailure(undefined);
    setInvalid([]);
    try {
      await callApi(ROUTES.correctInterviewDraft, {
        params: { id: props.id },
        body: { ...parsed.data, writer: props.writer },
      });
      await props.onSaved();
      props.onClose();
    } catch (error) {
      setFailure(error);
      if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403))
        props.onForbidden();
      const unknown =
        !(error instanceof ApiRequestError) ||
        error.status === 0 ||
        error.code === "invalid_response";
      setUncertain(unknown);
      if (!unknown) frozen.current = null;
      stop();
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };
  const localError = invalid.length ? t("interview.chat.correctionInvalid") : undefined;
  let problemText: string | undefined;
  let errorFields: readonly string[] = invalid;
  const noChange =
    failure instanceof ApiRequestError &&
    failure.code === "invalid_changes" &&
    ["no-changes", "up-to-date"].includes(String(detailOf(failure, "reason")));
  if (noChange) problemText = t("interview.chat.correctionUnchanged");
  else if (
    failure instanceof ApiRequestError &&
    (failure.code === "invalid_edit" ||
      failure.code === "compile_errors" ||
      failure.code === "invalid_changes")
  ) {
    const details =
      failure.details !== null && typeof failure.details === "object" ? failure.details : {};
    const absolute = Reflect.get(details, "index");
    const normalized =
      typeof absolute === "number" && absolute >= props.selected.operationCount
        ? absolute - props.selected.operationCount
        : absolute;
    const problem = editProblem(
      new ApiRequestError(failure.code, failure.status, "Draft correction refused", {
        ...details,
        ...(typeof absolute === "number" ? { index: normalized } : {}),
      }),
      {
        ref: "main",
        operations: operations(),
        department: props.preview.department,
        technical: false,
      },
    );
    problemText = editProblemText(
      problem,
      { t, locale, audience: "keyuser" },
      interviewPreviewNames(props.preview),
    );
    errorFields = problem.fields.flatMap((field) =>
      field.field === undefined ? [] : [field.field],
    );
  }
  const fieldError = (field: string) =>
    errorFields.includes(field) ? (problemText ?? localError) : undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && props.onClose()}>
      <DialogContent className={cn(LONG_DIALOG, "sm:max-w-xl")}>
        <div className="space-y-2 border-border border-b px-[18px] py-4">
          <DialogTitle>{t("interview.chat.correctionTitle")}</DialogTitle>
          <DialogDescription>{t("interview.chat.correctionNote")}</DialogDescription>
        </div>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div ref={body} className={cn(LONG_DIALOG_BODY, "space-y-4 p-[18px]")}>
            {changed && !uncertain && (
              <DialogNote role="status">{t("interview.chat.correctionChanged")}</DialogNote>
            )}
            {uncertain && (
              <DialogNote role="status">{t("interview.chat.correctionUnknown")}</DialogNote>
            )}
            {unchanged && operations().length === 0 && !failure && !localError && (
              <DialogNote role="status">{t("interview.chat.correctionUnchanged")}</DialogNote>
            )}
            {(failure || localError) && (
              <DialogNote role="alert">
                {problemText ?? localError ?? t(interviewReviewProblem(failure))}
              </DialogNote>
            )}
            <fieldset disabled={locked} className="min-w-0 space-y-3 border-0 p-0">
              {(element?.kind === "role" || selection.kind === "step") && (
                <div className="flex flex-col gap-1.5">
                  <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                    {t("interview.chat.name")}
                    <input
                      value={name}
                      onChange={(event) => setName(event.currentTarget.value)}
                      maxLength={EDIT_LIMITS.name}
                      readOnly={drawn}
                      aria-describedby={drawn ? nameHint : undefined}
                      aria-invalid={fieldError("name") !== undefined}
                      className={fieldClass(fieldError("name"), "min-h-10 px-2.5")}
                    />
                    <FieldError id="correction-name-error" text={fieldError("name")} />
                  </label>
                  {drawn && (
                    <p id={nameHint} className="text-[13px] text-text-3">
                      {t("interview.chat.nameFromDiagram")}
                    </p>
                  )}
                </div>
              )}
              {element?.kind === "role" && (
                <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                  {t("interview.chat.count")}
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    step={1}
                    value={count}
                    onChange={(event) => setCount(event.currentTarget.value)}
                    aria-invalid={fieldError("count") !== undefined}
                    className={fieldClass(fieldError("count"), "min-h-10 px-2.5")}
                  />
                  <FieldError id="correction-count-error" text={fieldError("count")} />
                </label>
              )}
              {described !== undefined && (
                <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                  {t(
                    selection.kind === "measure"
                      ? "interview.chat.definition"
                      : "interview.chat.description",
                  )}
                  <textarea
                    rows={4}
                    value={description}
                    onChange={(event) => setDescription(event.currentTarget.value)}
                    maxLength={EDIT_LIMITS.description}
                    aria-invalid={fieldError("description") !== undefined}
                    className={fieldClass(fieldError("description"), "resize-y px-2.5 py-2")}
                  />
                  <FieldError id="correction-description-error" text={fieldError("description")} />
                </label>
              )}
              {selection.kind === "measure" && (
                <>
                  <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                    {t("interview.chat.unit")}
                    <input
                      value={unit}
                      maxLength={EDIT_LIMITS.text}
                      onChange={(event) => setUnit(event.currentTarget.value)}
                      aria-invalid={fieldError("unit") !== undefined}
                      className={fieldClass(fieldError("unit"), "min-h-10 px-2.5")}
                    />
                    <FieldError id="correction-unit-error" text={fieldError("unit")} />
                  </label>
                  <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                    {t("interview.chat.targetLabel")}
                    <input
                      value={target}
                      maxLength={EDIT_LIMITS.text}
                      onChange={(event) => setTarget(event.currentTarget.value)}
                      aria-invalid={fieldError("target") !== undefined}
                      className={fieldClass(fieldError("target"), "min-h-10 px-2.5")}
                    />
                    <FieldError id="correction-target-error" text={fieldError("target")} />
                  </label>
                </>
              )}
              {(selection.kind === "usage" || selection.kind === "step") && (
                <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                  {t("interview.chat.system")}
                  <select
                    value={system}
                    onChange={(event) => setSystem(event.currentTarget.value as LandscapeKey)}
                    aria-invalid={
                      fieldError(selection.kind === "usage" ? "target" : "system") !== undefined
                    }
                    className={fieldClass(
                      fieldError(selection.kind === "usage" ? "target" : "system"),
                      "min-h-10 px-2.5",
                    )}
                  >
                    <option value="">{t("interview.chat.none")}</option>
                    {systems.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <FieldError
                    id="correction-system-error"
                    text={fieldError(selection.kind === "usage" ? "target" : "system")}
                  />
                </label>
              )}
              {selection.kind === "usage" && (
                <label className={`flex flex-col gap-1.5 ${LABEL}`}>
                  {t("interview.chat.purpose")}
                  <input
                    value={purpose}
                    maxLength={EDIT_LIMITS.text}
                    onChange={(event) => setPurpose(event.currentTarget.value)}
                    aria-invalid={fieldError("purpose") !== undefined}
                    className={fieldClass(fieldError("purpose"), "min-h-10 px-2.5")}
                  />
                  <FieldError id="correction-purpose-error" text={fieldError("purpose")} />
                </label>
              )}
              {selection.kind === "maintenance" && (
                <label className="flex items-start gap-3 text-[13px]">
                  <input
                    type="checkbox"
                    checked={maintains}
                    onChange={(event) => setMaintains(event.currentTarget.checked)}
                    className="mt-1 accent-accent"
                  />
                  {t("interview.chat.maintains")}
                </label>
              )}
              {selection.kind === "step" && (
                <>
                  <label className="flex items-start gap-3 text-[13px]">
                    <input
                      type="checkbox"
                      checked={manual}
                      onChange={(event) => setManual(event.currentTarget.checked)}
                      className="mt-1 accent-accent"
                    />
                    {t("interview.chat.manual")}
                  </label>
                  {(["reads", "writes"] as const).map((kind) => (
                    <ChipsField
                      key={kind}
                      title={t(
                        kind === "reads" ? "processEdit.link.reads" : "processEdit.link.writes",
                      )}
                      keys={kind === "reads" ? reads : writes}
                      groups={[
                        {
                          options: data.map((item) => ({
                            key: item.key,
                            label: item.name,
                            path: "",
                          })),
                        },
                      ]}
                      label={label}
                      technical={false}
                      t={plain}
                      add={t("processEdit.link.addData")}
                      search={t("processEdit.link.searchData")}
                      none={t("processEdit.link.noMoreData")}
                      onChange={(keys) => {
                        if (!locked) (kind === "reads" ? setReads : setWrites)(keys);
                      }}
                    />
                  ))}
                </>
              )}
            </fieldset>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button disabled={pending} onClick={props.onClose}>
              {t("interview.chat.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={props.disabled || !props.writer || pending || (changed && !uncertain)}
              className="whitespace-normal"
            >
              {t(uncertain ? "interview.answer.retry" : "interview.chat.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
