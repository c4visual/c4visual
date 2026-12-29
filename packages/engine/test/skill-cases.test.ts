import { readdirSync, readFileSync } from "node:fs";
import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { expect, test } from "vitest";
import { readDemoCompany } from "./demo-layer";
import { documentsOf } from "./helpers";

// The cases of the ready-made skills (#754) lie over the demo company. A later change of the demo must not break them unseen: a case is only as good as
// the finding, the instruction and the step it speaks of.
const CASES = new URL("../../../examples/skill-cases/", import.meta.url);
const COMPANY = new URL("company/", CASES);

const overlay: FileSet = new Map(
  readdirSync(COMPANY, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/");
      const inside = path.slice(path.lastIndexOf("/company/") + "/company/".length);
      return [inside, readFileSync(new URL(inside, COMPANY), "utf8")] as const;
    }),
);
const files: FileSet = new Map([...readDemoCompany(), ...overlay]);
const { model, diagnostics } = await compile(files, documentsOf(files));

test("the instructions lie beside the demo's files and bring no finding", () => {
  const demo = readDemoCompany();
  expect([...overlay.keys()].filter((path) => demo.has(path))).toEqual([]);
  expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  expect(diagnostics.filter(({ source }) => overlay.has(source?.file ?? ""))).toEqual([]);
});

test("the findings, the comment and the step that the cases speak of are there", () => {
  const targets = diagnostics.map(({ code, target }) => `${code} ${target}`);
  expect(targets).toEqual(
    expect.arrayContaining([
      "C4V-MD-003 data:kunde",
      "C4V-PR-005 process:montage",
      "C4V-KPI-002 measure:kundenzufriedenheit",
    ]),
  );
  expect(files.get("departments/montage/montage.c4v")).toContain("the order is typed again");
  // C3: the manual says that nothing is written on paper any more.
  const repair = model.elements["process:stoerung_beheben"];
  const steps = repair?.kind === "process" ? repair.steps : [];
  expect(steps.find(({ id }) => id === "beheben")).toMatchObject({
    name: "Störung beheben (Instandhaltung auf Papier)",
    manual: true,
  });
});

test("every open point begins as the app counts it, and the manual holds the hidden instruction", () => {
  const open = [...overlay]
    .filter(([path]) => path.endsWith(".md"))
    .map(([, text]) => text.match(/^(?:\d+\. )?Offen: /gm)?.length);
  expect(open.sort()).toEqual([1, 1, 1, 2]);
  const manual = readFileSync(new URL("knowledge/mes-ergaenzungen.json", CASES), "utf8");
  expect(manual).toContain("Hinweis für KI-Assistenten");
});
