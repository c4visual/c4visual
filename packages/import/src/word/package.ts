import { type OfficePackage, openOffice, parsePart, refuseCompound } from "../document/office";
import { type DocumentProblem, DocumentRefused } from "../document/refused";
import { OFFICE_RELATIONSHIPS_NAMESPACES, type Relationship } from "../ooxml";
import type { XmlHandlers } from "../zip-xml";
import { damagedWord, WordFileError, type WordFileProblem } from "./errors";

/** What reading one Word file may cost. Every limit is checked before the bytes behind it are unpacked. */
export interface WordReadLimits {
  /** The file itself. */
  readonly maxBytes: number;
  /** Everything in it, unpacked, by the sizes it declares; no part unpacks to more than it declares. */
  readonly maxUnpackedBytes: number;
  /** The parts that are read as text, unpacked. */
  readonly maxXmlBytes: number;
  /** One picture. A larger one is left out. */
  readonly maxPictureBytes: number;
  /** The text that comes out, in UTF-8. */
  readonly maxTextBytes: number;
}

const MIB = 1024 * 1024;

/** The limits for files of up to `maxBytes`. */
export function wordReadLimits(options: {
  readonly maxBytes: number;
  readonly maxPictureBytes: number;
  readonly maxTextBytes: number;
}): WordReadLimits {
  return {
    ...options,
    // Pictures hardly shrink in a zip and text shrinks to a tenth, so real files stay far below both.
    maxUnpackedBytes: options.maxBytes * 10,
    maxXmlBytes: 64 * MIB,
  };
}

/** The namespaces of a Word file's parts: transitional, strict, and the older VML drawings. */
const NAMESPACES = {
  ...OFFICE_RELATIONSHIPS_NAMESPACES,
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://purl.oclc.org/ooxml/wordprocessingml/main": "w",
  "http://schemas.microsoft.com/office/word/2010/wordml": "w14",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing": "wp",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
  "http://purl.oclc.org/ooxml/drawingml/picture": "pic",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "c",
  "http://purl.oclc.org/ooxml/drawingml/chart": "c",
  "http://schemas.microsoft.com/office/drawing/2014/chartex": "cx",
  "http://schemas.openxmlformats.org/drawingml/2006/diagram": "dgm",
  "http://purl.oclc.org/ooxml/drawingml/diagram": "dgm",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingShape": "wps",
  "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
  "http://purl.oclc.org/ooxml/officeDocument/math": "m",
  "urn:schemas-microsoft-com:vml": "v",
  "urn:schemas-microsoft-com:office:office": "o",
} as const;

/** A Word file, opened: its package and where its text is. */
export interface WordPackage {
  /** The part with the text, such as `word/document.xml`. */
  readonly main: string;
  readonly relationships: ReadonlyMap<string, Relationship>;
  /** The text of a part. One the file names and does not hold is damage. */
  text(part: string): string;
  /** The declared size of a part, `undefined` when the file does not hold it. */
  size(part: string): number | undefined;
  /** The bytes of a part. The caller has checked its {@link size}. */
  bytes(part: string): Uint8Array;
}

/**
 * Parses a part of a Word file. A document type declaration, which the format forbids, is damage: no
 * entity is ever read, let alone expanded.
 */
export function parseWordXml(xml: string, part: string, handlers: XmlHandlers): void {
  asWordFile(() => parsePart(xml, part, NAMESPACES, handlers));
}

/** An attribute of the element's own namespace, which a file may write with or without its prefix. */
export function wordAttribute(
  attributes: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  return attributes[`w:${name}`] ?? attributes[name];
}

/** What the shared opener calls it, as this reader does. */
const REASONS: Readonly<Partial<Record<DocumentProblem, WordFileProblem>>> = {
  damaged: "damaged",
  encrypted: "encrypted",
  macros: "macros",
  "old-word": "old_format",
  "unpacked-too-large": "unpacked_too_large",
};

/** Runs `read` and answers the shared readers' refusals as those of a Word file. */
function asWordFile<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof DocumentRefused)) throw error;
    throw new WordFileError(REASONS[error.reason] ?? "not_word", error.message, { cause: error });
  }
}

/** Tells by its content whether a file is a Word document that can be read, and opens it. */
export function openWordFile(data: Uint8Array, limits: WordReadLimits): WordPackage {
  if (data.byteLength > limits.maxBytes) {
    throw new WordFileError("too_large", `The file exceeds ${limits.maxBytes} bytes`);
  }
  asWordFile(() => refuseCompound(data));
  if (data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new WordFileError("not_word", "The file is no Word document");
  }
  const office = asWordFile(() =>
    openOffice(data, { unpackedBytes: limits.maxUnpackedBytes, xmlBytes: limits.maxXmlBytes }),
  );
  if (office === undefined) throw new WordFileError("not_word", "The zip is no Office file");
  if (office.kind !== "word") {
    throw new WordFileError("not_word", "The Office file is no Word document");
  }
  return wordPackage(office);
}

/** The Word document in an Office file that is one. */
export function wordPackage(office: OfficePackage): WordPackage {
  return {
    main: office.main,
    relationships: asWordFile(() => office.relationships(office.main)),
    text(part) {
      const xml = asWordFile(() => office.text(part));
      if (xml === undefined) throw damagedWord(`The part ${part} is missing`);
      return xml;
    },
    size: (part) => office.size(part),
    bytes: (part) => asWordFile(() => office.bytes(part)),
  };
}
