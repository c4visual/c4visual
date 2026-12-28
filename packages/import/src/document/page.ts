import type { KnowledgeLost } from "@c4visual/api-contract";
import { cleanForeignText, picturesOf, renamePictures } from "@c4visual/markdown";
import { checkMarkdown, MAX_PARTS } from "@c4visual/markdown/parse";

// What every reader of a file hands out (#661): pages in their order, whatever the format calls them.

export type LostCode = KnowledgeLost["code"];
export type LostCounts = Partial<Record<LostCode, number>>;

export type DocumentPage = PageText &
  (
    | {
        readonly kind: "page" | "slide" | "chapter";
        /** The earlier page it stands below; `null`: right below the file. */
        readonly below: number | null;
      }
    | {
        readonly kind: "entry";
        /** Where it lies in the zip. A folder ends with a slash. */
        readonly path: string;
        /** The path of the page it stands below. */
        readonly above: string | null;
      }
  );

interface PageText {
  /** From 1 on, without a gap. */
  readonly number: number;
  readonly title: string | null;
  /** Markdown of the closed subset, without the title. Each picture stands in it by the name `take` gave it. */
  readonly text: string;
  readonly tables: number;
  readonly lost: LostCounts;
}

export interface DocumentOptions {
  /** The name of the file, with which the addresses of its pages begin. */
  readonly name: string;
  /** The most pages of a PDF or Word file, or slides. */
  readonly pages: number;
  /** A person has confirmed the right to copy the text of a PDF file that says otherwise. */
  readonly copyAllowed: boolean;
  readonly zip: { readonly files: number; readonly unpackedBytes: number };
  /** Bytes of one picture. */
  readonly pictureBytes: number;
  /** Gets a picture's bytes and names it. Absent: the pictures do not come along. */
  readonly take?: (data: Uint8Array) => Promise<string>;
  /** What is missing somewhere in the file; before the first page, and only when there is anything. */
  readonly about: (lost: LostCounts) => Promise<void>;
  readonly page: (page: DocumentPage) => Promise<void>;
}

export const count = (lost: LostCounts, code: LostCode, by = 1): void => {
  lost[code] = (lost[code] ?? 0) + by;
};

/** Whether the bytes start as a picture that every browser shows. */
export function isWebPicture(data: Uint8Array): boolean {
  const start = Buffer.from(data.buffer, data.byteOffset, Math.min(12, data.byteLength));
  const text = start.toString("latin1");
  return (
    text.startsWith("\x89PNG\r\n") ||
    text.startsWith("\xff\xd8\xff") ||
    (text.startsWith("RIFF") && text.endsWith("WEBP"))
  );
}

/** A picture of the file, not read yet. */
export interface StoredPicture {
  /** What names it in the file: one that stands on every page is read once. */
  readonly key: string;
  readonly size: number;
  readonly bytes: () => Uint8Array;
}

export class Pictures {
  private readonly options: Pick<DocumentOptions, "take" | "pictureBytes">;
  private readonly known = new Map<
    string,
    { readonly name: string } | { readonly lost: LostCode }
  >();

  constructor(options: Pick<DocumentOptions, "take" | "pictureBytes">) {
    this.options = options;
  }

  get areWanted(): boolean {
    return this.options.take !== undefined;
  }

  async named(
    picture: StoredPicture | undefined,
  ): Promise<{ readonly name: string } | { readonly lost: LostCode }> {
    const { take, pictureBytes } = this.options;
    if (picture === undefined || take === undefined || picture.size === 0)
      return { lost: "picture-missing" };
    const known = this.known.get(picture.key);
    if (known !== undefined) return known;
    let found: { readonly name: string } | { readonly lost: LostCode };
    if (picture.size > pictureBytes) found = { lost: "picture-too-large" };
    else {
      const bytes = picture.bytes();
      found = isWebPicture(bytes) ? { name: await take(bytes) } : { lost: "picture-type" };
    }
    this.known.set(picture.key, found);
    return found;
  }

  /** The text with the pictures by the names `take` gave them. When they are not wanted, nothing is missing without them. */
  async placed(
    text: string,
    lost: LostCounts,
    find: (name: string) => StoredPicture | undefined,
  ): Promise<string> {
    const names = new Map<string, string>();
    if (this.areWanted)
      for (const own of picturesOf(text)) {
        const found = await this.named(find(own));
        if ("name" in found) names.set(own, found.name);
        else count(lost, found.lost);
      }
    return renamePictures(text, (own) => names.get(own));
  }
}

/** A text as the server takes it. One it would refuse is left out here, so that it costs this page and not the whole file. */
export function takeable(text: string, most: number, lost: LostCounts): string {
  const clean = cleanForeignText(text).trim();
  if (
    Buffer.byteLength(clean) <= most &&
    checkMarkdown(clean, { maxParts: MAX_PARTS, pageLinks: true }).problems.length === 0
  )
    return clean;
  count(lost, "unreadable-text");
  return "";
}

/** One line for a title, or nothing. A cut may leave half of a sign, so what remains is cleaned again. */
export function titleOf(text: string | null, most: number): string | null {
  const line = cleanForeignText(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return cleanForeignText(line.slice(0, most).toWellFormed()).trim() || null;
}
