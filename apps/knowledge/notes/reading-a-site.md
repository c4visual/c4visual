# Reading a site on the internet (ADR-0053 §12, #662)

`src/web/` asks, `src/jobs/site.ts` reads, `step.ts` hands in. The list of pages is the server's ([its side](../../server/notes/knowledge-jobs.md)): the container asks what is next and keeps nothing a restart would miss.

**The look** (`site-look`) opens the site, reads its first page and its map, and says title, number of pages, pause, licences and whether `tdmrep.json` could be asked for. **The reading** (`site`):

- A page is read by `readHtml` of `@c4visual/import/html` in the closed-off process (`reading/html-reader.ts`). With pictures it is read twice: first to learn which it shows, then with the ones the server
  has taken. A picture is asked for once per run, from an allowed host by that host's own rules; what is lost is counted on the page.
- **The addresses a page leads to go in before the page,** because a page is done with the batch that brings it. A batch holds 20 pages, 3 MB or one minute, whichever comes first.
- **The map is read before the first page goes in,** because from then on a run that goes on does not ask for it again.
- What takes time and brings nothing (maps, pictures that hang) is said with an empty batch once a minute. Pictures of one page have 5 minutes, and a host whose pictures did not come three times in a row is not asked again.
- **One `Pace` for each host** (`access.ts`): a look and a reading of the same site are one reader to it.
- A page the server refuses costs itself: the batch is sent again page by page, and the bad one is written down as unread.
- **A page that did not work** (an error, a check in the middle) is held back until the site has answered again. Should the site close first, it stays on the list for the next run.
- When the site closes, what has been read goes in, then the reason, and the state stays prepared: an Expert lets it go on or discards it. Only a state that a limit of the install ended can be used as an incomplete one.
- The maps (`site-map.ts`) are only a list of addresses: at most 20 of 10 MB each, own host only, and their dates count for nothing.

**A MediaWiki** (`web/media-wiki.ts`, `jobs/media-wiki.ts`). The page the look begins at names its interface (`EditURI`), and the first lines of each article its title, number, revision, name space and language. No setting is run, only searched as text.

- **`robots.txt` for interface and articles separately.** Many large wikis forbid `api.php`: then not even the list is asked for, and it goes page by page. Over the interface each article still has to be allowed by its own address; page by page the target of a redirect has to be, too, because the wiki shows it at the address of the redirect.
- **A reservation of rights stands on a page, and the interface shows none.** So the page the person named is asked at the begin of each run and speaks for all, also when it goes on. One on a single article is not seen over the interface.
- **Over the interface:** the list of each chosen name space with redirects (500 at once), then one question per article. The list is asked for in every run, because it says where links lead; the server gets it only once. A list that breaks off, repeats itself or never ends closes the run.
- **Nothing in an answer says where to ask next.** Addresses are made here, of the wiki's own path and a title (`articleAddress`), and that path has to be on the host of the start. An interface on another host is not asked.
- **It says most errors with status 200:** busy (`maxlag`, `ratelimited`) is waited for once; three of any other in a row close the run, or an interface that closes in the middle would leave out all that is left.
- **Page by page:** talk, users and files are left out by their names, translations when three languages stand below one title (`maybeArticles`); `Input/id` alone may be an article. Everything else says the page of itself. Its address is that of its title.
- **A picture over the interface needs a licence** (`MediaWiki.files`, `allowed` in `jobs/media-wiki.ts`). One question per article names its files with address, licence and page. A picture of the article is found by the name of its file (`fileNameIn`), and what is fetched is
  the file whose licence was asked, never the address in the article. Not free: always out. A mark that cannot be understood counts as not free. No licence: out, unless somebody has said that the one of the wiki covers it. The reading keeps that licence (`coveredBy`), and when the wiki names another one by now it covers nothing. No name of a maker is asked for.
  Shown as a small sign it comes in that size, by the address in the article, but only when that lies in the folder of this very file (`signOf`). Another page of a PDF is not read (`isPartOfFile`): the interface was asked for the first.
  An address from the interface goes the way of any picture: allowed hosts only, and their own `robots.txt`. An article whose pictures could not be asked for comes without them, and is read once more by the next update; after three in a row nobody asks any more in this run.
