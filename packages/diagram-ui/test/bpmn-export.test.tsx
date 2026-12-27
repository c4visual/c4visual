import type { BpmnViewHandle } from "@c4visual/diagram-ui";
import { EXPORT_THEMES } from "@c4visual/views/export";
import { createRef } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { vectorDecoration } from "../src/bpmn/export-decoration";
import {
  canonicalizeSvgIds,
  parseExportSvg,
  prepareExportSvg,
} from "../src/bpmn/export-svg-safety";
import type { CanvasService } from "../src/bpmn/viewer-services";
import { o2cTasks, orderToCashXml, renderBpmnView } from "./bpmn-test-utils";

const metadata = {
  company: "Muster & Co",
  view: "Order-to-Cash",
  ref: "snapshot/2026",
  commit: "1234567890abcdef1234567890abcdef12345678",
  date: "2026-11-15",
  asOf: "Stand",
};
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
const rangeBox = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
afterEach(() => {
  if (rangeRects === undefined) Reflect.deleteProperty(Range.prototype, "getClientRects");
  else Object.defineProperty(Range.prototype, "getClientRects", rangeRects);
  if (rangeBox === undefined) Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
  else Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeBox);
});

/** jsdom has no HTML layout. Controlled boxes prove conversion, not actual browser rendering. */
function controlledGeometry() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return DOMRect.fromRect({
      x: 100,
      y: 80,
      width: this.localName === "svg" ? 12 : 100,
      height: 16,
    });
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => DOMRect.fromRect({ x: 106, y: 80, width: 90, height: 16 }),
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function handle(ref: { current: BpmnViewHandle | null }): BpmnViewHandle {
  if (ref.current === null) throw new Error("Export handle not ready");
  return ref.current;
}

