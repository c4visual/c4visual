import { safeHref } from "@c4visual/markdown";

// Where a link of a foreign file leads, as every reader of files takes it: into Markdown, that is into git or a knowledge
// source, where nobody gets a password out again.

/** The longest address of a link. */
export const MAX_LINK_LENGTH = 2000;

export interface LinkTarget {
  readonly address: string;
  /** Whether a user name or a password was taken out of it. */
  readonly hadSignIn: boolean;
  /** With a password, how a text that shows the address may write the two: `erika:geheim@`. */
  readonly signIns: readonly string[];
}

/**
 * The address of a link a browser may open (`http`, `https`, `mailto`), written so that it cannot leave its place in
 * Markdown and without a user name and a password; `undefined` for any other one. `address` is a whole address, not
 * one that is relative to a page.
 */
export function linkTarget(address: string): LinkTarget | undefined {
  const href = safeHref(address.trim());
  if (href === undefined) return undefined;
  const url = new URL(href);
  const hadSignIn = url.username !== "" || url.password !== "";
  const hadPassword = url.password !== "";
  const asWritten = /\/\/([^/?#]*@)/.exec(address)?.[1] ?? "";
  const signIns = [asWritten, unescaped(asWritten), `${url.username}:${url.password}@`];
  url.username = "";
  url.password = "";
  const written = url.href.replace(
    /[\s()<>|\\`]/g,
    (character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`,
  );
  if (written.length > MAX_LINK_LENGTH) return undefined;
  return { address: written, hadSignIn, signIns: hadPassword ? signIns : [] };
}

function unescaped(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The text of the link that leads to `target`, without its password: a link often shows its own address. `parts` are all
 * parts of that one link, since a password may run over several of them; one that is empty then is left out. A link
 * always keeps something to be seen, else its address. A user name alone stays: it is no secret, and `name@host` may be meant for mail.
 */
export function withoutSignIn<Part extends { readonly text: string }>(
  parts: readonly Part[],
  { address, signIns }: LinkTarget,
): Part[] {
  const text = parts.map((part) => part.text).join("");
  const isCut = new Set<number>();
  for (const word of signIns) {
    if (word === "") continue;
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length))
      for (let sign = 0; sign < word.length; sign++) isCut.add(at + sign);
  }
  if (isCut.size === 0) return [...parts];
  let start = 0;
  const left = parts.flatMap((part): Part[] => {
    const from = start;
    start += part.text.length;
    const kept = part.text
      .split("")
      .filter((_, at) => !isCut.has(from + at))
      .join("");
    return kept === "" ? [] : [{ ...part, text: kept }];
  });
  const [first] = parts;
  const isSeen = left.some((part) => part.text.trim() !== "");
  return isSeen || first === undefined ? left : [{ ...first, text: address }];
}
