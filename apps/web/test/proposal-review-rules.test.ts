import { resources } from "@c4visual/i18n";
import { type DiffValue, REFERENCE_FIELD_NAMES } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  closingEvent,
  deltaSourceRefs,
  fieldLabelParts,
  fieldNameKey,
  isSameNameRename,
  isTechnicalField,
  mergeCheck,
  mergeCommit,
  mergeReason,
  relationshipDetails,
  shownFields,
  shownValue,
  viewsRef,
} from "../src/features/proposals/proposal-review";
import { HEAD } from "./proposal-fixtures";
import {
  conflictReview,
  declinedDetail,
  errorReview,
  MERGE_BASE,
  MERGE_COMMIT,
  mergedDetail,
  mergedReview,
  proposalDetail,
  proposalReview,
  TARGET_HEAD,
} from "./proposal-review-fixtures";

describe("mergeCheck and mergeReason", () => {
  test("clean and without new errors: ready, no reason", () => {
    expect(mergeCheck(proposalReview())).toEqual({ state: "ready" });
    expect(mergeReason({ state: "ready" }, "main")).toBeUndefined();
  });

  test("a conflict counts its files", () => {
    const check = mergeCheck(conflictReview());
    expect(check).toEqual({ state: "conflict", files: 1 });
    expect(mergeReason(check, "main")).toEqual({
      key: "proposals.review.mergeReason.conflict",
      params: { target: "main" },
    });
  });

  test("new errors count only errors", () => {
    const check = mergeCheck(errorReview());
    expect(check).toEqual({ state: "errors", count: 1 });
    expect(mergeReason(check, "main")).toEqual({
      key: "proposals.review.mergeReason.errors",
      params: { target: "main", count: 1 },
    });
  });

  test("a missing target and a closed proposal", () => {
    expect(mergeCheck(proposalReview({ targetHead: null, mergeable: false }))).toEqual({
      state: "targetGone",
    });
    expect(mergeCheck(mergedReview())).toEqual({ state: "closed" });
  });
});

describe("the findings delta's source links", () => {
  test("a clean proposal's merge result has no ref: no links", () => {
    expect(deltaSourceRefs(proposalReview(), proposalDetail())).toBeUndefined();
  });

  test("head: the proposal head and the merge base", () => {
    expect(deltaSourceRefs(conflictReview(), proposalDetail())).toEqual({
      introduced: HEAD,
      resolved: MERGE_BASE,
    });
    // No common history: the fixed side is the empty tree, which no editor opens.
    expect(deltaSourceRefs({ ...conflictReview(), from: null }, proposalDetail())).toEqual({
      introduced: HEAD,
      resolved: undefined,
    });
  });

  test("merged: the merge commit and the target head it landed on", () => {
    expect(deltaSourceRefs(mergedReview(), mergedDetail())).toEqual({
      introduced: MERGE_COMMIT,
      resolved: TARGET_HEAD,
    });
  });
});

describe("the closed proposal", () => {
  test("views open the branch while open, the archived head once closed", () => {
    expect(viewsRef(proposalDetail())).toBe("proposal/10");
    expect(viewsRef(mergedDetail())).toBe(HEAD);
  });

  test("the merge commit and the closing event come from the timeline", () => {
    expect(mergeCommit(mergedDetail())).toBe(MERGE_COMMIT);
    expect(mergeCommit(proposalDetail())).toBeUndefined();
    // After a restore the server found the merge itself; an older server does not say which commit.
    const found = { type: "reconciled", at: "2026-12-01T09:00:00.000Z", by: null } as const;
    const events = (more: object) => ({ events: [{ ...found, ...more }] as never });
    expect(mergeCommit(events({ status: "merged", commit: MERGE_COMMIT }))).toBe(MERGE_COMMIT);
    expect(mergeCommit(events({ status: "merged" }))).toBeUndefined();
    expect(mergeCommit(events({ status: "declined" }))).toBeUndefined();
    expect(closingEvent(declinedDetail())?.type).toBe("declined");
    expect(closingEvent(proposalDetail())).toBeUndefined();
  });
});

