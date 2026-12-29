import { cleanForeignText } from "@c4visual/markdown";
import {
  attribute,
  type Element,
  elementsBelow,
  isElement,
  isText,
  type Node,
  textBelow,
} from "./dom";
import { below, type Inherited, isGone, SEEN, showsText } from "./style";

// A formula as the line of text it comes from (TeX), when it says the same as what is seen; else what is seen, on one line.

const MOST = 2000;

export interface Formula {
  readonly text: string;
  /** It is only a picture, which letters of no size do not hide. */
  readonly isPicture: boolean;
  /** Its own style hides all of it. */
  readonly isUnseen?: true;
}

/** The text of a formula, without what is not to be seen in it. */
export function formulaOf(element: Element): Formula {
  const math =
    element.tagName === "math"
      ? element
      : [...elementsBelow(element)].find(({ tagName }) => tagName === "math");
  if (math === undefined) {
    const picture = [...elementsBelow(element)].find(({ tagName }) => tagName === "img");
    const alt = picture === undefined ? undefined : attribute(picture, "alt");
    return alt === undefined || alt === ""
      ? { text: oneLine(textBelow(element, (one) => !isGone(one))), isPicture: false }
      : { text: oneLine(bare(alt)), isPicture: true };
  }
  const look = below(SEEN, math);
  const read = (around: Inherited) =>
    oneLine(math.childNodes.map((node) => written(node, around)).join(""));
  const seen = read(look);
  if (seen === "" && !showsText(look) && read(SEEN) !== "")
    return { text: "", isPicture: false, isUnseen: true };
  const source = [...elementsBelow(math)].find(
    (one) => one.tagName === "annotation" && attribute(one, "encoding") === "application/x-tex",
  );
  for (const text of [
    source === undefined ? undefined : textBelow(source),
    attribute(math, "alttext"),
  ]) {
    const tex = text === undefined ? "" : oneLine(bare(text));
    if (tex === "" || !isKnown(tex)) continue;
    if (isSameFormula(tex, seen)) return { text: tex, isPicture: false };
  }
  return { text: seen, isPicture: false };
}

/** Nobody sees the source of a formula: a word in it that is not in the formula was put there for somebody else. */
function isSameFormula(tex: string, seen: string): boolean {
  const all = seen.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (!(words(tex).match(/\p{L}{4,}/gu) ?? []).every((word) => all.includes(word.toLowerCase())))
    return false;
  // The same numbers and the same comparison, and no letter that is not there. What a command stands for is seen as a sign that TeX does not have.
  const [source, shown] = [signs(words(tex)), signs(seen)];
  for (const sign of new Set([
    ...source.keys(),
    ...[...shown.keys()].filter((one) => /[\d=]/.test(one)),
  ]))
    if (
      /[\d=]/.test(sign)
        ? source.get(sign) !== shown.get(sign)
        : (source.get(sign) ?? 0) > (shown.get(sign) ?? 0)
    )
      return false;
  return (tex.match(/\\[A-Za-z]+/g) ?? []).every((command) => {
    const letter = GREEK[command.slice(1).toLowerCase().replace(/^var/, "")];
    return letter === undefined || shown.has(letter);
  });
}

/** How often each letter, number and sign of comparison stands in `text`, however it is written. */
function signs(text: string): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  for (const [sign] of text.normalize("NFKC").matchAll(/[\p{L}\d=<>+]/gu)) {
    const one = sign >= "Α" && sign <= "ω" ? sign.toLowerCase() : sign;
    found.set(one, (found.get(one) ?? 0) + 1);
  }
  return found;
}

const GREEK: Readonly<Record<string, string>> = Object.fromEntries(
  "alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω"
    .split(" ")
    .flatMap((word, at, all) => (at % 2 === 0 ? [[word, all[at + 1] as string]] : [])),
);

/** A command can carry a word as well as a text can: only those of formulas are taken. */
const isKnown = (tex: string) =>
  (tex.match(/\\[A-Za-z]{4,}/g) ?? []).every((command) => COMMANDS.has(command.slice(1)));

