// bpmn-moddle ships generated element types (`bpmn-moddle/types`) but no declaration for its main
// export. This declares the small part `parse.ts` uses. Elements are typed loosely on purpose:
// the input is untrusted, so `parse.ts` checks every property it reads.

declare module "bpmn-moddle" {
  /** A model element (`bpmn:Task`, `bpmndi:BPMNShape`, …) or a generic extension element. */
  export interface ModdleElement {
    readonly $type: string;
    $instanceOf(type: string): boolean;
    readonly [property: string]: unknown;
  }

  export interface ParseWarning {
    readonly message: string;
    /**
     * The error behind an `unparsable content` warning (`illegal ID <…>`, `duplicate ID <…>`,
     * `unknown type <…>`, `unrecognized element <…>`).
     */
    readonly error?: { readonly message?: string };
  }

  export interface ParseResult {
    readonly rootElement: ModdleElement;
    readonly warnings: readonly ParseWarning[];
  }

  /** The rejection value of `fromXML`. */
  export interface ParseError extends Error {
    readonly warnings?: readonly ParseWarning[];
  }

  export interface BpmnModdleInstance {
    /** Parses `bpmn:Definitions` in lax mode: unknown content becomes a warning. */
    fromXML(xml: string): Promise<ParseResult>;
  }

  /** Factory with the BPMN 2.0, DI and bpmn.io color packages registered. */
  export function BpmnModdle(): BpmnModdleInstance;
}
