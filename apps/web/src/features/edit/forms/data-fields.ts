/**
 * „Feld vorschlagen / beschreiben“ and the fields in „Unsere Daten“, pure: which data a
 * department's key users describe the fields of, and the operations the form's fields mean
 * (`addField` and `setElementField` on a field). ADR-0041: a key user names a new field and
 * describes fields (meaning, code list, aliases, caveats); `type`, `key`, `references` and the
 * leading system stay with IT, so no operation here ever sets them. The server decides
 * (`fieldHolderDepartments` of `@c4visual/model`); this only offers.
 */
import {
  type AddField,
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  elementsOfKind,
  type FieldKey,
  type FieldValue,
  fieldHolderDepartments,
  type LandscapeKey,
  type ModelElement,
  type OrgKey,
  type SetElementField,
} from "@c4visual/model";
import { deriveFieldList, type FieldListRow } from "@c4visual/views";
import { textLines } from "./kpi";

/** One field holder of a department: an attribute group (explicit or implicit) or a record. */
export interface FieldHolder {
  /** The attribute group, the object without groups (its implicit group) or the record. */
  readonly key: DataKey;
  /** The master-data object or the record whose page lists the fields. */
  readonly object: DataKey;
  readonly kind: "masterData" | "transactionData";
  /** Its fields as the views list them (`deriveFieldList`): in source order. */
  readonly fields: readonly FieldListRow[];
  /**
   * What stays with IT and the form shows read-only: the group's `leading` systems, a record's
   * `origin` (else its header's, as the Bewegungsdaten tab reads it).
   */
  readonly leading: readonly LandscapeKey[];
}

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/**
 * The departments whose data `holder` is (ADR-0041 "Which data"): a catalog group's `maintainedBy`,
 * a catalog record's writers (`fieldHolderDepartments`), and for a department's own `local` data
 * that department (its folder, ADR-0003: no exception needed). Org keys, sorted.
 */
export function holderDepartments(model: CompanyModel, holder: DataKey): OrgKey[] {
  const element = elementOf(model, holder);
  if (element === undefined) return [];
  const object =
    element.kind === "attributeGroup"
      ? elementOf(model, element.parent)
      : (element as ModelElement);
  const local = object?.provenance.local === true ? object.provenance.department : undefined;
  if (local !== undefined) {
    // A local object's group, an implicit group or a local record: the declaring department's.
    const grouped =
      element.kind === "masterData" &&
      elementsOfKind(model, "attributeGroup").some((group) => group.parent === element.key);
    return grouped ? [] : [local];
  }
  return fieldHolderDepartments(model, holder)
    .map((id) => `org:${id}` as OrgKey)
    .sort(compareElementKeys);
}

/** Whether `department` describes the fields of `holder`. */
export function describesFieldsOf(
  model: CompanyModel,
  holder: DataKey,
  department: OrgKey,
): boolean {
  return holderDepartments(model, holder).includes(department);
}

/** The holder of a field: the group it is declared in, else its object (ADR-0041). */
export function holderOfField(model: CompanyModel, field: FieldKey): DataKey | undefined {
  const element = elementOf(model, field);
  return element?.kind === "field" ? (element.group ?? element.parent) : undefined;
}

/** A record's `origin`, else its header's (through `partOf`, each record once). */
function recordOrigin(model: CompanyModel, record: DataKey): LandscapeKey | undefined {
  const seen = new Set<string>();
  for (let key: string | undefined = record; key !== undefined && !seen.has(key); ) {
    seen.add(key);
    const element = elementOf(model, key);
    if (element?.kind !== "transactionData") return undefined;
    if (element.origin !== undefined) return element.origin;
    key = element.partOf;
  }
  return undefined;
}

/**
 * The field holders `department` describes: the Stammdaten groups it maintains (an object
 * without groups as its implicit group), then the records its own process steps write (directly or
 * through their header), each list by its display name (`compareNames`: a page passes its
 * locale's collator), then by key. Fields beside an object's named groups (C4V-MD-006) belong to
 * no group, so to nobody's.
 */
