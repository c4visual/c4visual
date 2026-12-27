import {
  type CompanyModel,
  documentKey,
  isDocumentPath,
  type ModelDocument,
  type NewDocument,
  newDocumentPlace,
  takenByDocuments,
} from "@c4visual/model";
import { expect, test } from "vitest";

/** A model with these documents; the rule reads nothing else of them. */
function modelOf(...documents: Pick<ModelDocument, "key" | "file">[]): CompanyModel {
  const elements = Object.fromEntries(
    documents.map((document) => [document.key, { kind: "document", ...document }]),
  );
  return { elements } as unknown as CompanyModel;
}
const NOTHING = takenByDocuments([], [], []);
const instruction = (name: string, more: Partial<NewDocument> = {}): NewDocument => ({
  name,
  department: "org:lager",
  kind: "work_instruction",
  ...more,
});

test.each([
  ["work_instruction", "org:lager", "de", "departments/lager/anleitungen/"],
  ["test_case", "org:lager", "de", "departments/lager/testfaelle/"],
  ["system_guide", undefined, "de", "catalog/anleitungen/"],
  ["work_instruction", "org:lager", "en", "departments/lager/instructions/"],
  ["test_case", "org:lager", "en", "departments/lager/test-cases/"],
  ["system_guide", undefined, "en", "catalog/guides/"],
  // A workspace that names no language is German.
  ["test_case", "org:lager", undefined, "departments/lager/testfaelle/"],
] as const)("a %s of %s in a workspace in %s goes to %s", (kind, department, locale, folder) => {
  const place = newDocumentPlace({ name: "Prüfen & Buchen", kind, department }, NOTHING, locale);
  expect(place).toEqual({
    id: "pruefen_buchen",
    key: documentKey(department, "pruefen_buchen"),
    file: `${folder}pruefen-buchen.md`,
  });
  expect(isDocumentPath(place.file)).toBe(true);
});

test("the id and the file get the same number, whichever of the two is taken, by what is there or proposed", () => {
  const taken = takenByDocuments(
    [
      modelOf(
        { key: "document:lager.scannen" },
        // Its text is missing: the new one must not become the text of both.
        { key: "document:lager.a", file: "departments/lager/anleitungen/scannen-2.md" },
      ),
    ],
    // No document names it.
    ["departments/lager/anleitungen/Scannen-3.md"],
    [
      { document: "document:lager.scannen_4" },
      { document: "document:lager.b", file: "departments/lager/anleitungen/scannen-5.md" },
      { document: "document:zoll.scannen_6" },
    ],
  );
  expect(newDocumentPlace(instruction("Scannen"), taken, "de")).toEqual({
    id: "scannen_6",
    key: "document:lager.scannen_6",
    file: "departments/lager/anleitungen/scannen-6.md",
  });
});

test("the folder is spelled as the workspace has it, and no second one is made", () => {
  const taken = takenByDocuments([], ["departments/lager/Anleitungen/lose.md"], []);
  expect(newDocumentPlace(instruction("Lose"), taken, "de").file).toBe(
    "departments/lager/Anleitungen/lose-2.md",
  );
  expect(newDocumentPlace(instruction("Lose"), taken, "en").file).toBe(
    "departments/lager/instructions/lose.md",
  );
});

test("a name that Windows keeps for a device gets a number", () => {
  expect(newDocumentPlace(instruction("Aux"), NOTHING, "de")).toMatchObject({
    id: "aux_2",
    file: "departments/lager/anleitungen/aux-2.md",
  });
});

test("a document that gets its first file is not in its own way", () => {
  const taken = takenByDocuments([modelOf({ key: "document:lager.regeln" })], [], []);
  const first = instruction("Regeln", { key: "document:lager.regeln" });
  expect(newDocumentPlace(first, taken, "de").file).toBe("departments/lager/anleitungen/regeln.md");
  expect(newDocumentPlace(instruction("Regeln"), taken, "de").id).toBe("regeln_2");
});
