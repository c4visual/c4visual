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
        `"${entry.slice(0, 100)}" is no host: write an exact name such as wiki.example.com, with :<port> when it is not 443; no address number, wildcard, protocol or path`,
      );
    else hosts.add(host);
  }
  if (hosts.size > MAX_HOSTS) problems.push(`names more than ${MAX_HOSTS} hosts`);
  return { hosts: [...hosts], problems };
}

/** `text`, else `undefined` when it is anything but a name with an optional port. */
function hostOfEntry(entry: string): KnowledgeHost | undefined {
  if (!/^[^\s/\\?#@*[\]%:]+(?::\d{1,5})?$/.test(entry)) return undefined;
  return URL.canParse(`https://${entry}`)
    ? knowledgeHostOf(new URL(`https://${entry}`))
    : undefined;
}

/** The host of an address as the list writes it; `undefined` when it can never be on it: an address number, a name without a dot. */
export function knowledgeHostOf({ protocol, hostname, port }: URL): KnowledgeHost | undefined {
  if (protocol !== "https:") return undefined;
  // The parser has made every way to write an IPv4 address into four numbers by now, and names into ASCII.
  if (!/^(?:[a-z0-9_-]{1,63}\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/.test(hostname) || hostname.length > 253)
    return undefined;
  return `${hostname}:${port === "" ? "443" : port}`;
}
