import { compoundFileNames, isCompoundFile } from "../cfb";
import { ImportError } from "../errors";
import { firstOfType, OFFICE_DOCUMENT, type Relationship, readRelationships } from "../ooxml";
import { parseXml, type XmlHandlers, ZipPackage } from "../zip-xml";
import { DocumentRefused } from "./refused";

// What the packages of Office programs have in common (`.docx`, `.pptx`): told by their content, checked before anything is unpacked.

export interface OfficeLimits {
  /** Everything in it, by the sizes it declares; no part unpacks to more than it declares. */
  readonly unpackedBytes: number;
  /** The parts that are read as text. */
  readonly xmlBytes: number;
}

/** An Office file that may be opened. */
export interface OfficePackage {
  readonly kind: "word" | "slides" | "other";
  /** The part its content begins with. */
  readonly main: string;
  names(): Iterable<string>;
  /** The text of a part; `undefined` when the file does not hold it. */
  text(part: string): string | undefined;
  size(part: string): number | undefined;
  bytes(part: string): Uint8Array;
  relationships(part: string): ReadonlyMap<string, Relationship>;
}

const CONTENT_TYPES = "[Content_Types].xml";
const TYPES = { "http://schemas.openxmlformats.org/package/2006/content-types": "ct" } as const;
const MACRO_TYPE = /macroEnabled|vbaProject|vbaData/i;
const MACRO_PART = /(?:^|\/)vba(?:Project|Data)[^/]*$/i;

/** Runs `read` and answers what the zip and XML readers refuse as a refusal of the file. */
export function asOffice<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    const reason = error.code === "payload_too_large" ? "unpacked-too-large" : "damaged";
    throw new DocumentRefused(reason, { cause: error });
  }
}

/** Parses a part. A document type declaration, which the format forbids, is damage: no entity is ever read. */
export function parsePart(
  xml: string,
  part: string,
  namespaces: Readonly<Record<string, string>>,
  handlers: XmlHandlers,
): void {
  if (/<!DOCTYPE/i.test(xml)) throw new DocumentRefused("damaged");
  asOffice(() => parseXml(xml, part, namespaces, handlers));
}

/** What a file in the older container is: it has a password, or it is one of a program before 2007. */
export function refuseCompound(data: Uint8Array): void {
  if (!isCompoundFile(data)) return;
  const names = asOffice(() => compoundFileNames(data));
  if (names.includes("EncryptedPackage")) throw new DocumentRefused("encrypted");
  if (names.includes("WordDocument")) throw new DocumentRefused("old-word");
  if (names.includes("PowerPoint Document")) throw new DocumentRefused("old-slides");
  throw new DocumentRefused("type");
}

/** Opens an Office file, or answers `undefined` for a zip that is none. */
export function openOffice(data: Uint8Array, limits: OfficeLimits): OfficePackage | undefined {
  const pkg = asOffice(() => new ZipPackage(data, { maxBytes: limits.xmlBytes, maxFiles: 0 }));
  if (!pkg.has(CONTENT_TYPES)) return undefined;
  if (pkg.encrypted) throw new DocumentRefused("encrypted");
  let unpacked = 0;
  for (const name of pkg.names()) {
    if (MACRO_PART.test(name)) throw new DocumentRefused("macros");
    unpacked += pkg.declaredSize(name) ?? 0;
  }
  if (unpacked > limits.unpackedBytes) throw new DocumentRefused("unpacked-too-large");
  const text = (part: string) => asOffice(() => pkg.read([part])).get(part);
  const main = firstOfType(
    asOffice(() => readRelationships(pkg, "")),
    OFFICE_DOCUMENT,
  );
  if (main === undefined) throw new DocumentRefused("type");
  const types = new Map<string, string>();
  parsePart(text(CONTENT_TYPES) ?? "", CONTENT_TYPES, TYPES, {
    open(name, attrs) {
      if (name !== "ct:Override" && name !== "ct:Default") return;
      const { PartName, Extension, ContentType = "" } = attrs();
      if (MACRO_TYPE.test(ContentType)) throw new DocumentRefused("macros");
      types.set((PartName ?? `.${Extension}`).toLowerCase(), ContentType);
    },
  });
  const own = main.toLowerCase();
  const type = types.get(`/${own}`) ?? types.get(own.slice(own.lastIndexOf("."))) ?? "";
  return {
    kind: /wordprocessingml\.document\.main\+xml$/i.test(type)
      ? "word"
      : /presentationml\.(?:presentation|slideshow)\.main\+xml$/i.test(type)
        ? "slides"
        : "other",
    main,
    names: () => pkg.names(),
    text,
    size: (part) => pkg.declaredSize(part),
    bytes: (part) => asOffice(() => pkg.readBytes(part)),
    relationships: (part) => asOffice(() => readRelationships(pkg, part)),
  };
}
