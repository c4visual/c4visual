import { DiagnosticCodeSchema, OrgKeySchema, SeveritySchema } from "@c4visual/api-contract";
import type { DiagnosticCode } from "@c4visual/i18n";
import { compareDiagnostics, type OrgKey, type Severity } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, useSession } from "../../lib/api";
import { diagnosticCodeGuide } from "../../lib/help";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { ImportButton } from "../import/import-provider";
import { FilterChip } from "../landscape/filter-menu";
import { scopeDepartment } from "../my-area/my-area-data";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { UploadButton, useUpload } from "../upload/upload-provider";
import { useCompiled } from "../views/compiled";
import { Explanation, FindingName, useCloseWithEscape } from "./diagnostic-explanation";
import { useDiagnosticHelpQuery } from "./diagnostic-help";
import { DiagnosticsTable } from "./diagnostics-table";
import { diagnosticsQuery } from "./queries";
import {
  countSeverities,
  type DepartmentOption,
  departmentOptions,
  diagnosticLabels,
  SEVERITY_ORDER,
} from "./render";
import { SeverityCountChips } from "./severity";
import { useExplanationBelow } from "./use-explanation-below";

/**
 * `?department=all`: every department, chosen in Key-User mode, where a missing `department`
 * opens the KeyUser's own department.
 */
export const ALL_DEPARTMENTS = "all";

/**
 * Search params of `/r/$ref/diagnostics`: one severity, one department (org key, or `all`),
 * one diagnostic code (`C4V-PR-003`, the landscape's KPI tiles link with it) and the code whose
 * explanation is open (`explain`, the search of Ctrl+K opens it), all optional. Unknown or invalid values are dropped, so old links still open the list.
 */
export const DiagnosticsSearch = z.object({
  severity: SeveritySchema.optional().catch(undefined),
  code: DiagnosticCodeSchema.optional().catch(undefined),
  explain: DiagnosticCodeSchema.optional().catch(undefined),
  department: z
    .union([OrgKeySchema, z.literal(ALL_DEPARTMENTS)])
    .optional()
    .catch(undefined),
});

export type DiagnosticsSearch = z.infer<typeof DiagnosticsSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseDiagnosticsSearch(search: Record<string, unknown>): DiagnosticsSearch {
  return DiagnosticsSearch.parse(search);
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The search of Ctrl+K opened the explanation (#814): it takes the focus, as after a click on its name. */
    readonly focusExplanation?: boolean | undefined;
  }
}

/**
 * The diagnostics of a ref as a read-only list: count chips, filters by severity (segmented
 * control) and department (select), and one row per finding with a link to its element. Experts
 * also see the upload action in the header. In Key-User mode a list opened without a department
 * preselects the KeyUser's own department (the first of the session's scope that the model
 * declares, as Mein Bereich) and writes it into the URL; the KeyUser's
 * "All departments" stays in the URL as `department=all`, so a reload keeps it. The name of a finding opens
 * the explanation of its code beside the list, in a narrow window below the row (#739); Management mode
 * has no names, and shows an explanation only when its address asks for one.
 */
