import { fits, READER_NAME } from "./robots";

// Reservations of rights a machine can read (#662): any of them, and the page is not copied. Exactly the ones the issue names; nobody can override them.

/** Of `/.well-known/tdmrep.json`: whether one of its rules reserves `path`. What is not to be read says nothing. */
export function isReservedByFile(json: string, path: string): boolean {
  let rules: unknown;
  try {
    rules = JSON.parse(json.replace(/^\uFEFF/, ""));
  } catch {
    return false;
  }
  if (!Array.isArray(rules)) return false;
  return rules.slice(0, 10_000).some((rule: unknown) => {
    if (typeof rule !== "object" || rule === null) return false;
    const { location, "tdm-reservation": reserved } = rule as Record<string, unknown>;
    if (reserved !== 1 && reserved !== "1" && reserved !== true) return false;
    return typeof location !== "string" || fits(location, path);
  });
}

export function isReservedByHeaders(headers: ReadonlyMap<string, string>): boolean {
  if (isSet(headers.get("tdm-reservation"))) return true;
  // One header to a line: what the first says to another reader does not hold for the second.
  return (headers.get("x-robots-tag") ?? "").split("\n").some(namesNoCopy);
}

/** Of the `meta` elements by their name in small letters. */
export function isReservedByMeta(meta: Readonly<Record<string, readonly string[]>>): boolean {
  const of = (name: string) => (Object.hasOwn(meta, name) ? (meta[name] ?? []) : []);
  return (
    of("tdm-reservation").some(isSet) ||
    [...of("robots"), ...of(READER_NAME)].some((content) => namesNoCopy(content))
  );
}

/** The value is a list when it stands in a header twice. */
const isSet = (value: string | undefined) =>
  (value ?? "").split(",").some((one) => one.trim() === "1");

/** `noai` or `noarchive`, for everybody or for this reader; what is said to another reader by name is not meant. */
function namesNoCopy(value: string): boolean {
  let isMeant = true;
  for (const part of value.toLowerCase().split(",")) {
    const [, name, after] = /^\s*([a-z][\w-]*|\*)\s*:([\s\S]*)$/.exec(part) ?? [];
    // Some rules have a value of their own behind a colon, as `max-snippet: 10`.
    const names = name !== undefined && !/^(?:max-|unavailable_after)/.test(name);
    if (names) isMeant = name === READER_NAME || name === "*";
    if (isMeant && ["noai", "noarchive"].includes((names ? (after ?? "") : part).trim()))
      return true;
  }
  return false;
}