describe("field lines", () => {
  test("labels: fields, steps, lanes and properties", () => {
    expect(fieldLabelParts(["count"])).toEqual([{ kind: "field", name: "count" }]);
    expect(fieldLabelParts(["steps", "Task_check#2", "system"])).toEqual([
      { kind: "step", id: "Task_check#2" },
      { kind: "field", name: "system" },
    ]);
    expect(fieldLabelParts(["lanes", "Lane_1", "performer"])).toEqual([
      { kind: "lane", id: "Lane_1" },
      { kind: "field", name: "performer" },
    ]);
    expect(fieldLabelParts(["properties", "lifecycle"])).toEqual([
      { kind: "property", key: "lifecycle" },
    ]);
    expect(fieldNameKey("count")).toBe("explore.element.fact.count");
    expect(fieldNameKey("description")).toBe("proposals.review.field.description");
    expect(fieldNameKey("somethingNew")).toBeUndefined();
    // A renamed element's key change (`diff` with `renamedKeys`).
    expect(fieldNameKey("key")).toBe("proposals.review.field.key");
  });

  test("a step's linked process has a label in both languages and shows by name (spec 1.5)", () => {
    expect(fieldNameKey("calls")).toBe("proposals.review.field.calls");
    expect(resources.de.ui.proposals.review.field.calls).toBe("Verknüpfter Prozess");
    expect(resources.en.ui.proposals.review.field.calls).toBe("Linked process");
    expect(shownValue("process:ware_pruefen", "process", ["steps", "pruefen", "calls"])).toEqual({
      kind: "element",
      key: "process:ware_pruefen",
    });
  });

  test("a formula reads as its text, not as JSON", () => {
    const formula: DiffValue = {
      operands: [{ measure: "measure:umsatz" }, { number: "100" }],
      operators: ["*"],
    };
    expect(shownValue(formula, "measure", ["formula"])).toEqual({
      kind: "text",
      text: "umsatz * 100",
    });
  });

  test("every reference field of the model's diff reads as an element, under a label", () => {
    // One list, the model's: a field `diff` follows renames through shows its keys by name here.
    expect(REFERENCE_FIELD_NAMES.length).toBeGreaterThan(20);
    for (const name of REFERENCE_FIELD_NAMES) {
      expect(shownValue("element:plm", "system", [name]), name).toEqual({
        kind: "element",
        key: "element:plm",
      });
      expect(shownValue("element:plm", "process", ["steps", "Task_1", name]), name).toEqual({
        kind: "element",
        key: "element:plm",
      });
      // Free text in such a field stays text, and so does a property of the same name.
      expect(shownValue("PLM", "system", [name]), name).toEqual({ kind: "text", text: "PLM" });
      expect(shownValue("element:plm", "system", ["properties", name]), name).toEqual({
        kind: "text",
        text: "element:plm",
      });
      expect(fieldNameKey(name), name).toBeDefined();
    }
    // No reference: free text and identity fields.
    for (const name of ["description", "name", "purpose", "label", "id", "vendor"]) {
      expect(REFERENCE_FIELD_NAMES, name).not.toContain(name);
      expect(shownValue("element:plm", "system", [name]), name).toEqual({
        kind: "text",
        text: "element:plm",
      });
    }
  });

  test("a renamed element's key change shows both keys as elements", () => {
    expect(shownValue("element:plm", "system", ["key"])).toEqual({
      kind: "element",
      key: "element:plm",
    });
    // Only the top-level key change: a property or a step field named key stays text.
    expect(shownValue("element:plm", "system", ["properties", "key"])).toEqual({
      kind: "text",
      text: "element:plm",
    });
    expect(shownValue("not a key", "system", ["key"])).toEqual({ kind: "text", text: "not a key" });
  });

  test("a rename reads as an identifier change only when both keys share a name", () => {
    const names: Record<string, string> = {
      "element:plm": "PLM",
      "element:plm_system": "PLM",
      "element:teamcenter": "Teamcenter",
    };
    const name = (key: string) => names[key] ?? key;
    const rename = (after: string) =>
      ({ type: "value", path: ["key"], before: "element:plm", after }) as const;
    expect(isSameNameRename(rename("element:plm_system"), name)).toBe(true);
    expect(isSameNameRename(rename("element:teamcenter"), name)).toBe(false);
    // Only the top-level key change of a rename, never another field with equal values.
    expect(
      isSameNameRename(
        { type: "value", path: ["name"], before: "element:plm", after: "element:plm_system" },
        name,
      ),
    ).toBe(false);
    expect(
      isSameNameRename({ type: "value", path: ["key"], before: "PLM", after: "PLM" }, name),
    ).toBe(false);
  });

  test("relationships keep optional details audience-specific and unknown records retain their fallback", () => {
    const value = shownValue(
      { source: "element:erp.app", target: "element:erp.db", technology: "TCP" },
      "system",
      ["relationships"],
    );
    expect(value.kind).toBe("relationship");
    if (value.kind !== "relationship") throw new Error("no relationship value");
    expect(relationshipDetails(value, true)).toBe("TCP");
    expect(relationshipDetails(value, false)).toBeUndefined();
    expect(relationshipDetails({ ...value, label: "", technology: "" }, true)).toBeUndefined();
    expect(
      shownValue({ source: "not-a-key", target: "element:erp.db" }, "system", ["relationships"])
        .kind,
    ).toBe("record");
    expect(
      shownValue({ source: "element:erp.app", target: "element:erp.db" }, "system", [
        "properties",
        "custom",
      ]).kind,
    ).toBe("record");
  });

  test("values: element keys, enum keywords by kind, triggers, records", () => {
    expect(shownValue("element:crm", "role", ["uses"])).toEqual({
      kind: "element",
      key: "element:crm",
    });
    // A `uses` item is a `Usage` record: its target as an element, with the purpose.
    expect(shownValue({ target: "element:crm" }, "role", ["uses"])).toEqual({
      kind: "element",
      key: "element:crm",
    });
    expect(
      shownValue({ purpose: "Leads pflegen", target: "element:crm" }, "department", ["uses"]),
    ).toEqual({ kind: "element", key: "element:crm", purpose: "Leads pflegen" });
    // Relationships carry endpoints for the shared audience-aware renderer.
    expect(
      shownValue({ source: "element:erp.app", target: "element:erp.db" }, "system", [
        "relationships",
      ]),
    ).toEqual({
      kind: "relationship",
      source: "element:erp.app",
      target: "element:erp.db",
    });
    expect(shownValue("crm", "system", ["category"])).toEqual({
      kind: "enum",
      set: "systemCategory",
      value: "crm",
    });
    expect(shownValue("core", "process", ["category"])).toEqual({
      kind: "enum",
      set: "processCategory",
      value: "core",
    });
    expect(shownValue("periodic", "transactionData", ["snapshot"])).toEqual({
      kind: "enum",
      set: "snapshotKind",
      value: "periodic",
    });
    expect(shownValue("from", "column", ["history"])).toEqual({
      kind: "enum",
      set: "history",
      value: "from",
    });
    expect(shownValue("date", "table", ["tableKind"])).toEqual({
      kind: "enum",
      set: "tableKind",
      value: "date",
    });
    expect(shownValue(4, "system", ["level"])).toEqual({ kind: "enum", set: "level", value: 4 });
    expect(shownValue("Leads", "system", ["description"])).toEqual({ kind: "text", text: "Leads" });
    expect(shownValue(true, "interface", ["bidirectional"])).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(shownValue({ kind: "schedule", schedule: "nachts" }, "interface", ["trigger"])).toEqual({
      kind: "trigger",
      trigger: "schedule",
      schedule: "nachts",
    });
    expect(shownValue({ name: "Prüfen", reads: [] }, "process", ["steps", "s1"])).toEqual({
      kind: "record",
      name: "Prüfen",
      json: '{"name":"Prüfen","reads":[]}',
    });
  });
});

describe("the physical details of schemas, tables and columns", () => {
  test("database, dialect, landing, dbt model and datatype are Expert mode's lines only", () => {
    expect(isTechnicalField("schema", ["database"])).toBe(true);
    expect(isTechnicalField("schema", ["dialect"])).toBe(true);
    expect(isTechnicalField("schema", ["landing"])).toBe(true);
    expect(isTechnicalField("table", ["dbt"])).toBe(true);
    expect(isTechnicalField("column", ["datatype"])).toBe(true);
    // The same names elsewhere, and the business fields of the kinds, stay.
    expect(isTechnicalField("system", ["database"])).toBe(false);
    expect(isTechnicalField("table", ["holds"])).toBe(false);
    expect(isTechnicalField("column", ["maps"])).toBe(false);
    expect(isTechnicalField("column", [])).toBe(false);
    const fields = [{ path: ["datatype"] }, { path: ["maps"] }, { path: ["history"] }];
    expect(shownFields(fields, "column", true)).toEqual(fields);
    expect(shownFields(fields, "column", false)).toEqual([
      { path: ["maps"] },
      { path: ["history"] },
    ]);
  });
});
