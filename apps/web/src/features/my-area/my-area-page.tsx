/**
 * "Mein Bereich" (`/r/$ref/my-area`): one department, laid out as content and a side rail. Header
 * (roles, people, sites, parent) with the department select, the link to its core process and the
 * primary "Änderung vorschlagen". Then, in the left two thirds, the content cards in two columns
 * that share no rows: "Meine Prozesse" on the left; "Wer nutzt was", „Unsere Daten“ and „Kennzahlen
 * und Berichte“ stacked in the middle, each right below the one above it; in a narrow window one
 * column in that order. In the right third the rail: the open form at its top, then "Zu prüfen" and
 * "Meine Vorschläge" (the viewer's own proposals, `MyProposalsPanel`: for those who may propose,
 * keyusers and above, and not in Management mode, `showsEditEntries`). The rail is sticky while the
 * page scrolls and a long form scrolls inside it; in a narrow window it moves below the content.
 *
 * The forms open at the top of the rail, never inside the grid, so opening one never changes the
 * grid: "Änderung vorschlagen" (`EditPanel`: for the department's Key-Users, Experts
 * and admins on `main` and `scenario/*`, and on a proposal ref, for a Key-User their own;
 * `editPanelAccess`) from the header's button with its chooser of the change kinds, or, with
 * `?edit=true` (the Rückfrage note's "Vorschlag ändern"), as the page opens; preselected to a kind
 * from a card's link: „Kennzahl vorschlagen“, „Bericht vorschlagen“, „Feld
 * vorschlagen“, „Feld beschreiben“ (also `?data=<holder>` with `describe`, the
 * „Felder“ sections of an object or record page) and a Medienbruch card's "Datenfluss erfassen".
 * The section forms "Wer nutzt was · Bearbeiten" (`UsageEdit`) and „Pflege
 * ändern“ open there too. "Abbrechen" closes a form. The panel follows the page's
 * department select. On `main` and `scenario/*` the same people get "Neuer Prozess" in the header
 * of "Meine Prozesse" (`NewProcessDialog`). Only one form is open (`one-form.tsx`): opening
 * one over another one's input asks "Änderungen verwerfen?".
 */
import { OrgKeySchema, ROUTES, refKind, roleAllows, type UserRole } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DataKey,
  type Diagnostic,
  isElementKey,
  type OrgKey,
  type ProcessKey,
  parseElementKey,
  type Severity,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import {
  Fragment,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { z } from "zod";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { cn } from "../../lib/utils";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { useExplanations } from "../diagnostics/diagnostic-explanation";
import { departmentOptions, diagnosticLabels, diagnosticMessage } from "../diagnostics/render";
import { AffectedDocumentsLink } from "../documents/affected-documents-link";
import { DocumentLinks } from "../documents/document-links";
import { LinkDocumentButton, LinkDocumentForm } from "../documents/link-document-dialog";
import { WriteDocumentButton } from "../documents/write-document-button";
import type { DataFieldStart } from "../edit/edit-form";
import { EditPanel, type EditPanelOpen, PANEL_FORM } from "../edit/edit-panel";
import { DATA_FIELD_FORM } from "../edit/forms/data-field-form";
import { departmentFieldHolders, type FieldHolder, holderName } from "../edit/forms/data-fields";
import { dataFlowFindingId, MEDIENBRUCH } from "../edit/forms/data-flow";
import { DATA_FLOW_FORM } from "../edit/forms/data-flow-form";
import { MAINTENANCE_FORM } from "../edit/forms/maintenance-form";
import { MEASURE_FORM } from "../edit/forms/measure-form";
import { REPORT_FORM } from "../edit/forms/report-form";
import { NewProcessDialog } from "../edit/new-process-dialog";
import { OneFormProvider, useOneFormHost } from "../edit/one-form";
import { editPanelAccess } from "../edit/panel-access";
import { SectionEdit, SectionSentLine } from "../edit/section-edit";
import type { EditSubmitModes, EditSubmitted } from "../edit/submit";
import { StartInterview } from "../interviews/start-interview";
import { KpiLink } from "../kpis/kpi-table";
import { rhythmText } from "../kpis/reports-page";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { ProcessCard } from "../process-journey/process-list-page";
import { MyProposalsPanel } from "../proposals/my-proposals-panel";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, findElement, nameOf, qualifiedName, usePlainT } from "../views/text";
import { Chip, FINDING_CARD, PanelMessage, SEVERITY_TEXT } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { seesWaiting } from "../waiting/queries";
import { WaitingHiddenNote, WaitingPanel } from "../waiting/waiting-panel";
import {
  type DepartmentArea,
  departmentArea,
  departmentDocuments,
  findingGroups,
  type MaintainedGroup,
  myAreaDepartment,
} from "./my-area-data";
import { UsageEdit } from "./usage-edit";

/** A `data:` key in the search (`?data=data:kunde.kontakt`). */
const DataKeySearch = z
  .string()
  .refine((value) => parseElementKey(value as DataKey)?.namespace === "data")
  .transform((value) => value as DataKey);

/**
 * Search of `/r/$ref/my-area`: the department (org key), `edit` (open "Änderung vorschlagen" in
 * the rail as the page opens: the Rückfrage note's "Vorschlag ändern") and `data` with `describe`
 * (open „Feld vorschlagen / beschreiben“ on that data as the page opens: a „Felder“ section's
 * „Feld vorschlagen“ and „Feld beschreiben“); an invalid value is dropped.
 */
export const MyAreaSearch = z.object({
  department: OrgKeySchema.optional().catch(undefined),
  edit: z.boolean().optional().catch(undefined),
  flow: z.string().optional().catch(undefined),
  data: DataKeySearch.optional().catch(undefined),
  describe: z.boolean().optional().catch(undefined),
});

export type MyAreaSearch = z.infer<typeof MyAreaSearch>;

/** `validateSearch` of the route (see `parseDiagnosticsSearch` for why `undefined` stays). */
export function parseMyAreaSearch(search: Record<string, unknown>): MyAreaSearch {
  return MyAreaSearch.parse(search);
}

export function MyAreaPage(props: {
  readonly currentRef: string;
  readonly search: MyAreaSearch;
  readonly onSearchChange: (search: MyAreaSearch) => void;
}) {
  const { t } = useTranslation();
  const compiled = useCompiled(props.currentRef);
  const scope = useSession().data?.departments ?? [];
  const model = compiled.data?.model;
  const department =
    model === undefined ? undefined : myAreaDepartment(model, props.search.department, scope);
  const area = useMemo(
    () =>
      compiled.data === undefined || department === undefined
        ? undefined
        : departmentArea(compiled.data, department),
    [compiled.data, department],
  );

  if (compiled.data === undefined || area === undefined) {
    return (
      <>
        <PageHeader eyebrow={t("nav.myArea")} title={t("shell.pages.myArea")} />
        <StateMessage
          loading={compiled.isPending}
          error={compiled.error}
          step="model"
          currentRef={props.currentRef}
        />
        {compiled.data !== undefined && (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.myArea.noDepartments")}</PanelMessage>
          </div>
        )}
      </>
    );
  }
  // A KeyUser of exactly one department sees the design as drawn; everyone else can switch.
  const switchable = !(scope.length === 1 && scope[0] === area.key);
  return (
    <MyArea
      area={area}
      compiled={compiled.data}
      currentRef={props.currentRef}
      openEdit={props.search.edit === true}
      flow={props.search.flow}
      {...(props.search.data === undefined
        ? {}
        : { openField: { holder: props.search.data, describe: props.search.describe === true } })}
      departmentSelect={
        switchable ? (
          <DepartmentSelect
            model={compiled.data.model}
            value={area.key}
            onChange={(next) => props.onSearchChange({ department: next })}
          />
        ) : undefined
      }
    />
  );
}

