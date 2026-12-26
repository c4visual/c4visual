import { INVALID_WORD_FILE_REASONS, WORD_LOST_KINDS } from "@c4visual/api-contract";
import { getResources, locales } from "@c4visual/i18n";
import { expect, test } from "vitest";

// Every refusal and everything that can be lost has a text of its own in German and English.
test.each(locales)("%s", (locale) => {
  const { errors, lost } = getResources(locale, "ui").wordImport;
  expect(Object.keys(errors)).toEqual(expect.arrayContaining([...INVALID_WORD_FILE_REASONS]));
  expect(Object.keys(lost).sort()).toEqual([...WORD_LOST_KINDS].sort());
  for (const texts of [errors, lost]) {
    const all = Object.values(texts);
    expect(new Set(all).size).toBe(all.length);
  }
  expect(errors.old_format).toContain(".docx");
});
