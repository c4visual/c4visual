import { INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { expect, test } from "vitest";
import { inheritedOrgNotes } from "../src/ai/briefing.ts";

// The org notes an interview receives along the org structure of `main` (ADR-0017, update
// 2026-12-12): the `partOf` ancestors from the top down, the department's sites and their legal
// entities, the company, its own note; each with its origin; the combined cap drops the farthest
// ancestors first. Pure: one compile, no server.

const compiled = await compile(
  new Map(
    Object.entries({
      "c4visual.json": '{"dslVersion":"0"}',
      "catalog/org.c4v": `company muster "Muster GmbH" {
  legalEntity mf_gmbh "Muster Fertigung GmbH"
  legalEntity mf_service "Muster Service GmbH"
  site werk_a "Werk A" { legalEntity mf_gmbh }
  site werk_b "Werk B" { legalEntity mf_service }
  site lager "Lager" { legalEntity mf_gmbh }
}`,
      "departments/gf/gf.c4v": 'department gf "Geschäftsführung" {}',
      "departments/produktion/produktion.c4v": 'department produktion "Produktion" { partOf gf }',
      "departments/montage/montage.c4v":
        'department montage "Montage" { partOf produktion\n sites werk_a, werk_b, lager }',
      "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {}',
    }),
  ),
);
const model = compiled.model;

const NOTES = {
  gf: "Kosten im Blick",
  produktion: "Schichtbetrieb",
  montage: "Taktzeiten",
  werk_a: "Altbau",
  werk_b: "Neubau",
  lager: "Hochregal",
  mf_gmbh: "Fertigung",
  mf_service: "Service",
  muster: "Übernahme im Sommer",
  vertrieb: "Angebote",
};

test("the model compiles without errors", () => {
  expect(compiled.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
});

test("ancestors from the top down, sites and their legal entities, the company, then its own", () => {
  expect(inheritedOrgNotes(model, "montage", NOTES)).toEqual([
    { origin: "parentDepartment", name: "Geschäftsführung", note: "Kosten im Blick" },
    { origin: "parentDepartment", name: "Produktion", note: "Schichtbetrieb" },
    { origin: "site", name: "Werk A", note: "Altbau" },
    { origin: "site", name: "Werk B", note: "Neubau" },
    { origin: "site", name: "Lager", note: "Hochregal" },
    // Each legal entity once, in the order of the sites.
    { origin: "legalEntity", name: "Muster Fertigung GmbH", note: "Fertigung" },
    { origin: "legalEntity", name: "Muster Service GmbH", note: "Service" },
    { origin: "company", name: "Muster GmbH", note: "Übernahme im Sommer" },
    { origin: "thisDepartment", name: "Montage", note: "Taktzeiten" },
  ]);
});

test("a top-level department without sites gets the company's note and its own; blanks are none", () => {
  expect(inheritedOrgNotes(model, "vertrieb", { ...NOTES, vertrieb: "  \n" })).toEqual([
    { origin: "company", name: "Muster GmbH", note: "Übernahme im Sommer" },
  ]);
  expect(inheritedOrgNotes(model, "produktion", { produktion: "  Schichtbetrieb\n" })).toEqual([
    { origin: "thisDepartment", name: "Produktion", note: "Schichtbetrieb" },
  ]);
  expect(inheritedOrgNotes(model, "produktion", {})).toEqual([]);
});

test("without a model, or for a department main does not declare, only the own note by its id", () => {
  expect(inheritedOrgNotes(null, "montage", NOTES)).toEqual([
    { origin: "thisDepartment", name: "montage", note: "Taktzeiten" },
  ]);
  expect(inheritedOrgNotes(model, "neu", { ...NOTES, neu: "Neu" })).toEqual([
    { origin: "thisDepartment", name: "neu", note: "Neu" },
  ]);
});

test("over the combined cap the farthest ancestors go first, then company, legal entities, sites", () => {
  const full = (letter: string) => letter.repeat(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES);
  const notes = {
    gf: full("g"),
    produktion: full("p"),
    montage: full("m"),
    werk_a: "Altbau",
    muster: full("c"),
  };
  // 4 full notes (8,000 bytes) plus the site's: Geschäftsführung, the farthest, goes.
  expect(inheritedOrgNotes(model, "montage", notes).map((note) => note.name)).toEqual([
    "Produktion",
    "Werk A",
    "Muster GmbH",
    "Montage",
  ]);
  // Every note full (9 × 2,000 bytes): both ancestors, then the company and both legal entities
  // go; the three sites stay beside the own note (4 × 2,000 bytes).
  const all = Object.fromEntries(Object.keys(NOTES).map((id) => [id, full(id.slice(0, 1))]));
  const kept = inheritedOrgNotes(model, "montage", all);
  expect(kept.map((note) => note.name)).toEqual(["Werk A", "Werk B", "Lager", "Montage"]);
  // One byte over: a legal entity goes before any site.
  const sites = { montage: full("m"), werk_a: full("a"), werk_b: full("b"), lager: full("l") };
  expect(
    inheritedOrgNotes(model, "montage", { ...sites, mf_gmbh: "x" }).map((note) => note.name),
  ).toEqual(["Werk A", "Werk B", "Lager", "Montage"]);
  // The own note always stays.
  expect(inheritedOrgNotes(model, "montage", { montage: full("m") })).toHaveLength(1);
});

test("a partOf cycle ends the walk", async () => {
  const cyclic = await compile(
    new Map(
      Object.entries({
        "c4visual.json": '{"dslVersion":"0"}',
        "catalog/org.c4v": 'company muster "Muster GmbH" {}',
        "departments/a/a.c4v": 'department a "A" { partOf b }',
        "departments/b/b.c4v": 'department b "B" { partOf a }',
      }),
    ),
  );
  expect(inheritedOrgNotes(cyclic.model, "a", { a: "eins", b: "zwei" })).toEqual([
    { origin: "parentDepartment", name: "B", note: "zwei" },
    { origin: "thisDepartment", name: "A", note: "eins" },
  ]);
});

test("a site named twice goes out and counts once (#428)", async () => {
  const twice = await compile(
    new Map(
      Object.entries({
        "c4visual.json": '{"dslVersion":"0"}',
        "catalog/org.c4v": 'company muster "Muster GmbH" {\n  site werk_a "Werk A"\n}',
        "departments/gf/gf.c4v": 'department gf "Geschäftsführung" {}',
        "departments/produktion/produktion.c4v": 'department produktion "Produktion" { partOf gf }',
        "departments/montage/montage.c4v":
          'department montage "Montage" { partOf produktion\n sites werk_a, werk_a }',
      }),
    ),
  );
  const full = (letter: string) => letter.repeat(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES);
  const notes = inheritedOrgNotes(twice.model, "montage", {
    werk_a: full("w"),
    produktion: full("p"),
    muster: full("c"),
    montage: full("m"),
  });
  expect(notes.filter(({ origin }) => origin === "site")).toHaveLength(1);
  expect(notes.map(({ name }) => name)).toContain("Produktion");
});
