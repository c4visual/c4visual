import type { InterviewDraftPreview } from "@c4visual/api-contract";
import type { DataKey, EditParam, FieldKey, OperationSummary } from "@c4visual/model";

/**
 * A field the interview's draft adds or describes (ADR-0041): only what a key user sets, its
 * name, the data whose record holds it, its meaning, its codes, its other names and its caveats;
 * never its type, key flag, unit, references or leading system.
 */
export interface DraftField {
  /** Absent when the draft's catalog names no field of that holder by this id or name. */
  readonly key?: FieldKey;
  readonly name: string;
  /** The master-data object or transaction data whose record holds it. */
  readonly object: DataKey;
  /** The attribute group it is declared in, when the draft names one. */
  readonly group?: DataKey;
  readonly description?: string;
  /** Whether the preview knows the field's meaning; a catalog field the draft only otherwise touches does not. */
  readonly descriptionKnown: boolean;
  /** The codes of its code list, with their labels where the draft has them. */
  readonly values: readonly { readonly code: string; readonly label?: string }[];
  readonly aliases: readonly string[];
  readonly caveats: readonly string[];
}

const strings = (value: EditParam | undefined): readonly string[] =>
  Array.isArray(value) ? value : [];

/**
 * The fields the draft adds or describes, from its operation summaries (`addField`, and
 * `setElementField` on a field) in order, a later one replacing what an earlier one set; a field of
 * the department's own folder from its compiled element in the scoped preview. Catalog fields
 * carry only key, kind and name in the preview (ADR-0017), so what the draft set comes from the
 * summaries: a code list as its codes.
 */
export function draftedFields(
  preview: InterviewDraftPreview,
  summaries: readonly OperationSummary[],
): DraftField[] {
  const entries = [...preview.elements, ...preview.catalog];
  const kindOf = (key: string) => entries.find((entry) => entry.key === key)?.kind;
  const fieldKeys = entries.filter((entry) => entry.kind === "field").map((entry) => entry.key);
  /** The object of a holder: an attribute group's parent object, else the holder itself. */
  const objectPath = (holder: string) => {
    const path = holder.slice("data:".length);
    return kindOf(holder) === "attributeGroup" ? path.slice(0, path.lastIndexOf(".")) : path;
  };
  const resolve = (holder: string, id: string | undefined, name: string) => {
    const prefix = `field:${objectPath(holder)}.`;
    return fieldKeys.find((key) =>
      id === undefined
        ? key.startsWith(prefix) &&
          !key.slice(prefix.length).includes(".") &&
          entries.find((entry) => entry.key === key)?.name === name
        : key === `${prefix}${id}`,
    ) as FieldKey | undefined;
  };
  const drafted = new Map<string, DraftField>();
  let unresolved = 0;
  for (const summary of summaries) {
    const { params } = summary;
    if (summary.op === "addField" && typeof params.data === "string") {
      const name = typeof params.name === "string" ? params.name : "";
      const key = resolve(params.data, typeof params.id === "string" ? params.id : undefined, name);
      drafted.set(key ?? `#${unresolved++}`, {
        ...(key === undefined ? {} : { key }),
        name,
        descriptionKnown: true,
        object: `data:${objectPath(params.data)}` as DataKey,
        ...(kindOf(params.data) === "attributeGroup" ? { group: params.data as DataKey } : {}),
        ...(typeof params.description === "string" ? { description: params.description } : {}),
        values: strings(params.values).map((code) => ({ code })),
        aliases: strings(params.aliases),
        caveats: strings(params.caveats),
      });
    } else if (
      summary.op === "setElementField" &&
      typeof params.element === "string" &&
      params.element.startsWith("field:")
    ) {
      const key = params.element as FieldKey;
      const segments = key.slice("field:".length).split(".");
      const before = drafted.get(key) ?? {
        key,
        name: entries.find((entry) => entry.key === key)?.name ?? "",
        object: `data:${segments.slice(0, -1).join(".")}` as DataKey,
        descriptionKnown: false,
        values: [],
        aliases: [],
        caveats: [],
      };
      const removed = strings(params.removed);
      const { description: _description, ...rest } = before;
      const description =
        typeof params.description === "string"
          ? params.description
          : removed.includes("description")
            ? undefined
            : before.description;
      drafted.set(key, {
        ...rest,
        descriptionKnown:
          before.descriptionKnown ||
          typeof params.description === "string" ||
          removed.includes("description"),
        ...(description === undefined ? {} : { description }),
        ...("values" in params ? { values: strings(params.values).map((code) => ({ code })) } : {}),
        ...("aliases" in params ? { aliases: strings(params.aliases) } : {}),
        ...("caveats" in params ? { caveats: strings(params.caveats) } : {}),
      });
    }
  }
  return [...drafted.values()].map((field) => {
    // A field of the department's own (local) data: its compiled state, labels included.
    const own = preview.elements.find(
      (element) => element.kind === "field" && element.key === field.key,
    );
    if (own?.kind !== "field") return field;
    return {
      key: own.key,
      name: own.name,
      object: own.parent,
      descriptionKnown: true,
      ...(own.group === undefined ? {} : { group: own.group }),
      ...(own.description === undefined ? {} : { description: own.description }),
      values: own.values,
      aliases: own.aliases,
      caveats: own.caveats,
    };
  });
}
