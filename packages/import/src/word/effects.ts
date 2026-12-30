import { drawsEffect } from "../document/effects";
import { onOff } from "./styles";

/** Those that are only switched on or off, as `w:shadow`. */
const SWITCHES: ReadonlySet<string> = new Set(["w:shadow", "w:outline", "w:emboss", "w:imprint"]);
/** Surfaces that look like none; any other one may tint the letters or draw their edges. */
const PLAIN: ReadonlySet<string> = new Set(["none", "warmMatte"]);

/** What makes letters visible whatever their colour, as far as it is switched on and draws something. What is said last of an effect counts. */
export class Effects {
  private readonly on = new Set<string>();

  get areSeen(): boolean {
    return this.on.size > 0;
  }

  /** Takes an element whose `path`, itself last, may lead to the look of letters. */
  read(path: readonly string[], attrs: () => Readonly<Record<string, string>>): void {
    const [around, parent, name = ""] = path.slice(-3);
    if (parent !== "w:rPr" && around !== "w:rPr") return;
    const of = (key: string) => attrs()[`w14:${key}`] ?? attrs()[key];
    const isNone = (key: string) => Number(of(key) ?? 0) === 0;
    if (parent === "w14:textOutline" || parent === "w14:textFill") {
      if (name === "w14:noFill") this.on.delete(parent);
      else if (/^w14:(?:solid|grad)Fill$/.test(name)) this.on.add(parent);
    } else if (parent === "w14:props3d") {
      const isEdge = name === "w14:bevelT" || name === "w14:bevelB";
      // One that names no size counts: in doubt it is seen.
      if (isEdge && Number(of("w") ?? 1) > 0 && Number(of("h") ?? 1) > 0) this.on.add(parent);
    } else if (SWITCHES.has(name)) this.set(name, onOff(attrs()));
    // What is inside may say that there is no line. One that names neither a line nor a width says nothing at all.
    else if (name === "w14:textOutline") this.set(name, !isNone("w"));
    else if (name === "w14:textFill") this.set(name, true);
    // A camera and a light alone draw nothing; `w14:scene3d` is no more than that.
    else if (name === "w14:props3d") {
      const isPlain = PLAIN.has(of("prstMaterial") ?? "none");
      this.set(name, !(isPlain && isNone("extrusionH") && isNone("contourW")));
    } else if (/^w14:(?:glow|shadow|reflection)$/.test(name))
      this.set(name, drawsEffect(name.slice(4), of));
  }

  private set(name: string, isOn: boolean): void {
    if (isOn) this.on.add(name);
    else this.on.delete(name);
  }
}
