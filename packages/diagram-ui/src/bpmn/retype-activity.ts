import type { ModdleElement, RetypeableElement } from "./modeler-services";

/** The command `BpmnModelerHandle.retypeTask` runs (one entry of the command stack). */
export const RETYPE_ACTIVITY = "C4visual.retypeActivity";

/** bpmn-js's `moddle` service: creates elements and knows which element has which id. */
interface ModdleService {
  create(type: string): ModdleElement;
  readonly ids: { claim(id: string, element: ModdleElement): void; unclaim(id: string): void };
}

/** The command's context: `element` and `type` from the caller, the rest from its first run. */
export interface RetypeActivityContext {
  readonly element: RetypeableElement;
  readonly type: string;
  change?: { readonly before: Drawn; readonly after: Drawn };
}

/** What a retype changes on a shape. */
interface Drawn {
  readonly object: ModdleElement;
  readonly type: string;
  readonly collapsed: boolean | undefined;
}

/**
 * The command handler that gives a task another BPMN type in place (ADR-0025, ADR-0048): the shape
 * and everything around it stay, only the element's tag changes in the saved XML. bpmn-js's own
 * `bpmnReplace` is no way to do this: it replaces the shape, which resets its size to 100 x 80,
 * drops vendor attributes and extension elements, gives nested elements new ids, moves the element
 * to the end of the file and changes the selection.
 *
 * What the new type has no place for (a user task's `implementation`) is kept beside the new
 * element, so a later retype back to a type that has it writes it again.
 *
 * Registered with `commandStack.registerHandler`, which creates it with the service in `$inject`.
 */
export class RetypeActivityHandler {
  static readonly $inject = ["moddle"];

  readonly #moddle: ModdleService;
  /** Per element a retype created: the values of earlier types it has no property for. */
  readonly #left = new WeakMap<ModdleElement, ReadonlyMap<string, unknown>>();

  constructor(moddle: ModdleService) {
    this.#moddle = moddle;
  }

  /** Runs the command, also as redo: later commands on the stack know the element made first. */
  execute(context: RetypeActivityContext): RetypeableElement[] {
    const { element, type } = context;
    context.change ??= {
      before: { object: element.businessObject, type: element.type, collapsed: element.collapsed },
      after: {
        object: this.#copy(element.businessObject, type),
        type,
        // As bpmn-js's importer sets it.
        collapsed: type === "bpmn:CallActivity",
      },
    };
    return this.#swap(element, context.change.before, context.change.after);
  }

  revert({ element, change }: RetypeActivityContext): RetypeableElement[] {
    return change === undefined ? [] : this.#swap(element, change.after, change.before);
  }

  /** A new element of `type` with the id and every value of `from` that the type has. */
  #copy(from: ModdleElement, type: string): ModdleElement {
    const to = this.#moddle.create(type);
    const values = new Map(this.#left.get(from));
    // Own values only: the others are the schema's defaults.
    for (const { name } of from.$descriptor.properties) {
      if (Object.hasOwn(from, name)) values.set(name, from.get(name));
    }
    const left = new Map<string, unknown>();
    for (const [name, value] of values) {
      // Lists are shared, not copied: `from` and `to` are never in the diagram together.
      if (to.$descriptor.propertiesByName[name] === undefined) left.set(name, value);
      else to.set(name, value);
    }
    Object.assign(to.$attrs, from.$attrs);
    this.#left.set(to, left);
    return to;
  }

  /** Puts `to` in the place of `from`: in its container, its lanes, its flows and its shape. */
  #swap(element: RetypeableElement, from: Drawn, to: Drawn): RetypeableElement[] {
    const before = from.object;
    const after = to.object;
    after.$parent = before.$parent;
    replaceReference(before.$parent, "flowElements", before, after);
    for (const { name, isReference } of after.$descriptor.properties) {
      if (isReference === true || !Object.hasOwn(after, name)) continue;
      for (const value of [after.get(name)].flat()) {
        if (isModdleElement(value)) value.$parent = after;
      }
    }
    for (const lane of listOf(before, "lanes")) {
      replaceReference(lane, "flowNodeRef", before, after);
    }
    for (const { businessObject } of [...element.incoming, ...element.outgoing]) {
      replaceReference(businessObject, "sourceRef", before, after);
      replaceReference(businessObject, "targetRef", before, after);
    }
    for (const { businessObject } of element.attachers ?? []) {
      replaceReference(businessObject, "attachedToRef", before, after);
    }
    this.#moddle.ids.unclaim(before.id);
    this.#moddle.ids.claim(after.id, after);
    element.businessObject = after;
    element.type = to.type;
    element.collapsed = to.collapsed;
    element.di.set("bpmnElement", after);
    return [element];
  }
}

/** Makes `owner`'s property `name`, one element or a list, name `to` where it names `from`. */
function replaceReference(
  owner: ModdleElement | undefined,
  name: string,
  from: ModdleElement,
  to: ModdleElement,
): void {
  if (owner === undefined || !Object.hasOwn(owner, name)) return;
  const value = owner.get(name);
  if (value === from) owner.set(name, to);
  else if (Array.isArray(value)) {
    const index = value.indexOf(from);
    if (index >= 0) value[index] = to;
  }
}

/** The elements of a list property, none when the element has no such list. */
function listOf(element: ModdleElement, name: string): readonly ModdleElement[] {
  const value = Object.hasOwn(element, name) ? element.get(name) : undefined;
  return Array.isArray(value) ? value.filter(isModdleElement) : [];
}

function isModdleElement(value: unknown): value is ModdleElement {
  return typeof value === "object" && value !== null && "$type" in value;
}
