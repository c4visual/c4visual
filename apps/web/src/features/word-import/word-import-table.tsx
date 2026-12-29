/** The table of a Word import (#564): a row per file with what it becomes, and the bar that sets several at once. */
import { lossesOf } from "@c4visual/api-contract";
import {
  DEPARTMENT_DOCUMENT_KINDS,
  type DocumentKind,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
} from "@c4visual/model";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { stepChoices } from "../documents/link-document";
import { fieldClass, LABEL } from "../edit/fields";
import type { Compiled } from "../views/compiled";
import { enumLabel, findElement, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import type { WordImportProblem } from "./errors";
import {
  type BulkValue,
  bulkValue,
  changedValue,
  type DepartmentOption,
  type ImportRow,
  type NamedOption,
  placeOf,
  type Replacement,
  type RowValue,
} from "./rows";

const HEAD = "px-2 py-2 font-medium whitespace-nowrap";
const CELL = "px-2 py-3 align-top";
const SELECT = "min-h-9 px-2 text-[13px]";
const TEXT_BUTTON =
  "cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-[13px] text-accent hover:text-accent-hover disabled:cursor-default disabled:opacity-50";

/** What a row and the bar may choose from. */
export interface ImportChoices {
  readonly departments: readonly DepartmentOption[];
  /** Empty for whoever may not write guides to systems. */
  readonly systems: readonly NamedOption<LandscapeKey>[];
  readonly kinds: readonly DocumentKind[];
}

export function kindsOf(expert: boolean): readonly DocumentKind[] {
  return expert ? [...DEPARTMENT_DOCUMENT_KINDS, "system_guide"] : DEPARTMENT_DOCUMENT_KINDS;
}

export function ProblemText({ problem }: { readonly problem: WordImportProblem }) {
  const { t } = useTranslation();
  const { key, ...values } = problem;
  return <>{t(key, values)}</>;
}

export interface WordImportTableProps {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly rows: readonly ImportRow[];
  /** What each file is called on the page (`shownNames`). */
  readonly names: ReadonlyMap<string, string>;
  readonly choices: ImportChoices;
  readonly marked: ReadonlySet<string>;
  readonly onMark: (keys: ReadonlySet<string>) => void;
  readonly replacements: ReadonlyMap<string, Replacement>;
  readonly openProposals: ReadonlyMap<string, readonly number[]>;
  /** While the import is saved. */
  readonly busy: boolean;
  readonly onChange: (key: string, next: (row: ImportRow) => ImportRow) => void;
  readonly onPreview: (row: ImportRow) => void;
  readonly onRemove: (keys: ReadonlySet<string>) => void;
}

export function WordImportTable(props: WordImportTableProps) {
  const { t } = useTranslation();
  const { rows, marked, onMark } = props;
  const all = rows.length > 0 && rows.every(({ key }) => marked.has(key));
  const mark = (key: string, on: boolean) => {
    const next = new Set(marked);
    if (on) next.add(key);
    else next.delete(key);
    onMark(next);
  };
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full border-collapse text-[13px] leading-[19px]">
        <caption className="sr-only">{t("wordImport.page.table")}</caption>
        <thead>
          <tr className="text-left text-text-muted text-xs">
            <th scope="col" className="w-8 py-2 pr-0 pl-4">
              <input
                type="checkbox"
                className="size-4 accent-accent-fill"
                aria-label={t("wordImport.page.all")}
                checked={all}
                disabled={props.busy}
                ref={(box) => {
                  if (box !== null) box.indeterminate = !all && marked.size > 0;
                }}
                onChange={() => onMark(all ? new Set() : new Set(rows.map(({ key }) => key)))}
              />
            </th>
            <th scope="col" className={HEAD}>
              {t("wordImport.page.column.document")}
            </th>
            <th scope="col" className={HEAD}>
              {t("wordImport.page.column.kind")}
            </th>
            <th scope="col" className={HEAD}>
              {t("wordImport.page.column.place")}
            </th>
            <th scope="col" className={HEAD}>
              {t("wordImport.page.column.lost")}
            </th>
            <th scope="col" className={cn(HEAD, "pr-4")}>
              <span className="sr-only">{t("wordImport.page.column.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row
              key={row.key}
              {...props}
              row={row}
              isMarked={marked.has(row.key)}
              onMarkRow={(on) => mark(row.key, on)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row(
  props: WordImportTableProps & {
    readonly row: ImportRow;
    readonly isMarked: boolean;
    readonly onMarkRow: (on: boolean) => void;
  },
) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { row, choices, busy, onChange } = props;
  const { value } = row;
  const file = props.names.get(row.key) ?? row.fileName;
  const failed = row.state === "failed";
  const replacement = props.replacements.get(row.key);
  // Of a document that is only replaced nothing but the text changes.
  const fixed = busy || replacement?.replace === true;
  const set = (change: Partial<RowValue>) =>
    onChange(row.key, (before) => ({ ...before, value: changedValue(before.value, change) }));
  return (
    <tr className="border-border border-t" data-file={row.key}>
      <td className="w-8 py-3 pr-0 pl-4 align-top">
        <input
          type="checkbox"
          className="size-4 accent-accent-fill"
          aria-label={t("wordImport.page.mark", { name: file })}
          checked={props.isMarked}
          disabled={busy}
          onChange={(event) => props.onMarkRow(event.currentTarget.checked)}
        />
      </td>
      <td className={cn(CELL, "min-w-[260px]")}>
        <div className="flex flex-col gap-1.5">
          {!failed && (
            <input
              type="text"
              aria-label={t("wordImport.page.name", { file })}
              maxLength={200}
              value={value.name}
              disabled={busy}
              onChange={(event) => set({ name: event.currentTarget.value })}
              className={fieldClass(undefined, "min-h-9 px-2.5 text-[13px]")}
            />
          )}
          <span className="break-all text-text-muted text-xs">{file}</span>
          {row.problem !== undefined && (
            <span role="alert" className="text-error-text text-xs leading-[18px]">
              <ProblemText problem={row.problem} />
            </span>
          )}
          {!failed && replacement !== undefined && (
            <Existing {...props} replacement={replacement} busy={busy} />
          )}
          {!failed && <OpenProposals {...props} numbers={props.openProposals.get(row.key) ?? []} />}
        </div>
      </td>
      {failed ? (
        <td colSpan={3} className={CELL} />
      ) : (
        <>
          <td className={cn(CELL, "min-w-[150px]")}>
            <select
              aria-label={t("wordImport.page.kindOf", { file })}
              value={value.kind}
              disabled={fixed}
              onChange={(event) => set({ kind: event.currentTarget.value as DocumentKind })}
              className={fieldClass(undefined, SELECT)}
            >
              {choices.kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {enumLabel(pt, "documentKind", kind)}
                </option>
              ))}
            </select>
          </td>
          <td className={cn(CELL, "min-w-[240px]")}>
            <Place {...props} set={set} fixed={fixed} />
          </td>
          <td className={cn(CELL, "min-w-[130px]")}>
            <Lost row={row} />
          </td>
        </>
      )}
      <td className={cn(CELL, "whitespace-nowrap pr-4")}>
        <span className="flex justify-end gap-4">
          {row.file !== undefined && (
            <button
              type="button"
              aria-label={t("wordImport.page.previewOf", { file })}
              className={TEXT_BUTTON}
              onClick={() => props.onPreview(row)}
            >
              {t("wordImport.page.preview")}
            </button>
          )}
          <button
            type="button"
            data-remove=""
            aria-label={t("wordImport.page.removeOf", { file })}
            disabled={busy}
            className={TEXT_BUTTON}
            onClick={() => props.onRemove(new Set([row.key]))}
          >
            {t("wordImport.page.remove")}
          </button>
        </span>
      </td>
    </tr>
  );
}

/** Department, process and step of a department's document, or the system of a guide. */
function Place(
  props: WordImportTableProps & {
    readonly row: ImportRow;
    readonly fixed: boolean;
    readonly set: (change: Partial<RowValue>) => void;
  },
) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { choices, compiled, fixed, set } = props;
  const { value } = props.row;
  const file = props.names.get(props.row.key) ?? props.row.fileName;
  if (value.kind === "system_guide") {
    return (
      <select
        aria-label={t("wordImport.page.systemOf", { file })}
        value={value.system}
        disabled={fixed}
        onChange={(event) => set({ system: event.currentTarget.value as RowValue["system"] })}
        className={fieldClass(undefined, SELECT)}
      >
        <option value="">{t("wordImport.page.allSystems")}</option>
        <Options options={choices.systems} />
      </select>
    );
  }
  const department = choices.departments.find(({ key }) => key === value.department);
  const element = value.process === "" ? undefined : findElement(compiled.model, value.process);
  const steps =
    element?.kind === "process" ? stepChoices(element, compiled.stepSequences) : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <select
        aria-label={t("wordImport.page.departmentOf", { file })}
        value={value.department}
        // The name decides with the department which document is there already.
        disabled={props.busy}
        onChange={(event) =>
          set({ department: event.currentTarget.value as RowValue["department"] })
        }
        className={fieldClass(undefined, SELECT)}
      >
        <option value="">{t("wordImport.page.chooseDepartment")}</option>
        <Options options={choices.departments} />
      </select>
      {department !== undefined && department.processes.length > 0 && (
        <select
          aria-label={t("wordImport.page.processOf", { file })}
          value={value.process}
          disabled={fixed}
          onChange={(event) => set({ process: event.currentTarget.value as RowValue["process"] })}
          className={fieldClass(undefined, SELECT)}
        >
          <option value="">{t("wordImport.page.noProcess")}</option>
          <Options options={department.processes} />
        </select>
      )}
      {steps !== undefined && steps.length > 0 && (
        <select
          aria-label={t("wordImport.page.stepOf", { file })}
          value={value.step}
          disabled={fixed}
          onChange={(event) => set({ step: event.currentTarget.value })}
          className={fieldClass(undefined, SELECT)}
        >
          <option value="">{t("wordImport.page.wholeProcess")}</option>
          {steps.map((step) => (
            <option key={step.id} value={step.id} lang={content}>
              {step.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function Options({ options }: { readonly options: readonly NamedOption<string>[] }) {
  const content = useContentLocale();
  return options.map(({ key, name }) => (
    <option key={key} value={key} lang={content}>
      {name}
    </option>
  ));
}

/** A document of the same name is there: its text is replaced, or a second one is made. */
function Existing(
  props: WordImportTableProps & { readonly row: ImportRow; readonly replacement: Replacement },
) {
  const { t } = useTranslation();
  const { row, replacement, compiled } = props;
  const { document, replace } = replacement;
  const place = placeOf(compiled.model, document);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-surface-subtle px-2.5 py-2 text-text-2 text-xs leading-[18px]">
      <span>
        {document.department === undefined
          ? t("wordImport.page.existsCatalog")
          : t("wordImport.page.exists")}{" "}
        <Link
          to="/r/$ref/e/documents/$key"
          params={{ ref: props.currentRef, key: document.key }}
          target="_blank"
          className="font-semibold text-accent"
        >
          {document.name}
          {place !== undefined && ` · ${place}`}
        </Link>
      </span>
      <select
        aria-label={t("wordImport.page.existsLabel", {
          file: props.names.get(row.key) ?? row.fileName,
        })}
        value={replace ? "replace" : "new"}
        disabled={props.busy}
        onChange={(event) => {
          const answer = {
            document: document.key,
            replace: event.currentTarget.value === "replace",
          };
          props.onChange(row.key, (before) => ({ ...before, answer }));
        }}
        className={fieldClass(undefined, SELECT)}
      >
        <option value="replace">{t("wordImport.page.replace")}</option>
        <option value="new">{t("wordImport.page.asNew")}</option>
      </select>
      {replace && <span>{t("wordImport.page.replaceHelp")}</span>}
    </div>
  );
}

function OpenProposals(props: {
  readonly currentRef: string;
  readonly numbers: readonly number[];
}) {
  const { t } = useTranslation();
  if (props.numbers.length === 0) return null;
  return (
    <span className="text-text-2 text-xs leading-[18px]">
      {t("wordImport.page.inProposal")}{" "}
      {props.numbers.map((number, index) => (
        <span key={number}>
          {index > 0 && ", "}
          <Link
            to="/r/$ref/review/proposals/$number"
            params={{ ref: props.currentRef, number: String(number) }}
            target="_blank"
            className="font-semibold text-accent"
          >
            #{number}
          </Link>
        </span>
      ))}
    </span>
  );
}

function Lost({ row }: { readonly row: ImportRow }) {
  const { t } = useTranslation();
  if (row.state !== "ready" || row.file === undefined) {
    return (
      <span className="text-text-muted">
        {t(row.state === "reading" ? "wordImport.page.readingOne" : "wordImport.page.waiting")}
      </span>
    );
  }
  const lost = lossesOf(row.file);
  if (lost.length === 0) {
    return <span className="text-text-muted">{t("wordImport.page.nothingLost")}</span>;
  }
  const count = lost.reduce((sum, entry) => sum + entry.count, 0);
  return (
    <details>
      <summary className="cursor-pointer">
        <Chip tone="warning">{t("wordImport.page.lost", { count })}</Chip>
      </summary>
      <LostList file={row.file} className="mt-1.5" />
    </details>
  );
}

export function LostList(props: {
  readonly file: NonNullable<ImportRow["file"]>;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  return (
    <ul
      className={cn(
        "flex list-disc flex-col gap-0.5 pl-4 text-text-2 text-xs leading-[18px]",
        props.className,
      )}
    >
      {lossesOf(props.file).map(({ kind, count }) => (
        <li key={kind}>
          {t("wordImport.page.lostEntry", { count, what: t(`wordImport.lost.${kind}`) })}
        </li>
      ))}
    </ul>
  );
}

const PLACE_SEPARATOR = " ";

/** Sets kind, place or system of all marked rows, or takes them out of the table. */
export function BulkBar(props: {
  readonly rows: readonly ImportRow[];
  readonly choices: ImportChoices;
  readonly busy: boolean;
  readonly onApply: (next: (value: RowValue) => RowValue) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const id = useId();
  const headingId = useId();
  const { choices, busy } = props;
  const [kind, setKind] = useState<DocumentKind | "">("");
  const [place, setPlace] = useState("");
  const [system, setSystem] = useState<string>("");
  // A guide has no department and a department's document no system: the later choice counts.
  const guide = kind === "system_guide" || system !== "";
  const change: BulkValue = {
    kind: kind === "" ? undefined : kind,
    place: guide || place === "" ? undefined : placeFrom(place),
    // Only what is chosen: a guide keeps the system it has.
    system: system === "" ? undefined : ((system === "*" ? "" : system) as LandscapeKey | ""),
  };
  const field = (name: string, label: string, control: ReactNode) => (
    <div className="flex min-w-[180px] flex-1 flex-col gap-1.5">
      <label htmlFor={`${id}-${name}`} className={LABEL}>
        {label}
      </label>
      {control}
    </div>
  );
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-border border-b bg-surface-subtle px-4 py-3"
    >
      <h3 id={headingId} className="font-semibold text-[13px]">
        {t("wordImport.page.bulk", { count: props.rows.length })}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        {field(
          "kind",
          t("wordImport.page.bulkKind"),
          <select
            id={`${id}-kind`}
            value={kind}
            disabled={busy}
            onChange={(event) => {
              const next = event.currentTarget.value as DocumentKind | "";
              setKind(next);
              if (next === "system_guide") setPlace("");
              else setSystem("");
            }}
            className={fieldClass(undefined, "min-h-10 px-2")}
          >
            <option value="">{t("wordImport.page.bulkKeep")}</option>
            {choices.kinds.map((option) => (
              <option key={option} value={option}>
                {enumLabel(pt, "documentKind", option)}
              </option>
            ))}
          </select>,
        )}
        {field(
          "place",
          t("wordImport.page.bulkPlace"),
          <select
            id={`${id}-place`}
            value={place}
            disabled={busy}
            onChange={(event) => {
              setPlace(event.currentTarget.value);
              setSystem("");
              if (kind === "system_guide") setKind("");
            }}
            className={fieldClass(undefined, "min-h-10 px-2")}
          >
            <option value="">{t("wordImport.page.bulkKeep")}</option>
            {choices.departments.map(({ key, name, processes }) => (
              <optgroup key={key} label={name}>
                <option value={key}>{t("wordImport.page.bulkWholeDepartment", { name })}</option>
                {processes.map((process) => (
                  <option
                    key={process.key}
                    value={`${key}${PLACE_SEPARATOR}${process.key}`}
                    lang={content}
                  >
                    {process.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>,
        )}
        {choices.kinds.includes("system_guide") &&
          field(
            "system",
            t("wordImport.page.bulkSystem"),
            <select
              id={`${id}-system`}
              value={system}
              disabled={busy}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setSystem(next);
                if (next !== "") {
                  setKind("system_guide");
                  setPlace("");
                }
              }}
              className={fieldClass(undefined, "min-h-10 px-2")}
            >
              <option value="">{t("wordImport.page.bulkKeep")}</option>
              <option value="*">{t("wordImport.page.allSystems")}</option>
              <Options options={choices.systems} />
            </select>,
          )}
        <Button
          disabled={busy || (kind === "" && place === "" && system === "")}
          onClick={() => {
            props.onApply((value) => bulkValue(value, change));
            setKind("");
            setPlace("");
            setSystem("");
          }}
        >
          {t("wordImport.page.bulkApply")}
        </Button>
        <Button disabled={busy} onClick={props.onRemove}>
          {t("wordImport.page.bulkRemove")}
        </Button>
      </div>
    </section>
  );
}

function placeFrom(value: string): BulkValue["place"] {
  const [department, process] = value.split(PLACE_SEPARATOR);
  return { department: department as OrgKey, process: (process ?? "") as ProcessKey | "" };
}
