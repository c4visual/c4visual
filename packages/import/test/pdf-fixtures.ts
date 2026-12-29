// The smallest PDF files that show one thing each, written by hand: a list of objects, the content of each page as its operations.

export interface PageContent {
  /** The operations of the page; `/F1` is Helvetica, `/F2` its bold cut. */
  readonly draw: string;
  readonly rotate?: number;
  /** Left, bottom, right, top; 200 by 200 points without. */
  readonly box?: string;
  /** More entries of the page. */
  readonly more?: string;
}

export interface PdfParts {
  /** More entries of the resources, `/ExtGState << … >>`. */
  readonly resources?: string;
  /** More fonts, `/F3 5 0 R`. */
  readonly fonts?: string;
  /** More objects, from number 5 on: whole dictionaries or streams. */
  readonly objects?: readonly (string | Buffer)[];
  /** More entries of the catalog. */
  readonly catalog?: string;
  /** More entries of the trailer. */
  readonly trailer?: string;
}

export const stream = (dictionary: string, data: string | Buffer): Buffer => {
  const bytes = Buffer.from(data as string, "latin1");
  return Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`, "latin1"),
    bytes,
    Buffer.from("\nendstream", "latin1"),
  ]);
};

export function pdfFile(pages: readonly PageContent[], parts: PdfParts = {}): Uint8Array {
  const more = parts.objects ?? [];
  const first = 5 + more.length;
  const kids = pages.map((_, index) => `${first + 2 * index} 0 R`).join(" ");
  const objects: (string | Buffer)[] = [
    `<< /Type /Catalog /Pages 2 0 R ${parts.catalog ?? ""} >>`,
    `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ...more,
    ...pages.flatMap(({ draw, rotate = 0, box = "0 0 200 200", more: entries = "" }, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [${box}] /Rotate ${rotate} /Contents ${first + 2 * index + 1} 0 R ${entries}
/Resources << /Font << /F1 3 0 R /F2 4 0 R ${parts.fonts ?? ""} >> ${parts.resources ?? ""} >> >>`,
      stream("", draw),
    ]),
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.7\n", "latin1")];
  let length = chunks[0]?.length ?? 0;
  const places: number[] = [];
  const add = (bytes: Buffer) => {
    chunks.push(bytes);
    length += bytes.length;
  };
  for (const [index, object] of objects.entries()) {
    places.push(length);
    add(Buffer.from(`${index + 1} 0 obj\n`, "latin1"));
    add(Buffer.from(object as string, "latin1"));
    add(Buffer.from("\nendobj\n", "latin1"));
  }
  const table = places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("");
  const size = objects.length + 1;
  add(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size} /Root 1 0 R ${parts.trailer ?? ""} >>\nstartxref\n${length}\n%%EOF\n`,
      "latin1",
    ),
  );
  return new Uint8Array(Buffer.concat(chunks));
}

/** One line of text. */
export const line = (text: string, x = 20, y = 100, size = 12, font = "F1"): string =>
  `BT /${font} ${size} Tf ${x} ${y} Td (${text}) Tj ET\n`;
