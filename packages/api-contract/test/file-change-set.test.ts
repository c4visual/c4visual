import type { FileChanges } from "@c4visual/api-contract";
import type { FileChangeSet } from "@c4visual/model";
import { expectTypeOf, test } from "vitest";

// model declares the change set structurally (it must not depend on the contract); this pins
// the two together, so a change to either shows up as a type error.
test("FileChanges is assignable to model's FileChangeSet", () => {
  expectTypeOf<FileChanges>().toExtend<FileChangeSet>();
});
