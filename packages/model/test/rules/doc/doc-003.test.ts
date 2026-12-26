import { expect, test } from "vitest";
import { doc003 } from "../../../src/rules/doc/doc-003";
import { document, model } from "../../builders";
import { compact, proc } from "../vs/fixture";

const ARCHIVED = { properties: { lifecycle: "end_of_life" } };

test("C4V-DOC-003: a document describes an archived process or a step of one, once per process", () => {
  const company = model(
    proc("neu"),
    proc("alt", ARCHIVED),
    proc("aelter", ARCHIVED),
    proc("fremd", { department: "logistik", ...ARCHIVED }),
    document("vertrieb.a", {
      describes: [
        { target: "process:neu" },
        { target: "process:alt" },
        { target: "process:alt", step: "alt_schritt" },
        { target: "process:aelter", step: "fehlt" },
      ],
    }),
    // Another department's process relates nothing (C4V-REF-001).
    document("vertrieb.b", { describes: [{ target: "process:fremd" }] }),
  );
  const found = doc003.check(company);
  expect(compact(found)).toEqual([
    ["document:vertrieb.a", { document: "document:vertrieb.a", process: "process:aelter" }],
    ["document:vertrieb.a", { document: "document:vertrieb.a", process: "process:alt" }],
  ]);
  expect(found[0]?.severity).toBe("warning");
});
