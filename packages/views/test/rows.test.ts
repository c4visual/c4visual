import { describe, expect, test } from "vitest";
import { type RowEdge, type RowItem, topLevelRows } from "../src/layout/rows";

// The rows of a landscape's top-level items, on tiny hand-built item graphs; the
// example views are covered by test/layout-budget.test.ts (with the size budget).

const item = (id: string, band = 1): RowItem => ({ id, band });
const edge = (source: string, target: string, labelled = false): RowEdge => ({
  id: `${source}>${target}`,
  source,
  target,
  labelled,
});

/** Every edge between two items runs down the rows, as handed to ELK. */
function expectDownward(rows: ReturnType<typeof topLevelRows>, edges: readonly RowEdge[]): void {
  for (const e of edges.filter((candidate) => candidate.source !== candidate.target)) {
    const [from, to] = rows.turned.has(e.id) ? [e.target, e.source] : [e.source, e.target];
    expect(rows.rows.get(from) ?? 0, e.id).toBeLessThan(rows.rows.get(to) ?? 0);
  }
}

describe("rows of the top-level items", () => {
  // L3 of the ERP by department, Management: the IT holds the ERP.
  const items = [
    item("external", 0),
    item("vertrieb"),
    item("konstruktion"),
    item("it"),
    item("logistik"),
    item("produktion"),
    item("ot", 4),
  ];
  const edges = [
    edge("it", "external"), // the ERP sends the customer its documents
    edge("vertrieb", "it", true), // with a label
    edge("konstruktion", "it"), // text only, on demand
    edge("it", "logistik", true),
    edge("it", "produktion"),
    edge("ot", "it", true), // the shop floor reports back
  ];
  const rows = topLevelRows(items, edges);

  test("the external group shares the top row with the departments that only send", () => {
    expect(Object.fromEntries(rows.rows)).toEqual({
      external: 0,
      vertrieb: 0,
      konstruktion: 0,
      it: 1,
      logistik: 2,
      produktion: 2,
      ot: 3,
    });
  });

  test("edges against the rows are turned: into the external group, up from a lower band", () => {
    expect([...rows.turned].sort()).toEqual(["it>external", "ot>it"]);
    expectDownward(rows, edges);
  });

  test("an edge without a label gets one of no size where another edge between the rows has one", () => {
    // Konstruktion → IT and Kunde → IT beside Vertrieb → IT, IT → Produktion beside IT →
    // Logistik. The shop floor's edge runs over two rows: ELK finds a layer for its label.
    expect([...rows.spacers].sort()).toEqual(["it>external", "it>produktion", "konstruktion>it"]);
  });

  test("no labels between two rows: no spacers", () => {
    const plain = topLevelRows(
      [item("a"), item("b"), item("c")],
      [edge("a", "b"), edge("b", "c"), edge("a", "c")],
    );
    expect(Object.fromEntries(plain.rows)).toEqual({ a: 0, b: 1, c: 2 });
    expect(plain.spacers.size).toBe(0);
    expect(plain.turned.size).toBe(0);
  });

  test("an edge over more than one row gets no spacer", () => {
    const long = topLevelRows(
      [item("a"), item("b"), item("c")],
      [edge("a", "b", true), edge("b", "c"), edge("a", "c")],
    );
    expect(long.spacers.size).toBe(0);
  });
});

describe("bands and cycles", () => {
  test("ISA-95 bands lie below every org item and below each other, also without edges", () => {
    const rows = topLevelRows(
      [item("isa3", 3), item("isa4", 2), item("ot", 4), item("a"), item("b"), item("external", 0)],
      [edge("a", "b")],
    );
    expect(Object.fromEntries(rows.rows)).toEqual({
      a: 0,
      b: 1,
      external: 0,
      isa4: 2,
      isa3: 3,
      ot: 4,
    });
  });

  test("the external group stays in the top row although only others send to it", () => {
    const rows = topLevelRows(
      [item("external", 0), item("isa4", 2), item("isa3", 3)],
      [edge("isa3", "external"), edge("isa4", "isa3")],
    );
    expect(rows.rows.get("external")).toBe(0);
    expect(rows.rows.get("isa4")).toBe(0);
    expect(rows.rows.get("isa3")).toBe(1);
    expect([...rows.turned]).toEqual(["isa3>external"]);
  });

  test("a cycle within a band is broken: one edge is turned, every edge runs down", () => {
    // A department uses the ERP's module and gets an interface from the ERP; Vertrieb only sends.
    const edges = [
      edge("einkauf", "it"),
      edge("it", "einkauf", true),
      edge("vertrieb", "it"),
      edge("it", "logistik"),
    ];
    const rows = topLevelRows(
      [item("einkauf"), item("it"), item("logistik"), item("vertrieb")],
      edges,
    );
    expect(rows.turned.size).toBe(1);
    expectDownward(rows, edges);
    expect(rows.rows.get("vertrieb")).toBe(0);
  });

  test("a longer cycle: the item with the most outgoing edges goes first", () => {
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "a"), edge("a", "c"), edge("a", "d")];
    const rows = topLevelRows([item("a"), item("b"), item("c"), item("d")], edges);
    expect(rows.rows.get("a")).toBe(0);
    expect([...rows.turned]).toEqual(["c>a"]);
    expectDownward(rows, edges);
  });

  test("edges inside one item and to unknown items are left out", () => {
    const rows = topLevelRows(
      [item("a"), item("b")],
      [edge("a", "a"), edge("a", "x"), edge("b", "a")],
    );
    expect(Object.fromEntries(rows.rows)).toEqual({ a: 1, b: 0 });
    expect(rows.turned.size).toBe(0);
  });

  test("the same input gives the same rows", () => {
    const items = [item("c"), item("a"), item("b")];
    const edges = [edge("a", "b"), edge("b", "a"), edge("c", "a", true)];
    const one = topLevelRows(items, edges);
    const two = topLevelRows([...items].reverse(), [...edges].reverse());
    expect([...one.rows].sort()).toEqual([...two.rows].sort());
    expect([...one.turned].sort()).toEqual([...two.turned].sort());
    expect([...one.spacers].sort()).toEqual([...two.spacers].sort());
  });
});
