import { OrgKeySchema } from "@c4visual/api-contract";
import { isElementKey, type OrgKey, type RoleKey } from "@c4visual/model";
import { readPreference, removePreference, writePreference } from "../../preferences/storage";
import { INSTRUCTION_LISTS, type InstructionList } from "./instructions-data";

/**
 * The search of `/r/$ref/instructions`: `?department=org:lager&role=role:lager.lagerist&list=tests&q=retoure`. A company
 * links to "all instructions for the warehouse" with it.
 */
export interface InstructionsSearch {
  readonly department?: OrgKey | undefined;
  readonly role?: RoleKey | undefined;
  /** Absent: the work instructions. */
  readonly list?: Exclude<InstructionList, "instructions"> | undefined;
  readonly q?: string | undefined;
}

export function parseInstructionsSearch(search: Record<string, unknown>): InstructionsSearch {
  const { list, q, role } = search;
  return {
    department: OrgKeySchema.safeParse(search.department).data,
    role: isElementKey(role, "role") ? role : undefined,
    list:
      list !== "instructions" && (INSTRUCTION_LISTS as readonly unknown[]).includes(list)
        ? (list as "tests" | "systems")
        : undefined,
    q: typeof q === "string" && q !== "" ? q.slice(0, 200) : undefined,
  };
}

const PREFERENCE = "instructions";

export type InstructionsChoice = Pick<InstructionsSearch, "department" | "role">;

/** The department and the role chosen last in this browser. */
export function rememberedChoice(): InstructionsChoice {
  try {
    const { department, role } = JSON.parse(readPreference(PREFERENCE) ?? "{}") ?? {};
    const parsed = parseInstructionsSearch({ department, role });
    return { department: parsed.department, role: parsed.role };
  } catch {
    return {};
  }
}

export function rememberChoice({ department, role }: InstructionsChoice): void {
  if (department === undefined && role === undefined) removePreference(PREFERENCE);
  else writePreference(PREFERENCE, JSON.stringify({ department, role }));
}
