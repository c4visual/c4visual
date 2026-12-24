import { type PaletteElement, rankPaletteElements } from "../src/features/element/palette-elements";

/** The entries the palette lists for `search`, best first. */
export function searchPaletteElements(
  elements: readonly PaletteElement[],
  search: string,
): PaletteElement[] {
  return rankPaletteElements(elements, search).map((match) => match.element);
}
