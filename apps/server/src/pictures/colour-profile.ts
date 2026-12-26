// The colour space of a picture (an ICC profile) without its origin. Phones write photos in a wider
// colour space than the web's, and a browser shows them dull when the profile is gone. A profile
// also names the device, its maker and a date. So a new one is written from the numbers alone.

/**
 * The tags of a profile that hold numbers, by its colour space: primaries, curves and white point. All but
 * `chad` are required.
 */
const NUMBERS: Readonly<Record<string, readonly string[]>> = {
  "RGB ": ["rXYZ", "gXYZ", "bXYZ", "wtpt", "chad", "rTRC", "gTRC", "bTRC"],
  GRAY: ["wtpt", "chad", "kTRC"],
};
const TYPES: Readonly<Record<string, readonly string[]>> = {
  XYZ: ["XYZ "],
  chad: ["sf32"],
  TRC: ["curv", "para"],
};
const HEADER = 128;
/** The longest curve that is kept: 4096 points, so that three fit into one JPEG segment. */
const MAX_TAG_BYTES = 12 + 2 * 4096;

const typesOf = (tag: string) =>
  TYPES[tag === "chad" ? "chad" : tag.endsWith("TRC") ? "TRC" : "XYZ"] ?? [];

/** The content of a tag cut to what its type says it holds, or `null` when it holds more or less. */
function numbersOf(tag: string, content: Buffer): Buffer | null {
  if (content.length < 12) return null;
  const type = content.toString("latin1", 0, 4);
  if (!typesOf(tag).includes(type)) return null;
  let length: number;
  if (type === "XYZ ") length = 20;
  else if (type === "sf32") length = 8 + 9 * 4;
  else if (type === "curv") length = 12 + 2 * content.readUInt32BE(8);
  else {
    const parameters = [1, 3, 4, 5, 7][content.readUInt16BE(8)];
    if (parameters === undefined) return null;
    length = 12 + 4 * parameters;
  }
  if (length > content.length || length > MAX_TAG_BYTES) return null;
  const numbers = Buffer.from(content.subarray(0, length));
  // Reserved bytes.
  numbers.fill(0, 4, 8);
  if (type === "para") numbers.fill(0, 10, 12);
  return numbers;
}

/** The text a profile must have; version 2 and 4 write it differently. */
function neutralText(version: number, tag: "desc" | "cprt"): Buffer {
  if (version >= 4) {
    const text = Buffer.alloc(30);
    text.write("mluc", 0, "latin1");
    text.writeUInt32BE(1, 8);
    text.writeUInt32BE(12, 12);
    text.write("enUS", 16, "latin1");
    text.writeUInt32BE(2, 20);
    text.writeUInt32BE(28, 24);
    text.write("-", 29, "latin1");
    return text;
  }
  if (tag === "cprt") return Buffer.from("text\0\0\0\0-\0", "latin1");
  const text = Buffer.alloc(8 + 4 + 2 + 8 + 3 + 67);
  text.write("desc", 0, "latin1");
  text.writeUInt32BE(2, 8);
  text.write("-", 12, "latin1");
  return text;
}

/**
 * A profile with the same colours as `profile` that says nothing about where it comes from; `null`
 * for one that is no RGB or greyscale profile made of primaries and curves (the picture is then shown in the
 * web's own colour space). The same colours always give the same bytes.
 */
export function neutralProfile(profile: Buffer): Buffer | null {
  if (profile.length < HEADER + 4 || profile.toString("latin1", 36, 40) !== "acsp") return null;
  const version = profile[8] as number;
  if (version !== 2 && version !== 4) return null;
  const space = profile.toString("latin1", 16, 20);
  const wanted = Object.hasOwn(NUMBERS, space) ? NUMBERS[space] : undefined;
  if (wanted === undefined || profile.toString("latin1", 20, 24) !== "XYZ ") return null;
  const count = profile.readUInt32BE(HEADER);
  const found = new Map<string, Buffer>();
  for (let entry = 0; entry < Math.min(count, 100); entry++) {
    const at = HEADER + 4 + entry * 12;
    if (at + 12 > profile.length) return null;
    const tag = profile.toString("latin1", at, at + 4);
    if (!wanted.includes(tag)) continue;
    const offset = profile.readUInt32BE(at + 4);
    const length = profile.readUInt32BE(at + 8);
    if (offset + length > profile.length) return null;
    const numbers = numbersOf(tag, profile.subarray(offset, offset + length));
    if (numbers === null) return null;
    found.set(tag, numbers);
  }
  for (const tag of wanted) if (tag !== "chad" && !found.has(tag)) return null;
  const tags: [string, Buffer][] = [
    ["desc", neutralText(version, "desc")],
    ["cprt", neutralText(version, "cprt")],
  ];
  for (const tag of wanted) {
    const numbers = found.get(tag);
    if (numbers !== undefined) tags.push([tag, numbers]);
  }
  const table = Buffer.alloc(4 + tags.length * 12);
  table.writeUInt32BE(tags.length, 0);
  const contents: Buffer[] = [];
  let offset = HEADER + table.length;
  for (const [index, [tag, content]] of tags.entries()) {
    const at = 4 + index * 12;
    table.write(tag, at, "latin1");
    table.writeUInt32BE(offset, at + 4);
    table.writeUInt32BE(content.length, at + 8);
    const padded = Buffer.alloc(Math.ceil(content.length / 4) * 4);
    content.copy(padded);
    contents.push(padded);
    offset += padded.length;
  }
  const header = Buffer.alloc(HEADER);
  header.writeUInt32BE(offset, 0);
  header[8] = version;
  header.write(`mntr${space}XYZ `, 12, "latin1");
  header.write("acsp", 36, "latin1");
  // The white point of the connection space, D50: the same in every profile.
  header.writeUInt32BE(0xf6d6, 68);
  header.writeUInt32BE(0x10000, 72);
  header.writeUInt32BE(0xd32d, 76);
  return Buffer.concat([header, table, ...contents]);
}
