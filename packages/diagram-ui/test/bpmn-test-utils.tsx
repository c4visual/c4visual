// Node APIs read the stylesheets from disk; only the tests use them (test/tsconfig.json adds the
// Node types). The SVG polyfill bpmn-js needs comes from test/setup.ts, i18next from test/i18n.tsx.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BpmnModelerChange,
  BpmnModelerView,
  type BpmnModelerViewProps,
  type BpmnTaskInfoMap,
  BpmnView,
  type BpmnViewProps,
} from "@c4visual/diagram-ui";
import type { Locale } from "@c4visual/i18n";
import { act, render } from "@testing-library/react";
// Tests may load the Modeler statically; the package sources may not (bpmn-modeler-view.test.tsx).
import Modeler from "bpmn-js/lib/Modeler";
import NavigatedViewer from "bpmn-js/lib/NavigatedViewer";
import { type ComponentType, StrictMode } from "react";
import { vi } from "vitest";
import { createI18n, withI18n } from "./i18n";

const require = createRequire(import.meta.url);

const example = import.meta.glob<string>(
  "../../../examples/muster-fertigung/departments/vertrieb/processes/order-to-cash.bpmn",
  { eager: true, query: "?raw", import: "default" },
);

/** The example workspace's order-to-cash BPMN (examples/muster-fertigung). */
export const orderToCashXml: string = (() => {
  const [xml] = Object.values(example);
  if (xml === undefined) throw new Error("order-to-cash.bpmn not found");
  return xml;
})();

/** Its tasks in DI x order (the keyboard order of the overlays). */
export const O2C_TASKS = [
  "Task_Angebot",
  "Task_Auftrag",
  "Task_Auftragsbestaetigung",
  "Task_Kommissionieren",
  "Task_Versand",
  "Task_Rechnung",
] as const;

/** Controlled 100px tasks preserve the pre-existing chip/phone whole-fit contracts.
 * The real handbook example now deliberately has variable widths, covered separately.
 */
export const hundredPixelTasksXml = (() => {
  let count = 0;
  const xml = orderToCashXml.replace(
    /(<bpmndi:BPMNShape\b[^>]* bpmnElement="Task_[^"]+"[^>]*>\s*<dc:Bounds\b[^>]*\bwidth=")[^"]+/g,
    (_match, prefix: string) => {
      count++;
      return `${prefix}100`;
    },
  );
  if (count !== O2C_TASKS.length) throw new Error("Controlled task-width fixture is incomplete");
  return xml;
})();

/** The steps of process o2c in vertrieb.c4v as a page would resolve them for Key users. */
export const o2cTasks: BpmnTaskInfoMap = {
  Task_Angebot: {
    systems: [{ label: "CRM" }],
    data: [
      { label: "Kundenstamm", access: "read" },
      { label: "Angebot", access: "write" },
    ],
    mapped: true,
  },
  Task_Auftrag: {
    systems: [{ label: "ERP · Vertrieb" }],
    data: [
      { label: "Angebot", access: "read" },
      { label: "Kundenstamm", access: "read" },
      { label: "Kundenauftrag", access: "write" },
    ],
    mapped: true,
  },
  Task_Auftragsbestaetigung: {
    systems: [{ label: "ERP · Vertrieb" }],
    data: [{ label: "Kundenauftrag", access: "read" }],
    mapped: true,
  },
  Task_Kommissionieren: {
    systems: [{ label: "LVS" }],
    data: [
      { label: "Kundenauftrag", access: "read" },
      { label: "Lieferschein", access: "write" },
    ],
    mapped: true,
  },
  Task_Versand: {
    systems: [{ label: "LVS" }],
    data: [{ label: "Lieferschein", access: "read" }],
    mapped: true,
  },
  Task_Rechnung: {
    systems: [{ label: "ERP · FiBu" }],
    data: [
      { label: "Lieferschein", access: "read" },
      { label: "Kundenauftrag", access: "read" },
      { label: "Ausgangsrechnung", access: "write" },
    ],
    mapped: true,
  },
};

/** A process with one collapsed sub-process, drawn on its own plane (bpmn-js's drill-down). */
export const collapsedSubProcessXml: string = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
  id="Definitions_Drilldown" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Pruefung" name="Prüfung" isExecutable="false">
    <bpmn:subProcess id="Sub_Pruefen" name="Ware prüfen">
      <bpmn:task id="Task_Sichten" name="Ware sichten" />
    </bpmn:subProcess>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_Pruefung">
    <bpmndi:BPMNPlane id="Plane_Pruefung" bpmnElement="Process_Pruefung">
      <bpmndi:BPMNShape id="Sub_Pruefen_di" bpmnElement="Sub_Pruefen" isExpanded="false">
        <dc:Bounds x="160" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="Diagram_Pruefen">
    <bpmndi:BPMNPlane id="Plane_Pruefen" bpmnElement="Sub_Pruefen">
      <bpmndi:BPMNShape id="Task_Sichten_di" bpmnElement="Task_Sichten">
        <dc:Bounds x="160" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;

