import { describe, expect, test } from "vitest";
import { capabilityCoverage } from "../../src/analysis/coverage";
import { processJourney } from "../../src/analysis/journey";
import { compareDependents } from "../../src/analysis/system-dependents";
import { type CompanyModel, elementsOfKind } from "../../src/model";
import { pr003 } from "../../src/rules/pr/pr-003";
import { pr005 } from "../../src/rules/pr/pr-005";
import { departmentUsage, systemUsers } from "../../src/usage";
import {
  capability,
  masterData,
  model,
  process,
  type StepSpec,
  stage,
  system,
  transactionData,
  valueStream,
} from "../builders";
import { assessed } from "./maturity/fixture";

// A call is only a pointer (spec 1.5, ADR-0048 §3): the calling step stays an ordinary step, and
// data is not followed into the called process. The same model with and without `calls` gives the
// same handovers, Medienbrüche, usages and step-based criteria of the maturity score.

function workspace(calls: Readonly<Record<string, string>>): CompanyModel {
  const step = (spec: StepSpec): StepSpec => {
    const target = calls[spec.id];
    return target === undefined ? spec : { ...spec, calls: target };
  };
  return model(
    system("crm", { category: "crm" }),
    system("erp", { category: "erp" }),
    transactionData("angebot"),
    transactionData("auftrag"),
    masterData("kunde", { leading: "crm" }),
    capability("vertrieb"),
    valueStream("o2c", { expectsSystems: ["erp"] }),
    stage("o2c.auftrag", 0),
    process("verkaufen", {
      department: "vertrieb",
      stages: ["o2c.auftrag"],
      capabilities: ["vertrieb"],
      steps: [
        step({ id: "anbieten", name: "Anbieten", system: "crm", writes: ["angebot"] }),
        // The Medienbruch: no interface carries the quote from the CRM.
        step({ id: "erfassen", name: "Erfassen", system: "erp", reads: ["angebot", "kunde"] }),
        // No system, not `manual`: a step without a system stays one.
        step({ id: "pruefen", name: "Prüfen", writes: ["auftrag"] }),
      ],
    }),
    // Would close the gaps if a call were followed: it writes the quote in the ERP.
    process("uebernehmen", {
      department: "vertrieb",
      category: "support",
      steps: [{ id: "s", name: "Übernehmen", system: "erp", writes: ["angebot"] }],
    }),
  );
}

const without = workspace({});
const withCalls = workspace({
  anbieten: "uebernehmen",
  erfassen: "uebernehmen",
  pruefen: "uebernehmen",
});

function journeyOf(m: CompanyModel) {
  const verkaufen = elementsOfKind(m, "process").find((entry) => entry.id === "verkaufen");
  if (verkaufen === undefined) throw new Error("no process verkaufen");
  return processJourney(m, verkaufen);
}

describe("adding `calls` to a step", () => {
  test("changes nothing in the journey but the step's own `calls`", () => {
    const { steps, ...rest } = journeyOf(withCalls);
    const { steps: plain, ...plainRest } = journeyOf(without);
    expect(rest).toEqual(plainRest);
    expect(rest.handovers).toHaveLength(1);
    expect(rest.handovers[0]).toMatchObject({ toStep: "erfassen", medienbruch: true });
    expect(steps).toEqual(plain.map((step) => ({ ...step, calls: "process:uebernehmen" })));
    expect(plain.some((step) => "calls" in step)).toBe(false);
  });

  test("a dangling call stays in the journey as written", () => {
    expect(journeyOf(workspace({ pruefen: "fehlt" })).steps[2]?.calls).toBe("process:fehlt");
  });

  test("changes no Medienbruch and no unknown reader", () => {
    expect(pr003.check(without)).toHaveLength(1);
    expect(pr005.check(without)).toHaveLength(1);
    expect(pr003.check(withCalls)).toEqual(pr003.check(without));
    expect(pr005.check(withCalls)).toEqual(pr005.check(without));
  });

  test("changes no usage, no capability coverage and nothing that depends on a system", () => {
    expect(departmentUsage(withCalls)).toEqual(departmentUsage(without));
    expect(systemUsers(withCalls)).toEqual(systemUsers(without));
    expect(capabilityCoverage(withCalls)).toEqual(capabilityCoverage(without));
    expect(compareDependents(without, withCalls, "element:erp")).toEqual(
      compareDependents(without, without, "element:erp"),
    );
  });

  test("changes no dimension of the maturity score: steps, handovers, data and target fit", () => {
    const plain = assessed(without);
    expect(plain.dimensions.map((entry) => entry.dimension)).toContain("targetFit");
    const support = plain.dimensions.find((entry) => entry.dimension === "systemSupport");
    expect(support?.losses.map((loss) => loss.reason)).toEqual([
      "stepWithoutSystem",
      "medienbruch",
    ]);
    expect(assessed(withCalls)).toEqual(plain);
  });
});
