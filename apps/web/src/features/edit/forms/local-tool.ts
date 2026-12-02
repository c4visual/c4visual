/**
 * "Wir nutzen ein Werkzeug, das fehlt", pure: the kinds the form offers, who may use the tool and
 * the `addLocalSystem` its fields mean (ADR-0003, ADR-0022). The new local system raises
 * C4V-LOC-001 and so shows as shadow IT until IT promotes or maps it.
 */
import {
  type AddLocalSystem,
  type CompanyModel,
  compareElementKeys,
  type ModelElement,
  type OrgKey,
  type RoleKey,
} from "@c4visual/model";

/**
 * The design's "Art" options, in its order, the `category` each one writes and whether the tool is
 * `external` (spec §7: operated by a third party), which only a partner's portal is.
 */
export const LOCAL_TOOL_KINDS = [
  { id: "spreadsheet", category: "spreadsheet", external: false },
  // Nothing more specific is known about "Software": no category.
  { id: "software", category: undefined, external: false },
  { id: "partnerPortal", category: "other", external: true },
] as const satisfies readonly {
  readonly id: string;
  readonly category: string | undefined;
  readonly external: boolean;
}[];

export type LocalToolKind = (typeof LOCAL_TOOL_KINDS)[number]["id"];

/**
 * The `addLocalSystem` fields a kind means: its category and the `external` flag, each only when
 * set. Shared with the process editor's "Neues Werkzeug…" dialog, which offers the same Art.
 *
 */
export function localToolKindFields(
  kind: LocalToolKind,
): Pick<AddLocalSystem, "category" | "external"> {
  const found = LOCAL_TOOL_KINDS.find((candidate) => candidate.id === kind);
  const category = found?.category;
  return {
    ...(category === undefined ? {} : { category }),
    ...(found?.external === true ? { external: true } : {}),
  };
}

/**
 * The choices of "Wer nutzt es?": the department's roles by name; a department without roles
 * offers itself.
 */
export function localToolUsers(
  model: CompanyModel,
  department: OrgKey,
  locale: string,
): ModelElement[] {
  const roles = (Object.values(model.elements) as ModelElement[])
    .filter((element) => element.kind === "role" && element.department === department)
    .sort((a, b) => a.name.localeCompare(b.name, locale) || compareElementKeys(a.key, b.key));
  if (roles.length > 0) return roles;
  const own = model.elements[department];
  return own === undefined ? [] : [own as ModelElement];
}

/** The form's fields. */
export interface LocalToolInput {
  readonly department: OrgKey;
  readonly name: string;
  readonly kind: LocalToolKind;
  readonly user: OrgKey | RoleKey | undefined;
  /** Expert mode only: the typed id; blank lets the planner derive it from the name. */
  readonly id?: string;
}

/**
 * The form's operation: one `addLocalSystem` with the trimmed name (an empty one is the schema's
 * to refuse, so the field gets marked), the kind's category and `external` flag (only when set),
 * the typed id and the user as `usedBy`.
 */
export function localToolOperations(input: LocalToolInput): AddLocalSystem[] {
  const id = input.id?.trim() ?? "";
  return [
    {
      op: "addLocalSystem",
      department: input.department,
      name: input.name.trim(),
      ...(id === "" ? {} : { id }),
      ...localToolKindFields(input.kind),
      ...(input.user === undefined ? {} : { usedBy: [input.user] }),
    },
  ];
}
