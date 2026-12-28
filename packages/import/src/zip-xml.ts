/// <reference path="./saxen.d.ts" />
import { Parser } from "saxen";
import { type ImportError, type ImportReadLimits, invalidImport, tooLarge } from "./errors";
import { inflateZipEntry, readZipDirectory, type ZipEntry, ZipFormatError } from "./zip";

// What the two zipped XML workbook formats share (`.xlsx` in xlsx.ts, `.ods` in ods.ts): the zip
// package inflated within the size limit and the XML parts read with saxen.

/** Excel's sheet bounds, which every workbook reader keeps: rows 1–1048576, columns A–XFD. */
export const MAX_ROW = 1_048_576;
export const MAX_COLUMN = 16_384;

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** A damaged or foreign workbook: `invalid_import` `unsupported_format`. */
export function damaged(message: string): ImportError {
  return invalidImport("unsupported_format", message);
}

/** A number cell's text: the shortest form of its value (`1.5E-3` → `0.0015`). */
export function numberText(value: string): string {
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) ? String(number) : value;
}

/** XML character references and the five predefined entities; anything else stays as written. */
export function decodeXml(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g,
    (match, hex, dec, name) => {
      if (name !== undefined) {
        return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name as "amp"];
      }
      const code = Number.parseInt(hex ?? dec, hex === undefined ? 10 : 16);
      const valid = code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : match;
    },
  );
}

export function normalizeLineBreaks(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

export interface XmlHandlers {
  readonly open?: (name: string, attrs: () => Readonly<Record<string, string>>) => void;
  readonly close?: (name: string) => void;
  /** Character data, line breaks normalized and entities decoded (also CDATA sections). */
  readonly text?: (value: string) => void;
}

/**
 * Parses one XML part with saxen in namespace mode (`namespaces`: URI → the prefix element and
 * attribute names get). A malformed part (also one cut short, as from a zip entry that declared
 * too small a size) is `unsupported_format`. saxen reads no DTD, so entities cannot expand (no
 * XXE, no billion laughs).
 */
export function parseXml(
  xml: string,
  part: string,
  namespaces: Readonly<Record<string, string>>,
  handlers: XmlHandlers,
): void {
  const parser = new Parser();
  parser.ns({ ...namespaces });
  parser.on("error", (error) => {
    throw damaged(`${part} is not well-formed XML: ${error.message}`);
  });
  const { open, close, text } = handlers;
  if (open !== undefined) {
    parser.on("openTag", (name, getAttrs) => {
      let attrs: Readonly<Record<string, string>> | undefined;
      open(name, () => {
        if (attrs === undefined) {
          const raw = getAttrs();
          attrs = Object.fromEntries(
            Object.entries(raw === false ? {} : raw).map(([key, value]) => [key, decodeXml(value)]),
          );
        }
        return attrs;
      });
    });
  }
  if (close !== undefined) parser.on("closeTag", close);
  if (text !== undefined) {
    // XML reads a literal CRLF or CR as LF (XML 1.0 §2.11; Excel writes CRLF in cell texts); a
    // carriage return written as `&#13;` or `_x000D_` stays.
    parser.on("text", (value) => text(decodeXml(normalizeLineBreaks(value))));
    parser.on("cdata", (value) => text(normalizeLineBreaks(value)));
  }
  parser.parse(xml);
}

/** The zip entries of a workbook package, inflated on demand within the size limit. */
export class ZipPackage {
  private readonly data: Uint8Array;
  private readonly limits: ImportReadLimits;
  private readonly entries = new Map<string, ZipEntry>();
  private inflatedBytes = 0;
  private readonly unpacked = new Map<string, Uint8Array>();

  /**
   * Reads the central directory only (nothing is inflated). A name listed twice, and entries
   * that share or overlap their data, are `unsupported_format` (`readZipDirectory`).
   */
  constructor(data: Uint8Array, limits: ImportReadLimits) {
    this.data = data;
    this.limits = limits;
    let entries: ZipEntry[];
    try {
      entries = readZipDirectory(data);
    } catch (error) {
      if (error instanceof ZipFormatError) throw damaged("The zip archive is unreadable");
      throw error;
    }
    for (const entry of entries) {
      if (entry.name.endsWith("/")) continue;
      if (this.entries.has(entry.name)) throw damaged(`Duplicate zip entry: ${entry.name}`);
      this.entries.set(entry.name, entry);
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The names of all files in the package. */
  names(): IterableIterator<string> {
    return this.entries.keys();
  }

  /** The uncompressed size the package declares for a file, `undefined` when it has none of the name. */
  declaredSize(name: string): number | undefined {
    return this.entries.get(name)?.size;
  }

  /** Whether any file carries the zip format's own password protection. */
  get encrypted(): boolean {
    return [...this.entries.values()].some((entry) => (entry.flags & 0x0001) !== 0);
  }

  /**
   * The bytes of a file that exists. They do not count against `maxBytes`: the caller checks
   * {@link declaredSize} first, past which nothing is inflated.
   */
  readBytes(name: string): Uint8Array {
    const entry = this.entries.get(name);
    if (entry === undefined) throw damaged(`Missing zip entry: ${name}`);
    return this.inflate(entry);
  }

  /** {@link readBytes}, unpacked once and kept: for a large part that is read again. */
  readBytesOnce(name: string): Uint8Array {
    const bytes = this.unpacked.get(name) ?? this.readBytes(name);
    this.unpacked.set(name, bytes);
    return bytes;
  }

  /**
   * The texts of the named entries that exist. Their declared uncompressed sizes count against
   * `maxBytes` (with everything inflated before) before any byte is inflated (413
   * `payload_too_large`), and each entry is inflated no further than its declared size
   * (`inflateZipEntry`; one that is larger or smaller is `unsupported_format`), so neither the
   * memory nor the work of a zip bomb passes the bound.
   */
  read(names: readonly string[]): Map<string, string> {
    const wanted = [...new Set(names)].flatMap((name) => {
      const entry = this.entries.get(name);
      return entry === undefined ? [] : [entry];
    });
    for (const entry of wanted) {
      this.inflatedBytes += entry.size;
      if (this.inflatedBytes > this.limits.maxBytes) throw tooLarge(this.limits);
    }
    const texts = new Map<string, string>();
    for (const entry of wanted) {
      const bytes = this.inflate(entry);
      try {
        const text = utf8.decode(bytes);
        texts.set(entry.name, text.startsWith("﻿") ? text.slice(1) : text);
      } catch {
        throw damaged(`${entry.name} is not UTF-8`);
      }
    }
    return texts;
  }

  private inflate(entry: ZipEntry): Uint8Array {
    try {
      return inflateZipEntry(this.data, entry);
    } catch (error) {
      if (error instanceof ZipFormatError) throw damaged(`Unreadable zip entry: ${entry.name}`);
      throw error;
    }
  }
}
