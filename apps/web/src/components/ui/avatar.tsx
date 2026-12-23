import { PALETTE_CLASSES, PALETTE_COLOURS, type PaletteColour } from "@c4visual/diagram-ui";
import { UserIcon } from "lucide-react";
import { cn } from "../../lib/utils";

/** Text in brackets, also without its closing one: "Mertens Dirk (IT)", "Dirk Mertens [extern". */
const BRACKETED = /[([{][^)\]}]*[)\]}]?/gu;
const LETTERS_AND_DIGITS = /[\p{L}\p{N}]/gu;

function lettersOf(text: string): string[] {
  return text.match(LETTERS_AND_DIGITS) ?? [];
}

/**
 * Two initials: first and last word ("Dirk Mertens" → "DM"), else the word's first two letters or
 * digits ("admin" → "AD"). Company directories add a department to the name, so text in brackets
 * and words that do not start with a letter or digit do not count ("Mertens Dirk (IT)" → "MD");
 * when nothing else is left, they do ("(IT)" → "IT"). Never punctuation; "" for a name without
 * any letter or digit.
 */
export function initials(name: string): string {
  // Composed, so that an umlaut typed as letter and accent stays one character.
  const text = name.normalize("NFC");
  const words = text
    .replace(BRACKETED, " ")
    .split(/\s+/u)
    .filter((word) => /^[\p{L}\p{N}]/u.test(word));
  const first = lettersOf(words[0] ?? text);
  const last = lettersOf(words.at(-1) ?? "");
  const letters = words.length > 1 ? [first[0], last[0]] : first.slice(0, 2);
  return letters.join("").toLocaleUpperCase();
}

/**
 * The palette colour of a person's avatar: FNV-1a over the display name's UTF-16 code units. The
 * name is the key, not the user id: ids are random per install, and the same name shall have the
 * same colour everywhere. A change here recolours everyone (`test/avatar.test.tsx` pins names).
 */
export function avatarColour(displayName: string): PaletteColour {
  const text = displayName.normalize("NFC").trim();
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return PALETTE_COLOURS[hash % PALETTE_COLOURS.length] ?? "blue";
}

const SIZES = {
  /** The top bar. */
  bar: { box: "size-9 text-[13px]", icon: "size-[18px]" },
  /** A comment in a conversation. */
  comment: { box: "size-7 text-xs", icon: "size-3.5" },
} as const;

/**
 * A person's initials in a circle, in the colour of their display name (ADR-0039's palette
 * tokens). Decorative: the place that draws it names the person beside it or in its accessible
 * name, so the colour is never the only sign.
 *
 * `name` is the text shown for the person; `displayName` their own name, absent when `name` is a
 * stand-in (the user id, „Sie“, „Gast“, "Person ohne Anzeigenamen"): the avatar then keeps the
 * neutral `accent-tint` / `accent`. A name without a letter or digit shows the neutral icon, as
 * does no name at all.
 */
export function Avatar(props: {
  readonly name?: string | undefined;
  readonly displayName?: string | null | undefined;
  readonly size: keyof typeof SIZES;
  readonly title?: string;
}) {
  const letters = initials(props.name ?? "");
  const size = SIZES[props.size];
  const colour =
    letters === "" || props.displayName == null ? undefined : avatarColour(props.displayName);
  const look =
    colour === undefined
      ? "bg-accent-tint text-accent"
      : cn(PALETTE_CLASSES[colour].fill, PALETTE_CLASSES[colour].text);
  return (
    <span
      aria-hidden="true"
      title={props.title}
      data-avatar={colour ?? "neutral"}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        size.box,
        look,
      )}
    >
      {letters === "" ? <UserIcon className={size.icon} strokeWidth={1.8} /> : letters}
    </span>
  );
}
