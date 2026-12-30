// Which documents say „Gilt in Ihrem Unternehmen“ (#825).
import { compile } from "@c4visual/engine";
import { type CompanyModel, documentFileOf, type ModelDocument } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import { applies } from "../src/features/documents/approval-mark";

let model: CompanyModel;
beforeAll(async () => {
  const documents = ["both", "old", "none"].map((id) =>
    documentFileOf(`departments/einkauf/${id}.md`, `# ${id}\n`),
  );
  const describes = { both: ["neu", "alt"], old: ["alt"], none: [] };
  const lines = Object.entries(describes).map(
    ([id, processes]) =>
      `  document ${id} "${id}" {\n    kind work_instruction\n    file "${id}.md"\n${processes.map((one) => `    describes ${one}\n`).join("")}  }\n`,
  );
  ({ model } = await compile(
    new Map([
      ["c4visual.json", '{ "dslVersion": "0" }\n'],
      ["catalog/catalog.c4v", 'company muster "Muster" {}\n'],
      [
        "departments/einkauf/einkauf.c4v",
        `department einkauf "Einkauf" {\n  process neu "Neu" {}\n  process alt "Alt" {\n    properties {\n      lifecycle "end_of_life"\n    }\n  }\n${lines.join("")}}\n`,
      ],
    ]),
    documents,
  ));
});

const APPROVED = { state: "approved", changed: false } as const;
const of = (id: string) => model.elements[`document:einkauf.${id}`] as ModelDocument;

test.each([
  ["one of a process in use beside an archived one", "both", true],
  ["one of archived processes only", "old", false],
  ["one of no process", "none", true],
])("%s: %s applies: %s", (_, id, expected) => {
  expect(applies("main", model, of(id), APPROVED)).toBe(expected);
});

test.each(["scenario/soll", "snapshot/alt", "proposal/7", "demo/main", "a".repeat(40)])(
  "nothing applies at %s",
  (ref) => expect(applies(ref, model, of("both"), APPROVED)).toBe(false),
);

test.each([
  ["taken over", { state: "taken-over", changed: false }],
  ["proposed", { state: "proposed", changed: false }],
  ["approved for another step", { state: "approved", changed: true }],
  ["only guessed to be approved", { state: "approved", changed: false, unsure: true }],
] as const)("a text that is %s does not apply", (_, state) => {
  expect(applies("main", model, of("both"), state)).toBe(false);
});
