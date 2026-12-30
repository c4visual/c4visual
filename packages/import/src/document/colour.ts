// Colours of Office files as far as the file itself says them: text in the colour of its ground is there, and nobody sees it.

/** Below this difference in red, green or blue, of 255, nobody tells a letter from its ground. */
const FAINT = 20;

/** 0xRRGGBB of six hexadecimal digits; `undefined` for anything else, such as `auto`. */
export const hexColour = (value: string | undefined): number | undefined =>
  value !== undefined && /^[0-9a-f]{6}$/i.test(value) ? Number.parseInt(value, 16) : undefined;

/** Whether two colours look the same; `false` when one of them is not known. */
export const isSameColour = (one: number | undefined, other: number | undefined): boolean =>
  one !== undefined &&
  other !== undefined &&
  [16, 8, 0].every((by) => Math.abs(((one >> by) & 255) - ((other >> by) & 255)) < FAINT);
