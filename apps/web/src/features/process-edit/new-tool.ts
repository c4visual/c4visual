/**
 * "Neues Werkzeug…" in the System picker (web-link-new-local-tool, ADR-0003): a task that runs in
 * a tool IT does not know yet gets a `local system` of the process's department and its link in
 * one batch, `addLocalSystem` then `linkStep` (ADR-0022), applied to the process editor's working
 * copy like every other pick. The dialog's Art is the form's ("Wir nutzen ein Werkzeug, das
 * fehlt", `LOCAL_TOOL_KINDS`): the same category, and `external` for a partner's portal. The
 * new system raises C4V-LOC-001 and so enters the shadow-IT review ("Lokale
 * Elemente").
 *
 * `linkStep` needs the new system's key before the batch runs, so the page picks the id
 * (`newToolId`: the planner's own `suggestId` from `@c4visual/model`, spec §2, over the ids the
 * model shows). The planner stays the authority: an id it refuses with `id_taken` (a
 * declaration the model cannot see) or `invalid_id` (malformed or reserved) carries its
 * suggestion, and `withToolId` builds the batch again with that id (`useLinkWorkingCopy().applyNewTool`).
 * When the ref moved and the changes apply again (`carry`), a new tool may get another id there:
 * `ToolReplay` carries it to every later link (`replayedLink`), so no step ends up linked to
 * another user's element that took the recorded key.
 * No `@c4visual/dsl` here: it would put Langium into the page's chunk; `suggestId` and its
 * reserved words (`DSL_RESERVED_WORDS`) are compiler-free model code.
 */
import {
  type AddLocalSystem,
  type CompanyModel,
  type EditFailure,
  elementKey,
  type LandscapeKey,
  type LinkStep,
  type OrgKey,
  parseElementKey,
  suggestId,
} from "@c4visual/model";
import { type LocalToolKind, localToolKindFields } from "../edit/forms/local-tool";

/** The department's path in keys: `vertrieb` for `org:vertrieb`. */
function departmentPath(department: OrgKey): string {
  const parsed = parseElementKey(department);
  if (parsed === undefined) throw new RangeError(`${department} is no department key`);
  return parsed.path;
}

/** The key of the department's local system `id`: `element:vertrieb.messe_app`. */
export function localSystemKey(department: OrgKey, id: string): LandscapeKey {
  return elementKey("element", departmentPath(department), id);
}

/**
 * The ids a new local system of `department` must not take, as far as the model shows them: the
 * department's own declarations (roles, local elements) and every top-level id (catalog elements,
 * departments, sites), since a bare id there would hide them (spec §4).
 */
function takenIds(model: CompanyModel, department: OrgKey): Set<string> {
  const scope = departmentPath(department);
  const taken = new Set<string>();
  for (const key of Object.keys(model.elements)) {
    const segments = parseElementKey(key)?.segments ?? [];
    const [first, second] = segments;
    if (segments.length === 1 && first !== undefined) taken.add(first);
    else if (segments.length === 2 && first === scope && second !== undefined) taken.add(second);
  }
  return taken;
}

/**
 * The id of a new local system named `name` in `department` (spec §2, as the planner suggests
 * one): `Messe-App` → `messe_app`, `Prüfliste Wareneingang` → `pruefliste_wareneingang`, a leading
 * digit gets `system_`, a taken id `_2`, `_3`, ….
 */
export function newToolId(name: string, model: CompanyModel, department: OrgKey): string {
  return suggestId(name, takenIds(model, department), "system");
}

/** The batch of "Neues Werkzeug…": the new local system, then the step's link to it. */
export interface NewToolBatch {
  readonly tool: AddLocalSystem & { readonly id: string };
  readonly link: LinkStep & { readonly system: LandscapeKey };
}

/**
 * The batch that declares `name` of `kind` in `department` as `id` (the kind's category, and
 * `external` for a partner's portal) and links `step` of `process` to it.
 */
export function newToolBatch(
  link: Omit<LinkStep, "system">,
  department: OrgKey,
  name: string,
  id: string,
  kind: LocalToolKind,
): NewToolBatch {
  return {
    tool: { op: "addLocalSystem", department, name, id, ...localToolKindFields(kind) },
    link: { ...link, system: localSystemKey(department, id) },
  };
}

/**
 * The batch again with the planner's suggestion for `id_taken` or `invalid_id`, its other
 * fields (category, `external`) unchanged; `undefined` for any other refusal.
 */
export function withToolId(batch: NewToolBatch, failure: EditFailure): NewToolBatch | undefined {
  const { suggestion } = failure.params;
  if (
    (failure.reason !== "id_taken" && failure.reason !== "invalid_id") ||
    typeof suggestion !== "string"
  )
    return undefined;
  if (suggestion === batch.tool.id) return undefined;
  return {
    tool: { ...batch.tool, id: suggestion },
    link: { ...batch.link, system: localSystemKey(batch.tool.department, suggestion) },
  };
}

/**
 * What a replay of the recorded changes (`carry`: the ref moved) did with the new tools so far, by
 * the key each had when the user made it. A new tool whose id the next commit took is declared
 * again under the planner's suggestion (`withToolId`): `renamed` maps its recorded key to the one
 * it got, also across a chain of taken ids (`messe_app` to `messe_app_3`). One the replay could
 * not declare again is in `dropped`: on the next commit its key may name someone else's element.
 */
export interface ToolReplay {
  readonly renamed: Map<LandscapeKey, LandscapeKey>;
  readonly dropped: Set<LandscapeKey>;
}

/** A replay that has declared no new tool yet. */
export function toolReplay(): ToolReplay {
  return { renamed: new Map(), dropped: new Set() };
}

/**
 * `link` as a replay applies it, with the meaning it had when the user made it: a system that is a
 * new tool the replay declared under another id names that id, one the replay dropped refuses
 * (`not_found`, the step's refusal) rather than link the step to whatever has that key now. The
 * recorded keys are looked up once, never in a chain: `renamed` holds the final key of each.
 */
export function replayedLink<T extends LinkStep>(link: T, replay: ToolReplay): T | EditFailure {
  const { system } = link;
  if (system === undefined || system === null) return link;
  if (replay.dropped.has(system)) return { reason: "not_found", params: { element: system } };
  const renamed = replay.renamed.get(system);
  return renamed === undefined ? link : { ...link, system: renamed };
}

/** A new tool's batch as a replay applies it: its link as `replayedLink` has it. */
export function replayedToolBatch(
  batch: NewToolBatch,
  replay: ToolReplay,
): NewToolBatch | EditFailure {
  const link = replayedLink(batch.link, replay);
  return isEditFailure(link) ? link : { ...batch, link };
}

/** True for a refusal (`replayedLink`'s), false for an operation or a batch. */
export function isEditFailure(value: object): value is EditFailure {
  return "reason" in value;
}
