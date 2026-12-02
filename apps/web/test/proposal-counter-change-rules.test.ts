// The rules of "Gegenänderung vorschlagen" without React: who sees it, the prefilled
// title and what a refused create or preview says.
import { describe, expect, test } from "vitest";
import {
  counterChangePreviewProblem,
  counterChangeProblem,
  counterChangeTitle,
  offersCounterChange,
} from "../src/features/proposals/counter-change";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";

describe("offersCounterChange", () => {
  test("a merged proposal, Experts and admins, Expert mode only", () => {
    const merged = { status: "merged" } as const;
    expect(offersCounterChange(merged, { role: "expert", audience: "expert" })).toBe(true);
    expect(offersCounterChange(merged, { role: "admin", audience: "expert" })).toBe(true);
    expect(offersCounterChange(merged, { role: "expert", audience: "keyuser" })).toBe(false);
    expect(offersCounterChange(merged, { role: "admin", audience: "management" })).toBe(false);
    expect(offersCounterChange(merged, { role: "keyuser", audience: "expert" })).toBe(false);
    for (const status of ["open", "declined", "withdrawn"] as const) {
      expect(offersCounterChange({ status }, { role: "admin", audience: "expert" })).toBe(false);
    }
  });
});

describe("counterChangeTitle", () => {
  const t = createI18n("de").t;
  test("names the original, cut to 120 characters; only the number while its title is redacted", () => {
    expect(counterChangeTitle({ number: 12, title: "ERP ablösen" }, t)).toBe(
      "Gegenänderung zu #12: ERP ablösen",
    );
    const long = counterChangeTitle({ number: 12, title: "x".repeat(120) }, t);
    expect(long).toHaveLength(120);
    expect(long.endsWith("…")).toBe(true);
    expect(counterChangeTitle({ number: 12, title: "[redacted]", redacted: ["title"] }, t)).toBe(
      "Gegenänderung zu #12",
    );
  });

  test("cut as every proposal title: never inside a surrogate pair, no space before the …", () => {
    // "Gegenänderung zu #12: " is 22 characters: the cut after 119 lands on index 118.
    const prefix = `Gegenänderung zu #12: ${"x".repeat(96)}`;
    expect(
      counterChangeTitle({ number: 12, title: `${"x".repeat(96)}😀${"y".repeat(10)}` }, t),
    ).toBe(`${prefix}…`);
    expect(
      counterChangeTitle({ number: 12, title: `${"x".repeat(96)} ${"y".repeat(10)}` }, t),
    ).toBe(`${prefix}…`);
  });
});

describe("counterChangeProblem", () => {
  const refused = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
    counterChangeProblem(new ApiRequestError(code, 409, code, details));
  test("each refusal as the dialog says it", () => {
    expect(refused("proposal_open", { proposal: 13 })).toEqual({ kind: "open", proposal: 13 });
    expect(refused("ref_changed")).toEqual({ kind: "reload", key: "moved" });
    expect(refused("merge_conflict", { conflicts: [] })).toEqual({
      kind: "reload",
      key: "conflict",
    });
    expect(refused("invalid_changes", { reason: "no-changes" })).toEqual({
      kind: "reload",
      key: "nothing",
    });
    expect(refused("invalid_changes", { reason: "base-not-on-target" })).toEqual({
      kind: "note",
      key: "notOnTarget",
    });
    expect(refused("proposal_head_missing")).toEqual({ kind: "note", key: "headMissing" });
    expect(refused("compile_errors", { introduced: [] })).toEqual({ kind: "errors", errors: [] });
    expect(refused("ref_not_found")).toEqual({ kind: "note", key: "notFound" });
    expect(refused("forbidden")).toEqual({ kind: "note", key: "forbidden" });
    expect(refused("payload_too_large")).toEqual({ kind: "note", key: "tooLarge" });
    expect(counterChangeProblem(new Error("offline"))).toEqual({ kind: "note", key: "failed" });
  });
});

describe("counterChangePreviewProblem", () => {
  const refused = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
    counterChangePreviewProblem(new ApiRequestError(code, 404, code, details));
  test('a reason a retry cannot fix is named; anything else is left to "erneut versuchen"', () => {
    expect(refused("ref_not_found")).toEqual({ kind: "note", key: "notFound" });
    expect(refused("proposal_head_missing")).toEqual({ kind: "note", key: "headMissing" });
    expect(refused("invalid_changes", { reason: "base-not-on-target" })).toEqual({
      kind: "note",
      key: "notOnTarget",
    });
    expect(refused("invalid_changes", { reason: "no-changes" })).toEqual({
      kind: "reload",
      key: "nothing",
    });
    expect(refused("internal_error")).toBeUndefined();
    expect(counterChangePreviewProblem(new Error("offline"))).toBeUndefined();
  });
});