/** The forms of the rail: the panel "Änderung vorschlagen" and the two section forms. */
type RailForm = typeof PANEL_FORM | typeof USAGE_FORM | typeof MAINTENANCE_FORM_ID;

function MyArea(props: {
  readonly area: DepartmentArea;
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly departmentSelect: ReactNode;
  /** Open "Änderung vorschlagen" in the rail and bring it into view once it shows (`?edit=true`). */
  readonly openEdit: boolean;
  readonly flow: string | undefined;
  /** Open „Feld vorschlagen / beschreiben“ on that data once the panel shows (`?data=…`). */
  readonly openField?: DataFieldStart;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const session = useSession().data;
  const role = session?.role;
  const { area, compiled, currentRef } = props;
  const areas = useAreas(currentRef);
  const model = compiled.model;
  // "Meine Vorschläge": the own proposals of those who may propose (`createProposal`), in Key-User
  // and Expert mode only.
  const proposes = showsEditEntries(audience) && roleAllows(ROUTES.createProposal.role, role);
  // On a proposal ref a Key-User adds only to their own proposal (ADR-0023).
  const proposalAuthor = useProposalAuthor(session, currentRef).author;
  const editModes = editPanelAccess({
    role,
    scope: session?.departments ?? [],
    department: area.key,
    ref: currentRef,
    audience,
    ownProposal: proposalAuthor !== undefined && proposalAuthor === session?.user.id,
  });
  const editPanel = useRef<HTMLElement>(null);
  // Where "Abbrechen" returns the focus: the control that opened the form.
  const opener = useRef<HTMLElement | null>(null);
  const usageButton = useRef<HTMLButtonElement>(null);
  const maintenanceButton = useRef<HTMLButtonElement>(null);
  // Only one form is open: the panel and the section forms report to the page.
  const { oneForm, dialog } = useOneFormHost();
  const showsPanel = editModes !== undefined;
  // The rail's form and the panel's open request, for this ref and department only: another one
  // drops them, so coming back starts afresh instead of reopening a form from an old finding.
  const panelKey = `${currentRef} ${area.key}`;
  const [rail, setRail] = useState<{ key: string; form: RailForm } | undefined>();
  if (rail !== undefined && rail.key !== panelKey) setRail(undefined);
  const railForm = rail?.key === panelKey ? rail.form : undefined;
  const [request, setRequest] = useState<{ key: string; open: EditPanelOpen } | undefined>();
  if (request !== undefined && request.key !== panelKey) setRequest(undefined);
  // A section form's sent state shows in its card, as the section showed it before.
  const [sent, setSent] = useState<
    { key: string; form: RailForm; submitted: EditSubmitted } | undefined
  >();
  if (sent !== undefined && sent.key !== panelKey) setSent(undefined);
  const sentIn = (form: RailForm) =>
    sent?.key === panelKey && sent.form === form ? sent.submitted : undefined;

  /** Puts `form` at the top of the rail (the caller claimed the page first). */
  const openRail = (form: RailForm) => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setRail({ key: panelKey, form });
    // A panel request belongs to the panel: another form drops it, so the panel opens afresh.
    if (form !== PANEL_FORM) setRequest(undefined);
    if (sent?.form === form) setSent(undefined);
  };
  /** The rail without a form ("Abbrechen", or another form opened over it). */
  const closeRail = useCallback(() => {
    setRail(undefined);
    setRequest(undefined);
  }, []);
  // The panel in the rail, brought into view with the focus on its form choice, after it switched
  // to the requested form (so the checked segment is that form's).
  const revealPanelLater = () => window.setTimeout(() => revealPanel(editPanel.current), 0);
  // The header's "Änderung vorschlagen": the panel with its chooser, as it was if it is open.
  const openPanel = () =>
    oneForm.claim(PANEL_FORM, () => {
      openRail(PANEL_FORM);
      revealPanelLater();
    });
  // A card's link: the panel, preselected to that kind (and started from that finding or data).
  const openPanelForm = (open: EditPanelOpen) =>
    oneForm.claim(PANEL_FORM, () => {
      openRail(PANEL_FORM);
      setRequest({ key: panelKey, open });
      revealPanelLater();
    });
  const recordDataFlow = !showsPanel
    ? undefined
    : (finding: Diagnostic) => openPanelForm({ form: DATA_FLOW_FORM.id, finding });
  // „Kennzahl vorschlagen“, „Bericht vorschlagen“.
  const proposeKpi = !showsPanel ? undefined : (form: string) => openPanelForm({ form });
  // „Feld vorschlagen“, „Feld beschreiben“: the field form, on that data if one is named.
  const proposeField = !showsPanel
    ? undefined
    : (dataField: DataFieldStart) => openPanelForm({ form: DATA_FIELD_FORM.id, dataField });
  // "Bearbeiten" on "Wer nutzt was", „Pflege ändern“ on „Unsere Daten“: their form in the rail.
  const openSection = (form: typeof USAGE_FORM | typeof MAINTENANCE_FORM_ID) =>
    oneForm.claim(form, () => openRail(form));
  // `?edit=true` (the Rückfrage note's "Vorschlag ändern") opens the panel once, as the page opens.
  const opened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first showing opens it
  useEffect(() => {
    if (!props.openEdit || !showsPanel || opened.current) return;
    opened.current = true;
    openRail(PANEL_FORM);
    revealPanelLater();
  }, [props.openEdit, showsPanel]);
  // `?data=…` (a „Felder“ section's link) opens the field form once, as the page opens.
  const openField = props.openField;
  const fieldOpened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first showing opens it
  useEffect(() => {
    if (openField === undefined || !showsPanel || fieldOpened.current) return;
    fieldOpened.current = true;
    openRail(PANEL_FORM);
    setRequest({ key: panelKey, open: { form: DATA_FIELD_FORM.id, dataField: openField } });
    revealPanelLater();
  }, [openField, showsPanel, panelKey]);
  // Re-read the exact handover from this ref. URL parameters never supply editable form values.
  const flow = props.flow;
  const requestedFlow =
    flow === undefined
      ? undefined
      : area.findings.find((finding) => {
          const process = finding.target === undefined ? undefined : model.elements[finding.target];
          return (
            process?.kind === "process" &&
            process.department === area.key &&
            dataFlowFindingId(finding) === flow
          );
        });
  const openedFlow = useRef<string | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: open each linked form once and preserve subsequent input
  useEffect(() => {
    if (flow === undefined) {
      openedFlow.current = undefined;
      return;
    }
    const identity = `${panelKey} ${flow}`;
    if (!showsPanel || requestedFlow === undefined || openedFlow.current === identity) return;
    openedFlow.current = identity;
    openPanelForm({ form: DATA_FLOW_FORM.id, finding: requestedFlow });
  }, [flow, requestedFlow, showsPanel, panelKey]);
  // "Neuer Prozess" wherever the panel submits: on main and scenarios a proposal of
  // its own or an Expert's commit, on a proposal ref one more commit of that proposal ("Zum
  // Vorschlag hinzufügen" for its author, an Expert's commit), its template included.
  const createModes = editModes;
  const [creating, setCreating] = useState(false);
  useStableScrollbarGutter();
  const facts = [
    t("explore.myArea.roles", { count: area.roles.length }),
    ...(area.people === undefined ? [] : [t("explore.myArea.people", { count: area.people })]),
    ...(area.sites.length === 0 ? [] : [area.sites.map((key) => nameOf(model, key)).join(", ")]),
    ...(area.partOf === undefined
      ? []
      : [t("explore.myArea.partOf", { name: nameOf(model, area.partOf) })]),
  ];
  // A section form closed: by "Abbrechen" the focus goes back to its button, after a submit the
  // card's status line takes it (`SectionSentLine`).
  const closeSection = useCallback(
    (
      form: typeof USAGE_FORM | typeof MAINTENANCE_FORM_ID,
      button: { readonly current: HTMLButtonElement | null },
      submitted: EditSubmitted | undefined,
    ) => {
      closeRail();
      if (submitted === undefined) window.setTimeout(() => button.current?.focus(), 0);
      else setSent({ key: panelKey, form, submitted });
    },
    [closeRail, panelKey],
  );
  const closeUsage = useCallback(
    (submitted?: EditSubmitted) => closeSection(USAGE_FORM, usageButton, submitted),
    [closeSection],
  );
  const closeMaintenance = useCallback(
    (submitted?: EditSubmitted) => closeSection(MAINTENANCE_FORM_ID, maintenanceButton, submitted),
    [closeSection],
  );
  const railFormContent =
    editModes === undefined || railForm === undefined ? undefined : railForm === PANEL_FORM ? (
      <EditPanel
        // Another department or ref starts afresh.
        key={`edit ${panelKey}`}
        model={model}
        diagnostics={compiled.diagnostics}
        {...(request?.key === panelKey ? { open: request.open } : {})}
        department={area.key}
        currentRef={currentRef}
        modes={editModes}
        role={role}
        panelRef={editPanel}
        onCancel={() => {
          const back = opener.current;
          closeRail();
          window.setTimeout(() => {
            if (back?.isConnected === true) back.focus();
          }, 0);
        }}
      />
    ) : railForm === USAGE_FORM ? (
      <UsageRailForm
        key={`usage ${panelKey}`}
        area={area}
        compiled={compiled}
        currentRef={currentRef}
        modes={editModes}
        role={role}
        onClose={closeUsage}
        onDiscarded={closeRail}
      />
    ) : (
      <MaintenanceRailForm
        key={`maintenance ${panelKey}`}
        area={area}
        model={model}
        currentRef={currentRef}
        modes={editModes}
        role={role}
        onClose={closeMaintenance}
        onDiscarded={closeRail}
      />
    );
  return (
    <OneFormProvider value={oneForm}>
      <PageHeader
        eyebrow={t("nav.myArea")}
        documentTitle={area.name}
        title={
          <>
            {area.name}
            {audience === "expert" && (
              <span className="ml-2 font-mono font-normal text-[15px] text-text-muted tracking-normal">
                {area.key}
              </span>
            )}
          </>
        }
        subtitle={facts.join(" · ")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* The department select and „Änderung vorschlagen“; processes open from the
                „Prozesse“ panel. */}
            {props.departmentSelect}
            {refKind(currentRef) === "scenario" && (
              <Button asChild>
                <AffectedDocumentsLink currentRef={currentRef} department={area.key} />
              </Button>
            )}
            {editModes !== undefined && (
              <Button variant="primary" onClick={openPanel}>
                {t("edit.panel.open")}
              </Button>
            )}
          </div>
        }
      />
      <StartInterview key={area.key} department={area.key} currentRef={currentRef} />
      {!showsEditEntries(audience) &&
        session?.departments.includes(area.key) === true &&
        seesWaiting(session, currentRef, area.key) && <WaitingHiddenNote />}
      {showsEditEntries(audience) && seesWaiting(session, currentRef, area.key) && (
        <WaitingPanel
          key={panelKey}
          currentRef={currentRef}
          scope={area.key}
          model={model}
          commit={compiled.commit}
        />
      )}
      {/* Content and rail side by side from a 68rem wide page; below it the rail follows the grid. */}
      <div className="@container">
        <div
          data-my-area=""
          className="grid items-start gap-4 @min-[68rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        >
          <div className="@container min-w-0">
            {/* Two columns that share no rows: each card starts right below the one
                above it. One column below 44rem, in the reading order of the DOM. */}
            <div
              data-content-grid=""
              className="flex flex-col gap-4 @min-[44rem]:flex-row @min-[44rem]:items-start"
            >
              <div data-content-column="" className={CONTENT_COLUMN}>
                <AreaPanel
                  label={t("explore.myArea.processes.title")}
                  action={
                    createModes === undefined ? undefined : (
                      <Button className="min-h-9" onClick={() => setCreating(true)}>
                        {t("edit.newProcess.open")}
                      </Button>
                    )
                  }
                >
                  {area.processes.length === 0 ? (
                    <Quiet>{t("explore.myArea.processes.empty")}</Quiet>
                  ) : (
                    area.processes.map((summary) => (
                      <ProcessCard
                        key={summary.process.key}
                        summary={summary}
                        compiled={compiled}
                        currentRef={currentRef}
                      />
                    ))
                  )}
                  {area.foreignSteps.map((entry) => (
                    // A single word wider than the panel breaks inside it.
                    <p
                      key={entry.department}
                      className="m-0 break-words text-[13px] text-text-muted"
                    >
                      {entry.roles.length === 0
                        ? t("explore.myArea.processes.foreignSteps", {
                            count: entry.steps,
                            department: nameOf(model, entry.department),
                          })
                        : t("explore.myArea.processes.foreignStepsRoles", {
                            count: entry.steps,
                            department: nameOf(model, entry.department),
                            roles: t("explore.myArea.processes.roles", {
                              count: entry.roles.length,
                              names: entry.roles.map((key) => nameOf(model, key)).join(", "),
                            }),
                          })}
                    </p>
                  ))}
                </AreaPanel>
                <InstructionsPanel area={area} compiled={compiled} currentRef={currentRef} />
              </div>
              <div data-content-column="" className={CONTENT_COLUMN}>
                <UsagePanel
                  area={area}
                  model={model}
                  currentRef={currentRef}
                  buttonRef={usageButton}
                  onEdit={editModes === undefined ? undefined : () => openSection(USAGE_FORM)}
                  sent={sentIn(USAGE_FORM)}
                />
                <OurDataPanel
                  area={area}
                  model={model}
                  currentRef={currentRef}
                  buttonRef={maintenanceButton}
                  onMaintain={
                    editModes === undefined ? undefined : () => openSection(MAINTENANCE_FORM_ID)
                  }
                  sent={sentIn(MAINTENANCE_FORM_ID)}
                  onPropose={proposeField}
                />
                {areas.isOn("kpis") && (
                  <KpisPanel
                    area={area}
                    model={model}
                    currentRef={currentRef}
                    onPropose={proposeKpi}
                  />
                )}
              </div>
            </div>
          </div>
          <div
            data-rail=""
            className="flex min-w-0 flex-col gap-4 @min-[68rem]:sticky @min-[68rem]:top-6 @min-[68rem]:max-h-[calc(100dvh-3rem)] @min-[68rem]:overflow-y-auto"
          >
            {showsPanel &&
              flow !== undefined &&
              requestedFlow === undefined &&
              railForm === undefined && (
                <p role="status" className="text-sm text-text-muted">
                  {t("review.diagnostics.action.flowUnavailable")}
                </p>
              )}
            {railFormContent}
            <FindingsPanel
              findings={area.findings}
              model={model}
              currentRef={currentRef}
              compiled={compiled}
              onRecordDataFlow={recordDataFlow}
            />
            {proposes && <MyProposalsPanel currentRef={currentRef} model={model} />}
          </div>
        </div>
      </div>
      {createModes !== undefined && (
        <NewProcessDialog
          open={creating}
          onClose={() => setCreating(false)}
          model={model}
          department={area.key}
          currentRef={currentRef}
          modes={createModes}
          role={role}
        />
      )}
      {dialog}
    </OneFormProvider>
  );
}

