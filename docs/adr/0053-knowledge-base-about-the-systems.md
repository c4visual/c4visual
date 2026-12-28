# ADR-0053: C4visual's own knowledge base about the systems

- **Status:** Accepted (the owner reviews and merges it before any story that builds on it, #658 to #669)
- **Date:** 2026-12-28
- **Builds on:** [ADR-0008](0008-roles-department-scope-oidc.md) (who reads and who maintains),
  [ADR-0024](0024-api-tokens-and-git-access.md) (login session or API token; its dated update of the same day narrows
  the scope `read`), [ADR-0040](0040-business-data-model.md) §9 (never records, samples or row counts),
  [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (documents, the closed Markdown subset, the picture store,
  §9 the five questions) and [ADR-0052](0052-readers-report-mistakes-without-a-name.md) (reports of readers)
- **Amends:** [ADR-0001](0001-self-hosted-single-tenant.md) (an optional second container, a fifth outgoing connection).
  Dated updates of the same day in [ADR-0013](0013-mcp-server-and-ai-assistance.md),
  [ADR-0014](0014-mit-license-dependency-policy.md), [ADR-0032](0032-spreadsheet-import.md) and
  [ADR-0042](0042-physical-sources-and-dwh.md) say what it means there
- **Still open on purpose:** what the measurements of #658 decide ([section 11](#11-what-the-measurements-decide))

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

- **The server** keeps the data, the rights, the schedule, the jobs and the search. Jobs live in PostgreSQL; there is no
  message broker.
- **The knowledge container** („Wissens-Container“) is optional and off by default. It reads files, fetches pages, cuts
  texts into passages and, if section 11 decides so, computes vectors. It is an image of its own with the server's
  version.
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
  would show them. They would still stand under their source and as not approved.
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
  page is „nicht freigegeben“ however carefully somebody looked at it before taking it over.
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
  it is unknown; the date; the way to the original; „nicht freigegeben“.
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
- **Search by meaning** with a small model in the knowledge container is built only when #658 shows a clear gain
  (section 11). Then:
  - This search model only compares texts: it turns a passage or a question into numbers. It writes nothing and sends
    nothing out.
  - It has a switch of its own, **not the main AI switch** of ADR-0013, which stands for sending content to a provider.
  - It ships in the image and needs a permissive licence ([ADR-0014](0014-mit-license-dependency-policy.md)). A running
    container never downloads it.
- **What people search for is stored nowhere and logged nowhere,** in neither container. A question reaches the
  container only for search by meaning, through memory, never as a stored job.

### 11. What the measurements decide

This ADR does not decide the following. #658 does, with questions and targets that are fixed before the first run, and
at the size of real systems: the invented pages stand among many real ones, and the lists of columns are as long as
those of a large ERP. It runs in a trial container with little memory and two processors. A dated update of this ADR
then records numbers, machines and choices, and the owner agrees before #659 starts.

| Open | How it is decided |
|---|---|
| Search by meaning, and with which model | Only if words, with or without the term pairs, miss one of the targets set for finding the right page, and only if a search model answers at least 5 more of the 25 questions with an English answer than the better of the two, within the limits on memory, time and image size. Otherwise words stay |
| A list of term pairs, German and English | Only if words alone miss one of these targets |
| An index in PostgreSQL | Only if a plain scan takes longer than a second; then one that every database user may create |
| The PDF reader | `unpdf`, which has no native part, if it keeps every code intact, notices every scanned page and gives usable headings and tables in 8 of 10 files. Otherwise LiteParse, if it does better |
| The default memory limit of the container | What reading and, if chosen, the search model need in the trial container |
| How much fits: pages, text, pictures, passages, columns, sizes of files | They are settings, and this ADR names no number. #658 recommends the defaults and the highest values that still work, for a company with an ERP, a CRM and an MES side by side |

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
- Text recognition on scanned pages. This is what we expect, and #658 tries it once: such a page is kept as a picture
  and reported, because a wrong code looks right.
- Sources that only some people may read.

## Consequences

- Somebody who is stuck finds the company's document, the column and the vendor's page in one place, and sees how far
  each can be trusted.
- **For an install that does not use it nothing changes in what people do:** no second container and no new connection.
  Readers see nothing new. Experts see an empty section „Wissen“ on the page of a system, and admins see that the
  container is not set up.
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
