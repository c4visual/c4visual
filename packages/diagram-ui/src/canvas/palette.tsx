/**
 * The palette of „Einfärben nach“ (ADR-0039): ten fixed
 * colours, each a fill tint, a border and a text token per theme (`--c4v-palette-<colour>-tint`,
 * `-border`, `-text` in `theme/tokens.css`, contrast-checked by `test/palette.test.ts`). A colour
 * profile maps a property's values to these names. „Standard“ has default colours for the
 * well-known properties' values (`STANDARD_PROPERTY_COLOURS` in `@c4visual/views/export`, ADR-0039
 * update 2026-11-30); a profile overrides them value by value, and a value without either
 * keeps its Standard look (`tileLook`). "nicht angegeben" and "gemischt" never take a colour. The
 * value's label stays on every card, so the colour is never the only sign.
 *
 * The app passes the active profile's colours with `<ColourProfileProvider>`; the canvas, the
 * legend and the presentation's legend read them for the graph's coloured property
 * (`colouredProperty`: the landscape's, the data model's and the lineage's `propertyColoring`, the
 * capability map's property colourings). Without a provider (the VS Code preview, tests) they draw
 * Standard, with its default colours.
 */
import type { ViewPropertyFacet } from "@c4visual/views";
import { PROPERTY_PALETTE, type SystemKinds, withStandardColours } from "@c4visual/views/export";
import { createContext, type ReactNode, useContext, useMemo } from "react";

/** The ten colours, the same list as `@c4visual/views/export`'s `PROPERTY_PALETTE`. */
export const PALETTE_COLOURS = PROPERTY_PALETTE;
export type PaletteColour = (typeof PALETTE_COLOURS)[number];

/** The token classes of a palette colour, written out so Tailwind finds them. */
export interface PaletteClasses {
  readonly fill: string;
  readonly border: string;
  readonly text: string;
}

export const PALETTE_CLASSES: Readonly<Record<PaletteColour, PaletteClasses>> = {
  red: {
    fill: "bg-palette-red-tint",
    border: "border-palette-red-border",
    text: "text-palette-red-text",
  },
  orange: {
    fill: "bg-palette-orange-tint",
    border: "border-palette-orange-border",
    text: "text-palette-orange-text",
  },
  amber: {
    fill: "bg-palette-amber-tint",
    border: "border-palette-amber-border",
    text: "text-palette-amber-text",
  },
  green: {
    fill: "bg-palette-green-tint",
    border: "border-palette-green-border",
    text: "text-palette-green-text",
  },
  teal: {
    fill: "bg-palette-teal-tint",
    border: "border-palette-teal-border",
    text: "text-palette-teal-text",
  },
  blue: {
    fill: "bg-palette-blue-tint",
    border: "border-palette-blue-border",
    text: "text-palette-blue-text",
  },
  indigo: {
    fill: "bg-palette-indigo-tint",
    border: "border-palette-indigo-border",
    text: "text-palette-indigo-text",
  },
  violet: {
    fill: "bg-palette-violet-tint",
    border: "border-palette-violet-border",
    text: "text-palette-violet-text",
  },
  pink: {
    fill: "bg-palette-pink-tint",
    border: "border-palette-pink-border",
    text: "text-palette-pink-text",
  },
  grey: {
    fill: "bg-palette-grey-tint",
    border: "border-palette-grey-border",
    text: "text-palette-grey-text",
  },
};

export function isPaletteColour(value: unknown): value is PaletteColour {
  return typeof value === "string" && (PALETTE_COLOURS as readonly string[]).includes(value);
}

/** One property's colours: value → palette colour name. */
export type ValueColours = Readonly<Record<string, string>>;
/** A profile's colours: property key → value → palette colour name. */
export type ProfileColourMap = Readonly<Record<string, ValueColours>>;

const ProfileColoursContext = createContext<ProfileColourMap | undefined>(undefined);

/** The active colour profile's colours for every canvas and legend inside. */
export function ColourProfileProvider(props: {
  readonly colours: ProfileColourMap | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return <ProfileColoursContext value={props.colours}>{props.children}</ProfileColoursContext>;
}

/**
 * The colours of `property` to draw: Standard's defaults, overridden value by value by the active
 * profile's (`withStandardColours`); `undefined` when nothing is coloured. `systems`: a system
 * colouring's values with their systems' kinds (`graph.propertyColoring.buckets`), whose Standard
 * colours follow the kind.
 */
export function useValueColours(
  property: string | undefined,
  systems?: SystemKinds,
): ValueColours | undefined {
  const profile = useContext(ProfileColoursContext);
  const own =
    profile === undefined || property === undefined || !Object.hasOwn(profile, property)
      ? undefined
      : profile[property];
  return useMemo(() => withStandardColours(property, own, systems), [property, own, systems]);
}

const CanvasColoursContext = createContext<ValueColours | undefined>(undefined);

/** Inside a canvas: the colours of the property its graph is coloured by (`ViewCanvas` sets it). */
export function CanvasColours(props: {
  readonly colours: ValueColours | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return <CanvasColoursContext value={props.colours}>{props.children}</CanvasColoursContext>;
}

/** The colours of the canvas's property, for its cards and lanes. */
export function useCanvasColours(): ValueColours | undefined {
  return useContext(CanvasColoursContext);
}

/**
 * The palette colour of a facet: its value's in `colours`; none for "nicht angegeben", "gemischt"
 * and a value the profile leaves at Standard.
 */
export function facetColour(
  facet: Pick<ViewPropertyFacet, "value" | "mixed">,
  colours: ValueColours | undefined,
): PaletteColour | undefined {
  if (colours === undefined || facet.mixed === true || facet.value === undefined) return undefined;
  if (!Object.hasOwn(colours, facet.value)) return undefined;
  const colour = colours[facet.value];
  return isPaletteColour(colour) ? colour : undefined;
}