/** Waits for the next import (or import failure) of a rendered view. */
function nextImport(props: Partial<BpmnViewProps>) {
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const wrapped: Partial<BpmnViewProps> = {
    ...props,
    onImported: (result) => {
      props.onImported?.(result);
      settle();
    },
    onError: (error) => {
      props.onError?.(error);
      settle();
    },
  };
  return { settled, wrapped };
}

/**
 * Renders a BpmnView inside an i18next provider and resolves once the diagram is imported, so
 * every state update happens inside `act`. Returns the bpmn-js NavigatedViewer the view created.
 * `rerender` resolves after the next import when `xml` changes, otherwise right away.
 */
export async function renderBpmnView(
  props: BpmnViewProps,
  { locale = "de", strict = false }: { locale?: Locale; strict?: boolean } = {},
) {
  const imports = vi.spyOn(NavigatedViewer.prototype, "importXML");
  const i18n = createI18n(locale);
  const ui = (current: BpmnViewProps) => {
    const view = withI18n(<BpmnView {...current} />, i18n);
    return strict ? <StrictMode>{view}</StrictMode> : view;
  };
  const first = nextImport(props);
  let result: ReturnType<typeof render> | undefined;
  // act flushes React work when its callback settles, so render and wait in two scopes.
  await act(async () => {
    result = render(ui({ ...props, ...first.wrapped }));
  });
  await act(() => first.settled);
  if (result === undefined) throw new Error("render failed");
  const rendered = result;
  const viewer = imports.mock.contexts.at(-1);
  if (!(viewer instanceof NavigatedViewer)) throw new Error("no NavigatedViewer was created");
  let last = props;

  return {
    ...rendered,
    /** The bpmn-js NavigatedViewer the view created. */
    viewer,
    i18n,
    /** Switches the language as the app's language menu does. */
    async switchLanguage(next: Locale): Promise<void> {
      await act(async () => {
        await i18n.changeLanguage(next);
      });
    },
    async rerender(next: BpmnViewProps) {
      if (next.xml === last.xml) {
        await act(async () => rendered.rerender(ui(next)));
      } else {
        const pending = nextImport(next);
        await act(async () => rendered.rerender(ui({ ...next, ...pending.wrapped })));
        await act(() => pending.settled);
      }
      last = next;
    },
  };
}

/** Waits for the next import (or import failure) of a rendered modeler view. */
function nextModelerImport(props: Partial<BpmnModelerViewProps>) {
  let settle = () => {};
  let importing = true;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const wrapped: Partial<BpmnModelerViewProps> = {
    ...props,
    onChange: (change: BpmnModelerChange) => {
      props.onChange?.(change);
      if (importing) {
        importing = false;
        settle();
      }
    },
    onError: (error) => {
      props.onError?.(error);
      importing = false;
      settle();
    },
  };
  return { settled, wrapped };
}

/** The `exporterVersion` `renderBpmnModeler` passes when a test gives none. */
export const TEST_EXPORTER_VERSION = "0.0.0-test";

/** BpmnModelerView's props for `renderBpmnModeler`: `exporterVersion` may be left out. */
export type BpmnModelerTestProps = Omit<BpmnModelerViewProps, "exporterVersion"> & {
  readonly exporterVersion?: string;
};

/**
 * Renders a BpmnModelerView (or `parent`, a component that renders one with the props it gets)
 * inside an i18next provider and resolves once the Modeler has loaded and imported the diagram,
 * so every state update happens inside `act`. Returns the bpmn-js Modeler the view created, for
 * commands a test runs as a user would through the palette or the context pad. `rerender`
 * resolves after the next import when `xml` changes, otherwise right away. Without an
 * `exporterVersion` it passes `TEST_EXPORTER_VERSION`.
 */
