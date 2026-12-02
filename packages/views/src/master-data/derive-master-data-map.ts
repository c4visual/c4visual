import {
  type CompanyModel,
  compareElementKeys,
  type DataConsumer,
  type DataKey,
  type Diagnostic,
  type ElementKey,
  type InterfaceKey,
  type LineageMatrix,
  lineageMatrix,
  type MasterDataLineage,
  masterDataLineage,
} from "@c4visual/model";
import { AUDIENCE_PRESETS, type AudiencePreset } from "../audience";
import { ViewRequestError } from "../errors";
import { GraphBuilder } from "../graph-builder";
import { addElementNode, elementRefs, findingSummary } from "../nodes";
import { interfaceDetails, interfaceStatus, nodeDetails } from "../semantics";
import type { MasterDataMapRequest, ViewGraph, ViewMatrix, ViewMatrixRow } from "../types";

const CONSUMER_WITHOUT_INTERFACE = "C4V-MD-003";
const LOCAL_LEADING_SYSTEM = "C4V-MD-004";

/**
 * The Stammdaten map (docs/product/views.md, view 3), from the lineage analysis
 * (`masterDataLineage`, `lineageMatrix`):
 *
 * - **Object graph** of the `focus` object (a group stands for its object; every object without
 *   a focus): the object with its attribute groups, the `leading` system of each group, the
 *   maintaining departments (`maintains`), the declared consumers (`consumes`, `manual` when
 *   only manual interfaces deliver) and the interfaces that actually deliver the data. Management
 *   folds the groups into their object.
 * - **`matrix`:** the Datenhoheitsmatrix of every object, whatever the focus.
 *
 * Findings: C4V-MD-003 goes on its `consumes` edge, C4V-MD-004 on its `leading` edge, the other
 * data findings on the data node. Filters are not applied.
 */
export function deriveMasterDataMap(
  model: CompanyModel,
  request: MasterDataMapRequest,
  diagnostics: readonly Diagnostic[],
): ViewGraph {
  const focus = focusObject(model, request);
  const lineage = masterDataLineage(model);
  const preset = AUDIENCE_PRESETS[request.audience];
  const objects = focus === undefined ? lineage : lineage.filter((l) => l.object === focus);
  const map = new MasterDataMap(model, preset, focus);
  for (const object of objects) map.addObject(object);
  return {
    ...map.build(diagnostics),
    matrix: matrixData(model, lineageMatrix(lineage), diagnostics),
  };
}

/**
 * The Datenhoheitsmatrix alone (`ViewGraph.matrix` of every `masterDataMap`), for a page that
 * shows no object graph and so needs no layout: the same rows, columns, findings and refs.
 */
export function deriveMasterDataMatrix(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
): ViewMatrix {
  return matrixData(model, lineageMatrix(masterDataLineage(model)), diagnostics);
}

/** The master-data object in focus: the focus itself, or the object of a focused group. */
function focusObject(model: CompanyModel, request: MasterDataMapRequest): DataKey | undefined {
  const key = request.focus;
  if (key === undefined) return undefined;
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind === "masterData") return element.key;
  if (element.kind === "attributeGroup") return element.parent;
  throw new ViewRequestError("focusKind", key);
}

class MasterDataMap {
  private readonly graph = new GraphBuilder("masterDataMap");
  /** Interface key → its edge. */
  private readonly interfaceEdges = new Map<InterfaceKey, string>();

  constructor(
    private readonly model: CompanyModel,
    private readonly preset: AudiencePreset,
    private readonly focus: DataKey | undefined,
  ) {}

  addObject(lineage: MasterDataLineage): void {
    const object = this.add(lineage.object, lineage.object === this.focus ? "focus" : undefined);
    if (object === undefined) return;
    for (const group of lineage.groups) {
      const node =
        group.implicit || this.preset.foldAttributeGroups
          ? object
          : (this.add(group.data) ?? object);
      for (const leading of group.leading) {
        const system = this.add(leading.element);
        if (system === undefined) continue;
        this.graph.addEdge({
          id: `edge:leading:${node}|${system}`,
          kind: "leading",
          source: node,
          target: system,
          elements: [group.data, leading.element],
        });
      }
      for (const department of group.maintainedBy) {
        const source = this.add(department);
        if (source === undefined) continue;
        this.graph.addEdge({
          id: `edge:maintains:${source}|${node}`,
          kind: "maintains",
          source,
          target: node,
          elements: [department, group.data],
        });
      }
      for (const consumer of group.consumers) this.consumes(group.data, node, consumer);
    }
    for (const consumer of lineage.consumers) this.consumes(lineage.object, object, consumer);
    for (const receiver of lineage.receivers) this.interfaceEdge(receiver.interface);
  }

