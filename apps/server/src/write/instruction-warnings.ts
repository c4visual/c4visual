import {
  checkFileChanges,
  type SetInstructionWarningsRequest,
  type SetInstructionWarningsResponse,
  type SettingsUnreadableDetails,
} from "@c4visual/api-contract";
import { checkDslVersion, setInstructionWarnings } from "@c4visual/engine";
import {
  type CompanyModel,
  instructionWarningsOf,
  type OrgKey,
  ownInstructionWarnings,
} from "@c4visual/model";
import { type Signature, WORKSPACE_CONFIG_FILE } from "@c4visual/workspace";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import {
  authorizeCommit,
  COMMIT_TRANSPORT,
  type CommitChangesDependencies,
} from "./commit-changes.ts";
import { EDIT_COMMIT_ATTEMPTS } from "./edits.ts";
import { requireGate } from "./gate.ts";

// Who is told about missing work instructions (#604, ADR-0050): the member
// `workInstructionWarnings` of `c4visual.json`, written on `main` from Administration ·
// Arbeitsanweisungen. The client sends only the choices that change; the server plans the text
// itself, so a save never carries another admin's choice back to an older one.

const REF = "main";

export interface ChangeInstructionWarningsInput {
  readonly principal: Principal;
  readonly company?: SetInstructionWarningsRequest["company"];
  readonly departments: NonNullable<SetInstructionWarningsRequest["departments"]>;
  readonly author: Signature;
}

/**
 * Commits the changed choices onto `main` as one commit. Per attempt: the head (`ref_not_found`
 * without a `main`), a `c4visual.json` the engine reads (`conflict`, `settings_unreadable`: it is
 * never rewritten), every named department in the head's model (`element_not_found`, also when
 * nothing would change), the new text, `authorizeChange` `commit`, the change-set limits, the
 * "no new errors" gate, then one commit by `author` (origin `form`) with compare-and-swap on the
 * head; a lost one plans again on the new head, after {@link EDIT_COMMIT_ATTEMPTS} it is
 * `ref_changed`. The same text writes nothing (`commit` `null`). Admins only: the route's role;
 * `authorizeChange` would let an Expert write the file, as the editor does.
 */
export async function changeInstructionWarnings(
  deps: CommitChangesDependencies,
  input: ChangeInstructionWarningsInput,
): Promise<SetInstructionWarningsResponse> {
  const { principal, company } = input;
  const edit = {
    ...(company === undefined ? {} : { company }),
    departments: new Map(
      input.departments.map(({ department, choice }) => [idOf(department), choice] as const),
    ),
  };
  let last: { expected: string; actual: string | null } | undefined;
  for (let attempt = 0; attempt < EDIT_COMMIT_ATTEMPTS; attempt++) {
    const head = await deps.models.resolve(REF);
    if (head === null) throw new ApiProblem("ref_not_found", `No branch ${REF}`);
    const text = (await deps.models.readFile(head, WORKSPACE_CONFIG_FILE)) ?? undefined;
    const next =
      text === undefined || checkDslVersion(text) !== undefined
        ? undefined
        : setInstructionWarnings(text, edit);
    if (next === undefined) throw unreadable();
    const { model } = await deps.models.compiledCommit(head);
    for (const { department } of input.departments) {
      // `org:` also names the company, its legal entities and sites.
      if (model.elements[department]?.kind !== "department")
        throw new ApiProblem("element_not_found", `No department ${department} on ${REF}`);
    }
    if (next === text) return { commit: null, parent: head };

    const changes = { upsert: [{ path: WORKSPACE_CONFIG_FILE, content: next }], delete: [] };
    authorizeCommit(principal, REF, changes);
    const problem = checkFileChanges(changes, deps.limits);
    if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
    const overlay = await deps.models.compileOverlay(head, changes);
    if (overlay === null) throw new ApiProblem("ref_not_found", `No branch ${REF}`);
    requireGate(overlay.gate);
    const result = await deps.models.commitFiles(
      {
        ref: REF,
        expectedParent: head,
        changes: overlay.stored,
        author: input.author,
        message: messageOf(model, input),
        compiled: overlay.result,
      },
      {
        origin: "form",
        actor: {
          userId: principal.userId,
          tokenId: principal.tokenId,
          transport: COMMIT_TRANSPORT,
        },
      },
    );
    if (result.status === "committed") return { commit: result.commit, parent: head };
    last = { expected: head, actual: result.actual };
  }
  throw new ApiProblem("ref_changed", `${REF} kept moving; save again`, last);
}

function idOf(department: OrgKey): string {
  return department.slice("org:".length);
}

function unreadable(): ApiProblem {
  const details: SettingsUnreadableDetails = { reason: "settings_unreadable" };
  return new ApiProblem("conflict", `${WORKSPACE_CONFIG_FILE} cannot be read`, details);
}

/**
 * `Work instruction warnings of vertrieb: as the company -> never`; several changes get a line
 * each. A choice that `before` holds already is left out.
 */
function messageOf(
  before: CompanyModel,
  { company, departments }: Pick<ChangeInstructionWarningsInput, "company" | "departments">,
): string {
  const rows: (readonly [name: string, before: string, after: string])[] = [];
  if (company !== undefined) rows.push(["the company", instructionWarningsOf(before), company]);
  for (const { department, choice } of departments) {
    const old = ownInstructionWarnings(before, department);
    rows.push([idOf(department), old ?? "as the company", choice ?? "as the company"]);
  }
  const lines = rows
    .filter(([, old, now]) => old !== now)
    .map(([name, old, now]) => `${name}: ${old} -> ${now}`);
  return lines.length === 1
    ? `Work instruction warnings of ${lines[0]}`
    : ["Work instruction warnings", "", ...lines].join("\n");
}
