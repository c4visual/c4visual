/**
 * „Felder“: the fields of a Stammdaten object, one block per
 * attribute group, and of a record (Bewegungsdaten), from the views' field list
 * (`deriveFieldList`): Feld · Typ · Schlüssel · Verweis auf · Werte (the code list,
 * expandable) · Bedeutung, in the Schnittstellen table's look; Experts also see the DSL path and
 * the source. A group without fields shows its attributes as before, and an Expert (role and
 * mode) on a writable ref gets „Attribute in Felder umwandeln“ for it (`attributesToFields`), which
 * commits or proposes it through the guided-edit plumbing. Where Mein Bereich's panel would offer
 * it (`editPanelAccess` for a department whose data the group or record is), a group and a record
 * end with „Feld vorschlagen“ and „Feld beschreiben“: links to Mein Bereich that open „Feld
 * vorschlagen / beschreiben“ on that data.
 *
 * „Gespeichert in“ after „Verweis auf“, on a ref that
 * declares physical tables: per field one line per system, „System · TABELLE.SPALTE“, the leading
 * (or origin) system first, from the views' `deriveStoredIn` (a `references` column is
 * no storage). The system links its element page, each column its table's page. Management reads
 * business words: the systems only. The field tables are drawn full width, with fixed column
 * shares (`SHARES`), long ids wrapping after a dot.
 */
import { hasRole, ROUTES, roleAllows } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DataKey,
  type FieldValue,
  type OrgKey,
  semanticModel,
} from "@c4visual/model";
import {
  deriveFieldList,
  deriveStoredIn,
  type FieldListGroup,
  type FieldListRow,
  type StoredIn,
} from "@c4visual/views";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { holderDepartments } from "../edit/forms/data-fields";
import { editPanelAccess } from "../edit/panel-access";
import { editSubmitModes } from "../edit/submit";
import { SourceLink } from "../editor/source-link";
import { CELL, FIRST, HEAD, LAST, MIDDLE } from "../kpis/kpi-table";
import { useProposalAuthor } from "../process-edit/proposal-author";
import { dslPath, enumLabel, nameOf, type Translate, usePlainT } from "../views/text";
import { DotBreaks } from "../views/ui/breaks";
import { Panel, PanelMessage } from "../views/ui/panel";
import { AttributesToFieldsDialog } from "./attributes-to-fields-dialog";

/** The attributes of a group: an explicit group's, or the object's for its implicit group. */
function attributesOf(model: CompanyModel, group: DataKey): readonly string[] {
  const element = model.elements[group];
  return element?.kind === "attributeGroup" || element?.kind === "masterData"
    ? element.attributes
    : [];
}

/**
 * Whether the page offers „Attribute in Felder umwandeln“: Expert mode, a role that commits
 * catalog changes (Experts, admins: the operation writes the catalog, ADR-0022) and a ref a guided
 * edit may write (`editSubmitModes`). The server decides (invariant 8).
 */
function useConvertsAttributes(currentRef: string): boolean {
  const { audience } = useAudience();
  const role = useSession().data?.role;
  return (
    audience === "expert" &&
    roleAllows(ROUTES.commitEdits.role, role) &&
    editSubmitModes(role, currentRef) !== undefined
  );
}

/**
 * The department whose Mein Bereich panel describes the fields of `holder` for this viewer, else
 * `undefined` (a presentation rule; the server decides): one of the holder's departments
 * (`holderDepartments`) where `editPanelAccess` lets the viewer edit, a Key-User's own first.
 */
function useFieldEntry(
  model: CompanyModel,
  holder: DataKey,
  currentRef: string,
): OrgKey | undefined {
  const { audience } = useAudience();
  const session = useSession().data;
  const author = useProposalAuthor(session, currentRef).author;
  const role = session?.role;
  const scope = session?.departments ?? [];
  const departments = holderDepartments(model, holder);
  const expert = role !== undefined && role !== null && hasRole(role, "expert");
  const department =
    departments.find((key) => scope.includes(key)) ?? (expert ? departments[0] : undefined);
  if (department === undefined) return undefined;
  const modes = editPanelAccess({
    role,
    scope,
    department,
    ref: currentRef,
    audience,
    ownProposal: author !== undefined && author !== null && author === session?.user.id,
  });
  return modes === undefined ? undefined : department;
}