export function DiagnosticsPage(props: {
  readonly currentRef: string;
  readonly search: DiagnosticsSearch;
  readonly onSearchChange: (search: DiagnosticsSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const { audience } = useAudience();
  const { locale } = useLocale();
  const { available: uploadAvailable, hiddenByMode: uploadHiddenByMode } = useUpload();
  const headingId = useId();
  const explanationId = useId();
  const filters = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const focusName = useRef(false);
  // Another key for each choice in the palette, so the same code chosen again takes the focus again.
  const asksForFocus = useLocation({
    select: ({ state }) => (state.focusExplanation === true ? state.__TSR_key : undefined),
  });
  // Before the effect of the explanation, which takes the focus.
  useLayoutEffect(() => {
    if (asksForFocus === undefined) return;
    focusName.current = true;
    // The list may take a while: whoever has gone on by then keeps the focus.
    const goOn = () => {
      focusName.current = false;
    };
    window.addEventListener("pointerdown", goOn, true);
    window.addEventListener("keydown", goOn, true);
    return () => {
      window.removeEventListener("pointerdown", goOn, true);
      window.removeEventListener("keydown", goOn, true);
    };
  }, [asksForFocus]);
  // The row whose name was clicked: a code may have many findings.
  const [openRow, setOpenRow] = useState<number>();
  const below = useExplanationBelow();
  const { currentRef, search, onSearchChange } = props;
  const session = useSession();
  // The compiled model of the views (one query per ref): names for the labels and departments.
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const proposal = useProposalAuthor(session.data, currentRef);
  const localItems = useMemo(
    () =>
      new Set(
        compiled.data?.diagnostics.flatMap((d) =>
          d.code === "C4V-LOC-001" && d.target !== undefined ? [d.target] : [],
        ),
      ),
    [compiled.data],
  );
  // The KeyUser's own department, for a list opened without one, chosen as Mein Bereich
  // does: the first of the session's scope that the ref's model declares. None means all.
  const keyUser = audience === "keyuser";
  const ownDepartment =
    keyUser && model !== undefined
      ? scopeDepartment(model, session.data?.departments ?? [])
      : undefined;
  const preselect = search.department === undefined ? ownDepartment : undefined;
  // Until the own department is known the list waits, so the unfiltered list is not fetched first.
  const resolving =
    keyUser && search.department === undefined && (session.isPending || compiled.isPending);
  const department =
    search.department === ALL_DEPARTMENTS ? undefined : (search.department ?? preselect);

  useEffect(() => {
    if (preselect === undefined) return;
    onSearchChange({
      ...(search.severity === undefined ? {} : { severity: search.severity }),
      ...(search.code === undefined ? {} : { code: search.code }),
      ...(search.explain === undefined ? {} : { explain: search.explain }),
      department: preselect,
    });
  }, [preselect, search.severity, search.code, search.explain, onSearchChange]);

  const diagnostics = useQuery({
    ...diagnosticsQuery(currentRef, department),
    enabled: !resolving,
  });
  // The findings name elements for the mode (Experts read keys, ADR-0029); the department filter
  // names the departments in every mode, as Mein Bereich's select and the forms do.
  const labels = diagnosticLabels(model, audience);
  const departments = departmentOptions(model, diagnosticLabels(model, "keyuser"), i18n.language);

  // The code narrows the list as the department does: the counts are those of its findings.
  const all = [...(diagnostics.data?.diagnostics ?? [])]
    .filter((item) => search.code === undefined || item.code === search.code)
    .sort(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
        compareDiagnostics(a, b),
    );
  const counts = countSeverities(all);
  const shown =
    search.severity === undefined ? all : all.filter((item) => item.severity === search.severity);
  const filtered =
    search.severity !== undefined || department !== undefined || search.code !== undefined;

  const update = (change: Partial<DiagnosticsSearch>) => {
    const next = { ...search, ...(department === undefined ? {} : { department }), ...change };
    // "All departments" is the missing key, except in Key-User mode, where that means the own one.
    const all = next.department === undefined || next.department === ALL_DEPARTMENTS;
    const allValue = ownDepartment === undefined ? undefined : ALL_DEPARTMENTS;
    const nextDepartment = all ? allValue : next.department;
    onSearchChange({
      ...(next.severity === undefined ? {} : { severity: next.severity }),
      ...(next.code === undefined ? {} : { code: next.code }),
      ...(next.explain === undefined ? {} : { explain: next.explain }),
      ...(nextDepartment === undefined ? {} : { department: nextDepartment }),
    });
  };

  // An address can name a code there is none of, and the texts may not be there: nothing is explained then.
  const help = useDiagnosticHelpQuery();
  const asked = search.explain as DiagnosticCode | undefined;
  const explained =
    asked !== undefined && help.data?.severity[asked] !== undefined ? asked : undefined;
  const explainedRow =
    openRow !== undefined && shown[openRow]?.code === explained
      ? openRow
      : explained === undefined
        ? -1
        : shown.findIndex((item) => item.code === explained);
  const close = () => {
    update({ explain: undefined });
    setOpenRow(undefined);
    // Back to the name that opened it, if its row still shows this code after a filter; one that came with the
    // address goes to the first name of its code.
    const back = opener.current;
    const name =
      back?.isConnected && back.closest("tr")?.dataset.code === explained
        ? back
        : page.current?.querySelector<HTMLElement>(`tr[data-code="${explained}"] button`);
    (name ?? page.current?.querySelector<HTMLElement>("h2"))?.focus();
    opener.current = null;
  };
  useCloseWithEscape(explained !== undefined, page, close, true);
  const loading = diagnostics.isPending || (compiled.isPending && audience !== "expert");
  // Asked for once: „Zurück“ to this page or a reload finds the entry without it.
  const navigate = useNavigate();
  const isFocusDone = asksForFocus !== undefined && explained !== undefined && !loading;
  useEffect(() => {
    if (!isFocusDone) return;
    void navigate({
      to: ".",
      search: true,
      hash: true,
      state: {},
      replace: true,
      resetScroll: false,
    });
  }, [isFocusDone, navigate]);
  const ofCode = (diagnostics.data?.diagnostics ?? []).filter((item) => item.code === explained);
  const explanation =
    explained === undefined ? undefined : (
      <Explanation
        id={explanationId}
        code={explained}
        severity={(shown[explainedRow] ?? ofCode[0])?.severity}
        onClose={close}
        // Not while the list loads: in a narrow window the explanation then moves below its row and would lose it.
        focus={loading ? undefined : focusName}
        // All of the version, and those of the department the list is filtered by: the number of the button.
        count={compiled.data?.diagnostics.filter((item) => item.code === explained).length}
        countHere={department !== undefined && diagnostics.isSuccess ? ofCode.length : undefined}
        className={below ? undefined : "sticky top-3 max-h-[calc(100dvh-88px)] overflow-y-auto"}
        footer={
          ofCode.length > 0 &&
          search.code !== explained && (
            <Button
              variant="secondary"
              onClick={() => {
                // The button goes: the focus stays in the explanation.
                focusName.current = true;
                update({ code: explained, severity: undefined });
              }}
            >
              {t("review.diagnostics.explanation.only", { number: ofCode.length })}
            </Button>
          )
        }
      />
    );

  let body: ReactNode;
  if (loading) {
    body = <Message role="status">{t("review.diagnostics.loading")}</Message>;
  } else if (diagnostics.isError) {
    body = isRefMissing(diagnostics.error) ? (
      <Message role="status">
        {t("review.diagnostics.refMissing")}
        {uploadAvailable && <> {t("review.diagnostics.refMissingUpload")}</>}
        {uploadHiddenByMode && <> {t("review.upload.switchMode")}</>}
      </Message>
    ) : (
      <Message role="alert">{t("review.diagnostics.error")}</Message>
    );
  } else if (shown.length === 0) {
    body = (
      <Message role="status">
        {search.code !== undefined && search.severity === undefined && department === undefined
          ? t("review.diagnostics.emptyCode")
          : filtered
            ? t("review.diagnostics.emptyFiltered")
            : t("review.diagnostics.empty")}
      </Message>
    );
  } else {
    body = (
      <DiagnosticsTable
        diagnostics={shown}
        labels={labels}
        currentRef={currentRef}
        model={model}
        explained={
          explainedRow < 0
            ? undefined
            : { row: explainedRow, ...(below ? { below: explanation } : {}) }
        }
        nameOf={
          audience === "management"
            ? undefined
            : (diagnostic, row) => {
                const expanded = row === explainedRow;
                return (
                  <FindingName
                    code={diagnostic.code}
                    expanded={expanded}
                    controls={explanationId}
                    onToggle={(button) => {
                      opener.current = button;
                      if (expanded) {
                        close();
                        return;
                      }
                      focusName.current = true;
                      setOpenRow(row);
                      update({ explain: diagnostic.code });
                    }}
                  />
                );
              }
        }
        actionContext={
          model && session.data && compiled.data?.commit === diagnostics.data?.commit
            ? { model, session: session.data, audience, proposal, localItems }
            : undefined
        }
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("review.eyebrow")}
        title={t("review.diagnostics.title")}
        subtitle={t("review.diagnostics.subtitle")}
        actions={
          <>
            <ImportButton />
            <UploadButton />
          </>
        }
      />
      <div
        ref={page}
        className={cn(
          "grid items-start gap-[18px]",
          explanation !== undefined && !below && "grid-cols-[minmax(0,1fr)_372px]",
        )}
      >
        <section
          aria-labelledby={headingId}
          className="min-w-0 rounded-xl border border-border bg-surface"
        >
          <div
            ref={filters}
            className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3"
          >
            <h2 id={headingId} tabIndex={-1} className="font-semibold text-base outline-none">
              {t("review.diagnostics.heading")}
            </h2>
            {diagnostics.isSuccess && <SeverityCountChips counts={counts} />}
            <span className="flex-1" />
            {search.code !== undefined && (
              <FilterChip
                filter={{ label: t("review.diagnostics.filter.code"), value: search.code }}
                onRemove={() => {
                  update({ code: undefined });
                  // The chip goes: focus moves to the severity filter's pressed button beside it.
                  filters.current
                    ?.querySelector<HTMLElement>("fieldset button[aria-pressed='true']")
                    ?.focus();
                }}
              />
            )}
            {!diagnostics.isError && (
              <SeverityFilter
                value={search.severity}
                onChange={(severity) => update({ severity })}
              />
            )}
            {departments.length > 0 && (
              <DepartmentFilter
                value={department}
                options={departments}
                onChange={(department) => update({ department })}
              />
            )}
          </div>
          {asked !== undefined && help.isError && (
            <p role="alert" className="border-border border-b px-4 py-3 text-sm text-text-3">
              {t("review.diagnostics.explanation.failed")}{" "}
              <a
                href={diagnosticCodeGuide(asked, locale)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("review.diagnostics.explanation.help")}
              </a>
            </p>
          )}
          {body}
        </section>
        {(!below || explainedRow < 0) && explanation}
      </div>
    </>
  );
}

function isRefMissing(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "ref_not_found";
}

function Message(props: { readonly role: "status" | "alert"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="px-4 py-6 text-sm text-text-3">
      {props.children}
    </p>
  );
}

const SEVERITY_FILTER_LABELS = {
  error: "review.diagnostics.filter.severity.error",
  warning: "review.diagnostics.filter.severity.warning",
  info: "review.diagnostics.filter.severity.info",
} as const satisfies Record<Severity, string>;

/** Segmented control (as the mode switcher): all, or one severity. */
function SeverityFilter(props: {
  readonly value: Severity | undefined;
  readonly onChange: (severity: Severity | undefined) => void;
}) {
  const { t } = useTranslation();
  const options = [undefined, ...SEVERITY_ORDER] as const;
  return (
    <fieldset className="m-0 inline-flex min-w-0 flex-wrap gap-0.5 rounded-xl border-0 bg-track p-[3px]">
      <legend className="sr-only">{t("review.diagnostics.filter.severity.label")}</legend>
      {options.map((severity) => {
        const active = severity === props.value;
        return (
          <button
            key={severity ?? "all"}
            type="button"
            aria-pressed={active}
            data-severity={severity ?? "all"}
            onClick={() => props.onChange(severity)}
            className={cn(
              "inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
              active
                ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                : "text-text-2 hover:text-text",
            )}
          >
            {severity === undefined
              ? t("review.diagnostics.filter.severity.all")
              : t(SEVERITY_FILTER_LABELS[severity])}
          </button>
        );
      })}
    </fieldset>
  );
}

/** Department select in the form style of the designs (40px, `border-input`, radius 8). */
function DepartmentFilter(props: {
  readonly value: OrgKey | undefined;
  readonly options: readonly DepartmentOption[];
  readonly onChange: (department: OrgKey | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  // A department from the URL that the model does not know still shows as selected.
  const options =
    props.value === undefined || props.options.some((option) => option.key === props.value)
      ? props.options
      : [...props.options, { key: props.value, label: props.value }];
  return (
    <span className="inline-flex items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t("review.diagnostics.filter.department")}
      </label>
      <select
        id={id}
        value={props.value ?? ""}
        onChange={(event) => {
          const value = event.currentTarget.value;
          const parsed = OrgKeySchema.safeParse(value);
          props.onChange(value === "" || !parsed.success ? undefined : parsed.data);
        }}
        className="min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-[13px] text-text"
      >
        <option value="">{t("review.diagnostics.filter.allDepartments")}</option>
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
