# ADR-0053: C4visual's own knowledge base about the systems

- **Status:** Accepted (2026-12-28)
- **Date:** 2026-12-28
- **Updated:** 2026-12-28 ([what #658 measured and what was chosen](#update-2026-12-28-what-658-measured-and-what-was-chosen)),
  2026-12-29 ([what readers see without a source](#update-2026-12-29-what-readers-see-without-a-source)),
  2026-12-30 ([a text from outside names its origin](#update-2026-12-30-a-text-from-outside-names-its-origin))
- **Builds on:** [ADR-0008](0008-roles-department-scope-oidc.md) (who reads and who maintains),
  [ADR-0024](0024-api-tokens-and-git-access.md) (login session or API token; its dated update of the same day narrows
  the scope `read`), [ADR-0040](0040-business-data-model.md) §9 (never records, samples or row counts),
  [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (documents, the closed Markdown subset, the picture store,
  §9 the five questions) and [ADR-0052](0052-readers-report-mistakes-without-a-name.md) (reports of readers)
- **Amends:** [ADR-0001](0001-self-hosted-single-tenant.md) (an optional second container, a fifth outgoing connection).
  Dated updates of the same day in [ADR-0013](0013-mcp-server-and-ai-assistance.md),
  [ADR-0014](0014-mit-license-dependency-policy.md), [ADR-0032](0032-spreadsheet-import.md) and
  [ADR-0042](0042-physical-sources-and-dwh.md) say what it means there

## Context

Somebody is stuck in the ERP. The answer exists, but in the vendor's wiki, in a PDF manual or in the database schema,
and mostly in English. C4visual knows the system, the step and the company's own documents (ADR-0049), and nothing of
the rest.

The forces:

- **Foreign text is not the company's word.** A vendor describes the standard, the company runs its own version of it. A
  page from outside must never look approved.
- **Copying needs a right.** That anybody can read a page does not mean that a company may keep a copy, or pass it to an
  AI.
- **Files and web pages are the most dangerous input C4visual gets.** Reading them needs memory and much foreign code.
- **Installs are small,** often one host with one container and one database, and a company relies on its own. Whoever
  does not use this must notice nothing of it.
- **C4visual sends nothing out by itself** (ADR-0001). What people search for says what they are working on.

## Decision

### 1. One frame: sources that deliver pages

- **External documentation is brought into C4visual** and read there. It is not looked up elsewhere while somebody
  waits.
- A **knowledge source** („Wissensquelle“) belongs to one system or module of the catalog. It is a set of files (PDF,
  PowerPoint, Word, or a zip of HTML or Markdown pages) or a wiki that is read from its address.
- **Every source delivers pages.** A page has a title, a place in the tree, a text in the closed Markdown subset of
  ADR-0049, pictures, the version of the product it covers, a date, and a reference to the original: the web address, or
  the file name with page or slide.
- **Everything after that is the same for all kinds:** checking, storing, showing, searching, updating, deleting. A new
  kind of source only adds a reader.
- Beside the sources stands the **data dictionary** („Datenlexikon“, [section 9](#9-the-data-dictionary)): a list of the
  tables and columns of one system.
- „Wissen“ is the name of all of it in the app: the documents about a system, its dictionary and its sources. The
  documents stay what ADR-0049 made them, texts in git with an approval. **This ADR decides about sources and
  dictionaries only.**

### 2. One entrance: a prepared new state

- New content of a source is always a **prepared new state** with a report: which pages are new, changed and gone, what
  was not read, and what was lost or left out.
- It is **taken over as a whole or refused.** Until then the last state stays in use, also when reading fails or is
  stopped.
- **The entrance is the same for a person, a schedule and a later agent.** The state records who prepared it. Preparing
  gives no right to take over.
- **Who takes over:** an Expert or admin. Only the update of a wiki that an Expert started or scheduled may take itself
  over, within limits: it waits for an Expert when many pages are gone, when it is incomplete or when the licence the
  wiki names has changed (#663).
- **An agent has no way in yet.** No API token and no MCP tool prepares a state. Opening one needs an update of this
  ADR.
- **"Taken over" means here only "put into use".** The app needs another word for it than „übernehmen“, which stands for
  documents and proposals, for example „Neuen Stand verwenden“.
- The dictionary has the same pattern: a preview, then replaced in one step.

### 3. Two containers

- **The server** keeps the data, the rights, the schedule, the jobs and the search, and cuts texts into passages. Jobs
  live in PostgreSQL; there is no message broker.
- **The knowledge container** („Wissens-Container“) is optional and off by default. It reads files, fetches pages and
  computes vectors for the search by meaning. It is an image of its own with the server's version.
- **It holds no key to anything else:** no access to the database, no repository, no AI key, no open port, no volume.
  Its only secret is the credential with which it asks the server for jobs, and that opens nothing else. It asks; the
  server never calls it. What it works on passes through it, and section 4 says what that means.
- **The server checks what comes back like foreign input:** known fields, limits, the Markdown subset, references that
  fit the source. It cleans pictures itself, as every picture (ADR-0049 §6).
- **Without the container** everything C4visual does today works, the Word import included. Knowledge that is there
  stays readable and is found by words. Only new content waits.
- **An install that does not switch it on** pulls no second image, starts no second container and makes no new
  connection. Its `.env` keeps working.

### 4. Its limits, stated openly

The security overview and the guides say this too, without playing it down:

- **A container is not a perfect wall.** Inside it every file is read in a fresh process of its own, without the
  credential and with limits, but a flaw in Node, in a reader with a native part or in the kernel can break through
  both.
- **Docker does not keep the container away from the company network.** The app refuses private addresses, which binds
  only code that still obeys. The guide names the firewall rule that binds the container itself; the Kubernetes files
  bring a NetworkPolicy, which works only where the network of the cluster enforces it. Both keep the container out of
  the company network. Neither stops it from sending something to the internet over port 443.
- **What a harmful file that took over the container could do:** send out what the container works on, which is files,
  pages and, with search by meaning, published documents and questions. It could try to reach other machines of the
  company where no firewall rule stops it. It could also hand back false pages, and a wiki update that takes itself over
  would show them. They would still stand under their source, with its origin as their mark.
- **What it does not reach from inside the container:** the database, the repository and the AI key. Only a flaw that
  breaks the container itself, for example in the kernel, opens the way to them.
- **Text can hold instructions for an AI.** C4visual marks foreign text as foreign for every AI client. No marking stops
  such an instruction for certain.
- **What is deleted can no longer be read at once;** its rows and pictures leave the database shortly after. Backups
  made before still hold it.

### 5. The order of trust

1. The published documents of the company (ADR-0049) and the model.
2. The data dictionary: what the uploaded list says about the database.
3. External documentation: what the vendor or somebody else says about the standard. A file of the company's own that is
   brought in as a source stands here too, because nobody approved it in C4visual.

- **The company's own documents win over the vendor's standard.** Where both answer a question, the company's document
  stands first, and a weak hit there hides no strong one below: each layer has places of its own.
- **Nothing external is ever called approved.** „Freigegeben“ and „Übernommen“ stay words for documents. An external
  page says whose it is, however carefully somebody looked at it before taking it over, and there is no way to approve
  it. **Only an approved document of the company says „Gilt in Ihrem Unternehmen“**
  ([update](#update-2026-12-30-a-text-from-outside-names-its-origin)).
- A page from outside is never edited in C4visual. What is different in the company belongs in a document of its own.

### 6. Two questions before the first content

Both are asked before the first content of a source or a dictionary, and stored with the person and the day.

1. **On what basis may the company keep a copy?** A licence (which one), a contract, a written consent, or its own
   document: a choice and a text that must not be empty. **Without an answer nothing is stored.** For a dictionary one
   of the choices is „Auszug aus unserer eigenen Datenbank“, with the hint that the contract with the vendor can also
   cover the names and descriptions of tables.
2. **„Dürfen Auszüge an eine KI gehen?“** (May excerpts go to an AI?) **The default is no.**

- **The second answer covers both ways to an AI:** the AI provider of C4visual (ADR-0013) and the AI client of a person
  over MCP.
- **With "no" the content is read in the app in a login session only.** No API token gets it, and no MCP client, however
  it signed in: `/mcp` also takes a session cookie, and there the answer counts, too. A client learns the name of the
  source and that it is not open to AI, not that it had a hit.
- **A change to "no" holds at once.** What an AI client has read before is out, and C4visual cannot call it back. The
  hint beside the question says so before anybody answers "yes".
- **"Yes" sends nothing by itself.** C4visual's own AI uses get nothing from sources and dictionaries in 0.6.3. A use
  that sends excerpts to the provider needs an update of ADR-0013 and its own line in the notice that people confirm.
- **One answer holds for the whole source.** Files with other rights go into another source. Whoever brings in files
  confirms both answers and the holder of the rights again for exactly these files; a new upload of a dictionary
  suggests the last answers.
- **C4visual gives no legal advice.** A hint beside the questions names contracts, confidentiality, reserved rights and
  personal data. The company answers.

### 7. What every page shows

- The system and its lifecycle; the source; the holder of the rights; the licence or terms; the version covered, or that
  it is unknown; the date; the way to the original; and first of all whose text it is, in sight for as long as somebody
  reads ([update](#update-2026-12-30-a-text-from-outside-names-its-origin)).
- **The date says what it means.** A file shows its edition and the day it was brought in, never „Stand“, because an old
  manual brought in today is not of today. A dictionary says „hochgeladen am <Datum>“, for the same reason. A wiki page
  shows the day it was last read or found unchanged (#663).
- **„Auszug, vereinfacht“** stands on every wiki page, and wherever something was lost: a drawing, a formula, a merged
  table.
- All of it in words, not by colour alone. The texts stay in the language of the source; C4visual translates only what
  is its own (ADR-0011).
- **An Expert can take a page out for good.** Then only its reference and a fingerprint of its content stay, so that no
  update brings it in again.

### 8. Where sources and dictionaries live, who reads them, who maintains them

- **In PostgreSQL, as app data.** Never in git, the compile, a snapshot, an export, the AI context pack or the push
  mirror. No finding comes from them, and no model changes because of them. So this is no write channel of
  [ADR-0021](0021-one-write-path.md): there is no commit and no gate.
- **Why not in git:** a page that must go has to be deletable for good, thousands of foreign pages would travel with
  every clone and to the git host, and none of them is an architecture fact (invariant 1).
- **Every version of the model shows what is stored today,** a snapshot too, and says so. Refs below `demo/*` show
  nothing.
- **They hang on the key of a system or module,** also of one that exists only in a scenario, so a new ERP can bring its
  manual before the go-live. They follow a rename made in the app on `main`, and one in a scenario when no other version
  in use has the element; a rename by git push is not followed. When no version in use has the element any more, the
  Experts are asked to move or delete them (#660).
- **Uploaded files are not kept.** They pass through the server to the container, and only the pages stay. A file that
  is needed again is chosen again.
- **Everyone who reads the model reads them** (ADR-0008). There is no source for some people only, and the dialog says
  so before the first content. That the app shows the dictionary in Expert mode is presentation, not protection.
- **Experts and admins maintain them,** from a login session only, never with an API token. The audit log records who
  did what to which source, without titles or texts of pages.
- **Names of authors, page history, comments and file properties are not stored.** A name inside a text can still come
  in; the confirmation asks to look for it.
- **The public demo** (ADR-0037) does not start on a database that holds any source or dictionary beside those of the
  demo company.
- **The cost:** a restore from the repository alone brings none of them back. They are in the backup of the database,
  which grows by them.

### 9. The data dictionary

- **One per system,** from an uploaded list in the form the schema import reads
  ([ADR-0032](0032-spreadsheet-import.md)): database, schema, table, column, type, key flag and description. Every other
  column of the file is ignored and named. **Never records, samples or row counts** (ADR-0040 §9).
- **It need not be complete.** A large ERP has far more tables than a company uses. IT chooses: the tables of the
  modules in use, and all of the company's own. **The app says what was brought in,** and a search without a hit says
  that the name is not in this list. "Not found" must never read as "does not exist".
- **The dictionary is broad, the architecture model is a selection.** The model describes the few tables that KPIs,
  reports and interfaces need and says what they mean ([ADR-0042](0042-physical-sources-and-dwh.md)). The dictionary
  answers a question about any field in its list and says nothing about meaning beyond the description that came with
  it.
- **It never becomes the model by itself.** Matching shows which columns the model knows and where the two differ, to
  Experts, and is no finding. A match that is not unique is shown as such, never guessed. A table of the model that the
  list does not have reads "not in the list", because the list need not be complete.
- C4visual still opens no connection to a database of the company (ADR-0042 §13).

### 10. Search

- **One index inside the install,** over the published documents, the dictionaries and the external pages, in today's
  PostgreSQL image and without an extension, because the app's database user may not create one everywhere.
- **It always works by words,** also without the container.
- **Search by meaning** comes with a small model in the knowledge container ([section 11](#11-what-the-measurements-decided)):
  - This search model only compares texts: it turns a passage or a question into numbers. It writes nothing and sends
    nothing out.
  - It has a switch of its own, **not the main AI switch** of ADR-0013, which stands for sending content to a provider.
  - It ships in the image and needs a permissive licence ([ADR-0014](0014-mit-license-dependency-policy.md)). A running
    container never downloads it.
- **What people search for is stored nowhere and logged nowhere,** in neither container. A question reaches the
  container only for search by meaning, through memory, never as a stored job.

### 11. What the measurements decided

#658 measured with 160 questions and at the size of real systems: 107 invented pages among 20,317 real ones. The [update below](#update-2026-12-28-what-658-measured-and-what-was-chosen) has the numbers.

| Question | Chosen |
|---|---|
| Search by meaning, and with which model | Yes: `snowflake-arctic-embed-m-v2.0` (Apache-2.0) on `onnxruntime-node`. Words alone miss most questions whose answer stands on an English page |
| A list of term pairs, German and English | No: it brings nothing beside this model |
| Passages | A new one at every heading |
| One list within a layer (section 5) | Pages with a code or exact name of the question first, then by turns one page found by meaning and one found by words. The dictionary takes part by words only |
| An index in PostgreSQL | Yes: a GIN index over the words and word forms of each passage, which every database user may create |
| The PDF reader | `unpdf`, with a layer of our own for headings and tables. A scanned page is reported, its text is not recognised |
| The default memory limit of the container | 2 GB with search by meaning, 1 GB for reading alone |
| How much fits | Settings. This ADR names no number; the update says what was tried |

### 12. A fifth outgoing connection

Beside the identity provider, the push mirror, the AI provider and the mail server:

- **Made by the knowledge container only,** never by the server, and **off by default.**
- **Only to hosts that are named in the environment.** No page, route or job can add one; the container compares with
  its own list, not with what the server tells it.
- **No private addresses, no sign-in, no cookies.** For a wiki behind a login or inside the company a zip is the way.
- **Three things stop the reader, and nobody can override them:** a ban in `robots.txt`, a machine-readable reservation
  of rights, and a check against bots.
- Out go the addresses of the pages and the name of the reader. Nothing about the company goes out, unless the admin
  sets a contact address. The operator of the wiki sees the install's address on the internet and what it reads.
- With a proxy configured, the proxy has to refuse private addresses, because the container no longer sees the address
  behind a name. The guide says so.

### 13. The five questions of ADR-0049 §9

| Question | Knowledge |
|---|---|
| Where does it attach? | At a system or a module of the catalog, by its key. A step reaches it through the system it runs in; nothing external attaches to a step itself |
| Which department or role answers for it? | The Experts. Each source also names a responsible department or role in the company |
| What makes it valid? | Nothing makes it approved. It is in use because an Expert took it over, or because a wiki update did within the limits an Expert set |
| When does it end? | When it is replaced, taken out or deleted. A source that was not updated for a set time says „möglicherweise veraltet“ (#663), which blocks nothing |
| How is a mistake reported? | With „Stimmt nicht oder fehlt?“ (ADR-0052) about its system, to the Experts. The answer is a document of the company, or a page taken out |

## Not in this version

- C4visual's own AI answering questions from the knowledge base.
- Wikis behind a sign-in or inside the company network, other than as a zip.
- An agent that prepares a new state.
- Text recognition on scanned pages: #658 tried it, and a wrong code looks right. Such a page is kept as a picture and
  reported.
- Sources that only some people may read.

## Consequences

- Somebody who is stuck finds the company's document, the column and the vendor's page in one place, and sees how far
  each can be trusted.
- **For an install that does not use it nothing changes in what people do:** no second container and no new connection.
  Readers find the documents of a system in a section „Wissen“ with a search field and see nothing of knowledge
  sources ([update](#update-2026-12-29-what-readers-see-without-a-source)). Experts and admins see an empty section
  „Wissensquellen“ there, except in Management mode, and admins see that the container is not set up.
- An install that uses it has two containers to update together, more memory, a larger database and a larger backup.
- The project releases, scans and signs two images.
- The database holds texts of others. The company has to be able to say on what basis, and the two questions make it say
  so.
- [ADR-0037](0037-public-read-only-demo.md) gets its update with the stories that touch it (#660, #667), and ADR-0013
  its new read tools with #667.
- The stories #658 to #669 build on this record.

## Alternatives considered

- **Only links to the documentation:** free, and nobody has to ask about rights. But C4visual cannot search behind a
  link, a German question does not find an English page, and links die. A link stays the right answer where the company
  may not keep a copy.
- **Reading live,** when somebody asks: always up to date. But every question would leave the install and tell the
  vendor what people are stuck in, a page without internet would be empty, and a foreign page would be read while a
  person waits.
- **Vendor pages in git,** like the company's documents: one place for all texts. But nothing can be deleted for good
  there, every clone and the mirror would pass on texts of others, and they would look like the company's own.
- **A vector database or a search server:** made for this. But it is one more service with data, backup and upgrades in
  every install, for an amount of text that PostgreSQL holds.
- **An outside service** for reading, embedding or search: the least to build and the best models. But files, documents
  and questions would leave the install, for a search that a small install can do itself.
- **A live connection to the database** of the ERP for the dictionary: always current. But C4visual would need a login
  to the company's most important system and would stand one mistake away from its records. ADR-0042 §13 stays.
- **Everything in the server's image:** one container as today. But a harmful file would be read beside the database
  password, the repository and the AI key, and every install would pay with memory and image size, also those that never
  use it.
- **The whole schema in the model** instead of a dictionary: one place for tables. But a model with hundreds of
  thousands of columns nobody has described helps nobody, and every compile, view and AI client would carry it.
- **A second container with access to the database:** simpler jobs. But then a file that took it over reads everything.

## Update 2026-12-28 (what #658 measured and what was chosen)

Section 11 left six points open until #658 had measured them. The maintainer agreed to the choices on the same day.
The material, the questions and the scripts for the PDF readers and the search are in
[examples/knowledge-material](../../examples/knowledge-material/README.md). The trials with lists of columns, the
translation, the reranker and the judging are not kept; only their numbers are here.

**How it was measured.** Intel Core i9-13900K, `linux/amd64`, Docker on Windows, Node 24; each container with 2
processors, the reader and the model read-only and without network; PostgreSQL 17 with 2 processors and 2 GB. All
questions are German and have a known page:

- 80 written before the first run: 15 with codes, 20 with cryptic names, 20 with the answer on a German page, 25 on an
  English one. 10 more have no answer.
- 40 written after the first results (15 German, 25 English), so the choices below were made on 120.
- 40 more for one last run after the choices (15 German, 25 English), without codes or names.

Searches run inside one system, which reaches 11,076 of the 20,424 pages, about 8,800 of them for the ERP. **A
difference of less than about 10 percentage points can be chance.**

### What the search reaches

The 40 new questions count, because nothing was chosen on them:

| Inside one system | Very first | First 10 | First 20 | First 50 |
|---|---|---|---|---|
| **People: a page that really answers, 40 new questions** | | **32 (80 %)** | **33 (83 %)** | |
| People: the page the question was written for, the same 40 | 13 | 30 (75 %) | 31 (78 %) | 38 (95 %) |
| An AI client, the same 40 | | 36 (90 %) | 39 (98 %) | 40 (100 %) |
| People, 120 questions the choices were made on | 71 | 97 (81 %) | 100 (83 %) | 111 (93 %) |
| Words alone, the 120 | 50 | 61 (51 %) | 61 | 64 (53 %) |

- **People get a page that answers among the first ten hits in 8 of 10 questions. The goal set on the way was 95 of
  100, and it is not reached.** The maintainer accepted 83 to 89 of 100 for 0.6.3, on the numbers known before the
  last run. These are questions as somebody who is stuck would say them; of the 120, all 15 with a code and 19 of 20
  with a name have their page among the first ten.
- **An AI client reaches it from twenty hits on.** It sends several searches of its own over MCP and reads up to 50
  hits. Here an AI that saw only the question wrote two searches in German and two in English; they and the question
  were joined, each place worth 1 / (60 + place). **The search for people stays inside the install**: no question goes
  to the company's AI provider, not as an option either.
- "Really answers": two AI models read the first twenty hits of the ten questions whose page was not among the first
  ten. They knew neither the way of searching nor the page we had in mind, and agreed on every page whether it
  answers.
- **Over everything at once it is harder,** because pages of other systems compete: 86 of the 120 (72 %) and 21 of the
  40 (53 %) among the first ten, 96 and 28 among the first twenty; an AI client 112 and 37 among the first ten. So the
  search starts inside a system where the app knows it, and over everything it offers the systems that have hits
  first, to narrow it down.
- **The targets set before** were for everything at once and the first 3 or 5 hits. Codes 15 of 15 (target 15) and
  names 18 of 20 (16) reach them; German pages 16 of 20 (18) and English pages 13 of 25 (20) do not.
- **The rule set before** was: a search model is built if words miss a target, and only if the model finds at least 5
  more of these 25 than words do, within limits on memory, time and image size; otherwise words stay. Words find none
  of the 25. The limits are not kept (below). The maintainer departed from them for the better model.

### The choices

- **The model** is `Snowflake/snowflake-arctic-embed-m-v2.0`, commit `95c2741480856aa9666782eb4afe11959938017f`,
  `onnx/model_int8.onnx` (311 MB, sha256 `03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b`) and
  `tokenizer.json` (17 MB, sha256 `f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec`). By vectors
  alone it has 99 of 120 among the first ten. `granite-embedding-97m-multilingual-r2`, the small
  candidate chosen before it, has 83.
- **It is larger than the limits set before:** model, tokenizer and library together about 374 MB in the image instead
  of 300, and 0.8 GB of memory instead of 0.6. It still needs no graphics card.
- **Vectors are cut to 256 numbers of one byte each.** The model is made for that; it costs 2 of 120 as chosen, 4 by
  vectors alone. 200,000 passages take 49 MB, and comparing a question with all of them takes 51 ms on one processor.
  So no database extension is needed.
- **`onnxruntime-node`, not its WebAssembly form:** 11.9 passages a second instead of 3.1 (the target was 5), 0.8 GB
  of memory instead of 1.6. A question takes 28 ms at most in 95 of 100 cases. By calculation 20,000 pages take
  between 3 and 4 hours and 200 pages 2 minutes.
- **The library sends usage data to Microsoft unless `ORT_DISABLE_TELEMETRY=1` is set.** Recorded in a network that
  answers every address: 7 connections without the switch, no attempt with it, over five and a half minutes and the
  end of the process. The process that runs the model sets it, and the Docker job repeats the recording
  (`scripts/search-model-smoke.mjs`).
- **A new passage at every heading.** Joining short sections up to 200 tokens or more brought nothing: 74 instead of
  83 of 120 by vectors alone (with `granite`), and no difference together with the words. Each text is computed for
  itself, so that the same text always gets the same vector.
- **One list, by turns, the page found by meaning first.** A page that is first in either way is always at the top,
  and there is no weight to adjust. The usual sum of 1 / (60 + place) loses pages that only one of the two ways finds.
  Company documents, dictionary and external pages were not measured side by side.
- **A bare number is no code.** "300 Euro" must not bring every page with a 300 to the top.
- **`unpdf` for PDF files:** every code intact and every scanned page noticed. Headings and tables were usable in 9 of
  10 files, but our layer was tuned on these ten. LiteParse has 5 of 10 and broke codes. On 21 files neither had seen,
  both were usable in 5. So people see a preview before a source is used. Tags come first where a file has them, and a
  table that is not certain stays as printed lines: that gave no wrong cell in 33 unseen files, but left 69 of 165
  rows as plain lines. Text recognition turned `S10` into `510`.
- **Memory:** 1 GB is enough for reading, 440 MB at the highest with a manual of 2,000 pages. With the model we
  recommend 2 GB; it needs 0.8 GB itself, and a file is never read while it runs. A single wiki page is, with 384 MB at most.
- **An index for the words.** The scan that „Anleitungen“ uses takes 1.16 s for a whole question at 100,000 passages
  (95 of 100 searches), more than the second allowed. With a GIN index over an array of words, asked for the rarest
  words first, it takes 0.18 s, at 500,000 0.25 s. Up to 200,000 the first five hits were those of the full ranking in
  all 90 questions. PostgreSQL brings all of it; no extension is needed.
- **What was tried in size:** 20,424 pages with 141,362 passages; the index for words with up to 500,000 passages,
  partly generated; dictionaries of up to 3,000,000 columns (304 MB on disk). That is room for an ERP, a CRM and an
  MES side by side. Recommended for a dictionary: 1,000,000 columns by default and 3,000,000 at most from a CSV file,
  if its tables are handed over one by one; 300,000 from an Excel file. A name that stands in 13,625 tables is found
  within 150 ms, one that stands in nearly every table in 0.6 s.

### Two changes to the plan

- **The server cuts texts into passages, not the container** (section 3 said the container). It checks every page in a
  worker of its own already, cutting takes far less, and the index for the words has to build itself without the
  container. So there is no foreign input about places in a text.
- **The container asks for questions and passages with one waiting request,** and gets a question first. There are no
  jobs for vectors: what lacks one is a query in the database. A question stays in memory on both sides and stands in
  no log, also not in an error.

### What would bring more

| Step up | First 10 of 120 | Why not now |
|---|---|---|
| The question in English as well (`opus-mt-de-en` and our term pairs), the lists summed up, the first page of each always kept | 108 instead of 99 | The model is under CC-BY-4.0 by the project's own statement; ADR-0014 does not allow it in what ships. It takes 1.2 s for a question. A larger one under MIT was not tried |
| A second model that sorts the first 30 hits again (`bge-reranker-v2-m3`), vectors alone | 105 instead of 99 | About 6 s on 2 processors, by calculation. Sorting only the first 10 takes 1.9 s and puts the right page first in 82 instead of 71 cases, for 1.1 GB more memory |
| Both | 108 | |
| A larger search model | not finished | `Qwen3-Embedding-0.6B` and `snowflake-arctic-embed-l-v2.0`: 4 to 6 passages a second instead of 11 |

These rows use the full vectors, inside one system. The best anything reached for people was 108 of 120, 90 %.

### Not measured

- `linux/arm64`, and an older processor without fast instructions for whole numbers (VNNI). The speed will differ, and
  vectors differ slightly from machine to machine.
- PDF and PowerPoint files made with Microsoft Office.
- Real people and their questions. The questions were written by us and by an AI that had only the pages, and the term
  pairs by somebody who knew the material.

## Update 2026-12-29 (what readers see without a source)

A correction, no new decision. The consequences said "Readers see nothing new" about an install that does not use the
knowledge base. An upgrade from 0.6.2, tried before the release, showed that this is not so: since #666 the documents of
a system stand in a section „Wissen“ on its page, with one search field for everything about the system, and a step
leads there. Every role sees that, with or without a knowledge source. The rest held: no second image, no second
container, no new connection.

## Update 2026-12-30 (a text from outside names its origin)

What is decided stays: nobody approves a text from outside, the company's own documents come first, and no page from
outside may look approved. **Only the words of its mark change** (#825), and where the mark stands (#802).

- **Before,** every page, hit and card of a source said „Nicht freigegeben“. The maintainer's first look at 0.6.3 showed
  that this reads like a mistake: as if somebody had forgotten something, or as if the manual must not be used. People
  look for a button to approve it, and there is none, on purpose. The mark said what is missing instead of what the text
  is.
- **Now the mark names the origin,** with the version where it is known:

  | Text | Mark |
  |---|---|
  | Of the vendor | „Vom Hersteller · Version 7.2“ |
  | A wiki of somebody else on the internet | „Aus dem Internet“ |
  | A file of somebody else | „Von außerhalb“ |
  | Of the company itself, brought in as a source | „Interne Unterlage“; the page adds that nobody has approved it in C4visual |
  | The data dictionary | „Aus dem Datenbankschema“ |

- **At the top of a page stands what follows from it:** „Das Handbuch von Beispiel Leittechnik GmbH. Hat Ihr Unternehmen
  eine eigene Anleitung dazu, gilt diese.“
- **The positive mark is the company's alone.** „Gilt in Ihrem Unternehmen“, with the department that approved it, stands
  only at a document (ADR-0049) that is approved for its step or system as it is now, on `main`, and not when all its
  processes are archived. Lists name no person; the page of the document does, as before.
- **A document that was only taken over has no such mark, and no line in a list says that its approval is missing:** beside
  a vendor's page that would make the company's own word look like the weaker one, and whoever searches can do nothing
  about it. Its place says whose it is, „Dokumente des Unternehmens“, above everything from outside. Its own page says
  „Übernommen von …“, as before.
- **The mark stays in sight** while somebody reads a page of a source. A hit opens the page at the passage, far below its
  top, and until now the mark was above the window there.
- **For AI clients nothing changes.** They still get a text from outside with `not-approved`, as a quotation, and are
  told to say first that nobody in the company approved it. An AI passes on a sentence without the page around it, so it
  needs the stricter word.