  build(diagnostics: readonly Diagnostic[]): ViewGraph {
    return this.graph.build({
      diagnostics,
      resolve: (target, diagnostic) => this.resolveFinding(target, diagnostic),
      summarizeFindings: this.preset.summarizeFindings,
      findingDetails: !this.preset.technicalDetails && !this.preset.summarizeFindings,
    });
  }

  private consumes(data: DataKey, node: string, consumer: DataConsumer): void {
    const target = this.add(consumer.element);
    if (target === undefined || target === node) return;
    this.graph.addEdge({
      id: `edge:consumes:${node}|${target}`,
      kind: "consumes",
      source: node,
      target,
      elements: [data, consumer.element],
      status: consumer.status === "manual" ? ["manual"] : [],
    });
  }

  /** The interface between the nodes of its endpoints (added if needed), once. */
  private interfaceEdge(key: InterfaceKey): void {
    const iface = this.model.elements[key];
    if (iface === undefined || this.interfaceEdges.has(key)) return;
    const source = this.add(iface.source);
    const target = this.add(iface.target);
    if (source === undefined || target === undefined || source === target) return;
    const id = `edge:${key}`;
    this.graph.addEdge({
      id,
      kind: "interface",
      source,
      target,
      elements: [key],
      bidirectional: iface.bidirectional,
      status: interfaceStatus(iface),
      label: { text: iface.name },
      details: interfaceDetails(iface, this.preset),
    });
    this.interfaceEdges.set(key, id);
  }

  /** C4V-MD-003 to its `consumes` edge, C4V-MD-004 to its `leading` edge, others by target. */
  private resolveFinding(target: ElementKey, diagnostic: Diagnostic): string | undefined {
    const node = this.interfaceEdges.get(target as InterfaceKey) ?? this.resolve(target);
    const edge = (kind: string, param: string) => {
      const other = diagnostic.params[param];
      const otherNode = typeof other === "string" ? this.resolve(other as ElementKey) : undefined;
      const id = `edge:${kind}:${node}|${otherNode}`;
      return node !== undefined && otherNode !== undefined && this.graph.hasEdge(id)
        ? id
        : undefined;
    };
    if (diagnostic.code === CONSUMER_WITHOUT_INTERFACE) return edge("consumes", "consumer") ?? node;
    if (diagnostic.code === LOCAL_LEADING_SYSTEM) return edge("leading", "system") ?? node;
    return node;
  }

  private add(key: ElementKey, emphasis?: "focus"): string | undefined {
    return addElementNode(
      this.graph,
      this.model,
      key,
      (element) => nodeDetails(element, this.preset),
      emphasis,
    );
  }

  /** Department nodes are maintainers: findings about roles and processes do not go there. */
  private resolve(key: ElementKey): string | undefined {
    return this.graph.resolve(this.model, key, false);
  }
}

/** The matrix with the findings of each row's data and the refs of every key it shows. */
function matrixData(
  model: CompanyModel,
  matrix: LineageMatrix,
  diagnostics: readonly Diagnostic[],
): ViewMatrix {
  const rows = matrix.rows.map(
    (row): ViewMatrixRow => ({
      ...row,
      ...findingSummary(diagnostics.filter((d) => d.target === row.data)),
    }),
  );
  const referenced: ElementKey[] = [
    ...matrix.systems,
    ...matrix.rows.flatMap((row) => [
      row.data,
      row.object,
      ...row.maintainedBy,
      ...row.cells.flatMap((cell) => [...cell.leading, ...cell.consumers, ...cell.interfaces]),
    ]),
  ];
  return {
    systems: matrix.systems,
    rows,
    refs: elementRefs(model, referenced.sort(compareElementKeys)),
  };
}
