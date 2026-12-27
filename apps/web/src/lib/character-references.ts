import { characterEntities } from "character-entities";

/**
 * `decode-named-character-reference` for the web build: `vite.config.ts` resolves it to this module. The package's
 * own version for browsers asks the DOM what `&auml;` means, and the Markdown parser runs in a worker, which has
 * none. This is the package's version without the DOM.
 */
export function decodeNamedCharacterReference(value: string): string | false {
  return Object.hasOwn(characterEntities, value) ? (characterEntities[value] ?? false) : false;
}
