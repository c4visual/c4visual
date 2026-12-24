import { compareDiagnostics, RULES, runRules } from "@c4visual/model";
import { expect, test } from "vitest";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";

// The views tests use a hand-built mirror of examples/muster-fertigung. The rules of `model`
// must find exactly the README's expected diagnostics in it, but for the two of the value stream,
// which the mirror leaves out: otherwise the mirror has drifted.
test("the hand-built example has exactly the README's expected diagnostics", () => {
  const found = runRules(exampleModel(), RULES, { stepSequences: exampleStepSequences() });
  const withoutSource = found.map(({ source: _source, ...diagnostic }) => diagnostic);
  expect(withoutSource.sort(compareDiagnostics)).toEqual(
    exampleDiagnostics().sort(compareDiagnostics),
  );
});
