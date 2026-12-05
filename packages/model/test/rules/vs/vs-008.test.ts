import { describe, expect, test } from "vitest";
import { vs008 } from "../../../src/rules/vs/vs-008";
import { model, valueStream } from "../../builders";
import { compact, O2C } from "./fixture";

describe("C4V-VS-008: a value stream without stages", () => {
  test("at the value stream; one with stages is fine", () => {
    expect(compact(vs008.check(model(...O2C, valueStream("leer"))))).toEqual([
      ["valueStream:leer", { valueStream: "valueStream:leer" }],
    ]);
  });
});
