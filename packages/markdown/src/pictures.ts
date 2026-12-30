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

/** Words as they were before a reader wrote them as Markdown. */
const unescaped = (words: string) => words.replace(/\\([!-/:-@[-`{-~])/g, "$1");