describe("read-only BPMN vector export", () => {
  test("exposes a stable handle only after the exact diagram and badges commit", async () => {
    const ref = createRef<BpmnViewHandle>();
    const props = { xml: orderToCashXml, tasks: o2cTasks, ref };
    const view = await renderBpmnView(props);
    const first = handle(ref);
    await view.rerender({
      ...props,
      tasks: structuredClone(o2cTasks),
      highlighted: [],
      onTaskSelect: () => {},
    });
    expect(ref.current).toBe(first);
    view.unmount();
    expect(ref.current).toBeNull();
    await expect(first.saveSVG({ metadata, theme: "light" })).rejects.toThrow("no longer ready");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`uses the own library vectors and actual logo, vector badges and full metadata (${theme})`, async () => {
      const ref = createRef<BpmnViewHandle>();
      const view = await renderBpmnView({
        xml: orderToCashXml,
        tasks: o2cTasks,
        ref,
        changes: { against: "main", elements: { Task_Angebot: ["added"] } },
        highlighted: ["Task_Angebot"],
      });
      controlledGeometry();
      const before = view.container.innerHTML;
      const canvas = view.viewer.get<CanvasService>("canvas");
      const viewport = structuredClone(canvas.viewbox());
      const save = vi.spyOn(view.viewer, "saveSVG");
      const result = await handle(ref).saveSVG({
        metadata,
        theme,
        accent: { "accent-tint": "#123abc" },
      });
      expect(save).toHaveBeenCalledOnce();
      expect(view.container.innerHTML).toBe(before);
      expect(canvas.viewbox()).toEqual(viewport);
      expect(result.svg).toContain("Task_Angebot");
      expect(result.svg).toContain("bpmn.io");
      expect(result.svg).toContain("data-badge=");
      expect(result.svg).toContain("#123abc");
      expect(result.svg).not.toContain("var(");
      expect(result.svg).not.toContain("foreignObject");
      expect(
        (await handle(ref).saveSVG({ metadata, theme, accent: { "accent-tint": "#123abc" } })).svg,
      ).toBe(result.svg);
      const svg = parseExportSvg(result.svg);
      expect(Number(svg.getAttribute("width"))).toBe(result.width);
      expect(Number(svg.getAttribute("height"))).toBe(result.height);
      expect(svg.firstElementChild?.localName).toBe("title");
      expect(svg.children[1]?.textContent).toContain(metadata.commit);
      expect(svg.children[1]?.textContent).toContain(metadata.ref);
      expect(svg.children[1]?.textContent).toContain(metadata.date);
      const sourceLogo = view.container.querySelector(".bjs-powered-by svg path");
      expect(sourceLogo).not.toBeNull();
      expect(svg.querySelector('a[href="https://bpmn.io"] path')?.getAttribute("d")).toBe(
        sourceLogo?.getAttribute("d"),
      );
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`draws the linked process with its name and its legend entry (${theme})`, async () => {
      const ref = createRef<BpmnViewHandle>();
      const linked = { mapped: true, systems: [], data: [], linkedProcess: { label: "Prüfen" } };
      await renderBpmnView({
        xml: orderToCashXml,
        tasks: { ...o2cTasks, Task_Angebot: linked, StartEvent_Anfrage: linked },
        ref,
      });
      controlledGeometry();
      const svg = parseExportSvg((await handle(ref).saveSVG({ metadata, theme })).svg);
      const badges = [...svg.querySelectorAll('[data-badge="linkedProcess"]')];
      // The event's chip is the icon alone.
      expect(badges.map((badge) => badge.querySelector("text")?.textContent)).toEqual([
        undefined,
        "Prüfen",
      ]);
      for (const badge of badges) {
        expect(badge.querySelector("rect")?.getAttribute("fill")).toBe(
          EXPORT_THEMES[theme].surface,
        );
        expect(badge.querySelector("svg")).not.toBeNull();
      }
      expect([...svg.querySelectorAll("text")].map((text) => text.textContent)).toContain(
        "verknüpfter Prozess",
      );
    });
  }

  test("a changed linked process is another picture: the captured handle is no longer current", async () => {
    const ref = createRef<BpmnViewHandle>();
    const angebot = o2cTasks.Task_Angebot;
    if (angebot === undefined) throw new Error("no Task_Angebot");
    const tasks = (label: string) => ({
      ...o2cTasks,
      Task_Angebot: { ...angebot, linkedProcess: { label } },
    });
    const view = await renderBpmnView({ xml: orderToCashXml, tasks: tasks("Prüfen"), ref });
    const captured = handle(ref);
    await view.rerender({ xml: orderToCashXml, tasks: tasks("Prüfen"), ref });
    expect(ref.current).toBe(captured);
    await view.rerender({ xml: orderToCashXml, tasks: tasks("Ware prüfen"), ref });
    expect(ref.current).not.toBe(captured);
  });

  test("rejects a captured handle when only badge metadata changes during own saveSVG", async () => {
    const ref = createRef<BpmnViewHandle>();
    const props = { xml: orderToCashXml, tasks: o2cTasks, ref };
    const view = await renderBpmnView(props);
    controlledGeometry();
    const pending = deferred<void>();
    const own = view.viewer.saveSVG.bind(view.viewer);
    vi.spyOn(view.viewer, "saveSVG").mockImplementationOnce(async () => {
      const saved = await own();
      await pending.promise;
      return saved;
    });
    const captured = handle(ref);
    const result = captured.saveSVG({ metadata, theme: "light" });
    const rejection = expect(result).rejects.toThrow("source changed");
    await view.rerender({
      ...props,
      tasks: {
        ...o2cTasks,
        Task_Angebot: { mapped: true, systems: [{ label: "New ERP" }], data: [] },
      },
    });
    expect(ref.current).not.toBe(captured);
    pending.resolve();
    await rejection;
  });

  test("invalidates readiness immediately for a different XML and after failed import", async () => {
    const ref = createRef<BpmnViewHandle>();
    const view = await renderBpmnView({ xml: orderToCashXml, ref });
    const captured = handle(ref);
    await view.rerender({ xml: "<invalid>", ref });
    expect(ref.current).toBeNull();
    await expect(captured.saveSVG({ metadata, theme: "light" })).rejects.toThrow("no longer ready");
  });

  test("the pinned library restores its temporary outline class when measuring throws", async () => {
    const ref = createRef<BpmnViewHandle>();
    const view = await renderBpmnView({ xml: orderToCashXml, ref });
    const before = view.container.innerHTML;
    const failure = new Error("controlled getBBox failure");
    vi.spyOn(
      SVGElement.prototype as SVGElement & { getBBox(): DOMRect },
      "getBBox",
    ).mockImplementation(() => {
      throw failure;
    });
    await expect(handle(ref).saveSVG({ metadata, theme: "light" })).rejects.toBe(failure);
    expect(view.container.innerHTML).toBe(before);
    expect(view.container.querySelector(".djs-outline-hidden")).toBeNull();
  });

  test("does not return mixed planes when navigation changes while own saveSVG is held", async () => {
    const ref = createRef<BpmnViewHandle>();
    const view = await renderBpmnView({ xml: orderToCashXml, ref });
    const pending = deferred<void>();
    const own = view.viewer.saveSVG.bind(view.viewer);
    vi.spyOn(view.viewer, "saveSVG").mockImplementationOnce(async () => {
      const saved = await own();
      await pending.promise;
      return saved;
    });
    const result = handle(ref).saveSVG({ metadata, theme: "light" });
    const rejection = expect(result).rejects.toThrow("source changed");
    vi.spyOn(view.viewer.get<CanvasService>("canvas"), "getRootElement").mockReturnValue({});
    pending.resolve();
    await rejection;
  });
});

const wrap = (content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80">${content}</svg>`;
describe("BPMN SVG external-resource boundary", () => {
  for (const content of [
    "<script>alert(1)</script>",
    "<foreignObject><div/></foreignObject>",
    '<image href="https://example.test/image"/>',
    '<path fill="url(https://example.test/paint)"/>',
    "<path stroke=\"url('https://example.test/paint')\"/>",
    '<g style="filter:url(https://example.test/filter)"/>',
    '<use href="https://example.test/a.svg#x"/>',
    '<g onload="alert(1)"/>',
    String.raw`<path fill="u\72l(https://example.test/paint)"/>`,
    '<a href="https://example.test/">x</a>',
    '<style>@import "https://example.test/a";</style>',
  ])
    test(`refuses ${content}`, () => {
      expect(() => prepareExportSvg(parseExportSvg(wrap(content)), EXPORT_THEMES.light)).toThrow();
    });
  test("refuses DTD/entities and unresolved tokens; retains local marker vectors", () => {
    expect(() => parseExportSvg(`<!DOCTYPE svg [<!ENTITY x "a">]>${wrap("")}`)).toThrow("DTD");
    expect(() =>
      prepareExportSvg(parseExportSvg(wrap('<path fill="var(--foreign)"/>')), EXPORT_THEMES.light),
    ).toThrow("Unresolved");
    expect(() =>
      prepareExportSvg(
        parseExportSvg(
          wrap(
            '<defs><marker id="x"><path d="M0 0L2 2"/></marker></defs><path marker-end="url(#x)"/>',
          ),
        ),
        EXPORT_THEMES.dark,
      ),
    ).not.toThrow();
  });
});

test("badge coordinates cancel pan/zoom, retain token color and clip only the shown chip", () => {
  const source = document.createElement("div");
  const chip = document.createElement("span");
  chip.className = "bg-accent-tint text-accent truncate font-semibold";
  chip.style.fontSize = "12px";
  chip.textContent = "CRM";
  source.append(chip);
  document.body.append(source);
  let pan = 0;
  vi.spyOn(source, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 100 + pan, y: 80 + pan, width: 200, height: 160 }),
  );
  vi.spyOn(chip, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: 110 + pan, y: 40 + pan, width: 100, height: 32 }),
  );
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => DOMRect.fromRect({ x: 122 + pan, y: 40 + pan, width: 50, height: 32 }),
  });
  try {
    const capture = () =>
      vectorDecoration(
        source,
        parseExportSvg(wrap("")).ownerDocument,
        EXPORT_THEMES.light,
        { x: 200, y: 100, scale: 2 },
        "test",
      );
    const first = capture();
    expect(first.bounds).toEqual({ x: 205, y: 80, width: 50, height: 16 });
    expect(first.node.querySelector("text")?.getAttribute("x")).toBe("211");
    expect(first.node.querySelector("text")?.getAttribute("y")).toBe("91.6");
    expect(first.node.querySelector("text")?.textContent).toBe("CRM");
    expect(first.node.querySelector("text")?.getAttribute("fill")).toBe(EXPORT_THEMES.light.accent);
    const original = new XMLSerializer().serializeToString(first.node);
    pan = 500;
    expect(new XMLSerializer().serializeToString(capture().node)).toBe(original);
  } finally {
    source.remove();
  }
});