const COMMANDS = new Set(
  (
    "alpha beta gamma delta epsilon varepsilon zeta theta vartheta iota kappa varkappa lambda sigma varsigma upsilon varphi omega varpi varrho digamma " +
    "Gamma Delta Theta Lambda Sigma Upsilon Omega frac dfrac tfrac cfrac sqrt binom dbinom tbinom prod coprod iint iiint oint bigcup bigcap bigvee bigwedge bigoplus bigotimes " +
    "begin left right middle bigl bigr Bigl Bigr biggl biggr Biggl Biggr bigg Bigg text textbf textit textrm textsf texttt mathrm mathbf mathit mathsf mathtt mathbb mathcal mathfrak mathscr " +
    "boldsymbol operatorname mbox hbox displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits overline underline overbrace underbrace overset underset stackrel widehat widetilde " +
    "vec ddot dddot acute grave breve check mathring tilde overrightarrow overleftarrow quad qquad hspace vspace phantom hphantom vphantom color textcolor " +
    "times cdot cdots ldots dots vdots ddots circ bullet star oplus ominus otimes oslash odot wedge setminus smallsetminus amalg " +
    "leq geq neq approx equiv simeq cong propto asymp doteq prec succ preceq succeq subset supset subseteq supseteq subsetneq supsetneq notin parallel perp models vdash dashv " +
    "leqslant geqslant lesssim gtrsim gg nmid mid rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow longrightarrow longleftarrow Longrightarrow Longleftarrow longleftrightarrow Longleftrightarrow " +
    "mapsto longmapsto hookrightarrow hookleftarrow uparrow downarrow updownarrow rightharpoonup rightleftharpoons nearrow searrow swarrow nwarrow implies impliedby " +
    "infty partial nabla forall exists nexists emptyset varnothing aleph hbar ell Re Im prime backprime angle triangle square blacksquare diamond clubsuit heartsuit spadesuit diamondsuit " +
    "arccos arcsin arctan cosh coth sinh tanh limsup liminf sup inf min max gcd deg det dim hom ker arg exp log " +
    "langle rangle lceil rceil lfloor rfloor lvert rvert lVert rVert lbrace rbrace lbrack rbrack hline cline multicolumn tag label notag nonumber intertext substack matrix pmatrix bmatrix vmatrix cases aligned " +
    "because therefore checkmark dagger ddagger colon degree textdegree euro pounds"
  ).split(" "),
);

const words = (tex: string) => tex.replace(/\\(?:begin|end)\s*\{[^{}]*\}|\\[A-Za-z]+/g, " ");

function bare(text: string): string {
  const tex = text.slice(0, MOST * 2).trim();
  const style = ["{\\displaystyle", "{\\textstyle"].find((start) => tex.startsWith(start));
  return style !== undefined && tex.endsWith("}") ? tex.slice(style.length, -1) : tex;
}

const oneLine = (text: string) =>
  cleanForeignText(cleanForeignText(text).replace(/\s+/g, " ").trim().slice(0, MOST));

/** What MathML shows, so that `10³` does not become `103`. */
function written(node: Node, around: Inherited): string {
  if (isText(node)) return showsText(around) ? node.value : "";
  if (!isElement(node) || isGone(node) || node.tagName.startsWith("annotation")) return "";
  const look = below(around, node);
  const parts = node.childNodes
    .filter((one) => isElement(one) || (isText(one) && one.value.trim() !== ""))
    .map((one) => written(one, look));
  const [first = "", second = "", third = ""] = parts;
  switch (node.tagName) {
    case "mtable":
      return `(${parts.join("; ")})`;
    case "mtr":
    case "mlabeledtr":
      return parts.join(", ");
    case "mmultiscripts":
      return parts.filter((part) => part !== "").join(" ");
    case "mover":
      // A sign above a letter goes with it, a limit does not.
      return /[\p{L}\p{N}]/u.test(second) ? `${first}^(${second})` : `${first}${second}`;
    case "munder":
      return /[\p{L}\p{N}]/u.test(second) ? `${first}_(${second})` : `${first}${second}`;
    case "msup":
      return `${first}^(${second})`;
    case "msub":
      return `${first}_(${second})`;
    case "msubsup":
    case "munderover":
      return `${first}_(${second})^(${third})`;
    case "mfrac":
      return `(${first})/(${second})`;
    case "msqrt":
      return `√(${parts.join("")})`;
    case "mroot":
      return `√[${second}](${first})`;
    default:
      return parts.join("");
  }
}
