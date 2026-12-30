/** A picture as the readers write it. Its text ends at any bracket without an escape, so that no text makes the search slow. */
const PICTURE = /!\[((?:\\.|[^[\]\\])*)\]\(picture:([\w-]{1,100})\)/g;

/** The names of the pictures in a text, each once, in its order. */
export const picturesOf = (text: string): string[] => [
  ...new Set([...text.matchAll(PICTURE)].map((match) => match[2] as string)),
];

/** Gives each picture the name `named` has for it. One it has none for leaves the text that stood for it. */
export const renamePictures = (text: string, named: (name: string) => string | undefined): string =>
  text.replace(PICTURE, (_, alt: string, name: string) => {
    const other = named(name);
    return other === undefined ? alt : `![${alt}](picture:${other})`;
  });

/** The text without its pictures. */
export const withoutPictures = (text: string): string => text.replace(PICTURE, "");

/** Under which rights a picture stands, as the reader of a wiki writes it right behind the picture: a link to the page that says so. */
export interface PictureCredit {
  readonly text: string;
  readonly address: string;
}

/** Behind a picture: the end of a link around it, a new line with the marks of a quote or a list, and the credit. */
const CREDIT =
  /(?:\]\([^()\s]{0,4000}\))?[\\\s>]{0,200}\[((?:\\.|[^[\]\\]){1,1000})\]\(([^()\s]{1,4000})\)/y;

/** The credits of all pictures in a text, each once; `undefined` when a picture has none, so that nobody takes them for all. */
export function creditsOf(text: string): PictureCredit[] | undefined {
  const credits = new Map<string, PictureCredit>();
  for (const picture of text.matchAll(PICTURE)) {
    CREDIT.lastIndex = picture.index + picture[0].length;
    const [, words = "", written = ""] = CREDIT.exec(text) ?? [];
    if (!/^https?:/.test(written)) return undefined;
    const credit = { text: unescaped(words), address: written.replaceAll("&amp;", "&") };
    credits.set(`${credit.address} ${credit.text}`, credit);
  }
  return [...credits.values()];
}

/**
 * The text with a link in the place of each picture whose credit names one of `addresses`, as {@link creditsOf} tells them: the words of the picture, or the name of its file, lead to that
 * page. Something stays in each place because an entry of a list, a quote or a line without anything in it would be read as something else.
 */
export function picturesAsLinks(text: string, addresses: ReadonlySet<string>): string {
  const parts: string[] = [];
  let from = 0;
  for (const picture of text.matchAll(PICTURE)) {
    const end = picture.index + picture[0].length;
    CREDIT.lastIndex = end;
    const [credit = "", , written = ""] = CREDIT.exec(text) ?? [];
    const address = written.replaceAll("&amp;", "&");
    if (!addresses.has(address)) continue;
    // Around the picture there may be a link of its own, which leads elsewhere.
    const isInLink = credit.startsWith("](") && text[picture.index - 1] === "[";
    const before = text.slice(from, isInLink ? picture.index - 1 : picture.index);
    // A "!" right before a link would make a picture of it.
    const isMark = /(?<!\\)(?:\\\\)*!$/.test(before.slice(-200));
    parts.push(isMark ? `${before.slice(0, -1)}\\!` : before);
    const words = unescaped(picture[1] ?? "").trim() || nameIn(address);
    parts.push(`[${words.replace(/[\\`*_[\]<>&|~]/g, "\\$&")}](${written})`);
    from = end + credit.length;
  }
  return parts.join("") + text.slice(from);
}

/** What the end of an address calls the file: `Maske 1.png` in `…/wiki/Datei:Maske_1.png` and in `…?title=Datei:Maske_1.png`. */
function nameIn(address: string): string {
  const last = address.slice(Math.max(address.lastIndexOf("/"), address.lastIndexOf("=")) + 1);
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // Then as it is written.
  }
  const plain = name
    .slice(name.indexOf(":") + 1)
    .replace(/[_\s\p{C}]+/gu, " ")
    .trim();
  return [...plain].slice(0, 60).join("") || "…";
}

/** Words as they were before a reader wrote them as Markdown. */
const unescaped = (words: string) => words.replace(/\\([!-/:-@[-`{-~])/g, "$1");