/**
 * A column of the content: its cards stack with the 16px gap at their own heights.
 * From 44rem the two columns share the width equally, as a 2-column grid would.
 */
const CONTENT_COLUMN = "flex min-w-0 flex-col gap-4 @min-[44rem]:flex-1 @min-[44rem]:basis-0";

/** The section forms among the page's open forms (`one-form.tsx`). */
const USAGE_FORM = "usage";
const MAINTENANCE_FORM_ID = "maintenance";

/** "Änderung vorschlagen" in the rail: brings the panel into view and focuses its form choice. */
function revealPanel(panel: HTMLElement | null) {
  if (panel === null) return;
  revealForm(panel);
  panel.querySelector<HTMLElement>("input[type='radio']:checked")?.focus({
    preventScroll: true,
  });
}

/**
 * While Mein Bereich shows, the page keeps the room of its scrollbar (`scrollbar-gutter: stable`
 * on the root): a form that makes a short page scroll would otherwise narrow the content grid by
 * the scrollbar's width, and opening a form never changes the grid. Only this page, so no
 * other page's look changes.
 */
function useStableScrollbarGutter() {
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.scrollbarGutter;
    root.style.scrollbarGutter = "stable";
    return () => {
      root.style.scrollbarGutter = before;
    };
  }, []);
}

