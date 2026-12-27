import { OrgKeySchema } from "@c4visual/api-contract";
import { isElementKey, type OrgKey, type RoleKey } from "@c4visual/model";
import { readPreference, removePreference, writePreference } from "../../preferences/storage";
import {
  INSTRUCTION_LISTS,
  INSTRUCTION_STATES,
  type InstructionList,
  type InstructionState,
} from "./instructions-data";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What is typed into the search field of „Anleitungen“, so „Zurück“ from a document finds it again. */
    readonly instructionsQuery?: string | undefined;
  }
}

/**
 * The search of `/r/$ref/instructions`: `?department=org:lager&role=role:lager.lagerist&list=tests`. A company links to
 * "all instructions for the warehouse" with it. What somebody types into the field is not in it, since servers and
 * proxies log addresses (#566): it stands in the entry of the browser's history, `instructionsQuery`.
 */
export interface InstructionsSearch {
  readonly department?: OrgKey | undefined;
  readonly role?: RoleKey | undefined;
  /** Absent: the work instructions. */
  readonly list?: Exclude<InstructionList, "instructions"> | undefined;
  /** How the text stands (#571); absent: all documents, also those kept in another system. */
  readonly state?: InstructionState | undefined;
}

export function parseInstructionsSearch(search: Record<string, unknown>): InstructionsSearch {
  const { list, role, state } = search;
  return {
    department: OrgKeySchema.safeParse(search.department).data,
    role: isElementKey(role, "role") ? role : undefined,
    list:
      list !== "instructions" && (INSTRUCTION_LISTS as readonly unknown[]).includes(list)
        ? (list as "tests" | "systems")
        : undefined,
    state: INSTRUCTION_STATES.find((one) => one === state),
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
