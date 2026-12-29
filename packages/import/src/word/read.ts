import { createHash } from "node:crypto";
import type { WordLost, WordLostKind } from "@c4visual/api-contract";
import { isWebPicture } from "../document/page";
import { firstOfType } from "../ooxml";
import type { Block } from "./blocks";
import { readBody } from "./body";
import { WordFileError } from "./errors";
import { LostContent } from "./lost";
import { writeMarkdown } from "./markdown";
import { Lists } from "./numbering";
import { openWordFile, parseWordXml, type WordPackage, type WordReadLimits } from "./package";
import { Styles } from "./styles";

/** A picture of a Word file and what the Markdown names it by, as in `![…](picture:…)`. */
export interface WordPicture {
  readonly address: string;
  readonly data: Uint8Array;
}

/** The text of a Word file. Plain data. */
export interface WordText<Picture extends { readonly address: string } = WordPicture> {
  readonly markdown: string;
  /** The pictures the Markdown names, each once, in the order of the text. */
  readonly pictures: readonly Picture[];
  readonly lost: readonly WordLost[];
}

/** Takes a PNG, JPEG or WebP of a file: how the Markdown names it, or why it is left out. */
export type TakePicture<Picture> = (data: Uint8Array, part: string) => Picture | WordLostKind;

/** The picture as it is, named by the SHA-256 of its bytes. */
export const asItIs: TakePicture<WordPicture> = (data) => ({
  address: `picture:${createHash("sha256").update(data).digest("hex")}`,
  data,
});

/** What a header or footer shows: Word names empty ones, too. `undefined`: nothing. */
function contentOf(xml: string, part: string): string | undefined {
  let found = false;
  let text = "";
  let inText = false;
  parseWordXml(xml, part, {
    open(name) {
      inText = name === "w:t";
      if (name === "w:drawing" || name === "w:pict") found = true;
      if (name === "w:p" || name === "w:tab" || name === "w:br") text += " ";
    },
    close() {
      inText = false;
    },
    text(value) {
      if (inText) text += value;
    },
  });
  return found || text.trim() !== "" ? text : undefined;
}

/** An optional part of the file, by the end of its relationship's type. */
function optionalPart(file: WordPackage, type: string): [string | undefined, string] {
  const part = firstOfType(file.relationships, type);
  if (part === undefined || file.size(part) === undefined) return [undefined, type];
  return [file.text(part), part];
}

/**
 * Reads a Word file (`.docx`) into Markdown, its pictures and a list of what is missing. Left out on
 * purpose: the file's properties, headers and footers, comments, and who changed what. Nothing outside the
 * file is loaded, and nothing in it is run. The caller limits time and memory.
 *
 * @throws WordFileError for a file that is refused; none is read in part
 */
export function readWordFile(data: Uint8Array, limits: WordReadLimits): WordText;
export function readWordFile<Picture extends { readonly address: string }>(
  data: Uint8Array,
  limits: WordReadLimits,
  take: TakePicture<Picture>,
): WordText<Picture>;
export function readWordFile(
  data: Uint8Array,
  limits: WordReadLimits,
  take: TakePicture<{ readonly address: string }> = asItIs,
): WordText<{ readonly address: string }> {
  const { blocks, pictures, lost } = readWordBlocks(openWordFile(data, limits), limits, take);
  const markdown = writeMarkdown(blocks);
  if (markdown === "") throw new WordFileError("empty", "The file has no text that can be read");
  if (Buffer.byteLength(markdown) > limits.maxTextBytes)
    throw new WordFileError("text_too_long", "The text is too long for one document");
  return {
    markdown,
    // One in a part of the text that is left out is not named.
    pictures: pictures.filter(({ address }) => markdown.includes(`(${address})`)),
    lost,
  };
}

/** What a Word file holds, before it is written: the text in blocks, the pictures it names and what is missing. */
export function readWordBlocks<Picture extends { readonly address: string }>(
  file: WordPackage,
  limits: Pick<WordReadLimits, "maxPictureBytes" | "maxTextBytes">,
  take: TakePicture<Picture>,
  isForReading = false,
): {
  readonly blocks: readonly Block[];
  readonly pictures: Picture[];
  readonly lost: WordLost[];
  /** What its headers and footers say, one text for each; empty for one that is only a picture. */
  readonly marginTexts: readonly string[];
} {
  const lost = new LostContent();
  const pictures = new Map<string, Picture>();
  /** By part: one picture often stands in many places. */
  const taken = new Map<string, Picture | WordLostKind>();

  const picture = (part: string): Picture | WordLostKind => {
    const size = file.size(part);
    if (size === undefined || size === 0) return "picture_broken";
    if (size > limits.maxPictureBytes) return "picture_too_large";
    const bytes = file.bytes(part);
    return isWebPicture(bytes) ? take(bytes, part) : "picture_type";
  };

  const { blocks, margins } = readBody(file.text(file.main), file.main, {
    styles: new Styles(...optionalPart(file, "/styles")),
    lists: new Lists(...optionalPart(file, "/numbering")),
    lost,
    maxCharacters: limits.maxTextBytes,
    isForReading,
    link(id) {
      const relationship = file.relationships.get(id);
      return relationship?.external === true ? relationship.target : undefined;
    },
    picture(id) {
      const relationship = file.relationships.get(id);
      if (relationship === undefined) return { lost: "picture_broken" };
      if (relationship.external) return { lost: "picture_linked" };
      let found = taken.get(relationship.target);
      if (found === undefined) {
        found = picture(relationship.target);
        taken.set(relationship.target, found);
      }
      if (typeof found === "string") return { lost: found };
      pictures.set(found.address, found);
      return { address: found.address };
    },
  });
  const parts = new Set(
    [...margins].flatMap((id) => {
      const relationship = file.relationships.get(id);
      return relationship === undefined || relationship.external ? [] : [relationship.target];
    }),
  );
  const marginTexts = [...parts].flatMap((part) => {
    const text = file.size(part) === undefined ? undefined : contentOf(file.text(part), part);
    if (text !== undefined) lost.add("header_footer");
    return text ?? [];
  });

  return { blocks, pictures: [...pictures.values()], lost: lost.list(), marginTexts };
}