/** „Feld vorschlagen“ and „Feld beschreiben“ under a group's or record's fields (see the top). */
function FieldEntries(props: {
  readonly model: CompanyModel;
  readonly holder: DataKey;
  readonly currentRef: string;
  readonly hasFields: boolean;
  readonly t: Translate;
}) {
  const department = useFieldEntry(props.model, props.holder, props.currentRef);
  if (department === undefined) return null;
  return (
    <p className="m-0 flex flex-wrap gap-x-4 gap-y-1.5 px-4 py-3 text-[13px]" data-field-entries="">
      {[false, ...(props.hasFields ? [true] : [])].map((describe) => (
        <Link
          key={String(describe)}
          to="/r/$ref/my-area"
          params={{ ref: props.currentRef }}
          search={{ department, data: props.holder, ...(describe ? { describe: true } : {}) }}
          className="font-semibold"
        >
          {props.t(
            describe ? "explore.masterData.fields.describe" : "explore.masterData.fields.propose",
          )}
        </Link>
      ))}
    </p>
  );
}

/**
 * „Gespeichert in“ of the fields of `data`, or `undefined` while the ref declares no physical
 * table (the field tables keep their columns then).
 */
function useStoredIn(model: CompanyModel, data: DataKey): StoredIn | undefined {
  return useMemo(() => {
    const semantic = semanticModel(model);
    return semantic.physical.tables.length === 0
      ? undefined
      : deriveStoredIn(model, data, semantic);
  }, [model, data]);
}