/**
 * A form at the top of the rail into view: beside the grid it usually is already (the rail is
 * sticky), below the grid in a narrow window the page scrolls to it.
 */
function revealForm(form: HTMLElement | null) {
  form?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
}

/**
 * A design panel: white, radius 12, 18/20px padding, the h2 on top; `action` (a section edit
 * mode's 36px button) at the right of the heading row.
 */
function AreaPanel(props: {
  readonly label: string;
  readonly heading?: ReactNode;
  readonly action?: ReactNode;
  readonly ref?: Ref<HTMLElement>;
  readonly children: ReactNode;
}) {
  const heading = <h2 className="m-0 font-semibold text-base">{props.heading ?? props.label}</h2>;
  return (
    <section
      ref={props.ref}
      aria-label={props.label}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface px-5 py-[18px]"
    >
      {props.action === undefined ? (
        heading
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {heading}
          <span className="flex-1" />
          {props.action}
        </div>
      )}
      {props.children}
    </section>
  );
}

function Quiet({ children }: { readonly children: ReactNode }) {
  return <p className="m-0 text-[13px] text-text-3">{children}</p>;
}

/** "Wir sind Eigentümer von …", when the department owns systems. */
function OwnedSystems(props: { readonly area: DepartmentArea; readonly model: CompanyModel }) {
  const { i18n } = useTranslation();
  const { area, model } = props;
  return (
    <Trans
      i18nKey="explore.myArea.usage.owns"
      components={{
        systems: (
          <NameList
            names={area.ownedSystems.map((key) => nameOf(model, key))}
            locale={i18n.language}
          />
        ),
      }}
    />
  );
}

/**
 * "Wer nutzt was": the roles with head count and the systems they use; the systems we own. With
 * `onEdit` (`editPanelAccess`) the header's "Bearbeiten" opens its form in the rail
 * (`UsageRailForm`); once sent the card shows the status line.
 */
function UsagePanel(props: {
  readonly area: DepartmentArea;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly onEdit: (() => void) | undefined;
  readonly sent: EditSubmitted | undefined;
}) {
  const { t } = useTranslation();
  const { area, model } = props;
  return (
    <AreaPanel
      label={t("explore.myArea.usage.label")}
      heading={t("explore.myArea.usage.title")}
      action={
        props.onEdit === undefined ? undefined : (
          <Button ref={props.buttonRef} className="min-h-9" onClick={props.onEdit}>
            {t("edit.forms.roles.edit")}
          </Button>
        )
      }
    >
      {props.sent !== undefined && (
        <SectionSentLine submitted={props.sent} currentRef={props.currentRef} />
      )}
      <UsageRoles area={area} model={model} />
      {area.ownedSystems.length > 0 && (
        // A name wider than the panel ends in an ellipsis; its title keeps the full name.
        <p className="m-0 overflow-hidden text-ellipsis text-[13px] text-text-3">
          <OwnedSystems area={area} model={model} />
        </p>
      )}
    </AreaPanel>
  );
}

/**
 * "Wer nutzt was · Bearbeiten" at the top of the rail: the small form of `UsageEdit` (EditSections
 * design) under the section's heading. It takes the focus on its first input or button as it opens;
 * `onClose` without a submit is "Abbrechen", with one the sent change.
 */
