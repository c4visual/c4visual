// What a site asks of readers in `robots.txt` (RFC 9309), with the pause and the content signals some sites add (#662).

/** The name in `robots.txt` this reader answers to. */
export const READER_NAME = "c4visual";

const MAX_BYTES = 512 * 1024;

export interface Robots {
  /** Whether a page may be asked for; `path` with its query. */
  allows(path: string): boolean;
  /** Seconds between two requests, when the site names them. */
  readonly pauseSeconds: number | undefined;
  /** Whether a content signal reserves the use for an AI. */
  readonly isReserved: boolean;
  readonly sitemaps: readonly string[];
}

/** Without any rule. */
export const NO_ROBOTS: Robots = {
  allows: () => true,
  pauseSeconds: undefined,
  isReserved: false,
  sitemaps: [],
};

interface Rule {
  readonly allow: boolean;
  readonly path: string;
}

interface Group {
  readonly rules: Rule[];
  pause?: number;
}

export function readRobots(text: string): Robots {
  /** Only the two that can count: a file may name thousands of others. */
  const groups = new Map<string, Group>();
  const sitemaps: string[] = [];
  let isReserved = false;
  /** The groups the lines below belong to. Names belong together until the first rule, whatever stands between them. */
  let open = new Set<Group>();
  let isNaming = false;
  const lines = text
    .slice(0, MAX_BYTES)
    .replace(/^\uFEFF/, "")
    .matchAll(/[^\r\n]+/g);
  for (const [line] of lines) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = (line.slice(colon + 1).split("#", 1)[0] as string).trim();
    switch (name) {
      case "user-agent": {
        if (!isNaming) open = new Set();
        isNaming = true;
        const agent = value === "*" ? "*" : (/^[\w-]+/.exec(value)?.[0] ?? "").toLowerCase();
        if (agent !== "*" && agent !== READER_NAME) break;
        const group = groups.get(agent) ?? { rules: [] };
        groups.set(agent, group);
        open.add(group);
        break;
      }
      case "allow":
      case "disallow":
        isNaming = false;
        // An empty one says nothing.
        if (value === "") break;
        for (const group of open)
          group.rules.push({ allow: name === "allow", path: ruleOf(value) });
        break;
      case "crawl-delay": {
        const seconds = Number(value);
        if (value !== "" && seconds >= 0)
          for (const group of open) group.pause = Math.max(group.pause ?? 0, seconds);
        break;
      }
      case "sitemap":
        if (sitemaps.length < 50) sitemaps.push(value);
        break;
      case "content-signal":
        // Whomever it is written for: who reserves this use reserves it from us as well.
        isReserved ||= /\bai-(?:input|train)\s*=\s*no\b/i.test(value);
        break;
    }
  }
  const mine = groups.get(READER_NAME) ?? groups.get("*");
  return {
    allows: (path) => path === "/robots.txt" || isAllowed(mine?.rules ?? [], pathOf(path)),
    pauseSeconds: mine?.pause,
    isReserved,
    sitemaps,
  };
}

/** The longest rule that fits decides, and of two as long the one that allows. */
function isAllowed(rules: readonly Rule[], path: string): boolean {
  let best: Rule | undefined;
  for (const rule of rules) {
    const isBetter =
      best === undefined ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow);
    if (isBetter && matches(rule.path, path)) best = rule;
  }
  return best?.allow ?? true;
}

/** `*` stands for any text, `$` at the end for the end. Each part is looked for once, from left to right, so no pattern takes long. */
function matches(pattern: string, path: string): boolean {
  const isWhole = pattern.endsWith("$");
  const parts = (isWhole ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts.shift() ?? "";
  if (!path.startsWith(first)) return false;
  if (parts.length === 0) return !isWhole || path === first;
  const last = isWhole ? (parts.pop() as string) : "";
  let at = first.length;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return path.length - last.length >= at && path.endsWith(last);
}

/** Whether the pattern of a rule, as somebody writes it, fits a path. */
export const fits = (rule: string, path: string) => matches(ruleOf(rule), pathOf(path));

/** A path in the one form both sides are compared in. */
const pathOf = (path: string) => inOneForm(path);

/** A rule in the same form; a `*`, and a `$` at its end, are signs of the pattern and stay. */
const ruleOf = (rule: string) => {
  const isWhole = rule.endsWith("$");
  const parts = (isWhole ? rule.slice(0, -1) : rule).split("*").map(inOneForm);
  return `${parts.join("*")}${isWhole ? "$" : ""}`;
};

/** Every sign escaped but letters, digits, `-._~` and what parts an address; an escaped sign that need not be is not. */
function inOneForm(path: string): string {
  let text = "";
  for (const part of path.toWellFormed().split(/(%[0-9A-Fa-f]{2})/)) {
    if (/^%[0-9A-Fa-f]{2}$/.test(part)) {
      const sign = String.fromCharCode(Number.parseInt(part.slice(1), 16));
      text += /[A-Za-z0-9._~-]/.test(sign) ? sign : part.toUpperCase();
    } else
      text += part.replace(/[^A-Za-z0-9._~/?&=-]+/g, (signs) =>
        [...Buffer.from(signs)]
          .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
          .join(""),
      );
  }
  return text;
}
