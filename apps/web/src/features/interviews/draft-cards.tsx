import type { InterviewDraftPreview } from "@c4visual/api-contract";
import { type BpmnTaskInfoMap, BpmnView } from "@c4visual/diagram-ui";
import type {
  DataKey,
  LandscapeKey,
  Measure,
  ModelElement,
  OperationSummary,
  OrgKey,
  Process,
  ProcessStep,
  Report,
  RoleKey,
} from "@c4visual/model";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { kindKeyword } from "../edit/forms/description";
import { enumLabel, usePlainT } from "../views/text";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { type DraftField, draftedFields } from "./draft-fields";
import { interviewElementName, interviewOwnElement } from "./draft-names";

export type DraftSelection =
  | { readonly kind: "element"; readonly element: ModelElement }
  | {
      readonly kind: "usage";
      readonly by: OrgKey | RoleKey;
      readonly target: LandscapeKey;
      readonly purpose?: string;
    }
  | { readonly kind: "step"; readonly process: Process; readonly step: ProcessStep }
  | { readonly kind: "maintenance"; readonly group: DataKey; readonly maintains: boolean }
  | { readonly kind: "measure"; readonly measure: Measure }
  | { readonly kind: "report"; readonly report: Report }
  | { readonly kind: "field"; readonly field: DraftField & Required<Pick<DraftField, "key">> };

