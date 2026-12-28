// The hosts a wiki may be read from (#662): `C4V_KNOWLEDGE_HOSTS`, the same text for both containers. The server names them in the form, the knowledge
// container checks every connection against its own copy, never against what it is told.

/** An exact name and its port, as `wiki.example.com:443`. */
export type KnowledgeHost = string;

const MAX_HOSTS = 100;

/** Reads the variable: names separated by commas or spaces, each with a port when it is not 443. */
export function readKnowledgeHosts(text: string | undefined): {
  readonly hosts: readonly KnowledgeHost[];
  /** What is wrong, one sentence each, with the entry it is about. */
  readonly problems: readonly string[];
} {
  const entries = (text ?? "").split(/[\s,]+/).filter((entry) => entry !== "");
  const hosts = new Set<KnowledgeHost>();
  const problems: string[] = [];
  for (const entry of entries) {
    const host = hostOfEntry(entry);
    if (host === undefined)
      problems.push(
        `"${entry.slice(0, 100)}" is no host: write an exact name such as wiki.example.com, with :<port> when it is not 443; no address number, wildcard, protocol or path, and a name with other letters than a to z in its xn-- form`,
      );
    else hosts.add(host);
  }
  if (hosts.size > MAX_HOSTS) problems.push(`names more than ${MAX_HOSTS} hosts`);
  return { hosts: [...hosts], problems };
}

/** The entry as a host; `undefined` when it is anything but a name with an optional port. */
function hostOfEntry(entry: string): KnowledgeHost | undefined {
  const [name = "", port = "443", ...more] = entry.toLowerCase().split(":");
  if (more.length > 0 || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65_535)
    return undefined;
  return isName(name) ? `${name}:${Number(port)}` : undefined;
}

/**
 * The host of an address, as the list writes it, from what `URL` made of it; `undefined` when it can never be on the list: another protocol than `https`,
 * an address number, a name without a dot.
 */
export function knowledgeHostOf(address: {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
}): KnowledgeHost | undefined {
  const { protocol, hostname, port } = address;
  if (protocol !== "https:" || !isName(hostname)) return undefined;
  return `${hostname}:${port === "" ? "443" : port}`;
}

/** A name as `URL` writes it: ASCII in small letters. It ends with a word; whatever ends with a number is an address, also a hexadecimal one. */
function isName(text: string): boolean {
  const labels = text.split(".");
  return (
    text.length <= 253 &&
    labels.length > 1 &&
    labels.every((label) => /^[a-z0-9_-]{1,63}$/.test(label)) &&
    /[a-z]/.test(labels.at(-1) ?? "") &&
    !/^0x/.test(labels.at(-1) ?? "")
  );
}
