import {
  DocumentDraftFile,
  lossesOf,
  sentLosses,
  WORD_LOSSES,
  WORD_LOST_KINDS,
  WordImportFileText,
  type WordLost,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { z } from "zod";

// What a Word file lost, between two versions of the app: a page that is still open after an upgrade was loaded with the
// kinds of its version, and one kind it does not know in `lost` made it refuse the whole answer.

/** `lost` as the pages of 0.6.0 to 0.6.2 read it. */
const OLD_PAGE = z.object({
  lost: z.array(
    z.object({
      kind: z.enum([
        "picture_type",
        "picture_broken",
        "picture_too_large",
        "picture_linked",
        "picture_removed",
        "picture_cropped",
        "text_box",
        "shape",
        "chart",
        "diagram",
        "equation",
        "embedded_file",
        "footnote",
        "comment",
        "header_footer",
        "table_of_contents",
        "property_field",
        "hidden_text",
        "symbol",
        "field",
        "tracked_change",
        "link",
        "numbering",
        "table_layout",
        "strikethrough",
        "raised_lowered",
      ]),
      count: z.int().positive(),
    }),
  ),
});

const ALL: WordLost[] = WORD_LOST_KINDS.map((kind, index) => ({ kind, count: index + 1 }));
const file = { id: "11111111-1111-4111-8111-111111111111", name: "a.docx", bytes: 1, pictures: [] };

describe("what a Word file lost", () => {
  test("a page of an older version reads every kind it knows and never refuses the answer", () => {
    const { lost } = OLD_PAGE.parse(sentLosses(ALL));
    expect(lost).toHaveLength(26);
    expect(lost).toEqual(ALL.slice(0, 26));
  });

  test.each([
    ["an import", WordImportFileText, { ...file, markdown: "x" }],
    ["a draft", DocumentDraftFile, { ...file, type: "word" }],
  ] as const)("a page of this version reads all of them: %s", (_, schema, more) => {
    expect(lossesOf(schema.parse({ ...more, ...sentLosses(ALL) }))).toEqual(ALL);
    expect(lossesOf(schema.parse({ ...more, ...sentLosses([]) }))).toEqual([]);
    // The answer of a server before 0.6.3.
    const older = { ...more, lost: [{ kind: "link", count: 2 }] };
    expect(lossesOf(schema.parse(older))).toEqual([{ kind: "link", count: 2 }]);
  });

  test("a kind of a later version is left out, the rest stays", () => {
    const losses = z.object(WORD_LOSSES).parse({
      lost: [{ kind: "link", count: 2 }],
      laterLost: [
        { kind: "of_tomorrow", count: 1 },
        { kind: "link_sign_in", count: 3 },
      ],
    });
    expect(lossesOf(losses)).toEqual([
      { kind: "link", count: 2 },
      { kind: "link_sign_in", count: 3 },
    ]);
  });

  test("without a later kind the answer is what it always was", () => {
    expect(sentLosses([{ kind: "link", count: 1 }])).toEqual({
      lost: [{ kind: "link", count: 1 }],
    });
  });
});
