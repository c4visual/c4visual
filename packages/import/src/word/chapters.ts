import { KNOWLEDGE_BATCH_LIMITS, type WordLostKind } from "@c4visual/api-contract";
import { countMargins } from "../document/margins";
import type { OfficePackage } from "../document/office";
import {
  count,
  type DocumentOptions,
  type LostCode,
  type LostCounts,
  Pictures,
  takeable,
  titleOf,
} from "../document/page";
import { type DocumentProblem, DocumentRefused } from "../document/refused";
import type { Block, Inline, Paragraph } from "./blocks";
import { WordFileError, type WordFileProblem } from "./errors";
import { faintParagraphs } from "./faint";
import { writeMarkdown } from "./markdown";
import { wordPackage } from "./package";
import { readWordBlocks } from "./read";

// A Word file as pages of a source (#661), one for each chapter; `read.ts` reads one as a document of a department.

/** What a page calls what is missing. The rest nobody misses here: comments, a table of contents. */
const LOST: Readonly<Partial<Record<WordLostKind, LostCode>>> = {
  picture_type: "picture-type",
  picture_broken: "picture-unreadable",
  picture_too_large: "picture-too-large",
  picture_linked: "picture-missing",
  picture_cropped: "picture-cropped",
  text_box: "text-box",
  shape: "drawing",
  chart: "chart",
  diagram: "drawing",
  equation: "formula",
  embedded_file: "embedded-file",
  footnote: "footnote",
  hidden_text: "unseen-text",
  symbol: "unreadable-text",
  field: "unreadable-text",
  link: "link",
  table_layout: "table-simplified",
  strikethrough: "strikethrough",
};
const PROBLEMS: Readonly<Partial<Record<WordFileProblem, DocumentProblem>>> = {
  empty: "empty",
  encrypted: "encrypted",
  macros: "macros",
  unpacked_too_large: "unpacked-too-large",
};
/** The text of all chapters together. */
const TEXT_BYTES = 64 * 1024 * 1024;

/** Hands out the chapters of a Word file and answers how many there are. */
export async function readChapters(file: OfficePackage, options: DocumentOptions): Promise<number> {
  const all = new Pictures(options);
  const { blocks, pictures, lost, marginTexts, faint } = blocksOf(file, options);
  const chapters = chaptersOf(blocks);
  if (chapters.length === 0) throw new DocumentRefused("empty");
  if (chapters.length > options.pages) throw new DocumentRefused("too-many-pages");
  // The reader counts for the whole file.
  const missing: LostCounts = {};
  for (const { kind, count: by } of lost) {
    const code = LOST[kind];
    if (code !== undefined && (all.areWanted || !code.startsWith("picture-")))
      count(missing, code, by);
  }
  if (faint > 0) count(missing, "doubtful-text", faint);
  for (const text of marginTexts) countMargins(missing, [text]);
  if (Object.keys(missing).length > 0) await options.about(missing);
  const parts = new Map(pictures.map(({ address, part }) => [address, part]));
  for (const [index, { title, blocks: own }] of chapters.entries()) {
    const lost: LostCounts = {};
    const text = await all.placed(writeMarkdown(own), lost, (name) => {
      const part = parts.get(`picture:${name}`);
      if (part === undefined) return undefined;
      return { key: part, size: file.size(part) ?? 0, bytes: () => file.bytes(part) };
    });
    await options.page({
      ...{ number: index + 1, kind: "chapter", below: null },
      title: titleOf(title, KNOWLEDGE_BATCH_LIMITS.title),
      text: takeable(text, KNOWLEDGE_BATCH_LIMITS.text, lost),
      tables: own.filter(({ kind }) => kind === "table").length,
      lost,
    });
  }
  return chapters.length;
}

function blocksOf(file: OfficePackage, { pictureBytes }: DocumentOptions) {
  let number = 0;
  try {
    const word = wordPackage(file);
    const read = readWordBlocks(
      word,
      { maxPictureBytes: pictureBytes, maxTextBytes: TEXT_BYTES },
      // Its bytes are read again when its chapter goes out: all of them at once would fill the memory.
      (_, part) => ({ address: `picture:${++number}`, part }),
      true,
    );
    return { ...read, faint: faintParagraphs(word) };
  } catch (error) {
    if (!(error instanceof WordFileError)) throw error;
    throw new DocumentRefused(PROBLEMS[error.reason] ?? "damaged", { cause: error });
  }
}

interface Chapter {
  readonly title: string | null;
  readonly blocks: readonly Block[];
}

const isHeading = (block: Block): block is Paragraph =>
  block.kind === "paragraph" && block.heading > 0 && textOf(block.inlines).trim() !== "";

const textOf = (inlines: readonly Inline[]) =>
  inlines.map((one) => (one.kind === "text" ? one.text : " ")).join("");

/** Cut at the highest headings there are several of: the only one above them is the title of the whole. */
function chaptersOf(blocks: readonly Block[]): Chapter[] {
  const levels = blocks.filter(isHeading).map(({ heading }) => heading);
  const level = [1, 2, 3, 4, 5, 6].find(
    (one) => levels.filter((other) => other === one).length > 1,
  );
  const starts = blocks.flatMap((block, at) =>
    isHeading(block) && level !== undefined && block.heading <= level ? [at] : [],
  );
  if (starts[0] !== 0) starts.unshift(0);
  return starts.flatMap((start, index): Chapter[] => {
    const own = blocks.slice(start, starts[index + 1]);
    const [first, ...rest] = own;
    if (first === undefined) return [];
    if (!isHeading(first)) return writeMarkdown(own) === "" ? [] : [{ title: null, blocks: own }];
    // A picture in the line of the heading stays in the text.
    const isPlain = first.inlines.every(({ kind }) => kind !== "picture");
    return [{ title: textOf(first.inlines), blocks: isPlain ? rest : own }];
  });
}