function UsageRailForm(props: {
  readonly area: DepartmentArea;
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  readonly onClose: (submitted?: EditSubmitted) => void;
  /** Another form opens over it: closed as by "Abbrechen", the focus stays with the other one. */
  readonly onDiscarded: () => void;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const { area, compiled, onClose, onDiscarded } = props;
  const { model } = compiled;
  const section = useRef<HTMLElement>(null);
  const focusForm = useCallback(
    () => section.current?.querySelector<HTMLElement>("input, button")?.focus(),
    [],
  );
  useEffect(() => {
    revealForm(section.current);
    focusForm();
  }, [focusForm]);
  const openForm = useMemo(
    () => ({
      id: USAGE_FORM,
      label: t("explore.myArea.usage.title"),
      close: onDiscarded,
      focus: focusForm,
    }),
    [t, onDiscarded, focusForm],
  );
  const onCancel = useCallback(() => onClose(), [onClose]);
  return (
    <AreaPanel ref={section} label={t("explore.myArea.usage.title")}>
      <UsageEdit
        compiled={compiled}
        model={model}
        department={area.key}
        roles={area.roles}
        currentRef={props.currentRef}
        modes={props.modes}
        role={props.role}
        technical={audience === "expert"}
        owns={
          area.ownedSystems.length === 0 ? undefined : <OwnedSystems area={area} model={model} />
        }
        onCancel={onCancel}
        onSent={onClose}
        openForm={openForm}
      />
    </AreaPanel>
  );
}

/**
 * „Pflege ändern“ at the top of the rail (`MAINTENANCE_FORM`) under the heading
 * "Stammdaten, die wir pflegen": the groups the department maintains as boxes. It takes the focus
 * on its first control as it opens; `onClose` as `UsageRailForm`'s.
 */
function MaintenanceRailForm(props: {
  readonly area: DepartmentArea;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly modes: EditSubmitModes;
  readonly role: UserRole | null | undefined;
  readonly onClose: (submitted?: EditSubmitted) => void;
  readonly onDiscarded: () => void;
}) {
  const { t } = useTranslation();
  const { area, model, modes, onClose, onDiscarded } = props;
  const section = useRef<HTMLElement>(null);
  const focusForm = useCallback(
    () => section.current?.querySelector<HTMLElement>("input, button")?.focus(),
    [],
  );
  useEffect(() => {
    revealForm(section.current);
    focusForm();
  }, [focusForm]);
  const openForm = useMemo(
    () => ({
      id: MAINTENANCE_FORM_ID,
      label: t("explore.myArea.masterData.title"),
      close: onDiscarded,
      focus: focusForm,
    }),
    [t, onDiscarded, focusForm],
  );
  const onSubmitted = useCallback((sent: EditSubmitted) => onClose(sent), [onClose]);
  const onCancel = useCallback(() => onClose(), [onClose]);
  return (
    <AreaPanel ref={section} label={t("explore.myArea.masterData.title")}>
      <SectionEdit
        model={model}
        department={area.key}
        currentRef={props.currentRef}
        modes={modes}
        role={props.role}
        form={MAINTENANCE_FORM}
        note={
          modes.primary !== "commit" ? (
            <p className="m-0 rounded-lg bg-surface-subtle p-3 text-[13px] text-text-3 leading-[19px]">
              {t("edit.forms.maintenance.note")}
            </p>
          ) : undefined
        }
        onCancel={onCancel}
        onSubmitted={onSubmitted}
        openForm={openForm}
      />
    </AreaPanel>
  );
}

/** The role cards of "Wer nutzt was": name, head count, the systems as chips. */
function UsageRoles(props: { readonly area: DepartmentArea; readonly model: CompanyModel }) {
  const { t } = useTranslation();
  const { area, model } = props;
  if (area.roles.length === 0) return <Quiet>{t("explore.myArea.usage.empty")}</Quiet>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
      {area.roles.map(({ role, uses }) => (
        <div
          key={role.key}
          className="min-w-0 rounded-lg bg-surface-subtle p-3"
          data-role={role.key}
        >
          <RoleHeading name={role.name} count={role.count} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {uses.length === 0 ? (
              <span className="text-text-muted text-xs">{t("explore.myArea.usage.none")}</span>
            ) : (
              uses.map((key) => {
                const name = qualifiedName(model, key);
                // Names wrap at their spaces; a word longer than the card ends in an ellipsis
                // inside it. The title keeps the full name.
                return (
                  <span
                    key={key}
                    className="max-w-full overflow-hidden text-ellipsis rounded border border-border-control bg-surface px-2 py-0.5 text-xs"
                    title={name}
                  >
                    {name}
                  </span>
                );
              })
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A role card's name and head count. It wraps at its spaces as on the design, where a word may
 * run into the card's right padding ("Vertriebsinnendienst" at 1440px). Only a heading that would
 * run past the card's edge is cut: it then ends in an ellipsis inside the card (`data-cut`), and
 * the title keeps the full name. CSS alone cannot do this: it draws the ellipsis where the lines
 * break, so an ellipsis at the card's edge would also move every line break into the padding.
 */
function RoleHeading(props: { readonly name: string; readonly count: number | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const cut = useRunsPastParent(ref, `${props.name} ${props.count}`);
  return (
    <div
      ref={ref}
      className={cn(cut && "overflow-hidden text-ellipsis")}
      data-cut={cut ? "" : undefined}
    >
      <b className="text-sm" title={props.name}>
        {props.name}
      </b>
      {props.count !== undefined && (
        <span className="text-[13px] text-text-muted"> · {props.count}</span>
      )}
    </div>
  );
}

/**
 * Whether the content of `ref`'s box runs past the end of its parent's padding box, measured
 * again when the box resizes, the fonts load or `content` changes. Never in jsdom (no layout).
 */
function useRunsPastParent(ref: { readonly current: HTMLElement | null }, content: string) {
  const [past, setPast] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `content` changes what is measured
  useLayoutEffect(() => {
    const box = ref.current;
    const parent = box?.parentElement;
    if (box === null || box === undefined || parent === null || parent === undefined) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      const room = parent.getBoundingClientRect().right - box.getBoundingClientRect().left;
      // scrollWidth is rounded: half a pixel of slack.
      setPast(room > 0 && box.scrollWidth > room + 0.5);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    void document.fonts?.ready.then(measure);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [ref, content]);
  return past;
}

/** Names as a localized "A, B und C" list, each name in bold. Ignores children (`<Trans>`). */
function NameList(props: { readonly names: readonly string[]; readonly locale: string }) {
  const parts = new Intl.ListFormat(props.locale, { type: "conjunction" }).formatToParts(
    props.names,
  );
  return (
    <>
      {parts.map((part, index) =>
        part.type === "element" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one list, in order
          <b key={index} title={part.value}>
            {part.value}
          </b>
        ) : (
          part.value
        ),
      )}
    </>
  );
}

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { error: 0, warning: 1, info: 2 };

function worst(findings: readonly Diagnostic[]): Diagnostic | undefined {
  return [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])[0];
}

/**
 * „Unsere Daten“ ("Stammdaten, die wir pflegen" and „Felder unserer
 * Daten“ in one card). Under STAMMDATEN the groups the department maintains (object · group, the
 * leading system, a status) and their fields; under BEWEGUNGSDATEN the records its process steps
 * write (`departmentFieldHolders`) and their fields; each name a link to its object's or
 * record's page (a record's as text in Management mode). Then, with the edit panel
 * (`onPropose`), „Feld vorschlagen“ and „Feld beschreiben“, and the link to the
 * Datenhoheitsmatrix. With `onMaintain` (`editPanelAccess`) the heading has „Pflege ändern“, which
 * opens its form in the rail; after a submit the card shows the status line.
 */
function OurDataPanel(props: {
  readonly area: DepartmentArea;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly onMaintain: (() => void) | undefined;
  readonly sent: EditSubmitted | undefined;
  readonly onPropose?: ((start: DataFieldStart) => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { area, model } = props;
  const holders = useMemo(() => {
    const collator = new Intl.Collator(i18n.language);
    return departmentFieldHolders(model, area.key, collator.compare);
  }, [model, area.key, i18n.language]);
  const described = holders.some((holder) => holder.fields.length > 0);
  const masterData = holders.filter((holder) => holder.kind === "masterData");
  const transactionData = holders.filter((holder) => holder.kind === "transactionData");
  return (
    <AreaPanel
      label={t("explore.myArea.data.title")}
      action={
        props.onMaintain === undefined ? undefined : (
          <Button ref={props.buttonRef} className="min-h-9" onClick={props.onMaintain}>
            {t("explore.myArea.masterData.edit")}
          </Button>
        )
      }
    >
      {props.sent !== undefined && (
        <SectionSentLine submitted={props.sent} currentRef={props.currentRef} />
      )}
      <div className="flex flex-col gap-2">
        <h3 className={LIST_LABEL}>{t("explore.myArea.fields.masterData")}</h3>
        <MasterDataTable area={area} model={model} />
        {masterData.length > 0 && (
          <HolderList holders={masterData} model={model} currentRef={props.currentRef} />
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className={LIST_LABEL}>{t("explore.myArea.fields.transactionData")}</h3>
        {transactionData.length === 0 ? (
          <Quiet>{t("explore.myArea.fields.noTransactionData")}</Quiet>
        ) : (
          <HolderList holders={transactionData} model={model} currentRef={props.currentRef} />
        )}
      </div>
      {props.onPropose !== undefined && holders.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {[false, ...(described ? [true] : [])].map((describe) => (
            <button
              key={String(describe)}
              type="button"
              onClick={() => props.onPropose?.({ describe })}
              className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover"
            >
              {t(describe ? "explore.myArea.fields.describe" : "explore.myArea.fields.propose")}
            </button>
          ))}
        </div>
      )}
      <Link
        to="/r/$ref/masterdata/data-ownership"
        params={{ ref: props.currentRef }}
        className="font-semibold text-[13px]"
      >
        {t("explore.myArea.masterData.matrix")}
      </Link>
    </AreaPanel>
  );
}

/** The groups or records of „Unsere Daten“ with their fields (`HolderItem`). */
function HolderList(props: {
  readonly holders: readonly FieldHolder[];
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {props.holders.map((holder) => (
        <HolderItem
          key={holder.key}
          holder={holder}
          model={props.model}
          currentRef={props.currentRef}
        />
      ))}
    </ul>
  );
}

/** The Stammdaten table of „Unsere Daten“ (its own component: it measures itself). */
function MasterDataTable(props: { readonly area: DepartmentArea; readonly model: CompanyModel }) {
  const { t } = useTranslation();
  const { area, model } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const compact = useCompactWhenWider(scroller, area, model);
  return (
    <>
      {area.maintained.length === 0 ? (
        <Quiet>{t("explore.myArea.masterData.empty")}</Quiet>
      ) : (
        <div
          ref={scroller}
          className="@container relative overflow-x-auto overflow-y-hidden"
          data-compact={compact ? "" : undefined}
        >
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-text-muted">
                <th className="px-2 py-1.5 font-medium">{t("explore.myArea.masterData.group")}</th>
                <th className="px-2 py-1.5 font-medium">
                  {t("explore.myArea.masterData.leading")}
                </th>
                <th className="px-2 py-1.5 font-medium">{t("explore.myArea.masterData.status")}</th>
              </tr>
            </thead>
            <tbody>
              {area.maintained.map((row) => (
                <MasterDataRow key={row.group.key} row={row} model={model} compact={compact} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/**
 * A cell's text in the Stammdaten table: it wraps at its spaces, and a word wider than its column
 * ends in an ellipsis (the title keeps the full text). The table keeps its auto layout. The visible
 * copy sits in a `minmax(0,auto)` grid track: it adds its full width to the column's preferred
 * width but nothing to its minimum. A hidden copy adds its longest word to the minimum, up to a
 * cap: `FIT_WORD`, wider than every word of the example, so a table that fits its panel is laid
 * out exactly as before; `compact` (`useCompactWhenWider`), when the table would still be wider
 * than the panel, a third of the table less the cell padding, so three columns always fit.
 */
function FitText(props: {
  readonly title: string;
  readonly compact: boolean;
  readonly children: ReactNode;
}) {
  return (
    <>
      <div className="grid grid-cols-[minmax(0,auto)]">
        <div className="overflow-hidden text-ellipsis" title={props.title}>
          {props.children}
        </div>
      </div>
      <div
        aria-hidden="true"
        className={cn("invisible h-0 overflow-hidden", props.compact ? FIT_WORD_COMPACT : FIT_WORD)}
      >
        {props.children}
      </div>
    </>
  );
}

/** Above every word of the example's tables (Konstruktionsstückliste, 137px at 13px). */
const FIT_WORD = "max-w-[12em]";
/** A third of the table (the `@container` around it) less `p-2`. */
const FIT_WORD_COMPACT = "max-w-[min(12em,calc(100cqi/3_-_1rem))]";

/**
 * Whether the table in `ref`'s scroll box is wider than the box with `FIT_WORD` (measured before
 * paint); then `FitText` uses its compact cap. Every new width of the box, new data (`area`,
 * `model`) and the loaded fonts measure again, from the table as laid out with `FIT_WORD`.
 * Never in jsdom (no layout).
 */
function useCompactWhenWider(
  ref: { readonly current: HTMLElement | null },
  area: DepartmentArea,
  model: CompanyModel,
) {
  const [width, setWidth] = useState(0);
  const [fonts, setFonts] = useState(false);
  const [compact, setCompact] = useState(false);
  // The scroll box shows only with rows: observe it once it is there.
  const shown = area.maintained.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `shown` mounts the box
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return;
    let active = true;
    // Only the width counts: the height changes with the cap.
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    void document.fonts?.ready.then(() => {
      if (active) setFonts(true);
    });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [ref, shown]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them is a reason to measure again
  useLayoutEffect(() => setCompact(false), [width, fonts, area, model]);
  // After every render: switch once the table, laid out with `FIT_WORD`, is wider than its box.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!compact && box !== null && box.scrollWidth > box.clientWidth) setCompact(true);
  });
  return compact;
}

/**
 * One group: object · group, the leading systems, and its status: the worst finding as a chip (a
 * consumer without an interface names the consumer), else where the data flows, else that nothing
 * is open.
 */
function MasterDataRow(props: {
  readonly row: MaintainedGroup;
  readonly model: CompanyModel;
  readonly compact: boolean;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { row, model } = props;
  const group =
    row.group === row.object ? row.object.name : `${row.object.name} · ${row.group.name}`;
  const leading =
    row.leadingSystems.length === 0
      ? "–"
      : row.leadingSystems.map((key) => qualifiedName(model, key)).join(", ");
  const finding = worst(row.findings);
  const consumer = finding?.params.consumer;
  const status =
    finding === undefined
      ? row.consumers.length === 0
        ? t("explore.myArea.masterData.ok")
        : t("explore.myArea.masterData.flows", {
            systems: row.consumers.map((key) => qualifiedName(model, key)).join(", "),
          })
      : finding.code === "C4V-MD-003" && typeof consumer === "string"
        ? t("explore.myArea.masterData.missing", { system: nameOf(model, consumer) })
        : pt(`diagnostics.severity.${finding.severity}`);
  return (
    <tr className="border-border border-t">
      <td className="p-2">
        <FitText title={group} compact={props.compact}>
          <b>{row.object.name}</b>
          {row.group !== row.object && ` · ${row.group.name}`}
        </FitText>
      </td>
      <td className="p-2">
        <FitText title={leading} compact={props.compact}>
          {leading}
        </FitText>
      </td>
      <td className="p-2">
        <FitText title={status} compact={props.compact}>
          {finding === undefined ? (
            <span className="text-ok-text">{status}</span>
          ) : (
            <Chip tone={finding.severity} className="inline-flex whitespace-nowrap px-1.5 py-0.5">
              {status}
            </Chip>
          )}
        </FitText>
      </td>
    </tr>
  );
}

/** The 12px uppercase label of a list inside a panel (the edit panel's preview block labels). */
const LIST_LABEL = "m-0 font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";

/**
 * „Kennzahlen und Berichte“: the
 * department's KPIs
 * (unit and target under the name) and its reports (tool with the „lokal“ chip, rhythm), each name
 * a link to its page under Kennzahlen, then the link to the KPI catalogue of the department. With
 * the edit panel (`onPropose`) „Kennzahl vorschlagen“ and „Bericht vorschlagen“ open its forms.
 */
function KpisPanel(props: {
  readonly area: DepartmentArea;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly onPropose?: ((form: string) => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { area, model, currentRef } = props;
  const collator = new Intl.Collator(i18n.language);
  const measures = [...area.measures].sort((a, b) => collator.compare(a.name, b.name));
  const reports = [...area.reports].sort((a, b) => collator.compare(a.name, b.name));
  return (
    <AreaPanel label={t("explore.myArea.kpis.title")}>
      <div className="flex flex-col gap-2">
        <h3 className={LIST_LABEL}>{t("explore.myArea.kpis.measures")}</h3>
        {measures.length === 0 ? (
          <Quiet>{t("explore.myArea.kpis.noMeasures")}</Quiet>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {measures.map((measure) => {
              const facts = [
                ...(measure.unit === undefined ? [] : [measure.unit]),
                ...(measure.targetValue === undefined
                  ? []
                  : [t("explore.myArea.kpis.target", { target: measure.targetValue })]),
              ];
              return (
                <li key={measure.key} data-measure={measure.key} className="min-w-0 text-[13px]">
                  <KpiLink
                    model={model}
                    currentRef={currentRef}
                    element={measure.key}
                    className="break-words font-semibold"
                  />
                  {facts.length > 0 && (
                    <span className="block break-words text-text-muted">{facts.join(" · ")}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className={LIST_LABEL}>{t("explore.myArea.kpis.reports")}</h3>
        {reports.length === 0 ? (
          <Quiet>{t("explore.myArea.kpis.noReports")}</Quiet>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {reports.map((report) => {
              const rhythm = rhythmText(pt, report.trigger);
              const tool =
                report.system === undefined ? undefined : findElement(model, report.system);
              return (
                <li key={report.key} data-report={report.key} className="min-w-0 text-[13px]">
                  <KpiLink
                    model={model}
                    currentRef={currentRef}
                    element={report.key}
                    className="break-words font-semibold"
                  />
                  {(report.system !== undefined || rhythm !== "") && (
                    <span className="flex flex-wrap items-center gap-x-1.5 break-words text-text-muted">
                      {report.system !== undefined && <span>{nameOf(model, report.system)}</span>}
                      {tool?.provenance.local === true && (
                        <Chip tone="warning" className="whitespace-nowrap px-1.5 py-0.5">
                          {t("explore.kpis.reports.local")}
                        </Chip>
                      )}
                      {report.system !== undefined && rhythm !== "" && (
                        <span aria-hidden="true">·</span>
                      )}
                      {rhythm !== "" && <span>{rhythm}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {props.onPropose !== undefined && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {[MEASURE_FORM, REPORT_FORM].map((form) => (
            <button
              key={form.id}
              type="button"
              onClick={() => props.onPropose?.(form.id)}
              className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover"
            >
              {t(form.label)}
            </button>
          ))}
        </div>
      )}
      <Link
        to="/r/$ref/kpis"
        params={{ ref: currentRef }}
        search={{ department: area.key }}
        className="font-semibold text-[13px]"
      >
        {t("explore.myArea.kpis.catalogue")}
      </Link>
    </AreaPanel>
  );
}

/** One group or record of „Unsere Daten“: its name (a link), its fields' count and names. */
function HolderItem(props: {
  readonly holder: FieldHolder;
  readonly model: CompanyModel;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { audience } = useAudience();
  const { holder, model } = props;
  const name = holderName(model, holder.key);
  // Bewegungsdaten pages stay out of Management mode: the name is text there.
  const linked = holder.kind === "masterData" || audience !== "management";
  return (
    <li data-holder={holder.key} className="min-w-0 text-[13px]">
      {linked ? (
        <Link
          to="/r/$ref/masterdata/$id"
          params={{ ref: props.currentRef, id: dslPath(holder.object) }}
          lang={content}
          className="break-words font-semibold"
        >
          {name}
        </Link>
      ) : (
        <b lang={content} className="break-words">
          {name}
        </b>
      )}
      {holder.fields.length === 0 ? (
        <span className="block text-text-3">{t("explore.myArea.fields.none")}</span>
      ) : (
        <span className="block break-words text-text-muted">
          {t("explore.myArea.fields.count", { count: holder.fields.length })} ·{" "}
          <span lang={content}>{holder.fields.map((field) => field.name).join(", ")}</span>
        </span>
      )}
    </li>
  );
}

/**
 * „Unsere Anleitungen“ (#560): the department's work instructions and test cases by process, as on the page
 * „Anleitungen“, which the link below opens for this department.
 */
function InstructionsPanel(props: {
  readonly area: DepartmentArea;
  readonly compiled: Compiled;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { area, compiled, currentRef } = props;
  const groups = useMemo(
    () => departmentDocuments(compiled, area.key, locale),
    [compiled, area.key, locale],
  );
  return (
    <AreaPanel label={t("explore.myArea.instructions.title")}>
      {groups.length === 0 ? (
        <Quiet>{t("explore.myArea.instructions.empty")}</Quiet>
      ) : (
        groups.map((group) => (
          <div key={group.key ?? ""} className="flex min-w-0 flex-col gap-2">
            <h3 className={LIST_LABEL}>{group.name ?? t("documents.list.noProcess")}</h3>
            <DocumentLinks documents={group.documents} currentRef={currentRef} kinds />
          </div>
        ))
      )}
      <Link
        to="/r/$ref/instructions"
        params={{ ref: currentRef }}
        search={{ department: area.key }}
        className="font-semibold text-[13px]"
      >
        {t("explore.myArea.instructions.all")}
      </Link>
    </AreaPanel>
  );
}

/** From a finding about a document to where it is solved: the process without an instruction, or the document. */
function DocumentFindingLink(props: {
  readonly diagnostic: Diagnostic;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  const { diagnostic, currentRef } = props;
  const { target } = diagnostic;
  if (!diagnostic.code.startsWith("C4V-DOC-") || target === undefined) return null;
  const className = "mt-1.5 block font-semibold text-[13px]";
  if (isElementKey(target, "process")) {
    return (
      <Link
        to="/r/$ref/process/$id"
        params={{ ref: currentRef, id: dslPath(target) }}
        className={className}
      >
        {t("explore.myArea.findings.openProcess")}
      </Link>
    );
  }
  return isElementKey(target, "document") ? (
    <Link
      to="/r/$ref/e/documents/$key"
      params={{ ref: currentRef, key: target }}
      search={{ scenario: undefined }}
      className={className}
    >
      {t("explore.myArea.findings.openDocument")}
    </Link>
  ) : null;
}

/** A process on a value stream without a work instruction: linking an existing one answers it (#562). */
const NO_INSTRUCTION = "C4V-DOC-006";

/** "Zu prüfen · n": the department's findings as cards, in the one diagnostic renderer's words. */
function FindingsPanel(props: {
  readonly findings: readonly Diagnostic[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly compiled: Compiled;
  /** "Datenfluss erfassen" on a Medienbruch: only with the edit panel. */
  readonly onRecordDataFlow?: ((finding: Diagnostic) => void) | undefined;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const labels = diagnosticLabels(props.model, audience);
  // The form of a warning that its save takes away: it stays here until it is closed.
  const [linking, setLinking] = useState<
    { readonly process: ProcessKey; readonly button: HTMLButtonElement } | undefined
  >();
  const title = useRef<HTMLSpanElement>(null);
  const explanations = useExplanations<HTMLDivElement>(props.findings, { level: 4 });
  return (
    <AreaPanel
      label={t("explore.myArea.findings.title")}
      heading={
        <>
          <span ref={title} tabIndex={-1}>
            {t("explore.myArea.findings.title")}
          </span>
          <span className="font-normal text-text-muted"> · {props.findings.length}</span>
        </>
      }
    >
      {props.findings.length === 0 ? (
        <Quiet>{t("explore.myArea.findings.empty")}</Quiet>
      ) : (
        <div ref={explanations.region} className="contents">
          {findingGroups(props.findings).map(({ kind, findings }) => (
            <div key={kind} className="flex flex-col gap-2" data-finding-kind={kind}>
              <h3 className="m-0 font-semibold text-[13px] text-text-2">
                {t(`explore.myArea.findings.kind.${kind}`)}
                <span className="font-normal text-text-muted"> · {findings.length}</span>
              </h3>
              {findings.map((diagnostic, index) => {
                const { name, explanation } = explanations.of(
                  props.findings.indexOf(diagnostic),
                  diagnostic,
                );
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; the order is stable
                  <Fragment key={index}>
                    <div
                      data-code={diagnostic.code}
                      className={cn(
                        "flex gap-2.5 rounded-lg border p-3",
                        FINDING_CARD[diagnostic.severity],
                      )}
                    >
                      <span
                        className={cn(
                          "min-w-[72px] font-semibold text-xs",
                          SEVERITY_TEXT[diagnostic.severity],
                        )}
                      >
                        {pt(`diagnostics.severity.${diagnostic.severity}`)}
                      </span>
                      {/* The message wraps at its spaces; a single word wider than the card breaks inside it,
                as it has to be read in full. */}
                      <span className="min-w-0 break-words text-[13px]">
                        {name}
                        {diagnosticMessage(locale, diagnostic, labels)}
                        {labels.technical && (
                          <span className="ml-2 font-mono text-text-muted text-xs">
                            {diagnostic.code}
                          </span>
                        )}
                        {diagnostic.code === MEDIENBRUCH &&
                          props.onRecordDataFlow !== undefined && (
                            <button
                              type="button"
                              onClick={() => props.onRecordDataFlow?.(diagnostic)}
                              className="mt-1.5 block cursor-pointer border-0 bg-transparent p-0 font-semibold text-[13px] text-accent hover:text-accent-hover"
                            >
                              {t("explore.myArea.findings.recordDataFlow")}
                            </button>
                          )}
                        <DocumentFindingLink
                          diagnostic={diagnostic}
                          currentRef={props.currentRef}
                        />
                        {diagnostic.code === NO_INSTRUCTION &&
                          isElementKey(diagnostic.target ?? "", "process") && (
                            <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 empty:hidden">
                              <WriteDocumentButton
                                currentRef={props.currentRef}
                                compiled={props.compiled}
                                process={diagnostic.target as ProcessKey}
                                inline
                              />
                              <LinkDocumentButton
                                currentRef={props.currentRef}
                                compiled={props.compiled}
                                process={diagnostic.target as ProcessKey}
                                inline
                                onOpen={(button) =>
                                  setLinking({ process: diagnostic.target as ProcessKey, button })
                                }
                              />
                            </span>
                          )}
                      </span>
                    </div>
                    {explanation}
                  </Fragment>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {linking !== undefined && (
        <LinkDocumentForm
          currentRef={props.currentRef}
          compiled={props.compiled}
          process={linking.process}
          onClose={() => setLinking(undefined)}
          focus={() => (linking.button.isConnected ? linking.button : title.current)}
        />
      )}
    </AreaPanel>
  );
}

/**
 * The department select (form style of the diagnostics filter): one department, no "all". Like
 * the ref switcher and the forms it names the departments in every mode, sorted by name in the UI
 * locale; the Expert heading still shows the key.
 */
function DepartmentSelect(props: {
  readonly model: CompanyModel;
  readonly value: OrgKey;
  readonly onChange: (department: OrgKey) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const options = departmentOptions(
    props.model,
    // The names as KeyUsers read them, whatever the mode.
    diagnosticLabels(props.model, "keyuser"),
    i18n.language,
  );
  if (options.length < 2) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t("explore.myArea.department")}
      </label>
      <select
        id={id}
        value={props.value}
        onChange={(event) => {
          const parsed = OrgKeySchema.safeParse(event.currentTarget.value);
          if (parsed.success) props.onChange(parsed.data);
        }}
        className="min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-[13px] text-text"
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
