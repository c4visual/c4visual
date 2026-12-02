import { readdirSync, readFileSync } from "node:fs";
import { merge, runRules } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { buildPartialModels, type LinkedWorkspace, linkWorkspace } from "../src/index.js";
import { compactRanges } from "./build-helpers.js";

// The builder on the golden fixture (root CLAUDE.md): one snapshot per example file, and the
// merge of all partial models. Ranges are written `line:character-line:character` (zero-based)
// to keep the snapshots readable. The full compile (BPMN, all rules) is the engine's golden test.
const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
const sources: [string, string][] = readdirSync(workspace, { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith(".c4v"))
  .sort()
  .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]);
// Linked in `beforeAll`: a link at collection time would fail the whole file, outside
// every test and hook timeout. The snapshot cases are named by the source files, before the link.
let linked: LinkedWorkspace;
let partials: ReturnType<typeof buildPartialModels> = [];
beforeAll(async () => {
  linked = await linkWorkspace(sources);
  partials = buildPartialModels(linked);
});

describe("examples/muster-fertigung: builder", () => {
  test("links cleanly and yields one partial model per file", () => {
    expect(linked.diagnostics).toEqual([]);
    expect(partials.map((partial) => partial.file)).toEqual(sources.map(([file]) => file));
  });

  // `$file`, not `%s`: the snapshot names are the whole paths (`%s` cuts long ones).
  test.each(sources.map(([file]) => ({ file })))("$file", ({ file }) => {
    const partial = partials.find((candidate) => candidate.file === file);
    if (partial === undefined) throw new Error(`no partial model of ${file}`);
    expect(compactRanges(partial)).toMatchSnapshot();
  });

  test("the merge of all partial models reports nothing", () => {
    const { model, diagnostics } = merge(partials);
    expect(diagnostics).toEqual([]);
    expect(Object.keys(model.elements)).toHaveLength(
      partials.reduce((count, partial) => count + partial.elements.length, 0),
    );
  });

  test("the model rules see the defaults and the implicit groups of the README", () => {
    const { model } = merge(partials);
    // No master-data group lacks a leading system (Arbeitsplan and Lieferantenstamm are implicit
    // groups), no internal system lacks an owner (local ones default to their department), and the
    // three local elements await review.
    const findings = runRules(model)
      .filter((d) =>
        ["C4V-MD-001", "C4V-MD-002", "C4V-MD-005", "C4V-SYS-001", "C4V-LOC-001"].includes(d.code),
      )
      .map((d) => `${d.code} ${d.target}`);
    expect(findings.sort()).toEqual([
      "C4V-LOC-001 element:einkauf.lieferantenbewertung",
      "C4V-LOC-001 element:produktion.schichtplan",
      "C4V-LOC-001 interface:einkauf.erp_bewertung",
    ]);
  });
});
