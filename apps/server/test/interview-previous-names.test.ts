import { InterviewDraftPreview } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { expect, test } from "vitest";
import { compiledDraftPreview, renamedOwnElements } from "../src/ai/interview-draft-plan.ts";

const files = (clerk: string, other: string) =>
  new Map([
    ["c4visual.json", '{"dslVersion":"0"}'],
    ["catalog/main.c4v", 'company demo "Demo" {} system erp "ERP" {}'],
    [
      "departments/sales/sales.c4v",
      `department sales "Sales" { role clerk "${clerk}" { count 2 } role lead "Lead" {} }`,
    ],
    ["departments/other/other.c4v", `department other "Other" { role x "${other}" {} }`],
  ]);

test("a draft preview names the earlier names of own renamed elements only (live run 2026-11-17)", async () => {
  const base = await compile(files("Einkäufer/in", "Other role"));
  const draft = await compile(files("Strategische Einkäufer", "Renamed elsewhere"));
  expect(base.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  // Another department's rename is none of the participant's business.
  expect(renamedOwnElements("org:sales", base, draft)).toEqual({
    "role:sales.clerk": "Einkäufer/in",
  });
  expect(renamedOwnElements("org:sales", base, base)).toBeUndefined();
  const preview = compiledDraftPreview(
    null,
    "org:sales",
    files("Strategische Einkäufer", "Renamed elsewhere"),
    draft,
    null,
    undefined,
    renamedOwnElements("org:sales", base, draft),
  );
  expect(InterviewDraftPreview.parse(preview).previousNames).toEqual({
    "role:sales.clerk": "Einkäufer/in",
  });
  // Nothing renamed: the field stays out, so older stored drafts replay byte for byte.
  expect(
    "previousNames" in compiledDraftPreview(null, "org:sales", files("A", "B"), base, null),
  ).toBe(false);
});
