import { hexColour, isSameColour } from "../document/colour";
import { parsePart } from "../document/office";
import { type Drawn, holds, inkOf, meet } from "./covers";
import { COLOURS, NAMESPACES, type Scheme } from "./shapes";

// Text of a slide in the colour of what it stands on, white on white above all (#821). Only what the file says for certain counts: a colour set at the text, and one
// colour below it, that of its own shape, of one shape that lies below all of it, or of the slide. Anything else there, and nobody can say it.

/** Pairs of a text and a shape below it that are compared in one file. */
const PAIRS = 5_000_000;

/** The colours of a theme by the names a master gives them. */
export function schemeOf(master: string, part: string, theme: string | undefined): Scheme {
  const names = new Map<string, string>();
  parsePart(master, part, NAMESPACES, {
    open(name, attrs) {
      if (name === "p:clrMap")
        for (const [own, other] of Object.entries(attrs())) names.set(own, other);
    },
  });
  const colours = new Map<string, number | undefined>();
  const path: string[] = [];
  let backgrounds = 0;
  let isPlain = false;
  if (theme !== undefined)
    parsePart(theme, "theme", NAMESPACES, {
      open(name, attrs) {
        const parent = path.at(-1) ?? "";
        path.push(name);
        if (path.at(-3) === "a:clrScheme" && COLOURS.test(name))
          colours.set(parent.slice(2), hexColour(attrs().lastClr ?? attrs().val));
        if (parent === "a:bgFillStyleLst") {
          backgrounds++;
          isPlain ||= backgrounds === 1 && name === "a:solidFill";
        } else if (backgrounds === 1 && path.includes("a:bgFillStyleLst"))
          isPlain &&= name === "a:schemeClr" && attrs().val === "phClr";
      },
      close() {
        path.pop();
      },
    });
  return (name, asBackground = false) =>
    asBackground && !isPlain ? undefined : colours.get(names.get(name) ?? name);
}

/** Finds the texts in the colour of their ground, for all slides of a file. */
export class Grounds {
  private pairs = 0;

  /**
   * For each of `shapes`, in the order they are drawn, whether one of its texts has the colour of what it stands on. `below`: what the layout and the master show
   * below them; `background`: the colour of the slide, `null` when nobody can say it.
   */
  faint(
    shapes: readonly Drawn[],
    below: readonly Drawn[],
    background: number | null | undefined,
  ): boolean[] {
    const drawn: Drawn[] = [...below];
    return shapes.map((one) => {
      const ground = one.shape.inks.size === 0 ? undefined : this.groundOf(one, drawn, background);
      drawn.push(one);
      return one.shape.isFaint || [...one.shape.inks].some((ink) => isSameColour(ink, ground));
    });
  }

  private groundOf(
    { shape, box, cover, paint, size }: Drawn,
    below: readonly Drawn[],
    background: number | null | undefined,
  ): number | undefined {
    if (box === undefined || shape.isAskew) return undefined;
    const ink = inkOf(box, shape.blocks, shape.print, shape.print.size ?? size);
    // A text that runs out of its shape stands on something else as well.
    if (cover !== "nothing") return ink === box ? paint : undefined;
    this.pairs += below.length;
    if (this.pairs > PAIRS) return undefined;
    for (let at = below.length - 1; at >= 0; at--) {
      const { box: own, cover: hides, paint: colour, shape: other } = below[at] as Drawn;
      if (hides === "nothing" && other.stroke === 0) continue;
      if (own === undefined) return undefined;
      if (!meet(own, ink)) continue;
      return hides === "all" && !other.isAskew && holds(own, other.form, ink) ? colour : undefined;
    }
    return background ?? undefined;
  }
}