test("local SVG IDs are deterministic, unique and cannot alias another decoration", () => {
  const svg = parseExportSvg(
    wrap(
      '<defs><marker id="random-17"><path d="M0 0L1 1"/></marker></defs><path marker-end="url(#random-17)"/>',
    ),
  );
  canonicalizeSvgIds(svg);
  expect(svg.querySelector("marker")?.id).toBe("c4v-vector-0");
  expect(svg.querySelector("svg > path")?.getAttribute("marker-end")).toBe("url(#c4v-vector-0)");
  expect(() => canonicalizeSvgIds(parseExportSvg(wrap('<g id="x"/><g id="x"/>')))).toThrow(
    "Duplicate",
  );
  expect(() => canonicalizeSvgIds(parseExportSvg(wrap('<use href="#absent"/>')))).toThrow(
    "Missing",
  );
});

test("retains the actual wrapped legend lines rather than flattening their text", () => {
  const source = document.createElement("div");
  source.className = "text-text-3";
  source.style.fontSize = "12px";
  source.textContent = "ABCD";
  document.body.append(source);
  vi.spyOn(source, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width: 20, height: 32 }),
  );
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [
      DOMRect.fromRect({ width: 20, height: 16 }),
      DOMRect.fromRect({ y: 16, width: 20, height: 16 }),
    ],
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: function (this: Range) {
      return DOMRect.fromRect({
        x: (this.startOffset % 2) * 10,
        y: this.startOffset < 2 ? 0 : 16,
        width: 10,
        height: 16,
      });
    },
  });
  try {
    const result = vectorDecoration(
      source,
      parseExportSvg(wrap("")).ownerDocument,
      EXPORT_THEMES.light,
      { x: 0, y: 0, scale: 1 },
      "wrapped",
    );
    expect([...result.node.querySelectorAll("text")].map((text) => text.textContent)).toEqual([
      "AB",
      "CD",
    ]);
    expect([...result.node.querySelectorAll("text")].map((text) => text.getAttribute("y"))).toEqual(
      ["11.6", "27.6"],
    );
  } finally {
    source.remove();
  }
});

