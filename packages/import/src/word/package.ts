import { compoundFileNames, isCompoundFile } from "../cfb";
import { ImportError } from "../errors";
import {
  firstOfType,
  OFFICE_DOCUMENT,
  OFFICE_RELATIONSHIPS_NAMESPACES,
  type Relationship,
  readRelationships,
} from "../ooxml";
import { parseXml, type XmlHandlers, ZipPackage } from "../zip-xml";
import { damagedWord, WordFileError } from "./errors";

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

const CONTENT_TYPES_NAMESPACES = {
  "http://schemas.openxmlformats.org/package/2006/content-types": "ct",
} as const;

const CONTENT_TYPES = "[Content_Types].xml";
const DOCUMENT_TYPE = /wordprocessingml\.document\.main\+xml$/i;
const MACRO_TYPE = /macroEnabled|vbaProject|vbaData/i;
const MACRO_PART = /(?:^|\/)vba(?:Project|Data)[^/]*$/i;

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

/** Runs `read` and answers the shared zip and XML readers' refusals as those of a Word file. */
function asWordFile<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    const reason = error.code === "payload_too_large" ? "unpacked_too_large" : "damaged";
    throw new WordFileError(reason, error.message, { cause: error });
  }
}

/**
 * Parses a part of a Word file. A document type declaration, which the format forbids, is damage: no
 * entity is ever read, let alone expanded.
 */
export function parseWordXml(xml: string, part: string, handlers: XmlHandlers): void {
  parse(xml, part, NAMESPACES, handlers);
}

function parse(
  xml: string,
  part: string,
  namespaces: Readonly<Record<string, string>>,
  handlers: XmlHandlers,
): void {
  if (/<!DOCTYPE/i.test(xml)) throw damagedWord(`${part} declares a document type`);
  asWordFile(() => parseXml(xml, part, namespaces, handlers));
}

/** An attribute of the element's own namespace, which a file may write with or without its prefix. */
export function wordAttribute(
  attributes: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  return attributes[`w:${name}`] ?? attributes[name];
}

/** The content type of `part`, and whether any part is declared to hold macros. */
function contentTypes(xml: string, part: string): { main: string; macros: boolean } {
  let main = "";
  let macros = false;
  const extension = part.slice(part.lastIndexOf(".") + 1).toLowerCase();
  parse(xml, CONTENT_TYPES, CONTENT_TYPES_NAMESPACES, {
    open(name, attrs) {
      if (name !== "ct:Override" && name !== "ct:Default") return;
      const { PartName, Extension, ContentType = "" } = attrs();
      if (MACRO_TYPE.test(ContentType)) macros = true;
      if (PartName?.toLowerCase() === `/${part.toLowerCase()}`) main = ContentType;
      else if (main === "" && Extension?.toLowerCase() === extension) main = ContentType;
    },
  });
  return { main, macros };
}

/** Tells by its content whether a file is a Word document that can be read, and opens it. */
export function openWordFile(data: Uint8Array, limits: WordReadLimits): WordPackage {
  if (data.byteLength > limits.maxBytes) {
    throw new WordFileError("too_large", `The file exceeds ${limits.maxBytes} bytes`);
  }
  if (isCompoundFile(data)) {
    const names = compoundFileNames(data);
    if (names.includes("EncryptedPackage")) {
      throw new WordFileError("encrypted", "The file is encrypted with a password");
    }
    if (names.includes("WordDocument")) {
      throw new WordFileError("old_format", "The file is a .doc of Word 97 to 2003");
    }
    throw new WordFileError("not_word", "The file is no Word document");
  }
  if (data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new WordFileError("not_word", "The file is no Word document");
  }
  const pkg = asWordFile(() => new ZipPackage(data, { maxBytes: limits.maxXmlBytes, maxFiles: 0 }));
  if (pkg.encrypted) throw new WordFileError("encrypted", "The file's parts are encrypted");
  let unpacked = 0;
  for (const name of pkg.names()) {
    if (MACRO_PART.test(name)) throw new WordFileError("macros", "The file carries macros");
    unpacked += pkg.declaredSize(name) ?? 0;
  }
  if (unpacked > limits.maxUnpackedBytes) {
    throw new WordFileError(
      "unpacked_too_large",
      `The file unpacks to more than ${limits.maxUnpackedBytes} bytes`,
    );
  }

  const text = (part: string): string => {
    const xml = asWordFile(() => pkg.read([part])).get(part);
    if (xml === undefined) throw damagedWord(`The part ${part} is missing`);
    return xml;
  };
  if (!pkg.has(CONTENT_TYPES)) throw new WordFileError("not_word", "The zip is no Office file");
  const main = firstOfType(
    asWordFile(() => readRelationships(pkg, "")),
    OFFICE_DOCUMENT,
  );
  if (main === undefined) throw new WordFileError("not_word", "The Office file has no main part");
  const types = contentTypes(text(CONTENT_TYPES), main);
  if (types.macros) throw new WordFileError("macros", "The file carries macros");
  if (!DOCUMENT_TYPE.test(types.main)) {
    throw new WordFileError("not_word", "The Office file is no Word document");
  }
  return {
    main,
    relationships: asWordFile(() => readRelationships(pkg, main)),
    text,
    size: (part) => pkg.declaredSize(part),
    bytes: (part) => asWordFile(() => pkg.readBytes(part)),
  };
}