export async function renderBpmnModeler(
  testProps: BpmnModelerTestProps,
  {
    locale = "de",
    strict = false,
    parent: Parent = BpmnModelerView,
  }: { locale?: Locale; strict?: boolean; parent?: ComponentType<BpmnModelerViewProps> } = {},
) {
  const withVersion = (props: BpmnModelerTestProps): BpmnModelerViewProps => ({
    ...props,
    exporterVersion: props.exporterVersion ?? TEST_EXPORTER_VERSION,
  });
  const props = withVersion(testProps);
  const imports = vi.spyOn(Modeler.prototype, "importXML");
  const i18n = createI18n(locale);
  const ui = (current: BpmnModelerViewProps) => {
    const view = withI18n(<Parent {...current} />, i18n);
    return strict ? <StrictMode>{view}</StrictMode> : view;
  };
  const first = nextModelerImport(props);
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(ui({ ...props, ...first.wrapped }));
  });
  await act(() => first.settled);
  if (result === undefined) throw new Error("render failed");
  const rendered = result;
  const modeler = imports.mock.contexts.at(-1);
  if (!(modeler instanceof Modeler)) throw new Error("no Modeler was created");
  let last = props;
  const latest = () => {
    const created = imports.mock.contexts.at(-1);
    if (!(created instanceof Modeler)) throw new Error("no Modeler was created");
    return created;
  };

  return {
    ...rendered,
    modeler,
    i18n,
    /** The XML of the last import of any Modeler the view created. */
    lastImported: (): unknown => imports.mock.calls.at(-1)?.[0],
    /**
     * Switches the language as the app's language menu does and resolves once the new Modeler
     * the view creates has imported the diagram; returns that Modeler.
     */
    async switchLanguage(locale: Locale): Promise<Modeler> {
      const before = imports.mock.calls.length;
      await act(async () => {
        await i18n.changeLanguage(locale);
      });
      await act(() =>
        vi.waitFor(async () => {
          if (imports.mock.calls.length <= before) throw new Error("no new import yet");
          await imports.mock.results.at(-1)?.value;
        }),
      );
      // The view's import continues after bpmn-js's promise: let it set the diagram.
      await act(async () => {});
      return latest();
    },
    async rerender(nextProps: BpmnModelerTestProps) {
      const next = withVersion(nextProps);
      if (next.xml === last.xml) {
        await act(async () => rendered.rerender(ui(next)));
      } else {
        const pending = nextModelerImport(next);
        await act(async () => rendered.rerender(ui({ ...next, ...pending.wrapped })));
        await act(() => pending.settled);
      }
      last = next;
    },
  };
}

/** The SVG group bpmn-js renders for a BPMN element. */
export function gfx(container: HTMLElement, id: string): Element {
  const element = container.querySelector(`.djs-element[data-element-id="${id}"]`);
  if (element === null) throw new Error(`no graphics for ${id}`);
  return element;
}

/**
 * The stylesheets BpmnView imports, as text. Read from disk because Vitest replaces CSS modules
 * with empty strings, `?raw` included.
 */
export const bpmnStylesheets: Readonly<Record<"diagramJs" | "bpmnJs" | "view", string>> = {
  diagramJs: readFileSync(require.resolve("bpmn-js/dist/assets/diagram-js.css"), "utf8"),
  bpmnJs: readFileSync(require.resolve("bpmn-js/dist/assets/bpmn-js.css"), "utf8"),
  // A path, not a URL: jsdom replaces the global URL class.
  view: readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../src/bpmn/bpmn-view.css"),
    "utf8",
  ),
};

/** The stylesheets BpmnModelerView imports, as text: the viewer's, the BPMN icon font, its own. */
export const bpmnModelerStylesheets: Readonly<
  Record<"diagramJs" | "bpmnJs" | "view" | "font" | "modeler", string>
> = {
  ...bpmnStylesheets,
  font: readFileSync(require.resolve("bpmn-js/dist/assets/bpmn-font/css/bpmn.css"), "utf8"),
  modeler: readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../src/bpmn/bpmn-modeler.css"),
    "utf8",
  ),
};

/**
 * The design tokens (src/theme/tokens.css: light on `:root`, dark on `.dark`), as text, so a test
 * can resolve the `var(--c4v-…)` values in both themes.
 */
export const designTokens: string = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/theme/tokens.css"),
  "utf8",
);

/**
 * `value` in the form jsdom computes it: colours as `rgb(…)`, font lists without quotes, other
 * values unchanged. jsdom substitutes `var(--…)` and serialises computed values, but keeps custom
 * properties as written, so both sides of a comparison go through this.
 */
function canonical(value: string): string {
  const probe = document.createElement("div");
  document.body.append(probe);
  try {
    for (const property of ["color", "font-family"]) {
      probe.style.setProperty(property, value);
      if (probe.style.getPropertyValue(property) !== "") {
        return getComputedStyle(probe).getPropertyValue(property).trim();
      }
    }
    return value;
  } finally {
    probe.remove();
  }
}

/** The computed value of `property` on the element, its `var(--…)` references resolved. */
export function resolved(element: Element, property: string): string {
  return canonical(getComputedStyle(element).getPropertyValue(property).trim());
}

/** The value of a design token in the current theme (load {@link designTokens} first). */
export function token(name: string): string {
  return resolved(document.documentElement, `--c4v-${name}`);
}