export function departmentFieldHolders(
  model: CompanyModel,
  department: OrgKey,
  compareNames: (a: string, b: string) => number,
): FieldHolder[] {
  const holders: { readonly holder: FieldHolder; readonly name: string }[] = [];
  const grouped = new Set<string>(
    elementsOfKind(model, "attributeGroup").map((group) => group.parent),
  );
  for (const object of elementsOfKind(model, "masterData")) {
    const keys: DataKey[] = grouped.has(object.key)
      ? elementsOfKind(model, "attributeGroup")
          .filter((group) => group.parent === object.key)
          .map((group) => group.key)
      : [object.key];
    const candidates = keys.filter((key) => describesFieldsOf(model, key, department));
    if (candidates.length === 0) continue;
    const list = deriveFieldList(model, object.key, compareNames);
    for (const key of candidates) {
      const group = elementOf(model, key);
      const leading =
        group?.kind === "attributeGroup" || group?.kind === "masterData"
          ? group.leadingSystems
          : [];
      holders.push({
        holder: {
          key,
          object: object.key,
          kind: "masterData",
          fields: list?.groups.find((entry) => entry.group === key)?.fields ?? [],
          leading,
        },
        name: holderName(model, key),
      });
    }
  }
  for (const record of elementsOfKind(model, "transactionData")) {
    if (!describesFieldsOf(model, record.key, department)) continue;
    const list = deriveFieldList(model, record.key, compareNames);
    const origin = recordOrigin(model, record.key);
    holders.push({
      holder: {
        key: record.key,
        object: record.key,
        kind: "transactionData",
        fields: list?.groups.flatMap((entry) => entry.fields) ?? [],
        leading: origin === undefined ? [] : [origin],
      },
      name: record.name,
    });
  }
  return holders
    .sort(
      (a, b) =>
        Number(a.holder.kind === "transactionData") - Number(b.holder.kind === "transactionData") ||
        compareNames(a.name, b.name) ||
        compareElementKeys(a.holder.key, b.holder.key),
    )
    .map(({ holder }) => holder);
}

/** A holder's display name: „Kundenstamm · Kontakt- und Vertriebsdaten“, an object's or a record's. */
export function holderName(model: CompanyModel, holder: DataKey): string {
  const element = elementOf(model, holder);
  if (element?.kind === "attributeGroup") {
    const parent = elementOf(model, element.parent);
    return parent === undefined ? element.name : `${parent.name} · ${element.name}`;
  }
  return element?.name ?? holder;
}

/**
 * A code list as the form's textarea shows it: one `<code> = <label>` per line, a code alone where
 * it has no label (the import's cell format, ADR-0032).
 */
export function valuesText(values: readonly FieldValue[]): string {
  return values
    .map((value) => (value.label === undefined ? value.code : `${value.code} = ${value.label}`))
    .join("\n");
}

/**
 * The code list a textarea means: one value per line, `<code> = <label>` or the code alone,
 * trimmed; blank lines dropped, a line repeated exactly kept once. Two lines with the same code
 * stay, so the schema refuses them under „Werte“ rather than one silently going.
 */