/** Actual scoped compiled facts. XML goes only to the existing read-only BPMN viewer. */
export function InterviewDraftCards(props: {
  readonly preview: InterviewDraftPreview;
  readonly summaries: readonly OperationSummary[];
  readonly disabled: boolean;
  readonly onEdit?: (selection: DraftSelection) => void;
}) {
  const { t } = useTranslation();
  const plain = usePlainT();
  const name = (key: string) =>
    interviewElementName(props.preview, key, t("interview.chat.unknownName"));
  const editName = (selection: DraftSelection) =>
    selection.kind === "element"
      ? selection.element.name
      : selection.kind === "step"
        ? (selection.step.name ?? t("interview.chat.unnamedStep"))
        : selection.kind === "maintenance"
          ? name(selection.group)
          : selection.kind === "measure"
            ? selection.measure.name
            : selection.kind === "report"
              ? selection.report.name
              : selection.kind === "field"
                ? selection.field.name
                : `${name(selection.by)} · ${name(selection.target)}`;
  const edit = (selection: DraftSelection) =>
    props.onEdit ? (
      <Button
        aria-label={t("interview.chat.editNamed", { name: editName(selection) })}
        className="whitespace-normal"
        disabled={props.disabled}
        onClick={() => props.onEdit?.(selection)}
      >
        {t("interview.chat.edit")}
      </Button>
    ) : null;
  const roles = props.preview.elements.filter((element) => element.kind === "role");
  const users = props.preview.elements.filter(
    (element) => element.kind === "role" || element.kind === "department",
  );
  const local = props.preview.elements.filter((element) => element.provenance.local);
  const processes = props.preview.elements.filter((element) => element.kind === "process");
  // The department's own KPIs and reports (spec 1.1), and the fields the draft adds or
  // describes (ADR-0041): only what a key user sets, never type, key, references or leading.
  const measures = props.preview.elements.filter(
    (element): element is Measure =>
      element.kind === "measure" && interviewOwnElement(props.preview, element),
  );
  const reports = props.preview.elements.filter(
    (element): element is Report =>
      element.kind === "report" && interviewOwnElement(props.preview, element),
  );
  const fields = draftedFields(props.preview, props.summaries);
  const list = (items: readonly string[]) => items.join(", ");
  const maintenance = [
    ...new Map(
      props.summaries
        .filter(
          (summary) =>
            summary.op === "setMaintainedBy" &&
            typeof summary.params.group === "string" &&
            summary.params.department === props.preview.department,
        )
        .map((summary) => [String(summary.params.group), summary]),
    ).values(),
  ];
  return (
    <div className="space-y-4">
      <Panel title={t("interview.chat.roles")}>
        <div className="space-y-3 p-[18px]">
          {roles.length ? (
            roles.map((role) => (
              <div
                key={role.key}
                className="flex items-start justify-between gap-3 border-border border-b pb-3 last:border-0 last:pb-0"
              >
                <div className="min-w-0 break-words">
                  <h3 className="font-medium text-sm">{role.name}</h3>
                  {role.count !== undefined && (
                    <p className="text-text-3 text-xs">
                      {t("interview.chat.people", { count: role.count })}
                    </p>
                  )}
                  {role.description && (
                    <p className="whitespace-pre-wrap text-[13px] text-text-2">
                      {role.description}
                    </p>
                  )}
                </div>
                {interviewOwnElement(props.preview, role) &&
                  edit({ kind: "element", element: role })}
              </div>
            ))
          ) : (
            <p className="text-sm text-text-3">{t("interview.chat.noRoles")}</p>
          )}
        </div>
      </Panel>
      <Panel title={t("interview.chat.systems")}>
        <div className="space-y-3 p-[18px]">
          {users.flatMap((user) =>
            user.uses.map((usage) => (
              <div
                key={`${user.key}-${usage.target}-${usage.purpose ?? ""}`}
                className="flex items-start justify-between gap-3"
              >
                <div className="min-w-0 break-words">
                  <h3 className="font-medium text-sm">{name(usage.target)}</h3>
                  <p className="text-text-3 text-xs">{user.name}</p>
                  {usage.purpose && <p className="text-[13px] text-text-2">{usage.purpose}</p>}
                </div>
                {interviewOwnElement(props.preview, user) &&
                  edit({ kind: "usage", by: user.key, ...usage })}
              </div>
            )),
          )}
          {!users.some((user) => user.uses.length) && (
            <p className="text-sm text-text-3">{t("interview.chat.noSystems")}</p>
          )}
        </div>
      </Panel>
      <Panel title={t("interview.chat.local")}>
        <div className="space-y-3 p-[18px]">
          {local.length ? (
            local.map((element) => (
              <div
                key={element.key}
                className="rounded-lg border border-local-border border-dashed bg-local-bg p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 break-words">
                    <h3 className="font-medium text-sm">{element.name}</h3>
                    <p className="text-text-3 text-xs">
                      {enumLabel(plain, "elementKind", kindKeyword(element.kind))}
                    </p>
                  </div>
                  <Chip>{t("interview.chat.localReview")}</Chip>
                </div>
                {element.description && (
                  <p className="mt-2 whitespace-pre-wrap text-[13px] text-text-2">
                    {element.description}
                  </p>
                )}
                {edit({ kind: "element", element })}
              </div>
            ))
          ) : (
            <p className="text-sm text-text-3">{t("interview.chat.noLocal")}</p>
          )}
        </div>
      </Panel>
      {maintenance.length > 0 && (
        <Panel title={t("interview.chat.maintenance")}>
          <div className="space-y-3 p-[18px]">
            {maintenance.map((summary) => (
              <div
                key={String(summary.params.group)}
                className="flex items-start justify-between gap-3"
              >
                <p className="min-w-0 break-words text-sm">
                  {t(
                    summary.params.maintains === false
                      ? "interview.chat.stopsMaintenance"
                      : "interview.chat.takesMaintenance",
                    { name: name(String(summary.params.group)) },
                  )}
                </p>
                {edit({
                  kind: "maintenance",
                  group: summary.params.group as DataKey,
                  maintains: summary.params.maintains !== false,
                })}
              </div>
            ))}
          </div>
        </Panel>
      )}
      {processes.length ? (
        processes.map((process) => (
          <ProcessDraft key={process.key} process={process} preview={props.preview} edit={edit} />
        ))
      ) : (
        <Panel title={t("interview.chat.processes")}>
          <PanelMessage>{t("interview.chat.noProcesses")}</PanelMessage>
        </Panel>
      )}
      {measures.length > 0 && (
        <Panel title={t("interview.chat.measures")}>
          <div className="space-y-3 p-[18px]">
            {measures.map((measure) => {
              const facts = [
                ...(measure.unit === undefined ? [] : [measure.unit]),
                ...(measure.targetValue === undefined
                  ? []
                  : [t("interview.chat.target", { target: measure.targetValue })]),
              ];
              return (
                <div
                  key={measure.key}
                  data-draft-measure={measure.key}
                  className="flex items-start justify-between gap-3 border-border border-b pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0 break-words">
                    <h3 className="font-medium text-sm">{measure.name}</h3>
                    {facts.length > 0 && <p className="text-text-3 text-xs">{facts.join(" · ")}</p>}
                    {measure.description && (
                      <p className="whitespace-pre-wrap text-[13px] text-text-2">
                        {measure.description}
                      </p>
                    )}
                    {measure.aliases.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.aliases", { names: list(measure.aliases) })}
                      </p>
                    )}
                  </div>
                  {edit({ kind: "measure", measure })}
                </div>
              );
            })}
          </div>
        </Panel>
      )}
      {reports.length > 0 && (
        <Panel title={t("interview.chat.reports")}>
          <div className="space-y-3 p-[18px]">
            {reports.map((report) => {
              const facts = [
                ...(report.system === undefined ? [] : [name(report.system)]),
                ...(report.trigger?.kind === "schedule" ? [report.trigger.schedule] : []),
              ];
              return (
                <div
                  key={report.key}
                  data-draft-report={report.key}
                  className="flex items-start justify-between gap-3 border-border border-b pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0 break-words">
                    <h3 className="font-medium text-sm">{report.name}</h3>
                    {facts.length > 0 && <p className="text-text-3 text-xs">{facts.join(" · ")}</p>}
                    {report.description && (
                      <p className="whitespace-pre-wrap text-[13px] text-text-2">
                        {report.description}
                      </p>
                    )}
                    {report.measures.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.shows", { names: list(report.measures.map(name)) })}
                      </p>
                    )}
                    {report.aliases.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.aliases", { names: list(report.aliases) })}
                      </p>
                    )}
                    {report.recipients.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.recipients", {
                          names: list(report.recipients.map(name)),
                        })}
                      </p>
                    )}
                  </div>
                  {edit({ kind: "report", report })}
                </div>
              );
            })}
          </div>
        </Panel>
      )}
      {fields.length > 0 && (
        <Panel title={t("interview.chat.fields")}>
          <div className="space-y-3 p-[18px]">
            {fields.map((field, index) => {
              const { key } = field;
              return (
                <div
                  key={key ?? `${field.object}-${field.name}-${index}`}
                  data-draft-field={key}
                  className="flex items-start justify-between gap-3 border-border border-b pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0 break-words">
                    <h3 className="font-medium text-sm">{field.name}</h3>
                    <p className="text-text-3 text-xs">
                      {[field.object, ...(field.group === undefined ? [] : [field.group])]
                        .map(name)
                        .join(" · ")}
                    </p>
                    {field.description && (
                      <p className="whitespace-pre-wrap text-[13px] text-text-2">
                        {field.description}
                      </p>
                    )}
                    {field.values.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.values", {
                          values: list(
                            field.values.map((value) =>
                              value.label === undefined
                                ? value.code
                                : t("interview.chat.value", {
                                    code: value.code,
                                    label: value.label,
                                  }),
                            ),
                          ),
                        })}
                      </p>
                    )}
                    {field.aliases.length > 0 && (
                      <p className="text-[13px] text-text-2">
                        {t("interview.chat.aliases", { names: list(field.aliases) })}
                      </p>
                    )}
                    {field.caveats.map((caveat) => (
                      <p key={caveat} className="text-[13px] text-text-2">
                        {t("interview.chat.caveat", { caveat })}
                      </p>
                    ))}
                  </div>
                  {key !== undefined &&
                    field.descriptionKnown &&
                    edit({ kind: "field", field: { ...field, key } })}
                </div>
              );
            })}
          </div>
        </Panel>
      )}
    </div>
  );
}
function ProcessDraft({
  process,
  preview,
  edit,
}: {
  readonly process: Process;
  readonly preview: InterviewDraftPreview;
  readonly edit: (selection: DraftSelection) => ReactNode;
}) {
  const { t } = useTranslation();
  const [showDiagram, setShowDiagram] = useState(false);
  const [large, setLarge] = useState(false);
  const name = (key: string) => interviewElementName(preview, key, t("interview.chat.unknownName"));
  const xml = preview.bpmn.find((item) => item.process === process.key)?.content;
  const order = preview.stepSequences[process.key]?.order;
  const ordered =
    order === undefined
      ? process.steps
      : [
          ...order.flatMap((id) => process.steps.filter((step) => step.id === id)),
          ...process.steps.filter((step) => !order.includes(step.id)),
        ];
  const tasks: BpmnTaskInfoMap = Object.fromEntries(
    process.steps.map((step) => [
      step.id,
      {
        mapped: true,
        systems: step.system ? [{ label: name(step.system) }] : [],
        data: [
          ...step.reads.map((key) => ({ label: name(key), access: "read" as const })),
          ...step.writes.map((key) => ({ label: name(key), access: "write" as const })),
        ],
      },
    ]),
  );
  return (
    <Panel title={process.name}>
      <div className="space-y-3 p-[18px]">
        {process.description && (
          <p className="whitespace-pre-wrap text-[13px] text-text-2">{process.description}</p>
        )}
        {xml !== undefined && (
          <details onToggle={(event) => setShowDiagram(event.currentTarget.open)}>
            <summary className="cursor-pointer text-[13px] text-accent">
              {t("interview.chat.diagram")}
            </summary>
            {showDiagram && (
              <>
                <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
                  <p className="min-w-0 flex-[1_1_240px] text-[13px] text-text-3">
                    {t("interview.chat.diagramHelp")}
                  </p>
                  <Button onClick={() => setLarge(true)}>{t("interview.chat.openLarge")}</Button>
                </div>
                <div className="mt-3 h-[360px] min-w-0">
                  <BpmnView
                    xml={xml}
                    tasks={tasks}
                    controls
                    minFitZoom={0.8}
                    label={t("interview.chat.diagramLabel", { name: process.name })}
                  />
                </div>
              </>
            )}
          </details>
        )}
        {xml !== undefined && (
          // The large view of a drafted diagram (the editor's "Vorschau groß öffnen"): the whole
          // window's width, so a fitted process stays readable.
          <Dialog open={large} onOpenChange={setLarge}>
            <DialogContent className="flex h-[calc(100dvh-108px)] w-[1600px] flex-col">
              <div className="border-border border-b px-[18px] py-3.5">
                <DialogTitle className="break-words">{process.name}</DialogTitle>
                <DialogDescription>{t("interview.chat.diagramHelp")}</DialogDescription>
              </div>
              <div className="min-h-0 flex-1 p-2">
                {large && (
                  <BpmnView
                    xml={xml}
                    tasks={tasks}
                    controls
                    label={t("interview.chat.diagramLabel", { name: process.name })}
                  />
                )}
              </div>
              <div className="flex justify-end border-border border-t px-[18px] py-3">
                <Button onClick={() => setLarge(false)}>{t("interview.chat.closeLarge")}</Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        <ol className="space-y-3">
          {ordered.map((step, index) => (
            <li
              key={step.id}
              className="flex items-start justify-between gap-3 border-border border-b pb-3 last:border-0"
            >
              <div className="min-w-0 space-y-1 break-words">
                <p className="font-medium text-sm">
                  {index + 1}. {step.name ?? t("interview.chat.unnamedStep")}
                </p>
                <p className="text-text-3 text-xs">
                  {step.manual
                    ? t("interview.chat.manual")
                    : step.system
                      ? name(step.system)
                      : t("interview.chat.noSystem")}
                </p>
                {step.reads.length > 0 && (
                  <p className="text-[13px] text-text-2">
                    {t("interview.chat.reads", { names: step.reads.map(name).join(", ") })}
                  </p>
                )}
                {step.writes.length > 0 && (
                  <p className="text-[13px] text-text-2">
                    {t("interview.chat.writes", { names: step.writes.map(name).join(", ") })}
                  </p>
                )}
              </div>
              {edit({ kind: "step", process, step })}
            </li>
          ))}
        </ol>
        {edit({ kind: "element", element: process })}
      </div>
    </Panel>
  );
}