- **An update that asks only for changed articles (`only_changed`) asks for the licences of the pictures it keeps** (#822): a licence changes no revision. The server gives such articles out as `kept`, with the licences that stand below their
  pictures; `MediaWiki.rights` asks for up to fifty files with one question, each file once per run. Only when one has another licence, is not free any more or is gone, its article is read again; all others `stays`. What the interface does not say stays
  as it is until the next update. The questions fit into `MAX_ADDRESS`, or `WebClient` would refuse them. After two in a row without an answer nobody asks any more in this run: a third would close it, and a wiki that
  never answers this could not be updated again. When no file of a store on another host is there, the store is away and not its files.
  **An article that is read again only for a licence has not changed, so nobody would read it again** (`checked`): when it or a picture that may stay does not come, the text in use stays, but `without` the pictures the wiki has just called not free or names no licence for (#902): the
  container never has that text, so the server takes them out. It keeps its revision, and the next update asks for the licences of the others again. Nor is an article taken whose pictures nobody could ask for: one of them would go without a word (`told`). A file the wiki has deleted may have another name by now, which only the article says: one deleted because of its rights stays until the article can be read again. `barred` names with a page the files its licences kept out, so that the server can say which of them it had.
  Two answers speak of a picture: that to the question for all pictures (first), and, once the article is read, that for its own (second). **The last word on this very picture counts,** also in an answer that broke off behind it; an answer that did not come as far says nothing of it. What becomes of a picture of the text in use
  (#945; the pairs are tried in `media-wiki-job.test.ts`):

  | The last word on it | Article read, second answer whole | Article read, second answer broke off or did not come | Article not read |
  |---|---|---|---|
  | Not free, or no licence | goes, and is named | goes, and is named | goes, and is named |
  | Free | stays | stays | stays |
  | Free under another licence | stays, with the new licence once all that may stay have come | stays with the old one, asked again | stays with the old one, asked again |
  | Deleted, by the first; the second does not have it either | goes; stays when a file with a name unknown so far did not come, which may be this one | stays | stays |
  | Nothing by the first, and the second does not have it | stays, the next update asks again | stays | stays |
  | Nothing at all | – | stays | stays |

  A "not free" that the wiki takes back a moment later must not cost the picture: once taken out, it comes back only when the article changes or everything is read again.
  The new text is taken only when the second answer is whole, and all that may stay are in it; otherwise the text in use stays without those that go. An open article (`isOpen`) goes by the same table and is open no longer once it was read; one that was not read stays open. A changed
  article that was read is new and has nothing to keep; one that was not read goes by the last column. What the answer for one article says of a sign that other articles show as well counts for those in the next update.
  **An article that has changed and could not be read** keeps its old text, and with it its old pictures (`before` of `next`, #911). Only then their licences are asked for, those of all such articles among the 50 of a step together (`outOf`); what may not stay goes the same way, with `unread`.
  No answer changes nothing, and this question itself ends no run, although behind two articles that did not come it would be the third failure in a row. When the site closes in the middle of a step, they count as not read without having been asked about; the next update does it.
  **An article that lacks pictures which may come another day** (`isOpen`, #924: nobody could ask for them, their host did not answer, or the time for one article was over) goes into the state as open, and the next update reads it once more, only
  once in a row: a wiki that never answers would have the same articles read for ever. It comes as one of `kept` with `isOpen`, so `checked` sees to it that it loses none of the pictures it has: when one of these does not come then, the text in use stays.
  A picture that was left out once and is free by now comes only when its article changes or all is read anew.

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
  would allow it. Longer pauses than 2 minutes end the run: the server takes a job back that hands nothing in for 10 minutes, and one page may cost two pauses and two requests.
- Rules and addresses are compared in one form (RFC 9309), so `%3A` and `:` are one and `%2A` is no pattern. Lines that are no rule do not part the names of a group.
- A reservation of rights is exactly what #662 lists (`reservations.ts`): `tdmrep.json`, `tdm-reservation`, `noai` or `noarchive`, `ai-input=no` or `ai-train=no`. A content signal counts whomever it is written for. A `tdmrep.json` that an error keeps
  from us counts as none: the page and `robots.txt` can say the same.
- A check against bots (`bot-checks.ts`): the answers above, a known puzzle, or a page that has only a script where its text should be. A page that is not there (404) is never one, whatever scripts the site puts into it. The
  reader never tries to pass one.
- 429 and 503 with a waiting time are no refusal: it is waited for, once, and the page asked for again.
- **Until the site has answered as sites do, each of these speaks for all of it and ends the run.** Later, and in a run that goes on (`hasRead`), it leaves one page out; three refusals in a row, or three errors, end the run.

**Tests** hand over a connection to a site on this machine in code (`test/invented-site.ts`). No variable, setting or option of the program leads there. The refusals of `web-connection.test.ts` run against the real connection.
