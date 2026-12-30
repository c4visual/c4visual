// Effects of letters in Office files. An effect that is named is not yet one that draws something: Word writes many of them with nothing in them, to say "none".

/** Whether the file says that a value is nothing; one it does not name says so little that the effect counts. */
const isZero = (value: string | undefined): boolean =>
  value !== undefined && Number.parseFloat(value) === 0;

/** A size of 100000 or "100%", or none that is said: that of the letters. */
const isFull = (value: string | undefined): boolean =>
  value === undefined || Number.parseFloat(value) * (value.endsWith("%") ? 1000 : 1) === 100_000;

/**
 * Whether a glow, a shadow or a reflection draws anything; `of` answers an attribute of it. In doubt it does: then nobody can say that a text in the colour of its
 * ground is not seen.
 */
export function drawsEffect(name: string, of: (name: string) => string | undefined): boolean {
  switch (name) {
    case "glow":
      return !isZero(of("rad"));
    case "reflection":
      return !(isZero(of("stA")) && (of("endA") === undefined || isZero(of("endA"))));
    case "shadow":
    case "outerShdw":
    case "innerShdw": {
      if (isZero(of("sx")) || isZero(of("sy"))) return false;
      // Right behind the letters, as large as they are and not blurred, nobody sees it. A smaller one falls between them.
      const isBehind =
        isZero(of("dist")) &&
        isZero(of("blurRad")) &&
        [of("sx"), of("sy")].every(isFull) &&
        [of("kx"), of("ky")].every((one) => one === undefined || isZero(one));
      return !isBehind;
    }
    default:
      return true;
  }
}
