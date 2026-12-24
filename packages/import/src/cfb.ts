// OLE2 compound files (Compound File Binary, [MS-CFB]): the container of `.xls` workbooks (the
// stream `Workbook`, read by xls.ts) and of password-protected OOXML files ([MS-OFFCRYPTO]: the
// encrypted `.xlsx` package is the stream `EncryptedPackage`).

import { invalidImport } from "./errors";

const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

/** Sector ids from here on are markers (end of chain, free, FAT or DIFAT sector), not sectors. */
const MAX_REGULAR_SECTOR = 0xfffffffa;
const HEADER_DIFAT_ENTRIES = 109;
const DIRECTORY_ENTRY_BYTES = 128;
const MINI_SECTOR_BYTES = 64;
/** Directory entry types: storage, stream, root storage. */
const STREAM = 2;
const ROOT = 5;
const NAMED_ENTRY_TYPES = new Set([1, STREAM, ROOT]);

const utf16 = new TextDecoder("utf-16le");

/** Whether `data` starts with the compound file signature. */
export function isCompoundFile(data: Uint8Array): boolean {
  return MAGIC.every((byte, index) => data[index] === byte);
}

interface DirectoryEntry {
  readonly name: string;
  readonly type: number;
  /** The first sector (or mini sector) of the stream. */
  readonly start: number;
  /** The stream's size in bytes (the low 32 bits: version 3 files store no more). */
  readonly size: number;
}

/**
 * A compound file's directory and streams. A damaged file yields the entries read up to the
 * damage; a stream that is not whole is refused. Every chain is bounded by the file's sector count and never visits
 * a sector twice, so a cyclic or oversized chain cannot run away and no stream is larger than the
 * file.
 */
class CompoundFile {
  private readonly data: Uint8Array;
  private readonly sectorSize: number = 512;
  private readonly sectorCount: number = 0;
  private readonly fatSectors: number[] = [];
  private readonly miniCutoff: number = 0;
  private readonly miniFatStart: number = MAX_REGULAR_SECTOR;
  readonly entries: DirectoryEntry[] = [];

  constructor(data: Uint8Array) {
    this.data = data;
    if (data.byteLength < 512) return;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const shift = view.getUint16(0x1e, true);
    if (shift !== 9 && shift !== 12) return;
    this.sectorSize = 1 << shift;
    // A writer may leave the last sector unpadded: it counts with the bytes it has.
    this.sectorCount = Math.ceil(data.byteLength / this.sectorSize) - 1;
    this.miniCutoff = view.getUint32(0x38, true);
    this.miniFatStart = view.getUint32(0x3c, true);

    // The FAT's sectors: 109 ids in the header, the rest in the chain of DIFAT sectors.
    for (let i = 0; i < HEADER_DIFAT_ENTRIES; i++) {
      const id = view.getUint32(0x4c + 4 * i, true);
      if (id < MAX_REGULAR_SECTOR) this.fatSectors.push(id);
    }
    const perDifat = this.sectorSize / 4 - 1;
    let difat = view.getUint32(0x44, true);
    for (let hops = 0; hops < this.sectorCount; hops++) {
      if (this.fatSectors.length > this.sectorCount) break;
      const block = this.sector(difat);
      if (block === undefined) break;
      for (let i = 0; i < perDifat; i++) {
        const id = block.getUint32(4 * i, true);
        if (id < MAX_REGULAR_SECTOR) this.fatSectors.push(id);
      }
      difat = block.getUint32(4 * perDifat, true);
    }

    for (const id of this.chain(view.getUint32(0x30, true))) {
      const block = this.sector(id);
      if (block === undefined) break;
      for (let offset = 0; offset < this.sectorSize; offset += DIRECTORY_ENTRY_BYTES) {
        const nameBytes = block.getUint16(offset + 0x40, true);
        const type = block.getUint8(offset + 0x42);
        if (!NAMED_ENTRY_TYPES.has(type) || nameBytes < 2 || nameBytes > 64) continue;
        const start = block.byteOffset + offset;
        this.entries.push({
          name: utf16.decode(new Uint8Array(block.buffer, start, nameBytes - 2)),
          type,
          start: block.getUint32(offset + 0x74, true),
          size: block.getUint32(offset + 0x78, true),
        });
      }
    }
  }

  /**
   * The bytes of the named stream (case-insensitive, as [MS-CFB] compares names), `undefined`
   * when there is none: from the mini stream when it is smaller than the cutoff (4096 bytes).
   *
   * @throws ImportError `unsupported_format` when its chain holds less than the directory declares
   */
  stream(name: string): Uint8Array | undefined {
    const wanted = name.toUpperCase();
    const entry = this.entries.find(
      (candidate) => candidate.type === STREAM && candidate.name.toUpperCase() === wanted,
    );
    if (entry === undefined) return undefined;
    const bytes = this.streamBytes(entry);
    if (bytes.byteLength < entry.size) {
      throw invalidImport("unsupported_format", "A stream of the compound file is cut off");
    }
    return bytes;
  }

