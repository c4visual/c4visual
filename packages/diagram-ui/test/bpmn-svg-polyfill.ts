// jsdom has no SVG geometry (SVGMatrix, transform lists, getBBox, getCTM) and no canvas text
// metrics, which bpmn-js needs to render. These stand-ins do the matrix maths and report empty
// boxes: enough to import and render a diagram, not a layout engine. Visual checks run in
// Playwright (apps/web). test/setup.ts imports this module for every test file.

class Matrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  static of(a: number, b: number, c: number, d: number, e: number, f: number): Matrix {
    return Object.assign(new Matrix(), { a, b, c, d, e, f });
  }

  multiply(m: Matrix): Matrix {
    return Matrix.of(
      this.a * m.a + this.c * m.b,
      this.b * m.a + this.d * m.b,
      this.a * m.c + this.c * m.d,
      this.b * m.c + this.d * m.d,
      this.a * m.e + this.c * m.f + this.e,
      this.b * m.e + this.d * m.f + this.f,
    );
  }

  inverse(): Matrix {
    const det = this.a * this.d - this.b * this.c;
    return Matrix.of(
      this.d / det,
      -this.b / det,
      -this.c / det,
      this.a / det,
      (this.c * this.f - this.d * this.e) / det,
      (this.b * this.e - this.a * this.f) / det,
    );
  }

  translate(x: number, y: number): Matrix {
    return this.multiply(Matrix.of(1, 0, 0, 1, x, y));
  }

  scale(factor: number): Matrix {
    return this.multiply(Matrix.of(factor, 0, 0, factor, 0, 0));
  }

  scaleNonUniform(x: number, y: number): Matrix {
    return this.multiply(Matrix.of(x, 0, 0, y, 0, 0));
  }

  rotate(degrees: number): Matrix {
    const r = (degrees * Math.PI) / 180;
    return this.multiply(Matrix.of(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0));
  }

  toString(): string {
    return `matrix(${this.a},${this.b},${this.c},${this.d},${this.e},${this.f})`;
  }
}

class Point {
  x = 0;
  y = 0;

  matrixTransform(m: Matrix): Point {
    return Object.assign(new Point(), {
      x: m.a * this.x + m.c * this.y + m.e,
      y: m.b * this.x + m.d * this.y + m.f,
    });
  }
}

class Transform {
  type = 1;
  angle = 0;
  matrix = new Matrix();

  setMatrix(m: Matrix): void {
    this.matrix = Matrix.of(m.a, m.b, m.c, m.d, m.e, m.f);
  }

  setTranslate(x: number, y: number): void {
    this.matrix = new Matrix().translate(x, y);
  }

  setScale(x: number, y: number): void {
    this.matrix = new Matrix().scaleNonUniform(x, y);
  }

  setRotate(degrees: number, cx: number, cy: number): void {
    this.angle = degrees;
    this.matrix = new Matrix().translate(cx, cy).rotate(degrees).translate(-cx, -cy);
  }
}

const NUMBERS = /-?[\d.]+(?:e-?\d+)?/gi;

/** Parses `matrix(…)`, `translate(…)`, `scale(…)` and `rotate(…)` lists. */
function parseTransform(value: string | null): Matrix {
  let result = new Matrix();
  for (const [, kind, args] of (value ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = (args?.match(NUMBERS) ?? []).map(Number);
    const [p = 0, q = 0, r = 0, s = 0, t = 0, u = 0] = n;
    if (kind === "matrix") result = result.multiply(Matrix.of(p, q, r, s, t, u));
    if (kind === "translate") result = result.translate(p, q);
    if (kind === "scale") result = result.scaleNonUniform(p, n.length > 1 ? q : p);
    if (kind === "rotate") result = result.translate(q, r).rotate(p).translate(-q, -r);
  }
  return result;
}

/** A transform list backed by the element's `transform` attribute. */
class TransformList {
  private readonly element: Element;

  constructor(element: Element) {
    this.element = element;
  }

  private items(): Transform[] {
    const value = this.element.getAttribute("transform");
    if (value === null || value.trim() === "") return [];
    const item = new Transform();
    item.setMatrix(parseTransform(value));
    return [item];
  }

  private write(items: readonly Transform[]): void {
    if (items.length === 0) this.element.removeAttribute("transform");
    else this.element.setAttribute("transform", items.map((item) => item.matrix).join(" "));
  }

  get numberOfItems(): number {
    return this.items().length;
  }

  getItem(index: number): Transform | undefined {
    return this.items()[index];
  }

  clear(): void {
    this.write([]);
  }

  initialize(item: Transform): Transform {
    this.write([item]);
    return item;
  }

  appendItem(item: Transform): Transform {
    this.write([...this.items(), item]);
    return item;
  }

  consolidate(): Transform | null {
    const items = this.items();
    if (items.length === 0) return null;
    return items[0] ?? null;
  }

  createSVGTransformFromMatrix(m: Matrix): Transform {
    const item = new Transform();
    item.setMatrix(m);
    return item;
  }
}

function define(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { configurable: true, writable: true, value });
}

const svg = SVGSVGElement.prototype;
const element = SVGElement.prototype;

Object.assign(globalThis, { SVGMatrix: Matrix });
define(svg, "createSVGMatrix", () => new Matrix());
define(svg, "createSVGPoint", () => new Point());
define(svg, "createSVGTransform", () => new Transform());
define(svg, "createSVGTransformFromMatrix", (m: Matrix) => {
  const item = new Transform();
  item.setMatrix(m);
  return item;
});

Object.defineProperty(element, "transform", {
  configurable: true,
  get(this: Element) {
    return { baseVal: new TransformList(this) };
  },
});
define(element, "getBBox", () => ({ x: 0, y: 0, width: 0, height: 0 }));
define(element, "getCTM", function (this: Element) {
  return parseTransform(this.getAttribute("transform"));
});
define(element, "getScreenCTM", function (this: Element) {
  return parseTransform(this.getAttribute("transform"));
});
define(element, "getTotalLength", () => 0);

// The Modeler's label link (bpmn-js LabelLink, on selecting an element with an external label)
// tells a rect outline from a circle one by `rect.x` and `circle.cx`, SVGAnimatedLengths.
for (const [name, tag] of [
  ["x", "rect"],
  ["cx", "circle"],
] as const) {
  Object.defineProperty(element, name, {
    configurable: true,
    get(this: Element) {
      if (this.tagName !== tag) return undefined;
      const value = Number.parseFloat(this.getAttribute(name) ?? "") || 0;
      return { baseVal: { value }, animVal: { value } };
    },
  });
}
define(element, "getPointAtLength", () => new Point());

// Label layout measures text with a canvas 2D context (diagram-js util/Text.js).
define(HTMLCanvasElement.prototype, "getContext", (type: string) =>
  type === "2d"
    ? {
        font: "",
        letterSpacing: "0px",
        measureText: (text: string) => ({
          width: text.length * 6,
          fontBoundingBoxAscent: 11,
          fontBoundingBoxDescent: 3,
        }),
      }
    : null,
);
