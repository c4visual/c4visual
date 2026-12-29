import { type PdfPageText, readPdf } from "../src/pdf/index";
import { line, type PageContent, type PdfParts, pdfFile } from "./pdf-fixtures";

// Reading the small files of `pdf-fixtures.ts`.

export interface Read {
  readonly pages: PdfPageText[];
  readonly pictures: Uint8Array[];
}

export async function readAll(
  file: Uint8Array,
  options: { pictures?: boolean } = {},
): Promise<Read> {
  const pages: PdfPageText[] = [];
  const pictures: Uint8Array[] = [];
  await readPdf(file, {
    ...{ pages: 100, copyAllowed: false, clean: (text) => text.replaceAll("\u200b", "") },
    ...(options.pictures === false
      ? {}
      : { take: async (png: Uint8Array) => `P${pictures.push(png)}` }),
    page: async (page) => void pages.push(page),
  });
  return { pages, pictures };
}

export const read = (pages: readonly (string | PageContent)[], parts?: PdfParts) =>
  readAll(
    pdfFile(
      pages.map((page) => (typeof page === "string" ? { draw: page } : page)),
      parts,
    ),
  );

export const only = async (draw: string, parts?: PdfParts): Promise<PdfPageText> =>
  (await read([draw], parts)).pages[0] as PdfPageText;

type Cell = readonly [x: number, text: string];

/** Texts of one line, each at its own place. */
export const row = (y: number, ...cells: readonly Cell[]) =>
  cells.map(([x, text]) => line(text, x, y, 8)).join("");

/** The same in bold, as a head is written. */
export const head = (y: number, ...cells: readonly Cell[]) =>
  cells.map(([x, text]) => line(text, x, y, 8, "F2")).join("");

/** Lines drawn around a table and between its columns, and level ones at these heights. */
export const box = (levels: readonly number[], uprights: readonly number[]) => {
  const [left, right] = [uprights[0] ?? 0, uprights.at(-1) ?? 0];
  const [top, bottom] = [levels[0] ?? 0, levels.at(-1) ?? 0];
  return [
    ...levels.map((y) => `${left} ${y} m ${right} ${y} l S `),
    ...uprights.map((x) => `${x} ${bottom} m ${x} ${top} l S `),
  ].join("");
};

/** Text with each wide gap as one sign. */
export const gaps = (text: string) => text.replace(/ {2,}/g, " … ");
