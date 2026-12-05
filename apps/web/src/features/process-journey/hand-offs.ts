/**
 * What „Vorher / Nachher“ on a process page shows (ADR-0043, #233), pure: the process's places on
 * the value streams, its predecessors (whose `triggers` name it, declared by their department),
 * its declared follow-ups (declared by its own department) and the hand-off hints, from
 * `processHandOffs` of `packages/model`, never recomputed. Names and places are the model's.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type ElementKey,
  elementsOfKind,
  type OrgKey,
  type Process,
  type ProcessKey,
  processHandOffs,
  type StageKey,
  type ValueStreamKey,
} from "@c4visual/model";

/** A process's place on one value stream: „Order-to-Cash › Auftrag“. */
export interface HandOffPlace {
  readonly valueStream: ValueStreamKey;
  readonly stage: StageKey;
  readonly streamName: string;
  readonly stageName: string;
}

/** A process beside this one: its name, department and first place. */
export interface HandOffProcess {
  readonly key: ProcessKey;
  readonly name: string;
  readonly department: OrgKey;
  readonly departmentName: string;
  readonly place?: HandOffPlace;
}

/** A hand-off hint: the process that reads data this one writes, and that data. */
export interface HandOffHintEntry extends HandOffProcess {
  readonly data: readonly { readonly key: DataKey; readonly name: string }[];
}

export interface ProcessHandOffView {
  readonly process: HandOffProcess;
  readonly places: readonly HandOffPlace[];
  readonly predecessors: readonly HandOffProcess[];
  readonly followUps: readonly HandOffProcess[];
  readonly hints: readonly HandOffHintEntry[];
  /** The transaction data its steps write, by name („schreibt Kundenauftrag“). */
  readonly writes: readonly string[];
}

/** The section's data for `key`, or `undefined` for a key that is no process. */
export function processHandOffView(
  model: CompanyModel,
  key: ProcessKey,
): ProcessHandOffView | undefined {
  const own = model.elements[key];
  if (own?.kind !== "process") return undefined;
  const all = processHandOffs(model);
  const name = (element: ElementKey) => model.elements[element]?.name ?? element;
  const placesOf = (process: ProcessKey): HandOffPlace[] =>
    (all[process]?.places ?? []).map((place) => ({
      valueStream: place.valueStream,
      stage: place.stage,
      streamName: name(place.valueStream),
      stageName: name(place.stage),
    }));
  const entry = (process: ProcessKey): HandOffProcess | undefined => {
    const element = model.elements[process];
    if (element?.kind !== "process") return undefined;
    const place = placesOf(process)[0];
    return {
      key: process,
      name: element.name,
      department: element.department,
      departmentName: name(element.department),
      ...(place === undefined ? {} : { place }),
    };
  };
  const defined = <T>(value: T | undefined): value is T => value !== undefined;
  const handOffs = all[key];
  const hints = (handOffs?.hints ?? []).flatMap((hint): HandOffHintEntry[] => {
    const process = entry(hint.process);
    return process === undefined
      ? []
      : [{ ...process, data: hint.data.map((data) => ({ key: data, name: name(data) })) }];
  });
  return {
    process: entry(key) as HandOffProcess,
    places: placesOf(key),
    predecessors: (handOffs?.predecessors ?? []).map(entry).filter(defined),
    followUps: (handOffs?.followUps ?? []).map(entry).filter(defined),
    hints,
    writes: writtenData(model, own),
  };
}

/** The transaction data the process's steps write, each once, in key order, by name. */
function writtenData(model: CompanyModel, process: Process): string[] {
  const keys = new Set<DataKey>();
  for (const step of process.steps) for (const data of step.writes) keys.add(data);
  return [...keys]
    .filter((data) => model.elements[data]?.kind === "transactionData")
    .sort(compareElementKeys)
    .map((data) => model.elements[data]?.name ?? data);
}

/** The address of the process map at a place, with the process selected (`process-map-search`). */
export function mapSearchOf(
  place: HandOffPlace | undefined,
  process: ProcessKey,
): { stream?: string; stage?: string; process: string } {
  const processId = process.slice("process:".length);
  if (place === undefined) return { process: processId };
  return {
    stream: place.valueStream.slice("valueStream:".length),
    stage: place.stage.slice(place.stage.indexOf(".") + 1),
    process: processId,
  };
}

/** Whether the workspace has a value stream: without one, the section has nothing to place. */
export function hasValueStreams(model: CompanyModel): boolean {
  return elementsOfKind(model, "valueStream").length > 0;
}
