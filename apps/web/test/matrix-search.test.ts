// The URL of the Datenhoheitsmatrix's filters: parsed leniently, defaults never written.
import { describe, expect, test } from "vitest";
import {
  matrixFilterOf,
  matrixSearchOf,
  parseMasterDataMatrixSearch,
} from "../src/features/masterdata/matrix-search";

describe("matrix search", () => {
  test("parses the three params and drops invalid values", () => {
    expect(parseMasterDataMatrixSearch({ q: "erp", leadingOnly: "true", order: "key" })).toEqual({
      q: "erp",
      leadingOnly: true,
      order: "key",
    });
    expect(
      parseMasterDataMatrixSearch({ q: 3, leadingOnly: "yes", order: "name", other: 1 }),
    ).toEqual({ q: undefined, leadingOnly: undefined, order: undefined });
    expect(parseMasterDataMatrixSearch({ q: "x".repeat(201) }).q).toBeUndefined();
  });

  test("writes no default and round-trips the filter", () => {
    expect(matrixSearchOf({ text: " ", order: "leading" })).toEqual({});
    expect(matrixFilterOf({ order: "leading" })).toEqual({});
    const filter = { text: "material", leadingOnly: true, order: "key" } as const;
    expect(matrixFilterOf(matrixSearchOf(filter))).toEqual(filter);
  });
});
