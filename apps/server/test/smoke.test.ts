import * as index from "@c4visual/server";
import { expect, test } from "vitest";

test("package index resolves through the exports map", () => {
  expect(index).toBeTypeOf("object");
});