/** „Felder“ of a Stammdaten object, under its map: one block per attribute group. */
export function ObjectFields(props: {
  readonly model: CompanyModel;
  readonly object: DataKey;
  readonly currentRef: string;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { model, object, currentRef } = props;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const list = useMemo(
    () => deriveFieldList(model, object, collator.compare),
    [model, object, collator],
  );
  const storedIn = useStoredIn(model, object);
  const converts = useConvertsAttributes(currentRef);
  const [converting, setConverting] = useState<DataKey | undefined>(undefined);
  if (list === undefined) return null;
  return (
    <Panel
      aria-label={t("explore.masterData.fields.title")}
      title={t("explore.masterData.fields.title")}
    >
      <div className="flex flex-col">
        {list.groups.map((group) => (
          <GroupFields
            key={group.group ?? "beside"}
            group={group}
            object={object}
            model={model}
            currentRef={currentRef}
            storedIn={storedIn}
            converts={converts}
            onConvert={setConverting}
            t={pt}
          />
        ))}
      </div>
      {converting !== undefined && (
        <AttributesToFieldsDialog
          currentRef={currentRef}
          model={model}
          group={converting}
          attributes={attributesOf(model, converting)}
          onClose={() => setConverting(undefined)}
        />
      )}
    </Panel>
  );
}

/** One group's block: its name (none for an object without groups), then its fields. */
function GroupFields(props: {
  readonly group: FieldListGroup;
  readonly object: DataKey;
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly storedIn: StoredIn | undefined;
  readonly converts: boolean;
  readonly onConvert: (group: DataKey) => void;
  readonly t: Translate;
}) {
  const { group, object, model, currentRef, t } = props;
  const headingId = useId();
  const content = useContentLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const key = group.group;
  const implicit = key === object;
  const name = key === undefined ? t("explore.masterData.fields.besideGroups") : nameOf(model, key);
  const attributes = key === undefined ? [] : attributesOf(model, key);
  return (
    <section
      aria-labelledby={implicit ? undefined : headingId}
      aria-label={implicit ? nameOf(model, object) : undefined}
      data-group={key ?? ""}
      className="border-border border-b last:border-b-0"
    >
      {!implicit && (
        <h3
          id={headingId}
          className="px-4 pt-3 pb-1 font-semibold text-[13px]"
          lang={key === undefined ? undefined : content}
        >
          {name}
          {technical && key !== undefined && (
            <span className="ml-2 font-mono font-normal text-text-muted text-xs">
              {dslPath(key)}
            </span>
          )}
        </h3>
      )}
      {group.fields.length > 0 && (
        <FieldTable
          rows={group.fields}
          model={model}
          currentRef={currentRef}
          storedIn={props.storedIn}
          label={implicit ? t("explore.masterData.fields.title") : name}
        />
      )}
      {(group.fields.length === 0 || attributes.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-[13px]">
          {attributes.length > 0 ? (
            <p className="m-0" data-attributes="">
              <span className="text-text-muted">{t("explore.masterData.fields.attributes")}</span>{" "}
              <span lang={content}>{attributes.join(", ")}</span>
            </p>
          ) : (
            <p className="m-0 text-text-3">{t("explore.masterData.fields.none")}</p>
          )}
          {props.converts && key !== undefined && attributes.length > 0 && (
            <Button onClick={() => props.onConvert(key)}>
              {t("explore.masterData.fields.convert")}
            </Button>
          )}
        </div>
      )}
      {key !== undefined && (
        <FieldEntries
          model={model}
          holder={key}
          currentRef={currentRef}
          hasFields={group.fields.length > 0}
          t={t}
        />
      )}
    </section>
  );
}

/** „Felder“ of a record: its own fields (a line's header lists its own on its page). */
export function RecordFields(props: {
  readonly model: CompanyModel;
  readonly record: DataKey;
  readonly currentRef: string;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { model, record, currentRef } = props;
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const list = useMemo(
    () => deriveFieldList(model, record, collator.compare),
    [model, record, collator],
  );
  const storedIn = useStoredIn(model, record);
  if (list === undefined) return null;
  const rows = list.groups.flatMap((group) => group.fields);
  return (
    <Panel
      aria-label={t("explore.masterData.fields.title")}
      title={t("explore.masterData.fields.title")}
    >
      {rows.length === 0 ? (
        <PanelMessage>{t("explore.masterData.fields.none")}</PanelMessage>
      ) : (
        <FieldTable
          rows={rows}
          model={model}
          currentRef={currentRef}
          storedIn={storedIn}
          label={t("explore.masterData.fields.title")}
        />
      )}
      <FieldEntries
        model={model}
        holder={record}
        currentRef={currentRef}
        hasFields={rows.length > 0}
        t={pt}
      />
    </Panel>
  );
}

/**
 * A link to the page of what a field references: a Stammdaten object or a record. `children`:
 * its name as a matrix heading shows it (`HeadingWords`), else the name as text.
 * `linkRecordsInManagement`: a record links in Management mode too (the coverage report);
 * everywhere else a record is plain text there.
 */
export function DataLink(props: {
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly data: DataKey;
  readonly className?: string;
  readonly children?: ReactNode;
  readonly linkRecordsInManagement?: boolean;
}) {
  const content = useContentLocale();
  const { audience } = useAudience();
  const name = props.children ?? nameOf(props.model, props.data);
  const target = props.model.elements[props.data];
  // Bewegungsdaten pages stay out of Management mode: plain text there.
  if (
    target === undefined ||
    (target.kind === "transactionData" &&
      audience === "management" &&
      props.linkRecordsInManagement !== true)
  )
    return <span lang={content}>{name}</span>;
  return (
    <Link
      to="/r/$ref/masterdata/$id"
      params={{ ref: props.currentRef, id: dslPath(props.data) }}
      lang={content}
      className={props.className}
    >
      {name}
    </Link>
  );
}

/** The code list: „3 Werte“, opened „MB – Maschinenbau“ one per line. */
function Values(props: { readonly values: readonly FieldValue[]; readonly t: Translate }) {
  const content = useContentLocale();
  if (props.values.length === 0) return null;
  return (
    <details data-values="">
      <summary className="cursor-pointer text-accent hover:text-accent-hover">
        {props.t("explore.masterData.fields.values", { count: props.values.length })}
      </summary>
      <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0" lang={content}>
        {props.values.map((value) => (
          <li key={value.code}>
            {value.label === undefined ? value.code : `${value.code} – ${value.label}`}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The column shares of the field tables (full width, fixed shares), in the columns' order:
 * Feld, Typ, Schlüssel, Verweis auf, (Gespeichert in,) Werte, Bedeutung (, DSL-Pfad, Quelle). The
 * Expert table with „Gespeichert in“ is the designs.
 */
const SHARES: Record<"expert" | "plain", Record<"stored" | "unstored", readonly number[]>> = {
  expert: {
    stored: [15, 9, 8.7, 10, 16.1, 6, 9.1, 15.6, 10.5],
    unstored: [17, 10, 9, 12, 8, 16, 16, 12],
  },
  plain: {
    stored: [18, 10, 9, 12, 22, 9, 20],
    unstored: [22, 12, 10, 16, 12, 28],
  },
};

/** A link in a cell: the accent colour, underlined on hover (the design's cell links). */
const CELL_LINK = "no-underline hover:underline";

function FieldTable(props: {
  readonly rows: readonly FieldListRow[];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly storedIn: StoredIn | undefined;
  readonly label: string;
}) {
  const t = usePlainT();
  const content = useContentLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const { rows, model, currentRef, storedIn } = props;
  const shares =
    SHARES[technical ? "expert" : "plain"][storedIn === undefined ? "unstored" : "stored"];
  const column = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.fields.column.${name}`)}
    </th>
  );
  const technicalColumn = (name: string, padding: string) => (
    <th scope="col" className={cn(HEAD, padding)}>
      {t(`views.table.column.${name}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        aria-label={props.label}
        className={cn(
          "w-full table-fixed border-collapse text-[13px]",
          // Below these widths the panel scrolls the table instead of crushing its columns.
          technical ? "min-w-[960px]" : "min-w-[760px]",
        )}
      >
        <colgroup>
          {shares.map((share, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the fixed columns of the table
            <col key={index} style={{ width: `${share}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-border border-b">
            {column("field", FIRST)}
            {column("type", MIDDLE)}
            {column("key", MIDDLE)}
            {column("references", MIDDLE)}
            {storedIn !== undefined && column("storedIn", MIDDLE)}
            {column("values", MIDDLE)}
            {column("meaning", technical ? MIDDLE : LAST)}
            {technical && technicalColumn("path", MIDDLE)}
            {technical && technicalColumn("source", LAST)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.field}
              className="border-border border-b last:border-b-0"
              data-field={row.field}
            >
              <td className={cn(CELL, FIRST, "hyphens-auto [overflow-wrap:anywhere]")}>
                <Link
                  to="/r/$ref/e/$key"
                  params={{ ref: currentRef, key: row.field }}
                  lang={content}
                  className="font-semibold text-text no-underline hover:underline"
                >
                  {row.name}
                </Link>
              </td>
              <td className={cn(CELL, MIDDLE)}>
                {row.type === undefined ? "" : enumLabel(t, "fieldType", row.type)}
              </td>
              <td className={cn(CELL, MIDDLE)}>
                {row.key ? t("views.table.fields.keyField") : ""}
              </td>
              <td className={cn(CELL, MIDDLE, "hyphens-auto [overflow-wrap:anywhere]")}>
                {row.references !== undefined && (
                  <DataLink model={model} currentRef={currentRef} data={row.references} />
                )}
              </td>
              {storedIn !== undefined && (
                <td className={cn(CELL, MIDDLE)} data-stored-in="">
                  <StoredInLines
                    storedIn={storedIn}
                    field={row.field}
                    model={model}
                    currentRef={currentRef}
                    systemsOnly={audience !== "expert"}
                  />
                </td>
              )}
              <td className={cn(CELL, MIDDLE)}>
                <Values values={row.values} t={t} />
              </td>
              <td
                className={cn(CELL, technical ? MIDDLE : LAST, "whitespace-pre-line")}
                lang={content}
              >
                {row.description}
              </td>
              {technical && (
                <td className={cn(CELL, MIDDLE, "font-mono text-xs leading-5")}>
                  <DotBreaks text={dslPath(row.field)} />
                </td>
              )}
              {technical && (
                <td className={cn(CELL, LAST, "font-mono text-text-3 text-xs leading-5")}>
                  <SourceLink
                    source={row.declaredAt}
                    currentRef={currentRef}
                    className="leading-5"
                    wrap
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One field's „Gespeichert in“: one line per system, „ERP · RECHNUNGSKOPF.RECHNUNG_NR“ (a system's
 * columns joined with commas), in `deriveStoredIn`'s order, the leading (or origin) system first.
 * The system links its element page, a column its table's page; `systemsOnly` (every mode but Expert) leaves
 * the physical names out.
 */
function StoredInLines(props: {
  readonly storedIn: StoredIn;
  readonly field: FieldListRow["field"];
  readonly model: CompanyModel;
  readonly currentRef: string;
  readonly systemsOnly: boolean;
}) {
  const content = useContentLocale();
  const { model, currentRef } = props;
  const entry = props.storedIn.fields.find((candidate) => candidate.field === props.field);
  const lines = (entry?.systems ?? []).filter(
    (line) => !props.systemsOnly || line.system !== undefined,
  );
  if (lines.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {lines.map((line) => (
        <li key={line.system ?? line.columns[0]?.column} data-system={line.system ?? ""}>
          {line.system !== undefined && (
            <Link
              to="/r/$ref/e/$key"
              params={{ ref: currentRef, key: line.system }}
              lang={content}
              className={CELL_LINK}
            >
              {nameOf(model, line.system)}
            </Link>
          )}
          {!props.systemsOnly && (
            <>
              {line.system !== undefined && <span className="text-text-muted"> · </span>}
              {line.columns.map((column, index) => (
                <Fragment key={column.column}>
                  {index > 0 && ", "}
                  <Link
                    to="/r/$ref/e/data-sources/$key"
                    params={{ ref: currentRef, key: column.table }}
                    className={CELL_LINK}
                  >
                    {/* The table and the column as texts of their own: each is a name of the model. */}
                    {nameOf(model, column.table)}.<wbr />
                    {nameOf(model, column.column)}
                  </Link>
                </Fragment>
              ))}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