  /** The bytes of a stream as far as its chain leads. */
  private streamBytes(entry: DirectoryEntry): Uint8Array {
    const sectors = (id: number) => this.sectorBytes(id);
    if (entry.size >= this.miniCutoff) {
      return this.join(this.chain(entry.start), this.sectorSize, entry.size, sectors);
    }
    const root = this.entries.find((candidate) => candidate.type === ROOT);
    if (root === undefined) return new Uint8Array(0);
    const ministream = this.join(this.chain(root.start), this.sectorSize, root.size, sectors);
    const miniFatIds = this.chain(this.miniFatStart);
    const miniFat = this.join(miniFatIds, this.sectorSize, Number.MAX_SAFE_INTEGER, sectors);
    const miniView = new DataView(miniFat.buffer, miniFat.byteOffset, miniFat.byteLength);
    const miniCount = Math.ceil(ministream.byteLength / MINI_SECTOR_BYTES);
    const miniChain = this.walk(entry.start, miniCount, (id) =>
      4 * id + 4 <= miniView.byteLength ? miniView.getUint32(4 * id, true) : MAX_REGULAR_SECTOR,
    );
    return this.join(miniChain, MINI_SECTOR_BYTES, entry.size, (id) =>
      ministream.subarray(id * MINI_SECTOR_BYTES, (id + 1) * MINI_SECTOR_BYTES),
    );
  }

  /** A whole sector of the FAT, the DIFAT or the directory; one cut short counts as missing. */
  private sector(id: number): DataView | undefined {
    const bytes = this.sectorBytes(id);
    if (bytes === undefined || bytes.byteLength < this.sectorSize) return undefined;
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** The bytes of a sector, fewer for the file's last one when it is not padded. */
  private sectorBytes(id: number): Uint8Array | undefined {
    if (id >= MAX_REGULAR_SECTOR || id >= this.sectorCount) return undefined;
    const start = (id + 1) * this.sectorSize;
    return this.data.subarray(start, start + this.sectorSize);
  }

  /** The next sector of a chain, looked up in the FAT sector that holds the id. */
  private next(id: number): number {
    const perFat = this.sectorSize / 4;
    const fatSector = this.fatSectors[Math.floor(id / perFat)];
    const block = fatSector === undefined ? undefined : this.sector(fatSector);
    return block === undefined ? MAX_REGULAR_SECTOR : block.getUint32(4 * (id % perFat), true);
  }

  private chain(start: number): number[] {
    return this.walk(start, this.sectorCount, (id) => this.next(id));
  }

  /** The ids of a chain from `start`, each below `count` and visited once. */
  private walk(start: number, count: number, next: (id: number) => number): number[] {
    const ids: number[] = [];
    const seen = new Set<number>();
    for (let id = start; id < MAX_REGULAR_SECTOR && id < count && !seen.has(id); id = next(id)) {
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }

  /** The units of a chain joined, cut at `size` bytes; nothing follows a unit cut short. */
  private join(
    ids: readonly number[],
    unit: number,
    size: number,
    bytesOf: (id: number) => Uint8Array | undefined,
  ): Uint8Array {
    const out = new Uint8Array(Math.min(size, ids.length * unit));
    let at = 0;
    for (const id of ids) {
      if (at >= out.byteLength) break;
      const bytes = bytesOf(id);
      if (bytes === undefined) break;
      const part = bytes.subarray(0, out.byteLength - at);
      out.set(part, at);
      at += part.byteLength;
      if (bytes.byteLength < unit) break;
    }
    return out.subarray(0, at);
  }
}

/**
 * The names of the storages and streams in a compound file's directory, in directory order. A
 * damaged file yields the names read up to the damage.
 */
export function compoundFileNames(data: Uint8Array): string[] {
  return new CompoundFile(data).entries.map((entry) => entry.name);
}

/**
 * The bytes of the named stream of a compound file (case-insensitive), `undefined` when the file
 * has no such stream; never larger than the file.
 *
 * @throws ImportError `unsupported_format` for a stream cut by damage
 */
export function compoundFileStream(data: Uint8Array, name: string): Uint8Array | undefined {
  return new CompoundFile(data).stream(name);
}

/** Whether a compound file is an encrypted OOXML package (a password-protected `.xlsx`). */
export function isEncryptedPackage(data: Uint8Array): boolean {
  return compoundFileNames(data).includes("EncryptedPackage");
}
