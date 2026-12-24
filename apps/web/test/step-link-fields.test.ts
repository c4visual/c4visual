// The one list of a step's link fields (`STEP_LINK_FIELDS`, link-options.ts): every function that
// goes through it notices a change of each field alone, so a field the list has cannot be forgotten
// in one of them, and the list itself does not compile without a field of the model. The checks
// marked `@ts-expect-error` hold that guard: without it the typecheck fails here.
import type { ProcessStep } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  isLinked,
  STEP_LINK_FIELD_NAMES,
  STEP_LINK_FIELDS,
  type StepLinkField,
  type StepLinkFieldKinds,
  type StepLinkValue,
  sameStepLinks,
  stepLinkValue,
  UNLINKED,
} from "../src/features/process-edit/link-options";
import { linkChanges } from "../src/features/process-edit/save";
import { inLoadedOrder, nextStepLinkValue } from "../src/features/process-edit/step-link-form";
import { stepLinkOperations } from "../src/features/process-journey/step-links";

/** A step that links by one field alone, per field. */
const ONE: { readonly [F in StepLinkField]: Pick<Required<StepLinkValue>, F> } = {
  system: { system: "element:erp" },
  manual: { manual: true },
  reads: { reads: ["data:kunde"] },
  writes: { writes: ["data:kunde"] },
  via: { via: ["interface:erp_wms"] },
  performer: { performer: "role:vertrieb.innendienst" },
  calls: { calls: "process:p2p" },
};

const FULL: StepLinkValue = Object.assign({}, ...Object.values(ONE));

function step(links: StepLinkValue): ProcessStep {
  return {
    ...links,
    id: "Task_A",
    tags: [],
    properties: {},
    provenance: { file: "departments/vertrieb/vertrieb.c4v" } as ProcessStep["provenance"],
  };
}

describe("the list of link fields", () => {
  test("is the model's: a missing field or a wrong kind does not compile", () => {
    const { calls: _calls, ...rest } = STEP_LINK_FIELDS;
    // @ts-expect-error a field of ProcessStep is missing
    const missing: StepLinkFieldKinds = rest;
    // @ts-expect-error `reads` is a list of keys
    const wrong: StepLinkFieldKinds = { ...STEP_LINK_FIELDS, reads: "key" };
    expect([missing, wrong]).toHaveLength(2);
    expect(STEP_LINK_FIELD_NAMES).toEqual(Object.keys(ONE));
  });

  test.each(STEP_LINK_FIELD_NAMES)("%s alone is a link and a change everywhere", (field) => {
    const links: StepLinkValue = { ...UNLINKED, ...ONE[field] };
    expect(stepLinkValue(step(links))).toEqual(links);
    expect(isLinked(links)).toBe(true);
    expect(sameStepLinks(UNLINKED, links)).toBe(false);
    expect(linkChanges({ steps: [] } as never, { steps: [step(links)] } as never)).toHaveLength(1);
    expect(
      linkChanges({ steps: [step(UNLINKED)] } as never, { steps: [step(links)] } as never),
    ).toHaveLength(1);

    const link = { op: "linkStep", process: "process:o2c", step: "Task_A" };
    const [set] = stepLinkOperations("process:o2c", "Task_A", UNLINKED, links);
    expect(set).toEqual({ ...link, ...ONE[field] });
    // Applied to the form's value, the operation's field gives the new links, and back.
    const { op: _op, process: _process, step: _step, ...change } = set ?? { op: "", process: "" };
    expect(nextStepLinkValue(UNLINKED, change)).toEqual(links);
    const [cleared] = stepLinkOperations("process:o2c", "Task_A", links, UNLINKED);
    const empty = { key: null, flag: false, list: [] }[STEP_LINK_FIELDS[field]];
    expect(cleared).toEqual({ ...link, [field]: empty });
    expect(nextStepLinkValue(links, { [field]: empty })).toEqual(UNLINKED);
    // Another field's change leaves it as it was.
    expect(nextStepLinkValue(FULL, {})).toEqual(FULL);
  });

  test("nothing linked is no link and no change", () => {
    expect(isLinked(UNLINKED)).toBe(false);
    expect(sameStepLinks(UNLINKED, UNLINKED)).toBe(true);
    expect(stepLinkValue(undefined)).toBe(UNLINKED);
    expect(stepLinkOperations("process:o2c", "Task_A", FULL, FULL)).toEqual([]);
  });

  test("every list is put in the loaded order, what is new last", () => {
    const loaded = {
      ...UNLINKED,
      reads: ["data:a", "data:b"],
      writes: ["data:a", "data:b"],
      via: ["interface:a", "interface:b"],
    } as const;
    expect(
      inLoadedOrder(
        {
          system: null,
          reads: ["data:c", "data:b", "data:a"],
          writes: ["data:b", "data:a"],
          via: ["interface:b", "interface:a"],
        },
        loaded,
      ),
    ).toEqual({
      system: null,
      reads: ["data:a", "data:b", "data:c"],
      writes: ["data:a", "data:b"],
      via: ["interface:a", "interface:b"],
    });
  });
});