export function valuesOf(text: string): FieldValue[] {
  const values: FieldValue[] = [];
  const seen = new Set<string>();
  for (const line of textLines(text)) {
    const at = line.indexOf("=");
    const code = (at < 0 ? line : line.slice(0, at)).trim();
    const label = at < 0 ? "" : line.slice(at + 1).trim();
    const value: FieldValue = label === "" ? { code } : { code, label };
    const identity = JSON.stringify([value.code, value.label]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    values.push(value);
  }
  return values;
}

/** The fields of „Neues Feld“, as typed. */
export interface NewFieldInput {
  readonly holder: DataKey;
  readonly name: string;
  /** Expert mode only: the typed id; blank lets the planner derive it from the name. */
  readonly id?: string;
  /** „Bedeutung“: the field's `description`. */
  readonly meaning: string;
  /** „Werte“: one `<code> = <label>` per line. */
  readonly values: string;
  /** „Andere Namen“, one per line. */
  readonly aliases: string;
  /** „Hinweise“, one per line. */
  readonly caveats: string;
}

/**
 * The new field's operation: one `addField` on the holder with the trimmed name (an empty one is
 * the schema's to refuse, so the field gets marked) and every field that holds text; never a
 * `type`, `keyField`, `unit`, `unitField` or `references` (ADR-0041: they stay with IT).
 */
export function newFieldOperations(input: NewFieldInput): AddField[] {
  const id = input.id?.trim() ?? "";
  const meaning = input.meaning.trim();
  const values = valuesOf(input.values);
  const aliases = textLines(input.aliases);
  const caveats = textLines(input.caveats);
  return [
    {
      op: "addField",
      data: input.holder,
      name: input.name.trim(),
      ...(id === "" ? {} : { id }),
      ...(meaning === "" ? {} : { description: meaning }),
      ...(values.length === 0 ? {} : { values }),
      ...(aliases.length === 0 ? {} : { aliases }),
      ...(caveats.length === 0 ? {} : { caveats }),
    },
  ];
}

/** What a key user describes of an existing field, in the form's order. */
export const DESCRIBED_ATTRIBUTES = ["description", "values", "aliases", "caveats"] as const;
export type DescribedAttribute = (typeof DESCRIBED_ATTRIBUTES)[number];

/** The fields of „Feld beschreiben“, as typed (the textareas' texts). */
export interface DescribeFieldInput {
  readonly field: FieldListRow;
  readonly meaning: string;
  readonly values: string;
  readonly aliases: string;
  readonly caveats: string;
}

/** The form's texts of an existing field: what it shows before anything is changed. */
export function describeFieldStart(field: FieldListRow): Omit<DescribeFieldInput, "field"> {
  return {
    meaning: field.description ?? "",
    values: valuesText(field.values),
    aliases: field.aliases.join("\n"),
    caveats: field.caveats.join("\n"),
  };
}

function sameList<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function sameValues(a: readonly FieldValue[], b: readonly FieldValue[]): boolean {
  return (
    a.length === b.length &&
    a.every((value, index) => value.code === b[index]?.code && value.label === b[index]?.label)
  );
}

/** One `setElementField` and the attribute it sets, so the form finds its refusals. */
export interface DescribedOperation {
  readonly attribute: DescribedAttribute;
  readonly operation: SetElementField;
}

/**
 * The described field's operations: one `setElementField` per attribute that differs from the
 * field as it is (the schema takes exactly one field each), in `DESCRIBED_ATTRIBUTES` order. An
 * emptied meaning is `null`, an emptied list the empty list: both remove it. Never the name,
 * `type`, `keyField`, `unit`, `unitField` or `references` (`KEYUSER_SET_FIELD`).
 */
export function describeFieldOperations(input: DescribeFieldInput): DescribedOperation[] {
  const { field } = input;
  const element = field.field;
  const operations: DescribedOperation[] = [];
  const meaning = input.meaning.trim();
  if (meaning !== (field.description ?? "").trim()) {
    operations.push({
      attribute: "description",
      operation: { op: "setElementField", element, description: meaning === "" ? null : meaning },
    });
  }
  const values = valuesOf(input.values);
  if (!sameValues(values, field.values)) {
    operations.push({
      attribute: "values",
      operation: { op: "setElementField", element, values },
    });
  }
  const aliases = textLines(input.aliases);
  if (!sameList(aliases, field.aliases)) {
    operations.push({
      attribute: "aliases",
      operation: { op: "setElementField", element, aliases },
    });
  }
  const caveats = textLines(input.caveats);
  if (!sameList(caveats, field.caveats)) {
    operations.push({
      attribute: "caveats",
      operation: { op: "setElementField", element, caveats },
    });
  }
  return operations;
}
