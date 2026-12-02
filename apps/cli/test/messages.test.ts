import { describe, expect, test } from "vitest";
import { messagesFor } from "../src/messages";

// `Messages.ui` and `Messages.text` resolve plurals as i18next does for the web app: a numeric
// `count` picks `<key>_one` or `<key>_other` where the key has them, else the key itself.

describe("plurals", () => {
  test("a shared text with a `_one` variant reads in the singular for one", () => {
    const en = messagesFor("en");
    expect(en.ui("import.info.unmapped_rows", { count: 1 })).toBe(
      "1 row without “Maps” and without a key is not imported.",
    );
    expect(en.ui("import.info.unmapped_rows", { count: 3 })).toBe(
      "3 rows without “Maps” and without a key are not imported.",
    );
    expect(en.ui("import.info.unmapped_rows", { count: 0 })).toBe(
      "0 rows without “Maps” and without a key are not imported.",
    );
    const de = messagesFor("de");
    expect(de.ui("import.info.unmapped_rows", { count: 1 })).toBe(
      "1 Zeile ohne „Bildet ab“ und ohne Schlüssel wird nicht übernommen.",
    );
  });

  test("a count that is no number, or a key without variants, reads the key itself", () => {
    const en = messagesFor("en");
    expect(en.ui("import.info.unmapped_rows", { count: "1" })).toBe(
      "1 rows without “Maps” and without a key are not imported.",
    );
    expect(en.text("cli.import.sheet_one", { sheet: "Systeme", count: 1 })).toBe("Systeme: 1 row");
    expect(en.text("cli.import.nothing", { count: 1 })).toBe(
      "The spreadsheet changes nothing in the workspace. Nothing was written.",
    );
  });
});
