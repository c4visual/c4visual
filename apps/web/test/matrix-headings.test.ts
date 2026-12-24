// A matrix heading breaks only between its words (at a space or after a
// hyphen written in the name), never inside a word, and shows „…“ only when its name needs a third
// line; a column is at least as wide as its heading's longest word (and the chevron with the first
// word), and wide enough for two lines up to `HEAD_TEXT_MAX`. Checked with the IBM Plex text
// widths on every heading of the demo company's three matrices, in German and English: jsdom has
// no layout, the PR's screenshots show the same headings in Chromium.

import { compile } from "@c4visual/engine";
import { type LocaleResources, locales, resources } from "@c4visual/i18n";
import type { ElementKey } from "@c4visual/model";
import {
  deriveBusMatrix,
  deriveMasterDataMatrix,
  deriveProcessSystemMatrix,
  foldMasterDataMatrix,
  textWidth,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { firstColumnNeed } from "../src/features/masterdata/matrix-axes";
import {
  CHEVRON_ROOM,
  type ColumnNeed,
  HEAD_PADDING,
  HEAD_PADDING_COMPACT,
  HEAD_TEXT_MAX,
  headingLines,
  headingNeed,
  headingTextWidth,
  headingWords,
  MATRIX_COLUMN_MIN,
  type MatrixColumnNeeds,
  type MatrixColumnPlan,
  planMatrixColumns,
  shareColumns,
} from "../src/features/masterdata/matrix-headings";
import { dataOwnershipDefaultRows } from "../src/features/masterdata/matrix-table";

const PREFIX = "../../../examples/demo-company/";

const raw = import.meta.glob<string>(
  [
    "../../../examples/demo-company/**/*.c4v",
    "../../../examples/demo-company/**/*.bpmn",
    "../../../examples/demo-company/c4visual.json",
  ],
  { query: "?raw", import: "default", eager: true },
);

const DEMO_FILES: ReadonlyMap<string, string> = new Map(
  Object.entries(raw)
    .map(([path, content]) => [path.slice(PREFIX.length), content] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
);

// Compiled once while this file loads, so no test spends its timeout on it.
const demo = await compile(DEMO_FILES);

/** The width the planner gives a column with this heading when the table has no room to share. */
function columnWidth(text: string, first = 0): number {
  const plan = planMatrixColumns(0, {
    first: { wide: 0, narrow: 0 },
    columns: [headingNeed([text], first)],
  });
  return plan.widths[0] ?? 0;
}

/** A heading text and the room a chevron takes before it. */
interface Heading {
  readonly text: string;
  readonly first: number;
}

/** Every column heading of the demo company's three matrices, both ways round, in `locale`. */
function demoHeadings(ui: LocaleResources["ui"]): readonly Heading[] {
  const { model, diagnostics } = demo;
  const name = (key: string) => model.elements[key as ElementKey]?.name ?? key;
  const plain = (text: string): Heading => ({ text, first: 0 });
  const ownership = deriveMasterDataMatrix(model, diagnostics);
  const objects = new Set(ownership.rows.map((row) => row.object));
  const foldable = new Set(
    ownership.rows.filter((row) => row.level === "group").map((row) => row.object),
  );
  const bus = deriveBusMatrix(model);
  const processes = deriveProcessSystemMatrix(model, { stepSequences: demo.stepSequences });
  return [
    // The Datenhoheitsmatrix: systems (objects down), objects with their chevron, groups.
    plain(ui.views.matrix.column.maintainedBy),
    plain(ui.views.matrix.wholeObject),
    ...ownership.systems.map((system) => plain(name(system))),
    ...[...objects].map((object) => ({
      text: name(object),
      first: foldable.has(object) ? CHEVRON_ROOM : 0,
    })),
    ...ownership.rows.filter((row) => row.level === "group").map((row) => plain(name(row.data))),
    // The Busmatrix: dimensions, records.
    plain(ui.views.table.busMatrix.column.site),
    plain(ui.views.table.busMatrix.column.legalEntity),
    plain(ui.views.table.busMatrix.column.time),
    ...bus.columns.filter((column) => column.startsWith("data:")).map((key) => plain(name(key))),
    ...bus.rows.map((row) => plain(row.name)),
    // „Prozesse × Systeme“: systems and „ohne IT“, processes.
    plain(ui.explore.processMatrix.column.withoutIt),
    ...processes.systems.map((system) => plain(name(system))),
    ...processes.rows.map((row) => plain(name(row.process))),
  ];
}

function width(text: string): number {
  return textWidth(text, 13, "semibold");
}

describe("a heading's words", () => {
  test("split at spaces and after a hyphen written in the name, never inside a word", () => {
    expect(headingWords("Kontakt- und Vertriebsdaten")).toEqual([
      { text: "Kontakt-", space: true },
      { text: "und", space: true },
      { text: "Vertriebsdaten", space: false },
    ]);
    expect(headingWords("E-Rechnungs-Eingang").map((word) => word.text)).toEqual([
      "E-",
      "Rechnungs-",
      "Eingang",
    ]);
    // A hyphen before a digit or a space is no break.
    expect(headingWords("5-Achs-Fräszentrum").map((word) => word.text)).toEqual([
      "5-Achs-",
      "Fräszentrum",
    ]);
    expect(headingWords("Materialstamm")).toEqual([{ text: "Materialstamm", space: false }]);
  });

  test("the lines break between words; a word that does not fit starts the next line", () => {
    const room = Math.ceil(width("Preisliste und"));
    expect(headingLines("Preisliste und Konditionen", room)).toEqual([
      "Preisliste und",
      "Konditionen",
    ]);
    expect(headingLines("Kaufmännische Daten", 96)).toEqual(["Kaufmännische", "Daten"]);
    // The chevron takes room on the first line only.
    expect(
      headingLines("Mitarbeiterstamm", Math.ceil(width("Mitarbeiterstamm")), CHEVRON_ROOM),
    ).toHaveLength(1);
  });
});

describe("a column's width", () => {
  test("its longest word, the chevron with the first word, at least 96px", () => {
    expect(columnWidth("ERP")).toBe(MATRIX_COLUMN_MIN);
    const long = columnWidth("Zahlungsverkehrssoftware");
    expect(long).toBe(Math.ceil(width("Zahlungsverkehrssoftware")) + HEAD_PADDING);
    expect(columnWidth("Mitarbeiterstamm", CHEVRON_ROOM)).toBe(
      Math.max(
        MATRIX_COLUMN_MIN,
        Math.ceil(width("Mitarbeiterstamm") + CHEVRON_ROOM) + HEAD_PADDING,
      ),
    );
  });

  test("wide enough for two lines up to HEAD_TEXT_MAX; a longer name keeps that and ends in „…“", () => {
    const text = "Angebot konfigurieren und kalkulieren";
    const room = headingTextWidth(text);
    expect(headingLines(text, room)).toHaveLength(2);
    expect(headingLines(text, room - 1).length).toBeGreaterThan(2);
    const endless = "Ein sehr langer Name mit sehr vielen kurzen Wörtern die nie aufhören wollen";
    expect(headingTextWidth(endless)).toBe(HEAD_TEXT_MAX);
    expect(headingLines(endless, HEAD_TEXT_MAX).length).toBeGreaterThan(2);
  });

  test("the columns share the room as equally as their minimums allow, else keep them", () => {
    expect(shareColumns(400, [96, 96, 96, 96])).toEqual([100, 100, 100, 100]);
    expect(shareColumns(400, [96, 180, 96])).toEqual([110, 180, 110]);
    expect(shareColumns(300, [96, 180, 96])).toEqual([96, 180, 96]);
    expect(shareColumns(0, [120, 96])).toEqual([120, 96]);
  });
});

describe("the demo company's matrix headings", () => {
  for (const locale of locales) {
    test(`never break inside a word and never need „…“ (${locale})`, () => {
      const headings = demoHeadings(resources[locale].ui);
      expect(headings.length).toBeGreaterThan(80);
      for (const { text, first } of headings) {
        const column = columnWidth(text, first);
        const room = column - HEAD_PADDING;
        // Every word fits a line, the first beside the chevron: nothing breaks inside a word.
        const words = headingWords(text);
        for (const word of words) expect(width(word.text), text).toBeLessThanOrEqual(room);
        expect(first + width(words[0]?.text ?? ""), text).toBeLessThanOrEqual(room);
        // Two lines between words suffice, so no „…“; a wider column needs no more lines.
        expect(headingLines(text, room, first).length, text).toBeLessThanOrEqual(2);
        expect(headingLines(text, room + 120, first).length, text).toBeLessThanOrEqual(2);
      }
    });
  }

  test("the demo company's long column names keep their words", () => {
    const shown = new Set(demoHeadings(resources.de.ui).map((heading) => heading.text));
    for (const name of [
      "Materialstamm",
      "Mitarbeiterstamm",
      "Kaufmännische Daten",
      "Lieferantenstamm",
      "Preisliste und Konditionen",
      "Kontakt- und Vertriebsdaten",
    ]) {
      expect(shown.has(name), name).toBe(true);
      expect(headingLines(name, headingTextWidth(name, CHEVRON_ROOM), CHEVRON_ROOM).join(" ")).toBe(
        name,
      );
    }
  });
});

// before a matrix scrolls sideways, the cells' padding, the first column and the two-line
// fit give up room, in that order; a real overflow still scrolls, at the unshrunk widths.
describe("the column planner", () => {
  const ten = (need: ColumnNeed) => Array.from({ length: 10 }, () => need);
  const needs = (columns: readonly ColumnNeed[]): MatrixColumnNeeds => ({
    first: { wide: 144, narrow: 100 },
    columns,
  });
  const total = (plan: MatrixColumnPlan) =>
    plan.first + (plan.text ?? 0) + plan.widths.reduce((sum, width) => sum + width, 0);

  test("columns that fit keep their padding and share the room", () => {
    const plan = planMatrixColumns(1600, needs(ten({ wide: 100, narrow: 80 })));
    expect(plan).toMatchObject({ shrink: "none", padding: HEAD_PADDING, first: 160 });
    expect(plan.minimum).toBe(160 + 10 * 116);
    expect(total(plan)).toBe(1600);
    // An unknown room (jsdom): the widest minimums.
    expect(planMatrixColumns(0, needs(ten({ wide: 100, narrow: 80 })))).toMatchObject({
      shrink: "none",
      padding: HEAD_PADDING,
      widths: Array.from({ length: 10 }, () => 116),
    });
  });

  test("a small overflow: first the padding, 2px at a time, only as far as needed", () => {
    // 1320px at 16px padding, 1298 at 14, 1276 at 12, 1254 at 10.
    const plan = planMatrixColumns(1270, needs(ten({ wide: 100, narrow: 80 })));
    expect(plan).toMatchObject({ shrink: "padding", padding: 10, first: 154 });
    expect(plan.minimum).toBe(1254);
    expect(plan.minimum).toBeLessThanOrEqual(1270);
  });

  test("then the first column, down to its longest name on one line", () => {
    // At 8px padding 1232px; the first column gives up to 44px of its 144.
    const plan = planMatrixColumns(1200, needs(ten({ wide: 100, narrow: 80 })));
    expect(plan).toMatchObject({ shrink: "first", padding: HEAD_PADDING_COMPACT, first: 120 });
    expect(plan.minimum).toBe(1200);
  });

  test("then the two-line fit, the widest headings first, never below their words", () => {
    const columns = [
      ...ten({ wide: 100, narrow: 90 }),
      { wide: 200, narrow: 120 },
      { wide: 180, narrow: 150 },
    ];
    // With the first column at its 100px and 8px padding: 1584px with two lines everywhere,
    // 1374px at the words alone. In 1480px every heading's text gets at most 126px.
    const plan = planMatrixColumns(1480, needs(columns));
    expect(plan.shrink).toBe("words");
    expect(plan.first).toBe(108);
    // The widest gave first: the short ones keep their two lines, the long one its words.
    expect(plan.widths).toEqual([...Array.from({ length: 10 }, () => 108), 134, 158]);
    expect(plan.minimum).toBe(1480);
    const narrowest = columns.map((need) => Math.max(MATRIX_COLUMN_MIN, need.narrow + 8));
    plan.widths.forEach((width, index) => {
      expect(width).toBeGreaterThanOrEqual(narrowest[index] ?? 0);
    });
    // Tighter, the short ones give too, never below their words.
    const tight = planMatrixColumns(1400, needs(columns));
    expect(tight.shrink).toBe("words");
    expect(tight.minimum).toBeLessThanOrEqual(1400);
    tight.widths.forEach((width, index) => {
      expect(width).toBeGreaterThanOrEqual(narrowest[index] ?? 0);
    });
    expect(total(tight)).toBeLessThanOrEqual(1400);
  });

  test("a real overflow still scrolls, unshrunk", () => {
    const columns = ten({ wide: 200, narrow: 150 });
    // At its least 108 + 10 × 158 = 1688px: 1600px is a real overflow.
    const plan = planMatrixColumns(1600, needs(columns));
    expect(plan.shrink).toBe("scroll");
    expect(plan.padding).toBe(HEAD_PADDING);
    expect(plan.first).toBe(160);
    expect(plan.widths).toEqual(Array.from({ length: 10 }, () => 216));
    expect(plan.minimum).toBe(160 + 10 * 216);
    // 1688px: it fits at the words alone.
    expect(planMatrixColumns(1688, needs(columns))).toMatchObject({
      shrink: "words",
      minimum: 1688,
    });
  });

  test("a heading over columns keeps them as wide as it needs at every step", () => {
    const spanned: MatrixColumnNeeds = {
      first: { wide: 144, narrow: 100 },
      columns: [
        { wide: 60, narrow: 60 },
        { wide: 60, narrow: 60 },
        ...ten({ wide: 100, narrow: 90 }),
      ],
      spans: [{ start: 0, span: 2, wide: 260, narrow: 200 }],
    };
    // 1596px unshrunk, 1500 at 8px padding, 1456 with the first column at 100, 1296 at the words.
    const steps = [
      [3000, "none"],
      [1560, "padding"],
      [1480, "first"],
      [1400, "words"],
      [1200, "scroll"],
    ] as const;
    for (const [room, shrink] of steps) {
      const plan = planMatrixColumns(room, spanned);
      expect(plan.shrink, String(room)).toBe(shrink);
      const text = shrink === "words" ? 200 : 260;
      expect((plan.widths[0] ?? 0) + (plan.widths[1] ?? 0), String(room)).toBeGreaterThanOrEqual(
        text + plan.padding,
      );
    }
  });
});

describe("the demo company's Datenhoheitsmatrix at 2000×975, the menu folded", () => {
  // The scroller's content width 1855px, the columns' minimum 1931px: unshrunk, the table would
  // scroll sideways by 76px and cut „Werkzeugstamm“.
  const ROOM = 1855;
  const { model, diagnostics } = demo;
  const name = (key: string) => model.elements[key as ElementKey]?.name ?? key;
  const matrix = foldMasterDataMatrix(deriveMasterDataMatrix(model, diagnostics), new Set());
  const ui = resources.de.ui;
  const ownership: MatrixColumnNeeds = {
    first: firstColumnNeed(
      ui.views.matrix.column.system,
      matrix.systems.map((system) => ({ name: name(system) })),
    ),
    columns: matrix.rows.map((row) =>
      headingNeed([name(row.data)], row.fold === undefined ? 0 : CHEVRON_ROOM),
    ),
  };

  test("the objects are the columns, and at full padding they did not fit", () => {
    expect(dataOwnershipDefaultRows(matrix)).toBe("systems");
    expect(matrix.rows.length).toBe(15);
    expect(planMatrixColumns(0, ownership).minimum).toBeGreaterThan(ROOM);
  });

  test("now fits after shrinking: no horizontal scrollbar, every object column whole", () => {
    const plan = planMatrixColumns(ROOM, ownership);
    expect(["padding", "first"]).toContain(plan.shrink);
    expect(plan.minimum).toBeLessThanOrEqual(ROOM);
    // Every heading still on at most two lines between its words: the two-line fit stays.
    matrix.rows.forEach((row, index) => {
      const first = row.fold === undefined ? 0 : CHEVRON_ROOM;
      const room = (plan.widths[index] ?? 0) - plan.padding;
      expect(headingLines(name(row.data), room, first).length, name(row.data)).toBeLessThanOrEqual(
        2,
      );
    });
    expect(plan.first + plan.widths.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(
      ROOM,
    );
  });
});
