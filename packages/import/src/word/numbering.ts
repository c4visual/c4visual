import { parseWordXml, wordAttribute } from "./package";
import { smallNumber } from "./styles";

// The lists of a Word file. Word stores no numbers: each paragraph names a list and a level, and the
// number is counted while reading. Markdown writes the numbers down, so they are counted here as Word does.

interface Level {
  start: number;
  format: string;
  text: string;
  style?: string;
  /** `0`: it never starts anew; `n`: only after the level `n` (counted from 1) or a higher one. */
  restart?: number;
}

interface AbstractList {
  readonly levels: Map<number, Level>;
  /** The list style this list takes its levels from, and the one it gives them to. */
  usesStyle?: string;
  definesStyle?: string;
}

interface List {
  abstract: string;
  /** Levels that start anew with this list, and levels it defines itself. */
  readonly starts: Map<number, number>;
  readonly levels: Map<number, Level>;
}

/** What a paragraph in a list shows before its text. */
export interface ListNumber {
  /** Paragraphs of one list count on, also under different ids. */
  readonly list: string;
  readonly level: number;
  /** `undefined` for a bullet. */
  readonly number: number | undefined;
  /** Whether the number looks as Markdown shows it ("1." or "1)"), so nothing of it is lost. */
  readonly plain: boolean;
}

/** Markdown reads at most nine digits. */
const MAX_NUMBER = 999_999_999;
const LEVELS = 9;

export class Lists {
  private readonly abstracts = new Map<string, AbstractList>();
  private readonly lists = new Map<string, List>();
  private readonly byStyle = new Map<string, AbstractList>();
  private readonly counters = new Map<string, (number | undefined)[]>();
  /** The levels each list was used on, as `<list>:<level>`. */
  private readonly started = new Set<string>();

  /** `xml` is the numbering part, if the file has one. */
  constructor(xml: string | undefined, part: string) {
    if (xml === undefined) return;
    let abstract: AbstractList | undefined;
    let list: List | undefined;
    let override: number | undefined;
    let level: Level | undefined;
    parseWordXml(xml, part, {
      open: (name, attrs) => {
        const value = () => wordAttribute(attrs(), "val");
        if (name === "w:abstractNum") {
          abstract = { levels: new Map() };
          this.abstracts.set(wordAttribute(attrs(), "abstractNumId") ?? "", abstract);
        } else if (name === "w:num") {
          list = { abstract: "", starts: new Map(), levels: new Map() };
          this.lists.set(wordAttribute(attrs(), "numId") ?? "", list);
        } else if (name === "w:lvlOverride") {
          override = smallNumber(wordAttribute(attrs(), "ilvl"), LEVELS - 1);
        } else if (name === "w:lvl") {
          const at = smallNumber(wordAttribute(attrs(), "ilvl"), LEVELS - 1);
          level = { start: 0, format: "decimal", text: "" };
          if (at !== undefined) (list ?? abstract)?.levels.set(at, level);
        } else if (name === "w:startOverride") {
          const start = smallNumber(value(), MAX_NUMBER);
          if (override !== undefined && start !== undefined) list?.starts.set(override, start);
        } else if (name === "w:abstractNumId") {
          if (list !== undefined) list.abstract = value() ?? "";
        } else if (name === "w:numStyleLink") {
          const style = value();
          if (abstract !== undefined && style !== undefined) abstract.usesStyle = style;
        } else if (name === "w:styleLink") {
          const style = value();
          if (abstract !== undefined && style !== undefined) this.byStyle.set(style, abstract);
        } else if (level !== undefined) {
          if (name === "w:start") level.start = smallNumber(value(), MAX_NUMBER) ?? 1;
          else if (name === "w:numFmt") {
            // Word writes a format of its own such as "001" beside the plain one for older versions.
            if (level.format !== "custom") level.format = value() ?? "decimal";
          } else if (name === "w:lvlRestart") {
            const restart = smallNumber(value(), LEVELS);
            if (restart !== undefined) level.restart = restart;
          } else if (name === "w:lvlText") level.text = value() ?? "";
          else if (name === "w:pStyle") {
            const style = value();
            if (style !== undefined) level.style = style;
          }
        }
      },
      close: (name) => {
        if (name === "w:abstractNum") abstract = undefined;
        else if (name === "w:num") list = undefined;
        else if (name === "w:lvlOverride") override = undefined;
        else if (name === "w:lvl") level = undefined;
      },
    });
  }

  private levelsOf(list: List): ReadonlyMap<number, Level> {
    const abstract = this.abstracts.get(list.abstract);
    const linked =
      abstract?.usesStyle === undefined ? undefined : this.byStyle.get(abstract.usesStyle);
    return new Map([...((linked ?? abstract)?.levels ?? []), ...list.levels]);
  }

  /** The level a list gives to a paragraph style, for a heading style that does not name one itself. */
  levelOfStyle(id: string, styles: readonly string[]): number | undefined {
    const list = this.lists.get(id);
    if (list === undefined) return undefined;
    for (const [at, { style }] of this.levelsOf(list))
      if (style !== undefined && styles.includes(style)) return at;
    return undefined;
  }

  /** Counts the next paragraph of list `id` on `level`; `undefined` when it shows nothing there. */
  next(id: string, level: number): ListNumber | undefined {
    const list = this.lists.get(id);
    if (list === undefined) return undefined;
    const levels = this.levelsOf(list);
    let counters = this.counters.get(list.abstract);
    if (counters === undefined) {
      counters = [];
      this.counters.set(list.abstract, counters);
    }
    const first = list.starts.get(level);
    if (first !== undefined && !this.started.has(`${id}:${level}`)) {
      this.started.add(`${id}:${level}`);
      // The first paragraph on a level that starts anew; from then on it counts as the others do.
      counters[level] = first - 1;
    }
    for (let above = 0; above < level; above++) counters[above] ??= levels.get(above)?.start ?? 1;
    const before = counters[level];
    const number = Math.min(
      before === undefined ? (first ?? levels.get(level)?.start ?? 1) : before + 1,
      MAX_NUMBER,
    );
    counters[level] = number;
    for (let below = level + 1; below < counters.length; below++)
      if (level < (levels.get(below)?.restart ?? LEVELS)) counters[below] = undefined;
    const shown = levels.get(level);
    if (shown === undefined || shown.format === "none") return undefined;
    const bullet = shown.format === "bullet";
    return {
      list: list.abstract,
      level,
      number: bullet ? undefined : number,
      plain:
        bullet ||
        (shown.format === "decimal" && new RegExp(`^%${level + 1}[.)]?$`).test(shown.text)),
    };
  }
}
