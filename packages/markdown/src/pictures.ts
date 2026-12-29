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