test("refuses excessive SVG nodes before allocating a DOM tree", () => {
  const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
  expect(() => parseExportSvg(wrap("<g/>".repeat(200_000)))).toThrow("too many elements");
  expect(parse).not.toHaveBeenCalled();
});

test("skipped chips leave no room in the export: the row reads as without them (#425, #561)", () => {
  /** A findings row of 100 px, with so many skipped chips first: a comment's, a document's. */
  const capture = (chips: 0 | 1 | 2) => {
    const source = document.createElement("div");
    const row = document.createElement("div");
    row.className = "flex overflow-hidden";
    const finding = document.createElement("span");
    finding.className = "bg-accent-tint text-accent truncate";
    finding.dataset.severity = "warning";
    finding.style.fontSize = "12px";
    finding.textContent = "Medienbruch";
    const boxes = new Map<Element, DOMRect>([
      [source, DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 16 })],
      [row, DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 16 })],
    ]);
    // The label is 80 px with 6 px padding: it fits in 92 px, not in the 70 px beside the chip.
    let label = DOMRect.fromRect({ x: 6, y: 0, width: 80, height: 16 });
    if (chips > 0) {
      // 30 px together with the gaps, one chip or two.
      for (let index = 0; index < chips; index++) {
        const chip = document.createElement("span");
        chip.className = "bg-accent-tint";
        chip.dataset.exportSkip = "";
        chip.textContent = "2";
        row.append(chip);
        const width = 30 / chips;
        boxes.set(chip, DOMRect.fromRect({ x: index * width, y: 0, width: width - 4, height: 16 }));
      }
      boxes.set(finding, DOMRect.fromRect({ x: 30, y: 0, width: 70, height: 16 }));
      label = DOMRect.fromRect({ x: 36, y: 0, width: 80, height: 16 });
    } else boxes.set(finding, DOMRect.fromRect({ x: 0, y: 0, width: 92, height: 16 }));
    row.append(finding);
    source.append(row);
    document.body.append(source);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return boxes.get(this) ?? DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => label,
    });
    try {
      const { node } = vectorDecoration(
        source,
        parseExportSvg(wrap("")).ownerDocument,
        EXPORT_THEMES.light,
        { x: 0, y: 0, scale: 1 },
        "row",
      );
      const badge = node.querySelector('[data-badge="warning"] > rect');
      const text = node.querySelector("text");
      return [badge?.getAttribute("x"), badge?.getAttribute("width"), text?.getAttribute("x")];
    } finally {
      source.remove();
      vi.restoreAllMocks();
    }
  };
  const without = capture(0);
  expect(without).toEqual(["0", "92", "6"]);
  expect(capture(1)).toEqual(without);
  expect(capture(2)).toEqual(without);
});
