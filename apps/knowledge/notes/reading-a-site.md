# Reading a site on the internet (ADR-0053 §12, #662)

`src/web/`. Nothing calls it yet: the job, the list of pages and the form come next.

**One way out.** Everything asked of a site goes through `WebClient.get`: pages, pictures, `robots.txt` and each redirect. `scripts/architecture.test.mjs` finds another way. Each request

1. must be `https` to an entry of the container's own `C4V_KNOWLEDGE_HOSTS` (`readKnowledgeHosts` in `packages/api-contract`), without a name or password. What a job says never counts;
2. waits for its turn (`Pace`): one after the other, at least a second between two starts, longer when the site asks for it or after an error;
3. gets a connection of its own (`connection.ts`): the name is asked for once at the container's own resolver, **all** its addresses must be public (`addresses.ts`), and the connection goes to one
   that was checked (the next one when it does not work). So a name that changes its address in between changes nothing. The certificate is always checked, whatever Node's variables say;
4. has limits on time, on redirects (5, and fewer behind long pauses) and on size, as it came and unpacked. No cookies; it names itself, with the contact the admin set;
5. ends at once with our own stop, also in a pause, and that is never called a fault of the site.

**IPv6** is closed but for the public range, so IPv4 inside IPv6 (`::ffff:`, `64:ff9b::/96`, `2002::`) is refused without looking at what it holds. A network that has only IPv6 and reaches IPv4 through such
addresses (NAT64) cannot read a site this way.

**With a proxy** (`C4V_KNOWLEDGE_PROXY`) the container does not see the address behind a name, so the proxy has to refuse private ones. A name that is an address number is on no list, also then.

**What a site forbids** (`site.ts`): there is no override, and a message names the zip as the other way.

- `robots.txt` is read at each start and whenever a run goes on. 404 and 410 mean no rules. 401, 403 and 429 without a waiting time are a check against bots; every other error means that nothing is read, though the standard
  would allow it. Longer pauses than 4 minutes end the run, because a job has to hand something in every 5.
- Rules and addresses are compared in one form (RFC 9309), so `%3A` and `:` are one and `%2A` is no pattern. Lines that are no rule do not part the names of a group.
- A reservation of rights is exactly what #662 lists (`reservations.ts`): `tdmrep.json`, `tdm-reservation`, `noai` or `noarchive`, `ai-input=no` or `ai-train=no`. A content signal counts whomever it is written for. A `tdmrep.json` that an error keeps
  from us counts as none: the page and `robots.txt` can say the same.
- A check against bots (`bot-checks.ts`): the answers above, a known puzzle, or a page that has only a script where its text should be. A page that is not there (404) is never one, whatever scripts the site puts into it. The
  reader never tries to pass one.
- 429 and 503 with a waiting time are no refusal: it is waited for, once, and the page asked for again.
- **Until the site has answered as sites do, each of these speaks for all of it and ends the run.** Later, and in a run that goes on (`hasRead`), it leaves one page out; three refusals in a row, or three errors, end the run.

**Tests** hand over a connection to a site on this machine in code (`test/invented-site.ts`). No variable, setting or option of the program leads there. The refusals of `web-connection.test.ts` run against the real connection.
