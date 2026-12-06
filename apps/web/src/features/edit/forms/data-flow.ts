/**
 * "Daten fließen anders", pure: the form's fields as one `addLocalInterface` (ADR-0022), its
 * suggested name, the fields a Medienbruch finding fills, and which Medienbrüche of the head the
 * change addresses and keeps. A manual interface documents a handover but does not resolve
 * C4V-PR-003 (spec §13): the finding stays, with the new
 * interface as its `manualInterfaces` hint.
 */
import type { EditPreview } from "@c4visual/api-contract";
import {
  type AddLocalInterface,
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  diagnosticsDelta,
  type EditOperation,
  type ElementKey,
  type LandscapeKey,
  type OrgKey,
  systemOf,
} from "@c4visual/model";

/** The Medienbruch (spec §13). */
export const MEDIENBRUCH = "C4V-PR-003";

/** "Wie kommen die Daten hinüber?": the radio buttons, in the design's order. */
export const DATA_FLOW_HOWS = ["manual", "file", "automatic"] as const;

export type DataFlowHow = (typeof DATA_FLOW_HOWS)[number];

/** The interface protocol of each answer: "von Hand" → `manual`, "als Datei" → `file`, none. */
export const HOW_PROTOCOLS: Readonly<Record<DataFlowHow, string | undefined>> = {
  manual: "manual",
  file: "file",
  automatic: undefined,
};

/** The form's fields; nothing is chosen until the Key-User chooses it. */
export interface DataFlowValue {
  readonly source?: LandscapeKey;
  readonly target?: LandscapeKey;
  readonly data?: DataKey;
  readonly how?: DataFlowHow;
}

/** No field chosen. */
export const EMPTY_DATA_FLOW: DataFlowValue = {};

/** Identifies the same handover after unrelated source edits, also when several share a step. */
export function dataFlowFindingId(finding: Diagnostic): string | undefined {
  if (finding.code !== MEDIENBRUCH || finding.target === undefined) return undefined;
  const { fromStep, toStep, fromSystem, toSystem, data } = finding.params;
  const parts = [finding.target, fromStep, toStep, fromSystem, toSystem, data];
  return parts.every((part) => typeof part === "string") ? JSON.stringify(parts) : undefined;
}

/**
 * The fields a Medienbruch finding fills ("Datenfluss erfassen"): Von, Nach and Daten from its
 * handover. Any other finding fills nothing.
 */
export function dataFlowFromFinding(finding: Diagnostic | undefined): DataFlowValue {
  if (finding?.code !== MEDIENBRUCH) return EMPTY_DATA_FLOW;
  const { fromSystem, toSystem, data } = finding.params;
  return {
    ...(typeof fromSystem === "string" ? { source: fromSystem as LandscapeKey } : {}),
    ...(typeof toSystem === "string" ? { target: toSystem as LandscapeKey } : {}),
    ...(typeof data === "string" ? { data: data as DataKey } : {}),
  };
}

/**
 * The form's operation: one `addLocalInterface` of the department once Von, Nach, Daten and the
 * answer are chosen (`carries` the data, the answer's protocol), none before. The name goes as
 * typed, trimmed; an empty one is the schema's to refuse. Always one-way, without format or
 * trigger, as the approved design draws the form (docs/design/README.md):
 * Experts set direction and middleware in the editor.
 */
export function dataFlowOperations(
  department: OrgKey,
  value: DataFlowValue,
  name: string,
): EditOperation[] {
  const { source, target, data, how } = value;
  if (source === undefined || target === undefined || data === undefined || how === undefined) {
    return [];
  }
  const protocol = HOW_PROTOCOLS[how];
  return [
    {
      op: "addLocalInterface",
      department,
      name: name.trim(),
      source,
      target,
      carries: [data],
      ...(protocol === undefined ? {} : { protocol }),
    },
  ];
}

/**
 * `data` plus what an interface may carry for it (spec §13, as the journey reads it): the
 * master-data object of a group, or the groups of an object.
 */
function relatedData(model: CompanyModel, data: string): readonly string[] {
  const element = model.elements[data as ElementKey];
  if (element?.kind === "attributeGroup") return [data, element.parent];
  if (element?.kind === "masterData") {
    return [
      data,
      ...Object.values(model.elements)
        .filter((other) => other.kind === "attributeGroup" && other.parent === data)
        .map((group) => group.key),
    ];
  }
  return [data];
}

/**
 * The Medienbrüche of the head the interface is about: C4V-PR-003 findings whose handover goes
 * from its source's system to its target's system (or back, when it is bidirectional) with data
 * it carries, in the head's order.
 */
export function addressedMedienbrueche(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  operation: AddLocalInterface,
): Diagnostic[] {
  const from = systemOf(model, operation.source);
  const to = systemOf(model, operation.target);
  const carries = operation.carries ?? [];
  return diagnostics.filter((diagnostic) => {
    if (diagnostic.code !== MEDIENBRUCH) return false;
    const { fromSystem, toSystem, data } = diagnostic.params;
    if (typeof data !== "string") return false;
    const leads =
      (fromSystem === from && toSystem === to) ||
      (operation.bidirectional === true && fromSystem === to && toSystem === from);
    return leads && relatedData(model, data).some((key) => carries.includes(key as DataKey));
  });
}

/** What `keptMedienbrueche` reads: the head, the previewed operations and their preview. */
export interface KeptInput {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly operations: readonly EditOperation[];
  readonly preview: EditPreview;
}

/**
 * The Medienbrüche the change addresses that the plan keeps (not among `preview.resolved`): BEFUNDE
 * shows them with "bleibt". For a manual interface each carries the interfaces the plan adds as its
 * `manualInterfaces` hint, as the planned compile reports it ("Die Übergabe ist als manuelle
 * Schnittstelle „…“ dokumentiert.").
 */
export function keptMedienbrueche(input: KeptInput): Diagnostic[] {
  const kept: Diagnostic[] = [];
  const added = input.preview.changes.added
    .filter((entry) => entry.kind === "interface")
    .map((entry) => entry.key);
  for (const operation of input.operations) {
    if (operation.op !== "addLocalInterface") continue;
    const addressed = addressedMedienbrueche(input.model, input.diagnostics, operation);
    // Head findings the plan resolves match one of `resolved`; the rest stay.
    const stays = diagnosticsDelta(addressed, input.preview.resolved).resolved;
    for (const diagnostic of stays) {
      kept.push(operation.protocol === "manual" ? documented(diagnostic, added) : diagnostic);
    }
  }
  return kept;
}

function documented(diagnostic: Diagnostic, added: readonly ElementKey[]): Diagnostic {
  const before = diagnostic.params.manualInterfaces;
  const listed = Array.isArray(before) ? (before as readonly ElementKey[]) : [];
  const manualInterfaces = [...new Set([...listed, ...added])].sort(compareElementKeys);
  if (manualInterfaces.length === 0) return diagnostic;
  return { ...diagnostic, params: { ...diagnostic.params, manualInterfaces } };
}
