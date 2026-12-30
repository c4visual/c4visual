import { drawsEffect } from "../document/effects";
import { onOff } from "./styles";

/** Those that are only switched on or off, as `w:shadow`. */
const SWITCHES: ReadonlySet<string> = new Set(["w:shadow", "w:outline", "w:emboss", "w:imprint"]);
/** Surfaces that look like none; any other one may tint the letters or draw their edges. */
const PLAIN: ReadonlySet<string> = new Set(["none", "warmMatte"]);

/** Effects by name: on, or switched off. One that is not named here is not spoken of, and stays as it was before. */
export type Said = ReadonlyMap<string, boolean>;
export const NOTHING_SAID: Said = new Map();

const areSeen = (said: Said): boolean => [...said.values()].includes(true);

/**
 * What a style says on top of what lies `below` it. A switch that is off in a style leaves one below as it is, because Word toggles these between a table, a paragraph and
 * its letters; two that are on should cancel each other out, but not every program does that, so then they are seen.
 */
export function laidOver(below: Said, above: Said): Said {
  if (above.size === 0) return below;
  const both = new Map(below);
  for (const [name, isOn] of above) if (isOn || !SWITCHES.has(name)) both.set(name, isOn);
  return both;
}

/** Both together where nobody can say which one counts: what one of them switches on is on. */
export function eitherOf(one: Said, other: Said): Said {
  if (one.size === 0) return other;
  return new Map([...one, ...[...other].filter(([name, isOn]) => isOn || !one.has(name))]);
}

/** Hands out one list for all that say the same: a file may have half a million styles, and there are not many ways to name ten effects. */
export function sharedSaid(): (said: Said) => Said {
  const known = new Map<string, Said>([["", NOTHING_SAID]]);
  return (said) => {
    const key = [...said].map(([name, isOn]) => name + isOn).join();
    const same = known.get(key) ?? said;
    if (same === said) known.set(key, said);
    return same;
  };
}

/** What makes letters visible whatever their colour, as one place of the file says it. What is said last of an effect counts. */
export class Effects {
  private readonly own = new Map<string, boolean>();

  get said(): Said {
    return this.own;
  }

  /** Whether an effect is seen at a text that says this itself, in styles that say `below`. What it switches off is off. */
  areSeenOver(below: Said): boolean {
    return areSeen(this.own) || [...below].some(([name, isOn]) => isOn && !this.own.has(name));
  }

  /** Takes an element whose `path`, itself last, may lead to the look of letters. */
  read(path: readonly string[], attrs: () => Readonly<Record<string, string>>): void {
    const [around, parent, name = ""] = path.slice(-3);
    if (parent !== "w:rPr" && around !== "w:rPr") return;
    const of = (key: string) => attrs()[`w14:${key}`] ?? attrs()[key];
    const isNone = (key: string) => Number(of(key) ?? 0) === 0;
    const isNamed = (key: string) => of(key) !== undefined;
    if (parent === "w14:textOutline" || parent === "w14:textFill") {
      if (name === "w14:noFill") this.own.set(parent, false);
      else if (/^w14:(?:solid|grad)Fill$/.test(name)) this.own.set(parent, true);
    } else if (parent === "w14:props3d") {
      const isEdge = name === "w14:bevelT" || name === "w14:bevelB";
      // One that names no size counts: in doubt it is seen.
      if (isEdge && Number(of("w") ?? 1) > 0 && Number(of("h") ?? 1) > 0)
        this.own.set(parent, true);
    } else if (SWITCHES.has(name)) this.set(name, onOff(attrs()));
    // What is inside may say that there is no line. One that names neither a line nor a width says nothing at all.
    else if (name === "w14:textOutline") this.set(name, isNone("w") ? undefined : true);
    else if (name === "w14:textFill") this.set(name, true);
    // A camera and a light alone draw nothing; `w14:scene3d` is no more than that.
    else if (name === "w14:props3d") {
      const isPlain = PLAIN.has(of("prstMaterial") ?? "none");
      const isFlat = isPlain && isNone("extrusionH") && isNone("contourW");
      const isSaid = ["prstMaterial", "extrusionH", "contourW"].some(isNamed);
      this.set(name, isFlat ? (isSaid ? false : undefined) : true);
    } else if (/^w14:(?:glow|shadow|reflection)$/.test(name))
      this.set(name, drawsEffect(name.slice(4), of));
  }

  private set(name: string, isOn: boolean | undefined): void {
    if (isOn === undefined) this.own.delete(name);
    else this.own.set(name, isOn);
  }
}
