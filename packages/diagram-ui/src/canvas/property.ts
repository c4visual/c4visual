import { propertyFacetParts, type ViewPropertyFacet } from "@c4visual/views";
import { TILE_SURFACE, tileLook } from "./heatmap";
import { PALETTE_CLASSES, type PaletteColour } from "./palette";
import { labelText, type Translate } from "./vocabulary";

export function propertyText(facet: ViewPropertyFacet, t: Translate): string {
  return propertyFacetParts(facet)
    .map((part) => labelText(part, t))
    .join("");
}
/**
 * Existing heatmap background only; other card borders/status marks keep their own priority. A
 * colour profile's `colour` for the value (ADR-0039) replaces the Standard look's background.
 */
export function propertyFill(facet: ViewPropertyFacet, colour?: PaletteColour): string {
  if (colour !== undefined) return PALETTE_CLASSES[colour].fill;
  const look = tileLook("property", facet.value, facet.mixed, facet.grade);
  return TILE_SURFACE[look].split(/\s+/).find((part) => part.startsWith("bg-")) ?? "bg-surface";
}

/** The facet's value line: the palette colour's text token, else `text` as before. */
export function propertyTextClass(colour: PaletteColour | undefined): string {
  return colour === undefined ? "text-text" : PALETTE_CLASSES[colour].text;
}

/**
 * A legend-style sample of a facet's look (border and background): the colour profile's palette
 * colour (ADR-0039), else the Standard tile look. Administration · Farben shows these.
 */
export function propertySwatchClass(
  facet: Pick<ViewPropertyFacet, "value" | "mixed" | "grade">,
  colour?: PaletteColour,
): string {
  if (colour !== undefined) {
    return `border border-solid ${PALETTE_CLASSES[colour].border} ${PALETTE_CLASSES[colour].fill}`;
  }
  return TILE_SURFACE[tileLook("property", facet.value, facet.mixed, facet.grade)];
}
