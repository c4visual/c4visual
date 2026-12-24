// A step's links and their changes in words (link-words.ts), as the save dialog and the review
// page both write them: every link field, new, changed and cleared, in de and en, and the two
// readings of `via` (as it stands now in the save dialog, what came and went in the review).
import { compile } from "@c4visual/engine";
import { type CompanyModel, diff } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { type StepLinkValue, UNLINKED } from "../src/features/process-edit/link-options";
import {
  changeText,
  type LinkNames,
  linkPhrase,
  linkWords,
  stepChangeWords,
} from "../src/features/process-edit/link-words";
import { processChanges } from "../src/features/proposals/process-changes";
import { createI18n } from "../src/i18n";
import { EXAMPLE_FILES } from "./example";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const NAMES: LinkNames = { system: (key) => `<${key}>`, element: (key) => key };

const FULL: StepLinkValue = {
  system: "element:crm",
  manual: false,
  reads: ["data:a", "data:b"],
  writes: ["data:c"],
  via: ["interface:d"],
  performer: "role:v.r",
  calls: "process:p",
};

function translate(locale: "de" | "en") {
  const { t } = createI18n(locale);
  return (key: string, options?: object) =>
    String((t as unknown as (key: string, options?: object) => unknown)(key, options));
}

const say = (before: StepLinkValue, after: StepLinkValue, locale: "de" | "en" = "de") =>
  stepChangeWords(before, after).map((word) => changeText(word, NAMES, translate(locale)));

describe("the save dialog's words", () => {
  test("a step's links: the system first, the rest in parentheses", () => {
    expect(linkPhrase(linkWords(FULL), NAMES, translate("de"))).toBe(
      "<element:crm> (liest data:a, data:b, schreibt data:c, über interface:d, Rolle role:v.r, Prozess process:p)",
    );
    expect(linkWords({ ...FULL, manual: true })).toEqual(linkWords(FULL));
    expect(linkPhrase(linkWords({ ...UNLINKED, manual: true }), NAMES, translate("de"))).toBe(
      "ohne IT (von Hand)",
    );
    expect(linkPhrase(linkWords({ ...UNLINKED, calls: "process:p" }), NAMES, translate("en"))).toBe(
      "process process:p",
    );
    expect(linkWords(UNLINKED)).toEqual([]);
  });

  test("every field set and cleared", () => {
    expect(say(UNLINKED, FULL)).toEqual([
      "System jetzt <element:crm>",
      "liest jetzt auch data:a, data:b",
      "schreibt jetzt auch data:c",
      "jetzt über interface:d",
      "Rolle jetzt role:v.r",
      "jetzt beschrieben in Prozess process:p",
    ]);
    expect(say(FULL, UNLINKED)).toEqual([
      "kein System mehr",
      "liest data:a, data:b nicht mehr",
      "schreibt data:c nicht mehr",
      "ohne Schnittstelle",
      "keine eigene Rolle mehr",
      "nicht mehr in einem Prozess beschrieben",
    ]);
    expect(say(UNLINKED, { ...UNLINKED, manual: true })).toEqual(["jetzt ohne IT (von Hand)"]);
    expect(say(FULL, FULL)).toEqual([]);
  });

  test("the interfaces as they stand now, also in another order", () => {
    const two: StepLinkValue = { ...UNLINKED, via: ["interface:d", "interface:e"] };
    expect(say({ ...UNLINKED, via: ["interface:d"] }, two)).toEqual([
      "jetzt über interface:d, interface:e",
    ]);
    expect(say(two, { ...UNLINKED, via: ["interface:e", "interface:d"] })).toEqual([
      "jetzt über interface:e, interface:d",
    ]);
  });
});

describe("the review's words", () => {
  const ORIGINAL = EXAMPLE_FILES.get(VERTRIEB) ?? "";
  const step = (body: string) =>
    new Map(EXAMPLE_FILES).set(
      VERTRIEB,
      ORIGINAL.replace(/ {4}step Task_Versand \{[^}]*\}\n/, `    step Task_Versand { ${body} }\n`),
    );
  const relinked = (before: CompanyModel, after: CompanyModel) => {
    const changed = diff(before, after).changed.find((entry) => entry.key === "process:o2c");
    const node = { id: "Task_Versand", type: "bpmn:Task", task: true };
    const document = {
      processes: [],
      participants: [],
      lanes: [],
      flowNodes: [node],
      sequenceFlows: [],
      messageFlows: [],
    } as unknown as Parameters<typeof processChanges>[1];
    return processChanges(document, document, changed, false).relinked[0]?.words ?? [];
  };

  test("every field set and cleared: `via` says what came and what went", async () => {
    const full =
      "system wms reads lieferschein writes rechnung via wms_spedition role innendienst calls p2p";
    const [before, after] = await Promise.all([
      compile(step("manual via erp_wms")),
      compile(step(full)),
    ]);
    const words = (locale: "de" | "en", from: CompanyModel, to: CompanyModel) =>
      relinked(from, to).map((word) => changeText(word, NAMES, translate(locale)));
    expect(words("de", before.model, after.model)).toEqual([
      "System jetzt <element:wms>",
      "liest jetzt auch data:lieferschein",
      "schreibt jetzt auch data:rechnung",
      "jetzt auch über interface:wms_spedition",
      "nicht mehr über interface:erp_wms",
      "Rolle jetzt role:vertrieb.innendienst",
      "jetzt beschrieben in Prozess process:p2p",
    ]);
    expect(words("de", after.model, before.model)).toEqual([
      "jetzt ohne IT (von Hand)",
      "liest data:lieferschein nicht mehr",
      "schreibt data:rechnung nicht mehr",
      "jetzt auch über interface:erp_wms",
      "nicht mehr über interface:wms_spedition",
      "keine eigene Rolle mehr",
      "nicht mehr in einem Prozess beschrieben",
    ]);
  });
});
