# Changelog

All notable changes to C4visual are recorded in this file, newest release first. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow
[Semantic Versioning](https://semver.org/); a version with a suffix such as `-rc.1` is a release
candidate, published as a prerelease.
The [roadmap](docs/product/roadmap.md) says what C4visual covers and where it may go next.

Each release opens with its **upgrade notes**, four fixed lines that tools can read (a bump
pull request, for example), with "unchanged" and "none" written out:

```
### Upgrade notes

- Database schema: unchanged | migrates forward (backup first)
- PostgreSQL image: unchanged | <the new major or digest>
- Configuration: none | <the variable added, renamed or removed>
- Manual steps: none | <the steps>
```

Releases up to 0.3.4 have no such block. Then each release lists its changes under these
headings, leaving out the empty ones:

- **Added** for new features.
- **Changed** for changes in existing behaviour.
- **Deprecated** for features that a later release removes.
- **Removed** for removed features.
- **Fixed** for bug fixes.
- **Security** for fixed vulnerabilities ([SECURITY.md](SECURITY.md)).

An entry names what changed for a reader (an admin, an Expert, a KeyUser) and says when an
upgrade needs a step of its own, such as a configuration change (see
[Upgrade](docs/operate/upgrade.md)). An entry also says when
a release changes the `.c4v` language: what was added, and for a breaking change (a new major
version of the [language reference](docs/reference/language-specification.md)) the migration note with the step for
existing files.

## Unreleased

## [0.6.7] - 2027-01-01

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: `C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL` added (optional, only for a public demo). `compose.yaml` and `compose.quickstart.yaml` give the server 30 seconds to stop instead of 10 (`stop_grace_period`), so that a longer save is not cut off. That comes with the new file; in a Compose file of your own, add `stop_grace_period: 30s` to the service `c4visual`. On a quick start, the support file's command needs the new `compose.quickstart.yaml`
- Manual steps: none for the install. Take a backup first, as before every upgrade, and load pages of C4visual again that were open during the upgrade: an old page still saves all of its fields as they were when it was opened. In the AI settings it can switch the AI on again, and at a knowledge source it can bring back an old „Yes“ for an AI. A demo company that is loaded stays as it is, in German; a public demo loaded with 0.6.4 or later goes on without being loaded again

### Added

- **A support file for whoever helps you with a problem.** Under Administration › „Support file“ an admin puts together the versions, what works and what does not, what is set up, and the last warnings and errors with how often and when. The page shows all of it before it is downloaded, and nothing is sent anywhere. It has no names, addresses, texts or files of the company. It does say which parts of C4visual are used, how large the disk and the memory are, and when something failed. When the server does not start, a command writes the same file ([Support file](docs/operate/running.md#support-file), #990).
- **The demo company in English.** It is the same company with the same IDs, links, findings and figures, and with English names, processes, instructions, pictures and knowledge sources. Whoever loads it chooses the language, and it stays. Names of tables and columns are German in both, as in a German company's database. The English quick start and tour use it, and both tours can be carried out as written ([English or German](docs/operate/demo.md#english-or-german), #1027, #1061).
- A public demo holds one of the two languages. With `C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL` its banner links the demo in the other one, which is an install of its own (#1027).

### Changed

- **The hints about changed numbers in a revision by the AI see more:** two values swapped within a row of a table, a value that went into another column, another unit in the head of a table, halves and quarters in words („eine halbe Stunde“), more numbers in words („dreizehn“, „zweimal täglich“), amperes, and a minus with a space at the beginning of a heading (#1005, #1021).
- The audit log names each switch of the AI settings that was turned on or off, and says when that came from a page opened before the upgrade or from a program (#1047).
- Newer versions of two libraries: `glob` 15 and `prosemirror-view` 1.46 (#985, #995, #996).

**Back to 0.6.6** you can go without restoring the backup, because the database stays as it is. What is repaired here is then open again.

- Load pages of 0.6.7 again that are still open: 0.6.6 refuses some of what such a page saves, for example the AI settings and the answers for a knowledge source.
- **A public demo in English does not start with 0.6.6,** which knows only the German one. Go back with empty volumes and load the German one. An ordinary install with the English demo company runs there too; its lists call the four approvals that come with it the department's own.

### Fixed

**When two people work on the same thing**

Until now, a form that had been open for a while could take back what somebody else had saved meanwhile, and nobody was told. Now only what you changed is saved. Where both have changed the same, the page shows what it was and what it is now, before anything is replaced. This holds for:

- **Knowledge sources.** Correcting only the version brought an old „Yes“ for an AI back after somebody else had said „No“, and with it the old basis and the old holder of the rights (#1015). A basis that somebody has given for another licence is not replaced without a word either (#1018).
- **The AI settings.** Saving another setting could switch the AI on again although a second admin had just switched it off. What somebody switches off is now saved first and by itself (#1047).
- **Processes and documents:** who is responsible, the links of a step, who uses what, and the details of a document. Before a document, a process or a role is deleted, the window says what somebody else has changed in it, and which processes name it by now (#1047).
- **Taking a local element into the catalog:** mapping it onto another one says what a colleague has added to it since (#1047).
- **A direct save by an Expert, also of a spreadsheet:** a value that somebody set between your preview and your click is not replaced; you see the new preview first (#1047).
- Colour profiles, the help for readers' reports, the details of a prepared file, and the project briefing (#1041, #1047).

**The DSL editor loses nothing that is typed**

- **What somebody typed right after the first letter of a change could disappear without a word:** on a slow computer at a normal typing speed, on a fast one only when typing very quickly. It has been so since the first public release. Now every letter stays. **If you edit `.c4v` files in the browser on a slow computer,** look once at what you wrote lately (#1074).
- When somebody else's save reached the page in the moment you began to type, your text could take it back. Now theirs wins, and the letters of that moment are taken out of the text. Ctrl+Z brings them back, with the text as it was before that save (#1074, #1078).
- **One Ctrl+Z after „Discard“ brings back everything that was typed.** Until now the last letters were missing, and after a single word nothing came back (#1078).

**Two people at one computer, with local accounts**

- **What one person had started went on in the name of the next one who signed in on the same page:** an upload to a knowledge source, the paid start of an AI draft, the switch to another AI model, or their own settings. The sign-in page is loaded anew now, after a sign-out and after a session that has ended. A file still on its way breaks off then and has to be chosen again. With a company login this could not happen (#1063).

**What you confirm is what you have seen**

- **„Still valid“ holds for the text you read.** When the text or its step changed while the page was open, the page says so, and you confirm that you have read the new state first (#1046).
- When several proposals of a Word import are accepted together, one that has changed since you marked it is left out, and the page names it. It stops when somebody else has signed in meanwhile (#1046, #1069).
- A new title for a proposal no longer writes an old description back (#1046).
- The question before a new state of a knowledge source is used could name the files of an older one, when somebody had changed it at that moment. The button is only there now when everything on the page is about the same state (#998).

**A „No“ to excerpts for an AI**

- **It always holds against files or a data dictionary that were prepared before,** and so does a new basis for the copy. Until now the clock of the server decided which came first. After the clock was set back, or within the same millisecond, an older „Yes“ could come back with the prepared state (#997).
- **It is saved whatever becomes of the files it came with:** also when the upload is refused, when a data dictionary is still on its way, when another answer in the same window has to be given again, and while another field is still empty (#999, #1016, #1040, #1045, #1059).
- **Where that matters to you, look once** at the cards of your knowledge sources: on the page of the system, under „Knowledge sources“, „Excerpts to an AI“ is the answer that holds. An Expert or admin can change it, and a „No“ holds at once.

**When the answer of the server gets lost**

- **A changed password is no longer called unchanged.** The page says that it does not know, and to try the new password first. A new API token, a new local account and every other save whose answer can get lost are treated the same way: the page says that nobody knows and what to do then, instead of that it failed (#1004, #1020, #1022).
- **A finished draft by the AI is not started again by mistake.** It opens as it is, and the provider is not paid twice (#1041).
- **A server that is stopped or upgraded** waits for the saves that are running, also for one still on its way in (#1003, #1022). And it no longer hangs until Docker ends it by force, which happened when a save got no answer from the disk, or when a browser had only opened a connection: every wait has a limit now, the server ends by itself after 27 seconds at the latest, and the log says what it no longer waited for (#1060).
- A save that comes a second time by itself is told the same as the first time, also after an error, and that answer stays out of the browser's cache (#1002, #1011).
- When using or refusing a new state fails, the window stays open with what you typed (#1040). When a save is refused because something has changed meanwhile, more forms offer „Try again“, and the reason stands where it belongs (#1064, #1068).

**Knowledge sources**

- When a person reads a website again and it names another licence by now, the page asks for the basis of the copy before the new pages are used, as it already did for an update (#1017).
- A program that used prepared files could name another basis than the one confirmed for them. That is refused now; from the page it could not happen (#1000).
- A page that was removed for good while its file was being replaced counts once towards the limit of all texts. Until now the limit could be passed by its size (#1001).

**Push mirror**

- The mirror no longer says „last success“ while the repository is still empty and nothing has been sent. The page and the support file say that there is nothing to mirror yet, and that a mistyped address or token shows only with the first push (#1076).

**Revising a document**

- The hints about changed numbers no longer make the page stand still when a text holds a very long row of numbers, fractions or signs (#1012).

## [0.6.6] - 2026-12-31

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none for the install. Take a backup first, as before every upgrade, and load pages of C4visual again that were open during the upgrade: an old one cannot put a prepared state of files or a data dictionary into use. A public demo (`C4V_PUBLIC_DEMO=true`) that was loaded with 0.6.4 or later goes on as it is

### Changed

**What people notice:**

- **„What helps next?“ is always there.** It was hidden behind the button „Maturity“. Now it is a line above the process map that says how many problems are known and names the first one. A click opens the rest, and the browser remembers whether it was left open. „Maturity“ opens the score alone (#928).
- **A new state of a knowledge source shows what is different before you use it.** Its table of contents says at each folder how many new and changed pages are in it. A changed page has a view „What has changed“ that marks new and removed words and pictures (#936).
- **The question before a new state is used names the answers that will hold:** on what basis the copy is kept, who holds the rights, and whether excerpts may go to an AI (#943).
- **Something put aside in „What helps next?“ can come back once** after the upgrade, when something else was hidden behind it (#951, #983).
- „To do“ says when a version, or the readers' reports of one, cannot be read, instead of showing nothing to do (#959, #967).

**Back to 0.6.5** you can go without restoring the backup, because the database stays as it is. What is repaired here is then open again. Four things are different there:

- A page of a wiki that 0.6.5 had taken out by mistake and that came back with this version goes again with the next update of that wiki. With 0.6.6 it comes back.
- A page of a wiki that was removed for good with 0.6.6 comes in again there when its article has since moved and has another text as well. Remove it once more.
- A moved article of a wiki that could not be read yet gets no old link back when 0.6.5 is the one that reads it.
- A file that is about to take the place of another one, at the moment you go back, has to be sent again, and so has the one before it when that was not in use yet. What is in use stays.

### Fixed

**Knowledge sources: what must not come in, or must not go**

- **Files could come into use with „Yes“ for an AI after somebody had confirmed „No“.** The question showed the older answer, and the newer one of the source held. Now it shows what will hold, and when somebody has changed an answer since you looked, nothing is used and you are asked again (#943).
  This can only have happened when somebody changed the answer of the source between the preparation of the files and their use. **Where that matters to you, look once:** on the page of the system, under „Knowledge sources“, the card of a source says „Excerpts to an AI“, and that answer is the one that holds. The line „… files, confirmed by …“ below it says who put the files into use, and when. An Expert or admin can change the answer; a „No“ holds at once.
- **„Remove page for good“ on a page of a wiki also took out the page with the same number of another wiki on the same host,** such as one for another language or version. It no longer does, and a page that went by mistake comes in again with the next reading. Where nobody can tell whether a page is one that was removed, it comes in, is named on the card, and an automatic update waits until somebody has looked (#942).
- **A file that was read stays until the next one is read to its end.** When a file of the same name was sent once more and broke off, the one read before was gone as well (#934). A new state cannot be used while such a file is still waited for; „Keep the version that was read“ ends the waiting (#946). Of two files with the same name, size and time the one chosen last is read (#947).
- That a PDF may be copied although it says otherwise holds for the very file somebody confirmed it for, also after the page was loaded again (#944).
- When a wiki says that a picture is not free any more and its answer breaks off after that, the picture goes at once and not with the next update (#945).
- An article of a wiki that was moved and could not be read in that update has its old link again as soon as it can be read. Links that were lost before stay lost (#935).
- After the page was loaded again, a file that had failed or was left out can be chosen once more (#965).

**Saving**

- **One click counts once, also when the connection breaks at the wrong moment,** for example because a proxy cuts it off. A browser can send the same save again by itself, and one click then made two proposals or two comments. Now each comes in once, and the page asks the server how the save ended and shows it, for a merge and a spreadsheet import as well. Until now it said that it had not worked, although it had. When nobody can tell, it says so and where to look, and what you typed stays (#939, #961, #979). A reader's report, a new API token and a new local account are left out on purpose, so that the server keeps neither a name nor a secret.
- When the server is stopped, it waits for an import that is still being saved (#939).
- In many dialogs the message about a failed save stood at the end of a long list, where nobody saw it. It stands above the buttons now (#961).

**Reading files, and drafts by the AI**

- **Word: white text on white is marked in more cases, and text that everybody can see is marked no more** when its dark ground comes from the defaults of the file or a table style (#950, #957).
- A page of a damaged PDF that breaks off in the middle says so. Until now most of its lines could be missing without a word (#933).
- The hint about changed numbers in a revision by the AI also sees an amount at the beginning of a heading, „mW“ that became „MW“, a minus with a space behind it, and two places that changed sides (#949).
- Where two versions of a text are compared, a changed number is marked as a whole. „5.000 EUR“ that became „6.000 EUR“ showed a struck 5 right before 6.000 (#936).

**What waits, and what helps next**

- „What helps next?“ no longer hides a new report of a reader, a changed instruction or more missing data behind something that was put aside, and a step no longer comes back when one of several reports is only answered (#951, #983). It names one more kind of missing data, and an order and its position once instead of twice (#938).
- „To do“ and the weekly mail no longer take the texts of an older version for those of a new one that cannot be read (#948). The weekly mail comes late rather than not at all when it takes long to find out what waits, and the server's log says so (#940).

**The knowledge container**

- **A quick start can have it now:** a second file, `compose.quickstart.knowledge.yaml`, adds it, without an `.env` and without a password to make ([Quick start](docs/operate/knowledge-container.md#quick-start)). The page in the administration named a way that does nothing on a quick start (#931).
- After a restart of the server, the page waits up to half a minute for the container before it says that there is no contact, and it names wrong credentials as the cause sooner (#937).

## [0.6.5] - 2026-12-30

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none for the install. Take a backup first, as before every upgrade, and load pages of C4visual again that were open during the upgrade. A public demo (`C4V_PUBLIC_DEMO=true`) that was loaded with 0.6.4 goes on as it is

### Changed

Repairs only, no new feature. What people may notice:

- **Knowledge sources:** a file that waits to take the place of another one of its name says „Waiting“ instead of „Read“. The card of a prepared wiki can name other numbers of new, changed and gone pages than before; now they fit the lists behind them.
- **„What helps next?“** can name other steps than before: a part of the data that is missing and was not named, and no longer an object together with all its parts.
- **Drafts by the AI:** the panel shows more of the changed numbers.
- **„To do“** can say for a while after an existing repository was connected that some things are still being checked.

**Back to 0.6.4** you can go without restoring the backup, because the database stays as it is. What is repaired here is then open again. An article of a wiki that waits for missing pictures is read again in each update there, until they have come or its text has changed; nothing is lost.

### Fixed

- **A file that somebody left out of a knowledge source is not read any more,** also when it was about to be sent at that very moment. Until now it could come in all the same: it stood in the list as read, before somebody put the new state into use. When another file of the same name was chosen meanwhile, the one chosen last is read; until now it was dropped without a word (#901).
  **If somebody left out a file that nobody may read, look once at that source:** on the page of the system, under „Knowledge sources“, an Expert or admin unfolds the line „… files, confirmed by …“ on the card. It names the files in use. To take one out, choose „Bring in new files“, take away its tick under „These files stay“, and use the new state.
- That the text of a PDF may be copied although the file forbids it is confirmed for each file now. Until now the confirmation also held for another file of the same name (#901).
- **A picture that a wiki no longer calls free goes with the next update,** also when its article cannot be read just then, whether the article has changed or not. Until now it could stay without a word. The text and the other pictures stay, and the source names the page (#902, #911).
- When pictures of an article did not come because the wiki, or the server of a picture, did not answer, the next update reads the article once more. Until now they stayed away until it changed again. Pictures that are missing since an earlier version come with „Read everything again“ (#924).
- **Hidden text in Word and PowerPoint:** white text on white is marked also when the file names an effect that is switched off, such as "no shadow" (#908). In Word, what somebody has filled in to a form field is no longer left out in some files, and text struck through is counted in more of them (#910). This holds for files brought in from now on.
- **The panel „Draft by the AI“** missed some changed numbers, such as „.5 mg“ that became „5 mg“, „½ l“ that became „5 l“ or „5 ‰“ that became „5“. It also no longer quotes two sentences as one when they do not stand beside each other (#905, #906, #922).
- „What helps next?“ was silent about a part of the master data that never arrives in a system as soon as another part of the same data was entered there. It names the missing part now (#907), and names an object or its parts, not both (#923).
- The numbers on the card of a prepared wiki fit the lists behind them when a moved article could not be read or the reading was stopped (#909).
- Right after an existing repository was connected, one failure could leave the approvals of its texts „not known yet“ for up to an hour. The next try comes after 1, 5 and 15 minutes (#904). „To do“ no longer calls itself complete in that time (#912).
- For programs: the search over everything (`POST /api/v1/knowledge/search`) and the documents a change touches (`GET /api/v1/compare/documents`) also say when a state is not known yet (`unsure`) or an approval is only an example of the demo company (`demo`), the search also when something has changed since the approval (`changed`). The fields are new and only there when they hold (#903, #912).

## [0.6.4] - 2026-12-30

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: take a backup first, as before every upgrade. **A public demo** (`C4V_PUBLIC_DEMO=true`) has to be started over ([Upgrades of a public demo](docs/operate/public-demo.md#upgrades)). For all other installs, the first entry below lists the small steps after the upgrade

### Changed

- **After the upgrade:**
  - Load pages of C4visual again that were open meanwhile. An old one cannot show some pages of PDF and PowerPoint files, nor in the administration the state of the search.
  - Reconnect AI clients that stay connected over MCP.
  - If a script of yours counts the infos of `c4visual validate`, it may need another number.
  - A public demo does not start on the demo company it has loaded. Start it over with empty volumes, and load the demo company anew.
- **Back to 0.6.3** you can go without restoring the backup, because the database stays as it is. Four things are different there:
  - A page from a file that was brought in with 0.6.4 does not open when it says that a page is missing or that something lies over a picture. With 0.6.4 it opens again.
  - An article of a wiki that was moved keeps its old address only until the next update of that wiki. Then a link to it ends, or leads to a new article that has the old title, and a later upgrade does not bring it back. Set the update of your wikis to „Never“ for as long as you stay on 0.6.3.
  - The audit log says of a corrected file only that something was changed, by whom and when.
  - A public demo has to be started over once more.
- **What people notice after the upgrade,** without a change of your files:
  - **Some hints of the model check come or go.** All of them are infos, none is an error or a warning, so everything that could be saved before can still be saved. Archived processes no longer count as use of a system: „System at end of life still in processes“ (C4V-VAL-007) and „Vendor support has ended“ (C4V-VAL-008) go
    where only archived processes still name the system, and „System without recorded use“ (C4V-SYS-002) is new there: that system may be ready to be switched off. The page of a system goes on naming these processes, with „(archived)“ (#784).
  - **The reminder of a contract's notice period comes 90 days before the last day to give notice** (C4V-VAL-009). Until now it came on that very day, too late to act. It names the day, and says when it has passed (#784).
  - **„What helps next?“ on the process map shows other steps than before.** It names at most three real problems of the value stream instead of entries that are missing: data carried over by hand from system to system, a department's own tool that waits for its review, data no interface delivers, a missing instruction, a stage without a process. Before all of them comes what was right and is no longer. Each says where, what would help and
    who can solve it, and leads to the place. What is missing is one line that leads to the table „Where the processes stand“. The table and the maturity score stay as they are, and what somebody put aside stays aside unless it was only a missing entry. The choice what it is about is gone (#826).
  - **Texts that others wrote about your systems say where they come from** instead of „Not approved“: „From the vendor · version 7.2“, „From the internet“, „From outside your company“, „Internal document“ or „From the database schema“. At the top of the page stands whose text it is, and that your company's own instruction applies where there is one. An approved document of your company says „Applies in your company“ and which department approved it. AI clients still hear
    that nobody in the company has approved a text from outside (#825).
- **A backup keeps the app away for a shorter time.** The command in the guide compresses faster: with 3,000 MB of pictures about half a minute instead of about 3 minutes, and the dump is smaller. Backups you already have restore as before. If you back up with a script of your own, add `--compress=zstd:1` to its `pg_dump` ([Backup](docs/operate/backup.md#how-long-the-app-is-away)) (#816).
- Dates in the hints about vendor support and contracts are written as elsewhere in the app. The command line keeps `2026-09-30` (#784).
- `get_element` over MCP names the archived processes of a system in a field of their own, `archivedProcesses` (#784).
- The demo company comes with four approved work instructions, so that one can see what an approval looks like. They read „Approved by Einkauf (Beispielunternehmen)“, because no person gave these approvals, and AI clients are told so. Only a demo company that is loaded anew into an empty install has them (#853).
- The guide says what comes out of a PDF, PowerPoint, Word or zip file at the place where people bring files in. The security overview shows at a glance what is stored where and for how long (#824).

### Fixed

**What a file brings in without anybody seeing it.** These repairs hold for files that are brought in from now on. What came in before stays as it is; bring a file in again if you want to be sure.

- **More hidden text of PDF, PowerPoint and Word files is found or marked.** Names that somebody blurred, pixelated or painted over in a scan come out without a mark far less often. White text on a dark page of a PDF, text in the colour of its background in Word and PowerPoint, and what lies below a thick line or a shape on a slide say so on the page or at the file. **It still does not find everything, and in Word it marks nothing that lies below a shape or a picture:** what
  nobody may read has to be out of the file before ([Bring in files](docs/model/knowledge-sources.md#bring-in-files)) (#821).
- Coloured print in a scan that is about as bright as its paper is far more seldom left out as hidden (#821).
- **Tables of a PDF file that were put together wrongly** are read right or say that their order is uncertain: two columns of long texts side by side, cells hardly further apart than two words, a table turned by a quarter, a sheet that goes on on another page (#820).
- **A damaged PDF file no longer loses pages without a word.** A page that is missing, or whose content is, says so, and the others are read. Until now a missing page ended the whole file, and one without content came in empty (#820, #876).
- A PDF file with thousands of links over a page full of text is read. It ended with a message that the memory was not enough (#817).

**Texts and approvals**

- **A revision by the AI shows which rules with a number it changed.** A changed limit could go unnoticed in a long draft. The panel „Draft by the AI“ now shows each sentence of the present text with a number, an amount or a limit that is missing or worded differently, as it was and as it is. Fixed rules find them, not the AI. A rule without a number, such as „always in pairs“, they cannot find (#837).
- Right after an existing repository was adopted, „Instructions“ could show many texts without the mark that their step has changed, although the page of the document knew better. The list now says of each such text that it is still being looked up, and completes itself (#823).
- The window that corrects a draft of the interview leads to the first field that is missing or refused. Until now it was only marked, and whoever had scrolled down saw nothing happen (#899).

**Knowledge about systems: files and wikis**

- **Title, version and day of the edition of a file can be corrected while it is in use,** without bringing it in again: „Change details“ at the file, on the card of the source. Experts and admins can do that, in a login session only. It holds at once for everybody, links stay right, and the audit log says who corrected a file of which source (#803).
- **Before a new state is used, you can see what is different.** The numbers of new, changed and gone pages lead to exactly these pages, and the table of contents marks the new and changed ones (#805). The prepared state says when it is ready (#804) and shows pages that come in while it is open (#860), and its numbers are right after a page was taken out (#836, #887).
- **Links and bookmarks lead to the right page after a new edition of a zip** when its pages kept their titles, also when files are numbered and a chapter was put in between. The report also counts a page as changed when one of its links leads elsewhere. Where neither file nor title tells pages apart, an old link can still lead to another page (#828, #830).
- **An update of a wiki asks for the licences of the pictures it keeps.** Until now a picture whose licence had changed was shown with the old one. One that the wiki no longer calls free, or names no licence for, is left out, and the source says on which pages. That is one question more to the wiki for up to fifty articles, to the host you have allowed, and to no other (#822).
- An article of a MediaWiki that was moved to another title keeps its address in C4visual. In a wiki that is read page by page, a link over a redirect leads to its page from the next reading on (#836).
- Files chosen again for an unfinished upload can no longer go into another upload that the same person has begun in a second tab (#827). After a file was refused, the page says what helps and no longer asks to stay open (#833).
- Long dialogs such as „Add a knowledge source“, „Bring in files“, „New process“ and „Upload files“ have one scroll bar instead of two, and their buttons stay in sight, also on a phone (#808). „Add a knowledge source“ says what comes after saving and marks what is required (#809).
- „Read pages from the internet“ has one scroll bar with a large wiki, too. More than ten areas or translations are one line that says what is chosen, and opens (#898).
- A page of a source that is opened from a hit shows at once whose text it is, and keeps showing it while you read (#802).

**Search**

- An abbreviation such as „MES“ among other words no longer finds words that only begin with it, such as „Messekontakte“ (#812).
- While a large new state is being prepared, searches in „Knowledge“ no longer take up to two seconds longer and no longer call themselves incomplete (#844). A page stored in the very moment of a search is found by the next one, not up to a minute later (#873).
- An AI client that sends several searches at once gets the passage that answers one of them. Until now a page found well by one search could be quoted with a passage another one had found only loosely (#831).
- In a data dictionary, a column called exactly like the text searched for stands first (#832).
- The search with Ctrl K puts a page first when what you type is exactly its name (#813).

**Processes, findings and imports**

- **Bringing in a large Excel list is faster,** above all in a company with many files: 500 changes in the demo company take about 6 seconds for the preview instead of about 19, and about 6 for the commit instead of about 23 (#870).
- „What depends on this system?“ no longer counts the steps of archived processes. A line below the table names those that still name the system (#851).
- The page of a process shows „Knowledge about …“ for the step it marks from the start, not only after a click (#806), and the search in „Knowledge“ no longer jumps to the top of the page at the first letter (#807).
- When the state of the instructions or the readers' reports cannot be loaded again, „What helps next?“ says so, and no longer calls the entries of a process complete from the older answer (#829).
- A finding opened from the search has the keyboard focus on its explanation (#814). With a department chosen, the explanation says how many findings are in this department and how many in total (#815).
- When one change removes a process with its drawing, points another process at the same file and links steps there, the new steps no longer stand in the order of the removed drawing (#882).

**Installing and running**

- **The quick start works while a new version is being released.** Until now its file named the new version up to an hour before anybody could download it, and new installs failed in that time (#818).
- After the knowledge container has stopped, the administration says „No contact right now“ after 50 seconds, with the time it was last heard from. Until now it said „Connected“ for a minute and a half beside a line that said the opposite (#811).
- The page „Knowledge container“ counts only passages that can be found, and its numbers go on by themselves while the index is being made (#810, #834).

## [0.6.3] - 2026-12-30

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: none needed. All new variables are optional. `COMPOSE_PROFILES=knowledge` together with `C4V_KNOWLEDGE_TOKEN` (or `C4V_KNOWLEDGE_TOKEN_FILE`) switches on a second container that reads files and sites; `C4V_KNOWLEDGE_HOSTS` then lets it read the sites you name on the internet. The others set its image, a contact address, a proxy, the search by meaning, and limits ([Configuration](docs/reference/configuration.md#knowledge-container))
- Manual steps: none for most company installs; what people notice stands right below. **If drafts by the AI are switched on,** more goes to the AI provider for test cases: the work instructions of a process that a step calls, also another department's, each named before the person confirms. Check whether your agreement with the works council or data protection covers that ([AI in C4visual](docs/operate/ai-assistant.md#ai-in-c4visual)). **If AI clients stay connected over MCP,** reconnect them, so that they learn the new tools. **If an override names networks for the server and `C4V_TRUST_PROXY` is set,** check `remoteAddress` in the log after the upgrade ([Your own compose file or networks](docs/operate/knowledge-container.md#your-own-compose-file-or-networks)). **On Kubernetes** the base has twelve new, empty settings in `config.env`, and the second container is a component you add yourself ([Kubernetes](docs/operate/kubernetes.md)). **A public demo** (`C4V_PUBLIC_DEMO=true`) does not start on its old data, because its demo company changed: empty both volumes and load it again ([Upgrades](docs/operate/public-demo.md#upgrades))

### Changed

- **What people notice after the upgrade,** without anybody switching something on:
  - The documents of a system stand in a section „Knowledge“ on its page, with a search field, and no longer among its details. A step of a process leads there (#666).
  - In Key user and Expert mode each finding has a name that explains it (#739), and a process says „Responsible: not stated“ until somebody names a role (#727).
  - Where there are value streams, the maturity badge also leads to what helps next (#727).
  - In Key user and Expert mode, Experts and admins find an empty section „Knowledge sources“ on the page of a system. Admins find the pages „Features“ and „Knowledge container“ (#660, #659, #751).
- **What happens by itself:** after the start the server builds the index of the new search from your documents, in the background. The database grows by several times the size of their texts, a dump by much less ([Backup](docs/operate/backup.md#take-a-backup)). Docker Compose creates one more network, which stays empty (#665, #659).
- **What stays as it is:** without the new settings no second image is pulled, no second container runs, and the server makes no new connection. Every area of the app stays switched on, and a compose file of your own works as before (#659, #751).
- **A page of C4visual can hold texts from outside now.** They are never part of the model, of git, of a snapshot, of an export or of the AI context pack, and no finding comes from them. They are in the backup of the database, which grows with them
  ([Backup](docs/operate/backup.md#take-a-backup)) (#657, #660).
- A release has two images with the same version, `ghcr.io/c4visual/c4visual` and `ghcr.io/c4visual/c4visual-knowledge`, both signed and for `linux/amd64` and `linux/arm64`; to download, the first has about 140 MB, the second about 300. Installs without the second container need only the first, as before (#659).
- Demo company, when it is loaded anew: most processes of the Maschinenauftrag name who answers for them, so its maturity score is 8.6 instead of 8.4 (#727).
- **A process from instructions is linked faster:** putting ten instructions at their steps took the server about 8 seconds, now about 1. The assistant is also refused less often, which saves tokens (#695).
- **Drafted test cases are easier to work with:** each open question asks for one thing, two variants are two cases, and a result says what one can see. When a step calls another process, the AI reads the work instructions of that process, too, and no longer asks for what is written there. The notice names each of them, with its process, before anything is sent (#695).
- **An AI client is told why it may not propose:** the connection lacks the permission „Propose“, the role may not propose, or files are outside the person's departments, with their paths. Nobody may do more or less than before (#760).
- The switch „Draft documents with AI“ says which stored texts go to the AI provider: the text that is revised and, for test cases, existing instructions, guides and test cases, also instructions of other departments (#669).
- A push over git that is refused because its token lacks a permission names the permission as the page of the tokens does (#669).
- The install guide is in parts: the reverse proxy, Kubernetes and upgrades have pages of their own. Old links lead to them (#761).
- **A draft from files says when a file speaks to an AI:** such sentences stand above the draft as a quotation. Without that hint a file need not be harmless (#695).

### Added

- **Knowledge about your systems, beside your own instructions.** On the page of a system or module an Expert adds what others wrote about it: a vendor's manuals, a wiki, training slides. People read the pages in
  the app, with a table of contents, links and pictures. Above each stands in words that nobody in the company has approved it, whose it is, which version it covers, how old it is and what was lost on the way. The company's
  own documents always come first. Before the first content comes in, C4visual asks on what basis the company may keep a copy, and whether excerpts may go to an AI; the answer to the second is no until somebody says yes. The guide says
  what is worth bringing in and what to clear before ([Knowledge about your systems](docs/model/knowledge-sources.md)) (#657, #660, #666, #668).
- **One search for all of it.** „Knowledge“ on the page of a system finds the documents of the company, tables and columns, and pages from outside, each in a list of its own, so that a weak hit in one hides no
  strong one in another. A message number such as `EK-2140` stands in front. With the search by meaning a German question also finds an English page, and a result that fits only loosely says so. It runs inside your install: no question goes to an AI provider, and what people
  search for is neither stored nor logged. Without the second container, or with `C4V_KNOWLEDGE_MEANING=false`, the search goes by words, and when it does so only this once, it says that and offers to search again. „Instructions“ and the search with Ctrl K name the systems that have something for the same words (#665, #666, #759).
- **Files into a knowledge source.** PDF, PowerPoint, Word, and zip files with HTML or Markdown pages, up to 200 at once. For each file the app says how many pages, tables and pictures were read, what is missing, or why
  it was not read. A scanned page comes as a picture, without text. PowerPoint notes and hidden slides come along. You look at the new state before it is used, and correct title, version and the day of the edition. A new edition replaces the
  old one, the other files stay without being sent again, and links to its pages stay right. **Never rely on C4visual to black something out:** it does not find every covered place, so what nobody may read has to be out of the file before. Headers and footers are left out, and the list of files says how many; it also says when one of them holds a word such as „confidential“, but only a few words are looked for. Files of up to 100 MB have to get through your reverse proxy
  ([Bring in files](docs/model/knowledge-sources.md#bring-in-files)) (#661, #663, #668).
- **Read a wiki on the internet.** Off until an admin names the hosts in `C4V_KNOWLEDGE_HOSTS`. An Expert gives an address and first sees how many pages there are, how long it takes, which licence the site names and whether it allows reading. It is
  read slowly, in the background, and survives restarts. A site that forbids it, reserves its rights or asks whether a person is reading is not read, and nobody can override that. Pictures come along only if somebody asks for them; those of a MediaWiki
  each show their licence (#662).
- **A wiki stays up to date.** „Update now“, or by itself every week or month; it is „Never“ until an Expert chooses. An Expert decides when an update is incomplete, has lost more than half of its pages or names another licence.
  Pages say „Possibly out of date“ after 12 months, or after the time set for a source. What needs a decision stands under „To do“ (#663).
- **Look up what is behind a field name.** The data dictionary of a system: IT brings in the list of its tables and columns from the database, as CSV or a spreadsheet; names, types, keys and descriptions only, never data. It is searched by a part of a name
  or the words of a description. In Expert mode the tables stand beside what the model says about them, and Experts see which table of the model it is, and where data type or key differ. A name that is not found is not in the uploaded list, which need not be complete; the app does not say that it does not exist (#664).
- **An optional second container reads files and sites,** so that harmful input meets no database, no repository and no key. It is off after the upgrade and takes 2 GB of memory, or 1 GB (`C4V_KNOWLEDGE_MEMORY=1g`) without the search by meaning. Without it, everything that is there stays readable and is found by its words. Administration · „Knowledge
  container“ shows whether it is connected. The guide begins with whether you need it, what it costs and which way is yours: Compose, Kubernetes, Docker Desktop or single containers
  ([The knowledge container](docs/operate/knowledge-container.md)) (#659, #668).
- **Your AI client reads it too, where you allow it.** Five new tools over MCP. With `search_knowledge` it asks one question over your documents, the data dictionaries and the documentation from outside, and learns for each hit how far to trust it and where it stands in the app; of a page from a file it hears the edition, or that nobody knows it, and which file of a zip the page is from; `list_knowledge_sources`, `get_knowledge_page`, `search_tables` and `get_table` read the rest. Of a source with a „no“ a client learns the name, the system and the address of its page, and nothing of its content, whether it uses a token
  or a login session. Every text is marked as a quotation from outside that nobody approved. `get_element` names the sources of a system or module and gives the address of its page (#667).
- **A helpdesk assistant of your own:** a guide for connecting it over MCP, with an account that only reads, the tools it needs and what stays a risk ([guide](docs/operate/helpdesk-assistant.md)) (#668).
- **Three ready-made skills for your own AI client:** one answers questions from your instructions and the knowledge sources, one closes the open points of an instruction, one takes a finding to a correction. Download `c4visual-skills-<version>.zip` from the release and install them, for example in Claude Code or opencode, as the [guide](docs/model/expert-tools.md#ready-made-skills) says. The two that change something show you the exact change first, and a person decides on the proposal in C4visual. A skill is a request to the AI and no lock: what holds is the scope of the token (#754).
- **Who answers for a process** stands on its page, a role or function such as „Head of Purchasing“. KeyUsers propose it for their department, Experts and admins save it. Until now only the editor could set it (`business_owner`) (#727).
- **The process map says what helps a value stream next:** at most three steps, who does each and what it is good for, with a button to the place. A table shows for each process whether it is described, has somebody responsible, is approved and has an approved instruction; where a point cannot be judged, the reason stands there. Click the maturity badge above the map (#727).
- **Every finding says what it means and what to do.** Each has a name in plain words, such as „Master data without an interface“, and an explanation: what it means, why it matters, how to fix it. It opens beside the list of findings. The search (Ctrl K) finds a code by its number or by a word of its name, and the help page „Diagnostics“ explains every code in German, too (#739).
- **Switch off what your company does not use.** On the page „Features“ of the administration an admin switches five areas off and on: value streams, KPIs and reports, capabilities, comments on processes, and knowledge about systems. An area that is off is gone from menu, pages, search and „To do“, for everybody, and an old link says so. The page shows how much is in an area before somebody switches it off, and nothing is deleted: switched on again, everything is there as before. While value streams are off, the weekly AI review rests; the updates of websites go on. **It is no protection:** who may do what stays with the roles, and git, the API and AI clients give what they gave before ([Features on or off](docs/operate/customization.md#features-on-or-off)) (#751).
- **The audit log now also names draft proposals from an idea.** When an Expert asks the AI for a draft proposal from an idea of a value stream review, the log now records who, when, the value stream and the version, never the idea or the draft. Requests made before the upgrade are not added (#690).
- The search (Ctrl K) finds every page of the administration. AI assistant, mirror, colours and pictures were missing (#761).
- The demo company brings knowledge about three of its systems: the invented wiki of the ERP's vendor and the list of its 300 tables, a manual of the MES as PDF and training slides of the CRM. It needs no second container. An install that has loaded the demo before gets nothing of it by the upgrade (#668).

### Fixed

- Two messages gave the wrong advice: an unreadable file no longer blames a long text (C4V-SYN-006), and a dimension table of sites or legal entities is told which column it lacks (C4V-SRC-012) (#739).
- A text pasted into the search (Ctrl K) highlighted no entry, so Enter did nothing (#739).
- The restore commands in the backup guide ended without a word when the path of the backup ended with a slash. They work now, and with an incomplete backup they name what is missing (#669).
- VS Code extension: the preview could ask a language server that had just been stopped (#669).
- The guides were read page by page in English and German and compared with the app. Among other things German pages name eleven labels as the app shows them, and the upgrade and restore guides name steps that were missing. The public documentation says at its top that it describes the version in development; the help in your install fits your version (#669, #635).
- In a repository that was just adopted or restored, a document in a proposal could have another state in the list than on its page until the server had given it a record. All places now say what the page says (#635).
- The Word import also points to an open proposal for a document when that proposal was made in the editor (#635).
- The status history of a process follows a file that was moved when its path has a space in it (#635).
- A kept draft of a new document whose department somebody may no longer write for says so, and another one can be chosen. Until now „Save“ was off without a reason (#635).
- A Word file that is brought in no longer reports losses that lie in a table of contents, a deleted or a hidden row one by one: these places are left out as a whole and reported once. The text itself is the same (#635).
- An upload of nothing but documents whose names differ only in letter case from files that are there is refused at once, with the list of those files. Before, the check showed an empty preview that could not be saved (#635).
- The list of affected documents follows renames as the comparison does, also when a key was given up and taken by another element in between (#635).
- Word import: bold text right behind an emoji showed its asterisks when it began with a quotation mark (#662).

### Security

- **A flaw in the mail library is closed (nodemailer 11.4.1).** A mail server could, by calculation, block the app for minutes with a crafted answer during login (GHSA-6jq5-7362-344c). Only the mail server named in `C4V_SMTP_URL` could do that, and only when the URL holds a login. Nothing could be read or changed. The other flaws that version fixes did not affect C4visual 0.6.2.
- **What can leave your network is one connection more, and only if you want it:** with `C4V_KNOWLEDGE_HOSTS` set, the second container reads the named hosts over https and refuses private addresses. Behind a proxy of your company (`C4V_KNOWLEDGE_PROXY`) it cannot see these; the proxy has to refuse them. The server itself makes no new connection. The security
  overview says what goes out, and the guide has a firewall rule that keeps the container out of your company network ([Security](docs/operate/security.md)) (#659, #662).
- **A user name or a password in the address of a link no longer comes in with a Word file.** The link stays without them, and where it shows its own address, the password goes there as well. The import says so. Files for a knowledge source, PowerPoint and PDF included, are read in the same way. Two limits: a password in an address that is written as plain text and is no link comes in, as does one that can be read in a picture; and texts that were brought in before are not changed. Look for passwords there yourself (#635, #669).
- `C4V_TRUST_PROXY` should name your reverse proxy only. With the second container on, a wide range that covers its network would let it invent addresses of clients (#659).

## [0.6.2] - 2026-12-28

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none in the app. Reload pages of C4visual that were open during the upgrade; whoever has an interview open copies an answer that is not sent yet first. Reconnect AI clients that stay connected over MCP. If your install was renamed or moved, check that `C4V_PUBLIC_URL` names the address people use: it is now also the address in the code on printed documents. If you use AI interviews and your works agreement says that open points are deleted with the conversation, correct it (entry under „Fixed“). Before you turn on one of the new AI uses, tell your data protection officer and the works council; the table „AI in C4visual“ in the [admin guide](docs/operate/ai-assistant.md#ai-in-c4visual) is made for them

### Added

- **Draft or revise a document with AI.** A KeyUser or Expert uploads up to five files (Word, PDF, PNG, JPEG, WebP) and gets one draft of a
  work instruction, a test case or a guide, or a revision of the text that is there, which needs no file. It opens unsaved in the
  editor, a revision with its changes marked. The person corrects and saves it, and the department approves it like any other text.
  What no source says is marked as an open point, and passages that contradict the model are listed. The AI never commits and
  never makes a proposal. Files go to Anthropic only after the person has confirmed what is sent
  ([Drafts of documents](docs/operate/ai-assistant.md#drafts-of-documents)) (#577).
- **Test cases drafted from a process with AI.** Whoever may write a department's documents has test cases proposed for one of its
  processes, from its steps and branches, its work instructions, the guides to its systems and the test cases it has. The page
  first names every text that is sent. The person picks, corrects and saves the chosen ones together. A result that no text states
  stands there as an open question (#578).
- **A process from the instructions you already have.** On the page „Instructions“, „Draft a process from these“ takes up to ten
  instructions and test cases of one department that belong to no process yet. The interview reads them, drafts the process
  they describe, asks only about what they leave open, and puts each at its step: one proposal for the process and the links. An Expert can
  invite somebody to such an interview. The assistant never changes, creates or deletes an instruction (#579).
- **All three are off after the upgrade, also where the AI assistant is on already.** An admin turns them on under Administration →
  AI assistant: „Draft documents with AI“ for documents and test cases, „Draft processes from instructions“ for the third. Saved AI settings
  keep their values, and the new drafts have token limits of their own within the monthly limit.
- **Your AI client reads the instruction of a step and says whether you can rely on it.** Over MCP, `get_process_journey` and
  `get_element` now name the documents of a process, its steps, a system, a module and an interface, and the new tool
  `get_document` returns the text with its state: approved or only taken over, since when, what of the step has changed since, and
  how many reports of readers are open. Clients are asked to tell you first, before any advice, when a text is not approved, its step has
  changed or reports are open. These answers do not name who wrote or approved a document, and hold no text of a report, no picture and no
  original. With `c4visual mcp` on a folder the state is `unknown`. A client that was connected during
  the upgrade may refuse the new answers, and does not see the new tool, until it connects again (#580).
- **„Drafted with AI“** stands on the review page and beside the version of a text that came from such a draft, and the dialog for saving a
  document says how many points its text still leaves open (#577).
- „Changed processes“ on „Affected documents“ says how many steps of a process have no test case, without AI and only where the process has a
  test case at all (#578).
- The admin guide to the AI assistant starts with one table of every AI use: what is sent, what is kept and how long, who may use it, its
  switch. New guides: [Have the AI draft instructions and test cases](docs/use/ai-drafts.md), and how to write a rule so that a new
  colleague or an AI client comes to the right answer. They name the measured cost of a draft (#581, #583).
- The AI context pack lists the documents by name, kind and place, when there are any: a last part of the new kind `documents`, without texts. A
  script that compares packs sees this once (#580).

### Changed

- **Interviews show their data notice once more** (version 8), before the next answer of a running one. It names the texts of instructions,
  which only an interview with chosen instructions sends, and says what stays with a sent proposal (#579).
- **The code on a printed document leads to the install's own address** (`C4V_PUBLIC_URL`), also when somebody prints it from another
  name or IP address of the server. Sheets that hang already keep working (#635).
- The open Word imports of one person take at most 1000 MB of the 2000 MB for all, so nobody keeps the others out for a day (#635).
- The steps that publish a release are a tested script now, and every dry run executes them against a throwaway registry (#647).

### Fixed

- **The guides and the data notice of an interview now say what stays of a sent interview.** The conversation and the working draft are deleted
  after the period. The summary of the changes and the open points stay with the proposal without a time limit. What is kept has not
  changed; until 0.6.1 the admin guide said that these are deleted too (#579, #581).
- **An approval is not lost when the database or git fails for a moment.** The text read „Taken over“ until a key user chose „Still
  valid“. The record is now tried again up to four times, and once more when the server stops (#635).
- **A document's history stays the same when old audit events are deleted.** After a merge made with a git client and pushed, the list of
  versions could say that it may be incomplete, and „since when“ could name the merge, once the push's event was older than
  `C4V_AUDIT_RETENTION_DAYS` (365 days by default). C4visual now keeps where the branch stood before such a push: two commit ids, no
  person and no time. The upgrade fills it from the audit events that are still there; what is deleted already cannot be filled in (#650).
- **A page that was open during an upgrade no longer blames a text for a part of C4visual that did not load.** Reading pages and the editor
  say what happened, show the text as it is written and offer another try. The text and its draft stay (#635).
- **While the editor reads a text, „Discard draft“ and „Take the saved text“ wait.** Before, the older text could come back, or
  „Save“ could save a text that was no longer shown (#635).
- **A list copied from Word is a list in the editor.** Its entries came in as paragraphs with the bullet or the number as text in front.
  They are now lists with their first number and their levels (#655).
- **A pasted table keeps its columns.** A cell with several paragraphs or a list in it became several cells, and the columns of that row
  shifted. A frame around a text, or the layout table of a mail, is no table any more: what stands in it comes in as it is (#680).
- **Dates of approvals, confirmations and versions follow the reader's clock.** Shortly after midnight they named the day before, on the
  page and on the printed sheet (#635).
- **Pages say when something could not be loaded.** A new document that cannot be saved because the server did not answer says so and can ask
  again. „Affected documents“ says when its list may be old. „Instructions“ no longer shows „0 documents“ while the states load (#635).
- A merge that is refused because its target no longer exists, or because rights are missing, says so in the list of a Word import and after
  „Save and approve“ (#635).
- „Affected documents“ lists a document whose text was replaced by a link. The page of a document that is only a link no longer shows
  findings of the whole workspace as its own (#635).
- A merged proposal that the server found again after a restore shows the texts it brought, and its files can be compared again (#635).
- A report of a reader no longer reads as one whose place is gone when git fails for a moment, and closed reports are deleted after 90 days
  also when something else of the daily run fails (#635).
- The import page for Word files names the right document when an open proposal adds one whose name was already taken (#635).
- In the Markdown view, a change that only writes the same text in another form is no longer offered for saving. A test case whose table of
  steps is still empty is no longer said to have none (#635).
- A picture is found when its address is written in capitals or stands behind a heading with a lone backtick; one in indented code is no
  longer counted. A film dropped on the text is refused at once (#635).
- The help of Administration → „Pictures“ opens the section about pictures and their limits (#635).

## [0.6.1] - 2026-12-28

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: a public demo (`C4V_PUBLIC_DEMO=true`) starts over, its demo company changed ([Upgrades](docs/operate/public-demo.md#upgrades)); company installs: none in the app. Before the upgrade, check who holds the KeyUser role, since it now approves documents, and tell your KeyUsers and the works council about readers' reports; with mail switched on, tell them about the new mails too and check that the KeyUsers have an email address (entries below). Update the `c4visual` command line and the VS Code extension to this release as well: older ones ignore the new setting for warnings about missing work instructions and keep showing all of them (second entry below)

### Changed

- **A department approves its own documents, so KeyUsers gain a right with this upgrade.** A KeyUser may now merge a
  proposal, decline it or ask back when it changes nothing but work instructions and test cases of their own department, on `main`
  and in a scenario, whoever wrote it. The text then reads „Freigegeben von …“ instead of „Übernommen von …“. Everything else
  stays with Experts and admins: a proposal that also changes a process, a drawing, a comment in the file, the catalog or another
  department, one made from a scenario, and one with a conflict. The server decides this from the files the merge would change.
  Only a login session counts, never an API token, MCP or a git push. Experts and admins keep every right they
  have. Whoever should not approve texts must not hold the KeyUser role for that department
  ([Security overview](docs/operate/security.md), [ADR-0051](docs/adr/0051-departments-approve-their-own-documents.md)) (#569).
- **Fewer warnings about missing work instructions.** `C4V-DOC-006` now appears only in departments that have a work
  instruction of their own, a text or a link. Coming from 0.6.0, the warnings of the other departments disappear.
  Coming from 0.5.x, the upgrade itself brings none; a department gets them once it has its first work instruction.
  This replaces the note on new warnings under 0.6.0. **To get them all back**, choose „Always“ under
  Administration → „Work instructions“, or write `"workInstructionWarnings": { "company": "always" }` into
  `c4visual.json`. An admin sets it for the whole company or for one department, also „Never“, and one save is one
  commit on `main`
  ([Warnings about missing work instructions](docs/operate/customization.md#warnings-about-missing-work-instructions)).
  The page of a process still says when a work instruction is missing. A script that runs `c4visual validate` or
  `c4visual build` with `--max-warnings` can take a lower number. The setting is spec 1.7 of the language; no file
  needs a change (#604).
- **Installs with mail switched on: other people get mails about new proposals than before.** When a department can approve a proposal,
  its KeyUsers get the mail, and Experts and admins do not. What a department's only KeyUser proposes still goes to the Experts and admins. Until now KeyUsers got none about proposals of others. Experts and admins get one mail when such a
  proposal runs into a conflict or changes more than documents later, and everything else as before. New is a summary on Mondays, for KeyUsers, Experts and
  admins, only when something was added under „Zu erledigen“: numbers and a link, never a title, a text, a report or a name.
  **The upgrade itself sends nothing:** proposals that are open that day are only taken note of, and so is the first Monday. Everyone turns both off under
  Konto → „Benachrichtigungen“ with „Prüfanfragen“. Tell your KeyUsers before the upgrade, and update your record of processing
  activities ([Email notifications](docs/operate/email-notifications.md),
  [ADR-0036](docs/adr/0036-email-notifications.md#update-2026-12-27--whoever-decides-hears-of-it-and-a-weekly-summary)) (#573).
- **A script that saves or merges the text of a document with an API token approves nothing any more.** The text reads „Übernommen von …“ also when
  the token's owner is a KeyUser of the department, or an Expert for a document about a system. A login session approves as
  before, and so does a git push. What is recorded already stays as it is (#627).
- The number at „Prüfung“ no longer counts proposals that a department approves itself. They are still in the list. One in conflict counts again (#573).
- „Zu prüfen“ in Mein Bereich groups the findings by what they are about (#573).
- The versions of a document keep who wrote the text beside who approved it, and whether that is one person. Approvals from
  before the upgrade have no writer (#569).
- **You may skip releases.** This release is tested with the data of 0.6.0, 0.5.1 and 0.4.5, and the install guide says so:
  tested from 0.4.0 on. An older install upgrades the same way, untested: take the backup and, if you can, try a copy first
  ([Upgrade](docs/operate/install.md#upgrade)) (#619).
- The API answers for each open proposal who approves it (`approval`), and merging and declining take the role `keyuser` (#569).
- The list of proposals answers sooner after a merge: a row's „Konflikt“ can follow a moment later, by itself (#569, #630).
- **The image tag `latest` only ever moves to a higher version.** If the version it names cannot be read, it stays where it is.
  Before a release is published, its own image and its own VS Code extension have been started once (#634).
- The help covers work instructions wherever one looks for them: common questions, what to do when a Word file or a picture is refused, a
  section for Experts on the guides to systems, and for admins what the reports of readers are limited to and what never goes to the AI
  provider. „Betroffene Dokumente“ and the admin page „Hinweise“ open their own section of it (#618).

### Added

- **„Zu erledigen“: what waits for your department, in one place.** On top of Mein Bereich a KeyUser finds the documents to approve, open
  Rückfragen with who has to answer, reports of readers, and instructions whose step has changed, each with the way to settle it, and one line for each other
  version where something waits. The number stands beside „Mein Bereich“. Texts that an Expert took over and nobody confirmed are only counted. Experts
  and admins find the same list for documents about systems and for departments without a KeyUser as a tab at „Prüfung“. It works without mail
  ([Work through what waits](docs/use/keep-your-department-current.md#work-through-what-waits)) (#573).
- **Readers say that something is wrong or missing, without their name.** „Stimmt nicht oder fehlt?“ („Wrong or missing?“)
  stands on every document, beside a process's diagram and on the page of a system, module or interface, for every signed-in
  reader. The key users of the department read the report, for systems and interfaces the Experts, and correct the
  document or write the missing one straight from it. Everyone else sees only that reports are open. C4visual stores neither the name nor
  the time, only the day; people may still guess who wrote a report, and an admin who watches live and reads the server log could work it out. An admin
  can enter where to get help under Administration → „Reports“
  ([Say that something is wrong or missing](docs/use/read-the-architecture.md#say-that-something-is-wrong-or-missing),
  [Security overview](docs/operate/security.md), [ADR-0052](docs/adr/0052-readers-report-mistakes-without-a-name.md)) (#572).
- **Review and approve a document.** A proposal shows a changed instruction as text to read, with new and removed passages
  marked and a changed picture beside the old one. A KeyUser of the department approves it there, asks back or declines, and
  finishes an own correction in one step with „Speichern und freigeben“. Everyone else sees which department can approve.
  When an Expert takes over a department's text, the dialog says that it then reads „Übernommen von …“. „Prüfung“ marks
  proposals about documents only and filters by them. The page of a document lists its versions with who wrote and who
  approved each; two can be compared, and an earlier one proposed again
  ([Approve an instruction](docs/use/keep-your-department-current.md#approve-an-instruction), #570).
- **An instruction says by itself that its step has changed.** When a step gets another system, another role, other data or
  goes away after its text was approved, the text reads „Schritt seit der Freigabe geändert“ and names what was before,
  what is now, since when and with which proposal. It stands on the document's page and its printed sheet, in „Anleitungen“
  with a filter, beside the diagram and in the search results. It is no finding and blocks nothing. A KeyUser of the department
  corrects the text or chooses „Gilt weiterhin“; Experts and admins do so for guides to systems and for a department without
  a KeyUser. The same click approves a text that an Expert only took over. **After the upgrade** texts can be marked at once:
  C4visual keeps what a text was approved for since 0.6.0, and compares it from this release on. A new software version
  of a system marks nothing
  ([Confirm that an instruction still holds](docs/use/keep-your-department-current.md#confirm-that-an-instruction-still-holds), #571).
- **Which documents a change touches, and which are ready.** „Betroffene Dokumente“ lists for a scenario, a proposal or any two
  versions which work instructions, test cases and system guides to look at, why, and how far each is: missing, not
  revised, waiting for approval, taken over or ready. It opens from the comparison, from a proposal and from Mein Bereich in a scenario, and
  exports as Excel and CSV. Changed processes show whether their test cases are ready. The page of a system now also lists the
  instructions and test cases of the steps that run in it. The list is a help: it creates no finding and blocks nothing
  ([Which instructions are affected](docs/use/scenarios.md#which-instructions-are-affected), #574).
- **Write instructions in C4visual.** „Dokument schreiben“ and „Bearbeiten“ open an editor that works like a simple word
  processor: headings, lists, tables, and pictures straight from the clipboard. KeyUsers approve or propose their text, Experts
  save it or propose it. Three beginnings with headings help to start, unsaved text stays in the browser as a draft, and
  a text somebody else changed meanwhile is never overwritten unasked. The first save of a text written elsewhere brings its
  Markdown into the one form C4visual writes; what readers see stays the same
  ([Write or correct an instruction](docs/use/keep-your-department-current.md#write-or-correct-an-instruction), #568).
- **The demo company shows how instructions stay true while a system changes.** In its scenario `soll-2027` Einkauf starts with a
  new ERP. The instruction and the test case at the step „Bestellung anlegen“ then read as not revised, so everyone can try the
  revision, the approval and a reader's report. A demo that is loaded already keeps its old content; the public demo starts over
  (above). The guides explain the work for departments, readers, project teams and admins
  ([A tour with the demo company](docs/getting-started/tour.md#revise-an-instruction-for-the-new-erp), #575).

### Fixed

- **Tidying up pictures keeps those of archived scenarios.** Pictures that only an archived scenario names no longer count as
  unused: until now an admin could delete them, and the scenario came back without them (#635).
- **„Word-Dateien einbringen“ no longer takes a file as sent that was never proposed.** When the import was gone on the
  server, for example because the same person had opened three newer ones in other tabs, files that had been refused could leave
  the table under „Vorschläge gesendet“. Now a file leaves it only when the server says that a proposal holds it or that the
  document already has this text; every other one is read again and keeps what was entered. A file that is too large is
  refused before the browser reads it (#621).
- Three rare cases when Word files are brought in and more files of the same import follow (#603). A corrected file now
  goes into the open proposal that already replaces the text of the same document, and no longer makes a second one that
  conflicts with it. A file for a step or a document that is newer than the open proposal it belongs to no longer gets the
  answer that the step does not exist: the proposal is updated first, and where only an expert can do that, the
  page names the proposal. And when the server stops right after a file joined a proposal, the next try does not add the
  file a second time.
- **„Mit main vergleichen“ marks what reads differently, and nothing else.** A list that got other numbers, or dots instead of
  numbers, is marked now; a paragraph that is only wrapped differently in its file no longer is.
- The search on „Anleitungen“ also shows the documents that hold a word only in their text when the word stands in many
  names: names the page lists already no longer take their places under „Weitere Treffer“. A search that waited ten seconds
  for others answers 503 as before, without a warning in the log each time (#624).
- Word files come in closer to what Word shows (#632). A numbered step behind a table row that was deleted with tracked
  changes keeps its right number, text that a paragraph style hides stays hidden also where a character style is
  set in it, a picture's description such as „A: Startmaske“ is no longer taken for a file path, and the path of the
  template that a field prints is left out as other paths are.
- A Word file that is nothing but a picture is refused, no longer proposed as an empty document, when an admin deleted that picture
  for good before the import was saved. The other files are proposed (#635).
- The download of all documents leaves out texts over 1 MB, which only a git push can bring and which C4visual does not show either,
  and names them in `left-out.txt` (#635).
- Pages with many pictures open faster: a picture the browser already has is no longer read from the database again (#625).
- A title or a message to IT that somebody changes in Mein Bereich after a proposal could not be sent now goes out with the
  next try. Until now „Erneut versuchen“ sent the proposal as it was before, without a word (#623).

## [0.6.0] - 2026-12-27

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: `C4V_PICTURE_MAX_MB` and `C4V_DOCUMENT_PICTURES_MAX_MB` added (optional)
- Manual steps: a public demo (`C4V_PUBLIC_DEMO=true`) starts over, its demo company changed ([Upgrades](docs/operate/public-demo.md#upgrades)); company installs: none in the app. Two for your tools: scripts that run `c4visual validate` or `c4visual build` with `--max-warnings` need a new number, because value streams bring new warnings (first entry below); update the `c4visual` command line and the VS Code extension to 0.6.0 after the server and before the first document, because older ones report `document` as a syntax error

### Added

- **New warnings after the upgrade in every install with value streams.** `C4V-DOC-006` names each active process on
  a stage that has no work instruction, also where no document exists yet. To clear one, bring the instruction in
  from a Word file or link the one that lies in another system; one of a process that a step calls counts too. No
  warning blocks a save, a proposal, a push or a merge, and the maturity score does not change. A script that runs
  `c4visual validate` or `c4visual build` with `--max-warnings` can fail until its number is adjusted. The other
  findings about documents are `C4V-DOC-001` to `C4V-DOC-005`
  ([Diagnostics](docs/reference/diagnostics.md#doc-documents)). Only the first is an error: a document whose text does
  not exist, so no save deletes a text that a document still names. The AI features get none of these findings (#556).
- **Find words inside instructions.** The search field on „Anleitungen“ and the command palette also find a document by a
  word of its text: a transaction code or an error message as it stands on the screen, a part of a long word, another
  form of it. A hit shows the passage and the process or system. It works in every version, `main`, scenarios,
  snapshots and proposals, and what people search for is neither stored nor logged. After the upgrade the server
  prepares the texts by itself
  ([Find a word inside the instructions](docs/use/read-the-architecture.md#find-a-word-inside-the-instructions)) (#566).
- **Work instructions in the demo company, and guides to bring in your own.** Muster Antriebstechnik has six work
  instructions, two test cases and a guide to the ERP's error messages, with drawn pictures, and links to procedures kept in
  another system. Loading the demo brings the pictures too, also beside real data, where they take half a megabyte of the
  picture store. A demo loaded earlier stays as it is. New guides:
  [Bring your work instructions in](docs/use/work-instructions.md) for project teams, with a script for a folder of old
  `.doc` files and scenarios for a new system; [Write an instruction that helps](docs/use/write-instructions.md), one page with
  Word templates; [Documents and their pictures](docs/operate/documents.md) for admins, to read **before the first
  import**: every document shows who approved it or took it over (#565).
- **Bring in many Word files at once.** „Word-Dateien einbringen“ on „Anleitungen“ takes up to 50 `.docx` files, shows
  what each becomes and what its text lacks, and sets kind, department, process or system for several of them in one
  go. Saving makes proposals, one per process, department and system, on `main` or in a scenario. The Experts get **one
  mail per import** with a link to its proposals, and accept marked ones together; each keeps its own check and audit
  entry. A file brought in again can replace the text of the document that is there
  ([Bring in Word files](docs/use/keep-your-department-current.md#bring-in-word-files)) (#564).
- **Link an instruction that lies in another system.** „Vorhandenes Dokument verknüpfen“ takes a name, an address, the kind
  and the process or step. It opens from the warning that a process has no instruction, from the page of a process and
  from „Anleitungen“; a Key-User's entry becomes a proposal
  ([Link an instruction](docs/use/keep-your-department-current.md#link-an-instruction-that-lies-in-another-system)) (#562).
- **No instruction gets lost with its step.** Deleting a process, or a task in the process editor, takes the documents'
  assignment along. When a document then belongs to nothing, C4visual asks whether it stays for the department or is
  deleted with its text. In the interview and with „Prozess löschen“ in the editors it stays (#562).
- **Instructions beside the diagram.** On the page of a process, „Anleitungen“ stands beside „Kommentare“: click a step
  and read its instruction next to the flow, with its pictures and who approved it, then note a comment on that step
  without leaving the page. Steps with an instruction carry a mark in the diagram and in the list of steps. While
  presenting, „Anleitung“ in the bar opens the text over the diagram; scenarios and proposals show their own texts. A
  comment typed so far now also stays when its field is closed for a moment
  ([Read an instruction beside the diagram](docs/use/read-the-architecture.md#read-an-instruction-beside-the-diagram))
  (#561).
- **„Anleitungen“ in the navigation.** Every work instruction, test case and system guide by process, found by a word, by
  department or by role, two clicks from the first page. The address holds the choice, so an intranet can link to the
  instructions of one department. Mein Bereich lists the department's own under „Unsere Anleitungen“ and leads from a
  process without an instruction to that process; the pages of roles, systems and interfaces list theirs
  ([Read and print an instruction](docs/use/read-the-architecture.md#read-and-print-an-instruction)) (#560).
- **A page for every document.** A work instruction, a test case or a system guide opens as a page with its text,
  its pictures and who stands behind it, on a phone and a tablet too. It prints on A4 with title, version, approval
  and a **QR code that opens the version valid today**, also after a rename and after signing in. In a scenario the
  page shows the scenario's text and compares it with the one on `main`. Links in a document open only web and mail
  addresses, and HTML appears as text
  ([Read and print an instruction](docs/use/read-the-architecture.md#read-and-print-an-instruction)) (#559).
- **Who stands behind a text.** From this release on the server records, for every text of a document that comes
  onto `main` or into a scenario, who merged, committed or pushed it, whether the department itself approved it
  („Freigegeben“) or an Expert took it over („Übernommen“), and the facts of the step it describes at that moment. Texts
  that were there before get their record from their commit and count as taken over. **In this release most texts of a
  department read „Übernommen“**, also those it brought in itself, because only Experts and admins accept changes; the
  department's own approval follows in a later release. The record names a person,
  is shown to everyone who reads the model and does not expire
  ([security overview](docs/operate/security.md#what-is-stored-where)). The API answers a document's text and its
  versions for any ref or commit (#558).
- **Pictures for documents.** PNG, JPEG and WebP pictures of work instructions, test cases and system
  guides are kept in the database, not in git, so one that should never have been uploaded can be deleted for
  good. The server removes the place, the device and other details of a photo before it stores it.
  Under **Administration → Pictures** an admin sees how full the store is, tidies up pictures no document
  uses, and deletes a picture everywhere, also in old versions; the same content is then refused
  until an admin allows it. An Expert downloads the documents of a version with their pictures as one archive
  (Architecture, „Export catalog“). Two limits are configurable: 10 MB per picture and 2000 MB together. **The
  database and its dumps grow with the pictures**
  ([Pictures of documents](docs/operate/customization.md#pictures-of-documents)). Pictures come in with a
  Word file; to change one, bring the corrected file in again (#557).
- **The server reads Word files.** A Key-User, Expert or admin can bring in `.docx` files: headings, lists, tables,
  bold, italic, links and pictures become the text of a document, without AI. The answer names what is
  missing, such as text boxes, footnotes and embedded files. File properties, headers, footers, comments and
  the names in tracked changes stay out. A `.doc` file is recognised and refused: save it as `.docx` in Word
  first. So are files with macros, with a password or with damage. Until the import is saved the files are kept
  for the person who brought them in only, for 24 hours at most; **a database dump taken in that time holds
  them** ([Security overview](docs/operate/security.md#backup-and-restore)) (#563).
- The `.c4v` language has `document` (spec 1.6): a work instruction or a test case in a department, for a
  process or one of its steps, and a guide to a system, a module or an interface in the catalog. Its text is
  a Markdown file or stays in another system (`url`). The editor completes, explains and renames it, the
  search and the element page show it, and a changed text shows as a changed document when versions are
  compared. The new words stay free as IDs, so existing files need no change. **A server, a `c4visual` command line and a VS Code
  extension before 0.6.0 refuse files with `document`,** and such a server refuses pushes with Markdown files: upgrade
  the server first, then the tools. The AI interview does not
  work with documents; it still reads its department's own `.c4v` files as they are (#554).
- Every client works with the texts of documents. The Expert editor lists them, opens and saves them as plain
  text and moves them; when somebody else changed the same text, you choose one of the two whole versions. The
  upload takes `.md` files, alone or in a zip, and names each one it cannot store with the reason. The
  `c4visual` command line and the VS Code extension read them (in VS Code a text counts once you save it), so
  `c4visual diff` shows a changed text as a changed document, and `c4visual build` counts the texts among the
  files. MCP clients can list, read, check and propose them with `list_files`, `get_file`, `validate_dsl` and
  `propose_change`. Document texts are free text and can leave your install this way, as with a clone or the
  mirror: see [the security overview](docs/operate/security.md#trust-boundaries) (#555).
- The image has a moving tag, `ghcr.io/c4visual/c4visual:latest`, for container platforms that find an
  update by watching one tag, such as Unraid. It names the newest stable release. Company installs keep
  naming the version, and a backup before each update stays necessary
  ([Verify the image](docs/operate/install.md#verify-the-image)).

### Changed

- Markdown files (`.md`) below `departments/<id>/` and `catalog/` are workspace files from now on: they
  are saved, reviewed, compared, uploaded and pushed like `.c4v` and `.bpmn` files, and the push mirror
  carries them. They hold the texts of documents (spec 1.6). A repository that already holds such
  files keeps loading, whatever is in them; each file that no `document` names gets a hint (`C4V-DOC-002`), and one
  that cannot be read a warning (`C4V-DOC-005`). Every other `.md` file, such as a README in the root, is
  ignored as before (#553).
  - An upload saves these files, where it only listed them as ignored. It leaves out one it cannot store
    (not UTF-8, larger than 1 MB, or a name Windows cannot create) and saves the rest. A KeyUser's upload
    with such a file in `catalog/` or in another department is refused.
  - When both sides changed a text, one of the two whole texts is chosen; its lines are never mixed.

### Fixed

- The syntax error of a file that ends too early (a missing `}`) lists what is allowed at that place in
  this file. When several files were unclosed, all of them listed what the last one allows, so the same
  file could show different texts, and repairing one file could make the unchanged error of another one
  count as a new error when saving.

## [0.5.1] - 2026-12-25

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: `C4V_AI_MODEL` defaults to `claude-opus-5-6` (before: `claude-opus-5-5`); an install whose AI settings are stored keeps its model
- Manual steps: none

### Added

- An install that still uses an earlier default model of the AI assistant tells its admins on
  **Administration · AI assistant** that a newer model is recommended and what its terms change. One
  button checks the connection and switches. An upgrade never changes the stored model by itself, and a
  model the company chose brings no notice (#549).

### Changed

- New installs start with Claude Opus 5.6 as the AI model (`C4V_AI_MODEL`, before: Opus 5.5), at the
  same list prices and measured on 21 simulated interviews. **It requires that Anthropic keeps the
  requests for 30 days.** If your rules do not allow that, set `C4V_AI_MODEL=claude-opus-5-5` before the
  first start ([What the default model asks for](docs/operate/ai-assistant.md#what-the-default-model-asks-for)).
  AI stays off until an admin enables it (#549).

### Fixed

- Claude Opus 5.6 can end an AI review of a value stream, or a draft from one of its ideas, because its
  answer missed the required form. Such an answer is still not used, and now only the tokens it really
  used count against the limits (#545).

## [0.5.0] - 2026-12-25

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: `postgres:17@sha256:00bac32e99d4924150fa2a55aa5ae7ef0cea493b04f9484af55219ca20152a57`
- Configuration: none
- Manual steps: a public demo (`C4V_PUBLIC_DEMO=true`) starts over, its demo company changed ([Upgrades](docs/operate/public-demo.md#upgrades))

### Added

- Linked processes (language spec 1.5, additive): a step names the process that describes it in
  full with `calls <process>`, a process of the same department or of another one. The step keeps
  its own system, data and role, and every finding about them. Data is not followed into the
  linked process. Existing files keep their meaning and their findings; `calls` is a new soft
  keyword, so files that use it as an id keep compiling. A server before 0.5.0 refuses files with
  `calls`: upgrade the server before anyone writes it with the VS Code extension 0.5.0. The new
  guide [Linked processes](docs/model/linked-processes.md) says when to link a step and when a
  role, a sub-process or a follow-up fits better (#485, #486, #494).
- The process page marks a linked step in the diagram, in the step list, in the presentation and in
  the exports of the flow. The step's details show the linked process with its department, status,
  systems and data. **Used by** lists the steps that link to a process. The page's address names the
  chosen step, so the browser's Back returns to it. The dialogs for archiving and deleting a process
  name the steps that link to it (#489).
- Key users link a step with **Described in process** in the step form, with a search over the
  active processes of every department (#490). In the process editor a linked task is drawn as a
  BPMN call activity, and **No process** gives it back its earlier type or makes it a plain task;
  such a save changes the `.bpmn` file as well (#491).
- Two findings, both warnings and only where a step has `calls`: C4V-PR-010 for a process that calls
  itself, directly or through others, and C4V-PR-011 for a step that calls an archived process. A
  call answers the hand-off hint C4V-VS-004 between the two processes, and C4V-VS-006 stays silent
  for a process that a process on a value stream calls; the maturity score follows (#487).
- `linkStep` over REST sets and clears the linked process, and deleting a process with its references
  clears the own department's links to it (#488). MCP's `get_process_journey` and `get_element`
  return the linked process and the steps that call one (#492).
- The demo company has four linked processes, the goods receipt with its incoming inspection among
  them (#493).
- „Diagramm erzeugen“ draws a linked step as a BPMN call activity, and the findings about linked
  processes show at the step that names the process, on the process page and in the review (#522).

### Changed

- The AI review of a value stream is told which process a step links to, by key and name, and does
  not take a link for a missing hand-off. The next review of an unchanged value stream is made
  anew and uses tokens (#497).
- Avatars are coloured by the person's name, in one of ten colours: the same person has the same
  colour in the top bar and in the conversation of a proposal. The initials leave out a department
  in brackets („Mertens Dirk (IT)“ shows „MD“, #481).
- The server reads an imported spreadsheet in a worker of its own, one file at a time, with a time
  and a memory limit (30 seconds and 512 MB at the default upload size; the
  [sizing](docs/operate/install.md) counts it). While too many files wait, an import answers 503 (#527).
- The hints C4V-VS-004 and C4V-VS-006 also name a linked process as an answer (#525).
- The interview assistant's instructions explain linked processes. What is sent to the AI provider
  stays the same, so nobody has to accept the data notice again (#523).
- Lists with a search field mark the entry that Enter picks and are announced to screen readers as a
  search field with options. The dialogs for archiving and deleting a process and for hand-offs tell
  screen readers why their button is off (#508, #519).
- The status history of a process with many changes loads much faster (#517).
- Every release's image is started on a native arm64 machine before it is published, and an install of
  the release before it is upgraded with its data (#511, #515).

### Fixed

- Admins who use the leaver steps of the sign-in guide: the order is now to end the sessions first,
  then revoke the tokens, then remove the direct roles. Please update a checklist of your own (#525).
- A damaged `.xls`, `.xlsx` or `.ods` file or upload archive is refused, never read in part. A CSV
  that declares UTF-8 is never read with another encoding (#527).
- A compile past its time limit says so and is no longer marked as worth a retry; very large
  diagrams and files compile faster (#527).
- `C4V_MAIL_FROM` may hold a colon or brackets in the sender's name. An `email_verified` claim with any
  value but true counts as unverified for invitations by email address (#527).
- Ctrl+S in the DSL editor opens no save dialog over another dialog, data removed from a step and
  picked again is no unsaved change, and the dialogs for archiving and deleting a process return the
  focus to their menu (#526).
- In the System and role lists, a short search and Enter no longer clear the field by accident (#508).
- The review shows both change marks of a newly linked task in full, and long ids no longer widen Expert
  pages beyond a phone's window (#522).
- VS Code extension: a file that is not UTF-8 no longer hides the findings of the whole workspace; it
  is named with a way to repair it, and the other files are checked. The language server also starts on
  remote hosts of VS Code 1.91 to 1.100 (#524).
- The German help search finds the Reference pages (#524).
- Process editor: switching the language twice in quick succession keeps the unsaved drawing, and a task
  linked while the language switches is saved as a call activity too (#539).
- On Windows, creating, merging or closing proposals at the same moment could answer 503 because git's
  reference file was busy; the server tries that step once more (#512).

### Security

- Fastify 5.12.10 fixes CVE-2026-154395, which concerns HTTP/2 only; C4visual does not use HTTP/2 and
  was not affected. nodemailer 10.6.11 fixes several flaws in its address parser (GHSA-2rr7-3r8j-j22f,
  GHSA-7j7x-qp4q-rwj3, GHSA-88gx-fmgj-xx9h, GHSA-x4pp-6hmm-9gm8, GHSA-ppgq-hq5v-jvjg); C4visual now names
  each mail's one recipient as an address and no longer relies on that parser (#538).
- The base images of Node and PostgreSQL are refreshed.
- Findings of our own review: the handling of large diagrams and spreadsheets, of the client address
  behind some proxies and of mail errors is stricter (#527). Upgrade soon.

## [0.4.5] - 2026-12-21

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none

### Security

- The limits per client address count an IPv6 client by its /64 network. The nginx example for a
  sign-in limit at the proxy does the same
  ([Reverse proxy](docs/operate/install.md#reverse-proxy)).

## [0.4.4] - 2026-12-20

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: `C4V_PUBLIC_DEMO_IMPRINT_URL` and `C4V_PUBLIC_DEMO_PRIVACY_URL` added (optional, public demo only)
- Manual steps: none

### Added

- **Legal links in the public demo's banner.** `C4V_PUBLIC_DEMO_IMPRINT_URL` and
  `C4V_PUBLIC_DEMO_PRIVACY_URL` add „Impressum“ and „Datenschutz“ (Legal notice, Privacy) to the
  banner on every page of a public demo, so an operator in Germany can link the legal pages a
  public site needs. Each takes an http(s) URL or a path on the demo's own address; both are
  optional and refused outside a public demo ([Public demo mode](docs/operate/public-demo.md#legal-pages)).

## [0.4.3] - 2026-12-17

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none

### Changed

- The process map's controls keep to two rows on a value stream with many departments: the
  maturity badge, „Hinweise aus Datenflüssen“, „Einfärben nach“, „Farbprofil“ and „Legende“ share
  the first, and the area chips have the second to themselves, instead of wrapping onto three or
  four rows (#463).

### Security

- The server runs on Fastify 5.12.9, which fixes an authentication bypass when a client
  disconnects during an asynchronous hook (CVE-2026-133326), a memory amplification from many
  tiny request body chunks (CVE-2026-135218), a crash when a handler timeout meets pending hooks
  (CVE-2026-147697) and a header validation bypass (CVE-2026-147708).

## [0.4.2] - 2026-12-13

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none

### Changed

- The documentation catches up with 0.4.0, in German and English: the glossary has the review
  status, the maturity score, the AI review, process comments, archived processes, the context
  pack, lineage, local accounts, dbt and the KPI field terms; the workspace guide and the language
  introduction cover value streams, `stage`, `triggers`, `notTriggers`, `review_status` and
  archiving; the rollout guide has a process round along the value streams and briefing notes on
  any entry of the organization; the interview and AI assistant guides say that the interview
  drafts processes as Entwurf and proposes „In Abstimmung“ at most, and that it places processes
  on value streams; the process map guide names the open-comment counts and **Colour by** while
  presenting; the roadmap, the documentation index, the README, the architecture overview, the
  Expert tools, import, command line and configuration pages and the tutorial (which now starts
  with the release download of `c4visual.mjs`) name what 0.4.0 added (#457).

- The German documentation and interface use the glossary's terms throughout: „Abschnitt“ for a
  value stream's stage (also in the comments overview's filter, counts and export column),
  „Lane“, „Nachfolger“, „Übergabehinweis“, „Beispielunternehmen“ and „Key-User“. The German
  guides gain what only the English ones said (the Origin check of the sign-in routes, the 1904
  date system of `.xls` files), and the English value stream guide quotes the English labels. The
  briefing's organization rule says that every entry of `main` takes a note, the comments hint
  says "key users", and `c4visual --help` names the `process-map` export and every import format
  and sheet (#458).

### Fixed

- The guides no longer contradict the app: a key user's review status of a process is saved
  without a proposal, interview invitations by email address, PDF export, the AI review's
  dimensions and severity, the import's sheets, order and template rights, the language
  reference's status, and the role tables. For admins, an AI key file or mirror token now goes
  into the one `compose.override.yaml`, so a plain `docker compose up -d` after an upgrade keeps
  it; the reverse proxy guide names the 180-second read timeout the AI review needs, the backup
  list names everything the database holds, and Kubernetes gets a backup pod that meets the Pod
  Security Standard `restricted` (#456).

## [0.4.1] - 2026-12-13

### Upgrade notes

- Database schema: unchanged
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none

### Added

- The VS Code extension is on the Visual Studio Marketplace (id `c4visual.c4visual-vscode`):
  Experts install it from VS Code's Extensions view and VS Code keeps it current. Each stable
  release publishes the same `.vsix` that its GitHub release carries, with its listing and this
  changelog; a release candidate stays on GitHub. The extension's version is the release's; to keep it at your
  server's version, turn off its auto update and install that version
  ([Expert tools guide](docs/model/expert-tools.md#updates-and-your-servers-version),
  [ADR-0047](docs/adr/0047-vscode-extension-on-the-marketplace.md), #451).

### Changed

- The user guides show three more screens of 0.4.0, in German and English: the process map
  coloured by review status, an AI review in a value stream's maturity panel, and the comments of
  a review session on a process (#443).
- The details of a clicked card (the landscape's element and line details, **Where the numbers
  come from**, the data model diagram) stand beside the diagram's frame instead of inside it: as
  tall as their content, so a report's KPI list no longer scrolls in a box, and in view while the
  page scrolls; a narrow window shows them below the diagram (#449).
- A process's **Comments** stand in a rail beside the flow instead of at the bottom of the page,
  so a remark is noted during a review without scrolling away from the diagram: the field for a
  new comment on top (on the step clicked in the flow, else on the process; **About** switches),
  then the comments with **Open** and **All**. The rail starts as a narrow strip with the open
  count, so the diagram fits on first view; **Expand comments** opens it and fits the diagram to
  the narrower flow, and the browser remembers the choice. In a window narrower than 1280 pixels
  the rail sits below the flow (#450).

### Fixed

- A value stream renamed while its AI review was being written keeps one review under its new
  name: the review is stored under the new key with the version it judged, its mail links to the
  renamed stream, and a weekly review is recorded as done, so the next hourly check no longer
  starts (and pays for) a second one (#435).
- Saving a process diagram and reviewing a proposal no longer say "Only the layout of the diagram
  changed" when a link event now leads elsewhere, a branch got another label or a boundary event
  moved to another task. Both screens decide alike and name such changes in one sentence of their
  own (#436).
- A reply typed while the previous one is still being sent stays in its field (#437), and
  **Send reply** stays disabled while a reply is sent, also when the comment's state changes or
  another reply is deleted meanwhile, so a reply is never sent twice (#438).
- **Create proposal** on an AI review's idea no longer comes back after a proposal made before an
  interruption was found and linked: the idea shows that proposal at once (#439).
- **Local elements** counts and rewrites only real references to a local element: a description,
  tag or property that spells its key is no longer listed under **References** or as a part that
  refuses the mapping (#440).
- A custom property named `provenance` (`properties { provenance "digital" }`) is no longer left
  out of the MCP tools' answers, and changing it marks a process's comments as changed since
  (#441).
- A BPMN step whose id names a built-in property of JavaScript objects (`constructor`,
  `toString`) counts its open comments correctly (#442).
- On **Where the number comes from**, the line between a KPI and its report beside it is
  straight again when the report card is the taller one (coloured by system, it shows its
  system's name as a fourth line) (#448).

## [0.4.0] - 2026-12-13

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: a public demo (`C4V_PUBLIC_DEMO=true`) starts over, its demo company changed ([Upgrades](docs/operate/public-demo.md#upgrades))

### Added

- A process interview: an interview invitation can name one process of the department
  (**Process (optional)** in the invite dialog, or **Interview about this process** in a process
  page's **More actions**). The assistant first walks the process step by step with the people who
  run it and asks whether each step is still right, then fills in what is missing; the review
  names the process and marks changes to other processes. The data notice goes to version 7: an
  interview already begun asks for consent again before its next answer. The upgrade adds a column
  to two tables; no step of its own (#400).
- Comments on processes and steps: on a process page on `main`, everyone who reads the model
  notes a remark in the panel **Comments**, on a step with **Comment on the step**, or while
  presenting with **Comment** in the bar, as a note, question, change request or problem. Steps
  and the process map's cards show their open comments; Experts, admins and the department's key
  users mark them done or rejected; the author deletes one before it has a reply, an admin any.
  Comments follow a process renamed in the app and stay with a removed or archived one. Experts
  and admins read them all under **Architecture** › **Comments** with filters, counts per process
  and stage and a download; MCP clients with `list_process_comments`. They are kept in the
  database, never in git, and never sent to the AI. The upgrade adds two tables; no step of its
  own (#401).
- An AI review of a value stream: in the maturity panel of the process map, Experts and admins
  choose **Create AI review** to get a report with strengths, weaknesses and ideas, each naming the
  elements it is about and, for a process on several value streams, the other streams a change
  affects. It runs only while an admin has the AI switched on, sends only that value stream's
  model context, never sets the maturity score and is kept as app data, read by everyone who
  reads the value stream and by MCP clients (`get_value_stream_report`). Two new AI settings
  limit its tokens per review (200,000) and per month (5,000,000). The upgrade adds a table and three
  columns; no step of its own (#397).
- An idea of a value stream's AI review as a draft change proposal: Experts and admins choose
  **Draft as proposal** on an idea, and the AI drafts the changes for it, limited to placing
  processes on stages, adding a stage, follow-ups, declined hand-offs and the links of steps and
  lanes (a step's links are removed only from a process with a BPMN diagram, never the step
  itself). C4visual checks them on `main` and shows their impact on every value stream a changed
  process stands on (the maturity score before and after, the follow-ups and hand-off hints that
  appear or disappear, „also affects“ on the others); **Create proposal** makes an ordinary change
  proposal of origin „AI draft“ that Experts and admins review, its description quoting the idea,
  linking the review and listing the impact. A draft uses the AI review's token limits. The
  upgrade adds a table; no step of its own (#399).
- Value stream targets (language spec 1.4, additive): a value stream and its stages state which
  systems or system categories their steps should run in (`expects`), which to avoid (`avoids`)
  and guidelines in words (`guideline`). A step that misses its stage's target is the info
  C4V-VS-010, and the maturity score gets a seventh dimension, **Target fit**, weighing 15
  beside the other 100. A value stream without a target keeps its findings and its score. The
  process map shows a stage's target as the tooltip of its head; MCP's `get_process_map` and
  `get_value_stream_maturity` return it, and the AI review judges the value stream against it. `expects`, `avoids` and `guideline` are new soft
  keywords: files that use them as ids keep compiling. The demo company's Maschinenauftrag states
  a target (#407).
- Weekly AI reviews of a value stream: an admin chooses **Review automatically** in the maturity
  panel, off or weekly on a weekday. Once an hour the server checks the schedules and makes a
  review from the weekday's 00:00 UTC on, only when `main` changed since the stream's last review,
  only while the AI is on and within the reviews' token limits; a skip is recorded with its
  reason. With email set up, Experts and admins with activity mails on get „Value stream report
  available“ with the score and its change, never the review's text, and admins hear at most once
  a week that a review was skipped for the budget. **Maturity over time** draws the score of each
  review as a small line chart with its date and version. The upgrade adds two tables; no step of
  its own (#398).
- A process has a review status, how far its modelling has got: Entwurf (`draft`), In
  Abstimmung (`in_review`), Abgestimmt (`approved`) or Überarbeitung nötig (`rework`). In the
  files it is the well-known property `review_status` (spec 1.3, additive: no keyword, a value
  outside the four is the warning C4V-VAL-006); a process without it has no status and never
  counts as approved. The process page's header carries a status chip; one click sets or removes
  the status. Experts, admins and the key users of the process's own department save it at once,
  without a proposal (ADR-0046), with „Rückgängig“ for 10 seconds, and asks first when the process
  still has open comments; every change is logged
  (audit type „Prozessstatus“) and listed in the process page's „Statusverlauf“ for everyone who
  reads the process, a change by a git push or the editor from the git history. The process list
  shows and filters the status and counts the approved processes; the scenario diff and the
  proposal review show a change as one line. A process the interview creates starts as a draft,
  and the interview proposes „In Abstimmung“ at most, never „Abgestimmt“. MCP's `get_element`,
  `get_process_map` and `get_process_journey` name the status (#402).
- The process map has „Einfärben nach“: „Status“, „Lebenszyklus“ or „Abteilung“ tint the cards
  (Standard: Entwurf blue, In Abstimmung amber, Abgestimmt green, Überarbeitung nötig red, „ohne
  Status“ neutral; one colour per department), the legend lists the values shown, and the
  choice is remembered per browser. Colour profiles override the colours value by value. The
  presentation, the SVG, PNG and PDF exports and `c4visual export process-map --color-by`
  draw the same (#402).
- Kubernetes reference manifests: a kustomize base in `deploy/kubernetes/base`, versioned with
  each release, runs the same image, settings and single instance as `compose.yaml`: the server
  as a Deployment with one replica and the `Recreate` strategy, its repository volume and Service
  on port 3000, PostgreSQL 17 as a StatefulSet with `compose.yaml`'s image digest, a ConfigMap
  with every variable of `compose.yaml` and a Secret template with its secret keys; both pods
  meet the Pod Security Standard `restricted`. The server's liveness probe asks only its port,
  so a database outage takes it out of service without restarting it, and PostgreSQL has a
  startup probe of up to 30 minutes for a crash recovery. An install keeps an overlay of its own
  (hostname, Secret, storage class, CA bundle, ingress, resources): the install guide's new
  section **Kubernetes** shows one, with an ingress example. CI renders the base with kustomize,
  validates it with kubeconform and applies it to a kind cluster (health, a sign-in, an upload, a
  git clone over `/git` and a restart); `pnpm k8s-smoke` runs the same locally. A later change to
  the base is named in this changelog. Compose installs need no step (#382).

### Changed

- The interview's project briefing follows the organization: **Notes on the organization**
  (Administration · AI assistant · Project briefing) shows the main state's company, legal
  entities, sites and departments as a tree with a filter, and a note can sit on any of them. A
  department's interview now also receives the notes of its parent departments, its sites and
  their legal entities and the company, each named by where it comes from, together at most
  8,000 bytes. The panel and the invite dialog say that only departments on the main state can
  be given a note or be invited, and how a department gets there. Stored notes stay as they are;
  the data notice is unchanged (#395).
- A process diagram the interview generates with branches is laid out compactly: each column is
  as wide as its steps and the lines between them need, instead of a fixed wide grid, so a short
  process with a parallel or exclusive branch is about half as wide. Diagrams already saved or
  drawn are not changed (#391).

### Fixed

- Interview participants can send their proposal after the tab was in the background. A browser
  that slows a background tab's timers let the interview's 60-second writer lease lapse, and the
  page then stayed read-only; the way back threw the prepared summary away. Now the server renews
  a lapsed lease for the same tab, keeping the summary, and the page renews it as soon as the tab
  is visible or online again; it goes read-only only when another window took the interview over,
  and then says so beside the consent box, with „Fortsetzen“. The consent box, „Zurück zum
  Gespräch“ and „Vorschlag senden“ stay at the foot of the window, with a hint to tick the box
  first, and „Zusammenfassung prüfen“ stays at the foot of the draft column (#394).

## [0.3.5] - 2026-12-11

### Upgrade notes

- Database schema: migrates forward (backup first)
- PostgreSQL image: unchanged
- Configuration: none
- Manual steps: none

### Added

- Experts and admins can invite someone who has never signed in to an interview by their email
  address. The invitation waits under **Awaiting first sign-in** and becomes theirs at their first
  single sign-on whose `email` claim equals the address; an address marked unverified never
  matches. The IdP must issue `email` from a directory attribute people cannot change themselves
  (the sign-in guide says how for AD FS, Entra ID and Keycloak). The upgrade adds one table; no
  step of its own (#385).
- With email notifications set up, an interview invitation goes out by email: to a known
  account, or to the address an invitation waits for. It names who invited, the department, the
  focus and the expiry, and links to **My Interviews**; it is sent once, and not after the
  person began, the invitation was revoked or it expired. No switch and no upgrade step (#386).

### Changed

- Each release's notes now open with **Upgrade notes**: whether the database schema migrates,
  whether the PostgreSQL image changes, which configuration changes and which manual steps there
  are, with "unchanged" and "none" written out, so tools can read them (#383).

## [0.3.4] - 2026-12-08

### Fixed

- Git clone and push over `/git/c4visual.git` work when the repository directory belongs to
  another user than the server, for example the root of an NFS volume; before, every request
  failed with git's "detected dubious ownership" (#378).
- After a restart, an interview whose update to the current state was interrupted can be
  resumed again, and a turn whose release failed on a short database error is released by a
  second attempt (#352).
- In the process editor, a drawing change that is undone after **Speichern** but before the
  save's answer arrives stays undone and shows as an unsaved change (#355).
- In the web editor and the VS Code extension, a `.c4v` file outside `catalog/` and
  `departments/<id>/` stays ignored (C4V-FILE-006) while it is open or after it changes on disk;
  before, its declarations were compiled and reported (#356).
- On a proposal's review page, the interview's focus line no longer stays visible after access
  to the interview details was revoked while the page was open (#362).
- A proposal whose recorded push names a commit the repository no longer holds is no longer
  blocked for pushes and changes: the leftover record is removed and logged (#363).
- A push onto a branch that holds a file the server cannot read is refused with the file's name
  instead of "could not check the push", and a read of such a branch still answers 500 but names
  the file in `details.reason` and `details.path`. [Backup and restore](docs/operate/backup.md)
  describes how to rename the file with git on the repository volume (#354).

### Changed

- To upgrade from 0.3.3, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  This release uses the same database schema, language version (1.3) and demo model as 0.3.3.
- **A department ID must differ from every master data and transaction data ID** as well as from
  every element ID (C4V-ID-003, an error). Before, a department and a data object could share an
  ID, and a path such as `kunde.umsatz` then named the catalog field by file order. A workspace
  that has such a pair gets the error on its next compile; it does not block unrelated changes,
  and the app no longer creates such a pair itself (#361).
- A BPMN file with an element of the BPMN namespace the reader does not know or does not accept
  at that place (for example a misspelt `<bpmn:usertask>`), or with a tag name the reader cannot
  read, is refused as unreadable (C4V-PR-007, new reason) on upload, save and push. Before, the
  element, everything inside it and the flows to it were left out without a finding, or the file
  was reported as damaged XML (#357).
- The spreadsheet import refuses a file whose cells hold more than 50 million characters in all,
  or a workbook cell longer than 32,767 characters (Excel's own limit), and lists at most 20
  issues per row; the preview shortens a long row name.

### Security

- Bounded the work the spreadsheet import does on long cell texts and the size of its preview.

## [0.3.3] - 2026-12-08

### Fixed

- In the landscape, **Umfeld zeigen** on a card with drawn parts (a zone with its assets, a
  system with its modules) keeps the parts and the neighbours their lines lead to (#298).
- A comparison of two versions no longer reports a list reference as added and removed when a
  renamed element's old ID is declared again, and it shows a changed order of a process's
  stages (#299, #300).
- Hover and completion in the DSL editor work on a column whose `maps` path is unfinished, and
  the code actions on a process whose `bpmn` statement has no path yet (#302, #303).
- Adding a follow-up or declining a hand-off works for a process written on one line (#304).
- The process map's value stream picker takes the keys `+`, `-` and `0` itself; they no longer
  zoom the diagram while it has the focus (#306).
- A repository file whose name is not valid UTF-8 keeps its name byte for byte in commits made
  by the app; before, the next commit could rename or drop it (#307).
- After a server restart, an interview no longer stays locked by a turn the stopped server left
  running (#309), and an answer or AI reply that holds a NUL character is refused with a clear
  error instead of a storage failure (#310).
- In a proposal's conversation, text typed while a comment is being posted stays in the box
  (#311).
- The process editor keeps link changes that are still being applied when the diagram is
  updated to a newer version, and saves a drawing that was undone back to an earlier kept
  version (#312, #313).
- The DSL editor follows a branch that was set back to a version the editor had already left,
  instead of refusing every save until the page is reloaded (#314).
- An Excel export gives its sheet a name Excel accepts when the view's title begins or ends
  with an apostrophe (#315).
- Unsaved editor drafts are stored again after the browser's draft store failed once or was
  closed (#316).
- The VS Code extension loads the whole folder once a file it could not read has been fixed
  (#317).
- `c4visual import --apply` keeps each line's ending in a file that mixes CRLF and LF (#318).
- `pnpm ci-runner up` registers a runner again that GitHub had dropped (#319), and `pnpm demo
  down` without kept secrets leaves the demo's state directory alone (#320).
- The AI context pack shows a code, datatype or quoted table or column name that holds two or more
  backticks in a row as one code span, for example a Databricks column name with a backtick (#308).
- A measure's `from <object>.<id>` names the field when a field and a group of one object share
  the id, instead of reporting C4V-REF-002 for the group; a `role` or `recipients` likewise names
  a department's role that shares its id with one of the department's local elements (#301).

### Changed

- **This release changes the database schema.** Follow the
  [standard upgrade procedure](docs/operate/install.md#upgrade) and take the backup it asks for
  first: after the upgrade the 0.3.2 image no longer starts on this database. The language
  version (1.3) and the demo model are the same as in 0.3.2.
- A BPMN file with an element ID the reader does not support (anything but letters without
  accents, digits, `_`, `-` and `.`, or an ID that starts with a digit) is now reported as
  unreadable (C4V-PR-007) and refused on upload, save and push. Before, the element and
  everything inside it were left out without a finding. A file that is already in the
  repository gets the finding on the next compile; it does not block unrelated changes (#305).
- A `.c4v` or `.bpmn` file whose name is not valid UTF-8 is refused on push. **Before you
  upgrade,** check that the repository holds no such file, because the workspace cannot be read
  while one is there and only git on the volume can rename it:
  `git ls-tree -r -z --name-only main | tr "\0" "\n" | LC_ALL=C.UTF-8 grep -axv ".*"` prints
  nothing when all names are fine (#307).
- CSV downloads and the import template's `.csv` put quotes around a cell that holds a comma or
  a tab, and an apostrophe before `=`, `+`, `-` or `@` also after a comma, a tab or a line break
  inside a cell (`a, -b` is written as `a, '-b`). The import removes these apostrophes again,
  so the template still imports without changes; a cell typed as `a, '-b` in your own
  spreadsheet is read as `a, -b`.
- The spreadsheet import ignores a column whose header is longer than 400 characters and lists
  at most 200 unknown columns per sheet.
- An MCP client that has refreshed its sign-in 4,096 times within one connection is asked for
  approval again.

### Security

- An MCP connection ends when any refresh token it has replaced is presented again, not only
  the most recent one.
- Bounded the work on spreadsheet header rows, and BPMN files are checked for a `DOCTYPE` and
  for nesting depth exactly as the parser reads them.
- CSV files guard formula characters inside a cell as well as at its start.
- A git push that is cut off no longer leaves a proposal locked, and a pushed commit's subject
  can no longer keep its proposal from being recorded.
- One user's upload previews no longer displace another user's, and an interview's transcript
  is not kept in the browser's memory after the review is left.

## [0.3.2] - 2026-12-06

### Added

- Findings can link to the local element under review, a candidate process successor or a
  prefilled data-flow form in the responsible department, according to the reader's access (#289).

### Changed

- To upgrade from 0.3.1, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  This release uses the same database schema, language version and demo model as 0.3.1.

## [0.3.1] - 2026-12-06

### Fixed

- Opening a new DSL file handles cancelled language-service requests while the file is being indexed (#290).
- Clicking closely spaced KPI connections selects the line closest to the pointer (#288).
- The Zone and Asset starter uses distinct IDs and links the asset to its zone. It can be
  inserted in a catalog without a pre-existing site (#287).
- The DSL editor’s delete action targets the process under the cursor when several declarations
  share a line (#276).
- Resuming an interrupted interview evaluation keeps the token allowances for every prior crash.
  Repeated resumes respect the original total budget (#277).
- The English and German interview guides explain which value-stream and cross-department
  process information the participant shares with Anthropic (#278).
- The process map and its MCP tool show a hand-off hint only on streams where the reader is at
  the same stage as the writer or later (#279).
- The demo company distinguishes steps inside Order-to-Cash, Procure-to-Pay and spare-parts
  fulfilment from the work that follows them (#280).

### Changed

- The web editor wraps long source lines to the available width. Long demo descriptions use
  multiline DSL text blocks and long reference lists are split across lines.
- On a process page, **Edit BPMN** opens the diagram directly. The **More actions** (⋯)
  menu beside it contains archive, restore and delete.
- For an existing company installation, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  The database schema and DSL version are unchanged from 0.3.0.
- A dedicated public demo seeded with 0.3.0 must be recreated and reseeded to load the
  corrected company. See [Public demo upgrades](docs/operate/public-demo.md#upgrades) (#281).

## [0.3.0] - 2026-12-06

### Added

- Value streams and process hand-offs, in language 1.3. An Expert declares the company's value
  streams and their stages in `catalog/` (`valueStream`, `stage`). A department places each of
  its processes on a stage (`stage <stream>.<stage>`, one per value stream) and names the
  processes that follow it (`triggers`), in its own department or another. Predecessors are
  derived. See [Value streams and hand-offs](docs/model/value-streams.md).
- Hand-off hints: when a process reads transaction data that an earlier process on the same
  value stream writes, and no follow-up connects the two, C4visual suggests the follow-up
  (`C4V-VS-004`). `notTriggers` declines a hint for good, in git. The checks `C4V-VS-001` to
  `C4V-VS-009` cover stages, placements, follow-ups and hints
  ([Diagnostics](docs/reference/diagnostics.md)).
- The process map at the top of **Processes**, now titled **Value streams**. It shows a value
  stream's stages as columns and the departments as swimlanes, with management and support
  processes in bands and core processes without a stage under **Not placed**. Select a process
  to mark its predecessors, follow-ups and hints: lines lead to its predecessors and follow-ups,
  each on a track of its own, and a hint's line shows while you point at the hint or it has the
  keyboard focus. Filter by area and stage (the filters are part of the address, so a link opens
  the same view), present it full screen, and export it as SVG, PNG or PDF. Management mode
  shows names only, without hints. See [Read the process map](docs/use/process-map.md).
- **Before / After** on every process page lists its predecessors, its follow-ups and the hints.
  If you may change the process, **Add as follow-up**, **Not a follow-up** and removing a
  follow-up are guided edits; a KeyUser's become a change proposal.
- Experts and admins start a process map with one click: **Use Order-to-Cash as a template**
  creates a value stream with eight stages in `catalog/value-streams.c4v`. **Set up your own
  company** offers the same with **Start with the value stream Order-to-Cash**, on by default.
- **Delete a process.** A process page's **Edit** › **Delete process** („Bearbeiten“ ›
  „Prozess löschen“) deletes a test process, a mistake or a duplicate with its steps, lanes and
  diagram. The dialog lists what still names the process: the own department's follow-ups and
  declined hand-offs go along when ticked, another department's are listed with that department,
  which removes them itself; until then the delete is refused. KeyUsers send it as a proposal for
  their own department's processes, Experts and admins also save it at once. In the DSL editor
  the light bulb on a process's first line offers the same delete.
- **Archive a process.** A process your department no longer runs but wants to keep is archived
  instead of deleted: a process page's **Edit** › **Archive process** („Bearbeiten“ › „Prozess
  archivieren“). It keeps its steps, diagram and history, its page (marked **Archived**) and its
  place in search, the editor and the comparison, but leaves the process list, the process map,
  **Before / After**, the hand-off hints and the value-stream findings, Medienbrüche and the step
  × system matrix. **Processes** › **Archived** below the map lists the archived processes with
  **Restore**. KeyUsers send it as a proposal for their own department's processes, Experts and
  admins also save it at once. In the files it is `lifecycle "end_of_life"`; a process whose
  `triggers` still names an archived one gets the new warning `C4V-VS-009`.
- The edit operations `addValueStream` and `addStage` (Experts and admins) and
  `setProcessStage`, `addFollowUp`, `removeFollowUp`, `declineHandOff`, `removeProcess`,
  `archiveProcess` and `restoreProcess` (a department's own processes) on the one write path,
  for guided forms, MCP and the API.
- `c4visual export process-map` takes `--stream <id>` and `--area <id>`
  ([CLI](docs/reference/cli.md)). The MCP read tool `get_process_map` returns a value stream's
  map as data, and `get_element` and `get_process_journey` return a process's `handOffs`. The AI
  context pack is unchanged.
- The interview assistant asks where each process sits along the value streams and what
  follows it, and drafts `stage` and `triggers` for the department's own processes. The new
  focus **Process chain and hand-offs** puts these questions first. The provider now also
  receives the value streams with their stages, and other departments' processes as key, name
  and stage only ([AI assistant](docs/operate/ai-assistant.md)).
- The demo company runs along two value streams, Maschinenauftrag and Aftermarket-Auftrag,
  with one deliberate hand-off hint on each. The tour has a process map step.
- The guides [Read the process map](docs/use/process-map.md) and
  [Value streams and hand-offs](docs/model/value-streams.md), in German and English.
- For whoever measures the interview assistant on another model: `pnpm eval-interview --resume`
  continues a batch that ended early from its `report.json`, keeping the interviews already
  measured, and `node scripts/compile-loop.mjs` checks without any API call whether a machine
  compiles reliably (it also runs against an install's own image). See
  [Switching to another or a newly released model](docs/operate/ai-assistant.md#switching-to-another-or-a-newly-released-model).

### Changed

- To upgrade from 0.2.6, take a matched Git and PostgreSQL [backup](docs/operate/backup.md),
  then follow the [upgrade procedure](docs/operate/install.md#upgrade). The server applies one
  database migration at startup, which allows the new interview focus.
- For a dedicated public demo seeded with 0.2.6, the new image detects that the bundled
  company has changed and refuses to start with the old demo data. Recreate and reseed that
  disposable installation following [Public demo upgrades](docs/operate/public-demo.md#upgrades).
- The `.c4v` language moves to version 1.3, which only adds: existing files compile unchanged and
  mean the same. `valueStream`, `stage`, `triggers` and `notTriggers` are soft keywords, so
  identifiers with these names stay valid, and `dslVersion` stays `"0"`. The `C4V-VS-*` findings
  about placements and hints appear only once a workspace declares a value stream, so a
  workspace without one shows the same findings as before.
- Processes now know the properties `lifecycle` and `lifecycle_until` (language 1.3, no new
  keyword). A process that already carries a `lifecycle` property is checked like a system's,
  and one written `lifecycle "end_of_life"` is archived after the upgrade. Before you upgrade,
  look for processes with a `lifecycle` property and remove the value `end_of_life` from any
  process that should stay in the process list.
- The interview's data notice moves to version 6, because it names the value streams and other
  departments' processes. Participants read and accept the new notice before they continue an
  interview.

### Fixed

- Diagrams keep even letter spacing at every zoom. Chromium on Linux used to round each letter
  to whole pixels at a fractional zoom, which left gaps inside words and cut names short.
- A diagram whose legend you hide no longer leaves the legend's height empty below the canvas.

## [0.2.6] - 2026-12-05

### Added

- Safari on iPhone and iPad shows the C4visual logo for a saved Favourite, on the Start Page and
  on the Home Screen instead of a letter. A Favourite saved before the upgrade keeps its letter
  until you save it again.

## [0.2.5] - 2026-12-05

### Added

- Use **Show system names** in the process flow to hide or show linked system names during a
  presentation. Names are visible by default. Findings and data annotations remain visible
  when you hide them.

### Fixed

- Process diagrams wrap long system names and show every linked system. The read-only viewer
  positions event, gateway and sequence-flow captions clear of nearby shapes, connectors,
  other captions and visible task badges.

### Changed

- To upgrade from 0.2.4, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  Existing workspaces use the same database schema and remain compatible with language 1.2.

## [0.2.4] - 2026-12-05

### Fixed

- The top bar stays on one line on tablets and phones. As space narrows, language and theme
  move into the account menu, the scenario comparison becomes a change count, and the mode
  switch becomes a dropdown. The branch selector shows the full branch name in its menu
  and tooltip.
- On narrow screens the navigation menu fills the screen height. Its list scrolls beneath
  the close button, and selecting a page dismisses the menu after navigation completes.

### Changed

- To upgrade from 0.2.3, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  Existing workspaces use the same database schema and remain compatible with language 1.2.

## [0.2.3] - 2026-12-05

### Fixed

- In the read-only BPMN flow view, long task names fit inside their tasks. Hover over a
  shortened name to read it in full. Annotations wrap at word boundaries, and flow labels
  move clear of overlapping gateway questions.
- The process overview shows departments with processes first and groups editable empty
  departments below them. Descriptions show up to three lines on a card, with the full
  description available on the process page.

### Changed

- To upgrade from 0.2.2, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  Existing workspaces use the same database schema and remain compatible with language 1.2.

## [0.2.2] - 2026-12-05

### Added

- Firefox and WebKit now run sign-in, draft recovery, diagram editing and CSV export checks
  against the Compose deployment. A separate check installs the packaged VS Code extension
  and verifies that it opens the ERP diagram from the example workspace.
- Contributors can download a weekly report with line and branch coverage by workspace
  and the source locations of missed branches.

### Changed

- To upgrade from 0.2.1, follow the [standard upgrade procedure](docs/operate/install.md#upgrade).
  Existing workspaces use the same database schema and remain compatible with language 1.2.

### Fixed

- Interrupted interview submissions recover when older Git versions strip periods from
  the edges of an author's name or email address.

## [0.2.1] - 2026-12-04

### Added

- The help has a [Changelog](docs/operate/changelog.md) page under Operate (German: Änderungen)
  that shows upgrade steps in the app.

### Changed

- Upgrade from 0.2.0: take a matched Git and PostgreSQL [backup](docs/operate/backup.md), then
  follow the [upgrade procedure](docs/operate/install.md#upgrade). The server applies two new
  database migrations at startup. Existing `.c4v` files remain compatible with language 1.2.
- The backup guide now creates a separate, checksummed directory for each backup and restores
  into a fresh Compose project. Keep the source installation until the restored one passes its
  checks. The guide includes instructions for archives made with the previous procedure.

### Fixed

- Startup stops with recovery instructions if PostgreSQL has proposal or app-commit history
  and Git has no reachable commit. Restore the matching Git repository before restarting.
  Mandatory startup recovery can now run for up to five minutes.
- An accepted Git push whose proposal registration is interrupted can recover at the same
  commit with its original author. Direct app writes also retain rename information across an
  interrupted database write, so comparing a recovered rename counts it as one change.
- Under load the server caps waiting interactive compile requests and returns a retryable 503
  when the queue is full. Retrying a failed upload keeps preview storage within its limit and
  preserves the preview's original expiry.
- Interview recovery scans outstanding submissions and completed submissions with missing
  evidence. Completed interviews with intact evidence are skipped.
- The VS Code preview remembers collapsed groups separately for each open workspace source.

### Security

- The bundled Monaco editor uses DOMPurify 3.5.0, which fixes CVE-2026-144292 and
  CVE-2026-140391.

## [0.2.0] - 2026-12-03

### Changed

- Upgrade from 0.1.1: take a [backup](docs/operate/backup.md) first, check the two settings in
  the next entry, then follow [Upgrade](docs/operate/install.md#upgrade). The server applies its
  database migrations on start. The `.c4v` language stays at version 1.2; existing files need no
  change.
- The server refuses to start when `C4V_UPLOAD_MAX_MB` exceeds 200 or `C4V_PUBLIC_URL` includes
  a path other than `/`. Before upgrading, lower the upload limit and configure the public URL
  as an origin where needed. See [Configuration](docs/reference/configuration.md).
- Operation proposals accept an optional `requestId`. Guided edits and local-element proposals
  reuse it on retry, so a response lost in transit returns the existing proposal.
- Request validation accepts at most 500,000 values per validated part and returns up to 100
  issues. BPMN process
  validation reports `C4V-PR-007` when a diagram exceeds 100 nested element levels.
- `c4visual import --apply` refuses a file it would change or delete when that file is read-only,
  before writing anything (exit code 2).

### Fixed

- Excel imports recognise both date systems in `.xlsx` and `.xls`. Imports also rename existing
  attribute groups by group ID and identify the correct column and limit when a cell is too long.
- Proposal operations retain newer heads while recovering interrupted writes. A refused
  proposal refresh keeps its conflict dialog and resolutions available. Preview and
  commit agree on which field changes a KeyUser can make.
- Interview draft corrections regenerate interview-generated diagrams when a step is renamed.
  Cancelling after the deadline records the expired or abandoned state. The evaluator counts
  distinct steps and uses new scoring and workflow versions for the revised rules.
- The DSL editor keeps open files and drafts through refresh failures and follows diagnostics
  across files. The process editor preserves unsaved drawings and checks for detached steps
  before saving. Keyboard focus returns to the relevant controls after editing and navigation.
- Journey, landscape and master-data pages restore their selections when you navigate back.
  Element and KPI pages retain their filters and link to the relevant dependent elements.
- The model resolves multi-step renames, schema mappings, organisational keys and lineage joins.
  KPI diagrams connect to the declared source columns or tables when the value is stored at
  the source. Diagram routes avoid intervening cards, and SVG exports keep the correct
  titles and borders.
- The CLI applies imports with safer file writes and batches Git reads when listing refs for
  MCP. The VS Code extension keeps the latest preview active and shuts down old preview servers.
- German and English interface and diagnostic text use consistent labels, including the hint for
  multiple manual handovers. Installed help follows the reader's language.
- The AI context pack (MCP `get_context_pack`, `c4visual export context`, the Exportieren menu)
  renders a description with a very long run of spaces or line breaks in linear time; before,
  such a text kept the server busy for seconds.
- Interview drafts keep the assistant's link edits in a generated diagram's description, so a later
  edit of the step wins and the step can be removed. The correction form renames steps of
  diagrams the interview generated.
- A proposal request retried after a failure part-way through finishes the stored proposal instead
  of answering "still in progress" until a restart, and a late-finished write brings a proposal
  that was behind its branch up to date. The conflict dialog applies kept choices only to the
  heads they were kept for.
- Mapping or promoting a local line rewrites a field path that starts at the line's header.
- `c4visual import --apply` restores every file it replaced when it has to undo, and an error
  names the workspace file rather than a temporary one.

### Security

- Strengthened sign-in, credential rechecks, MCP client approval and offboarding.
- Tightened access checks for proposal, interview and demo operations.
- Bounded work when parsing uploads, spreadsheets, requests and diagrams.

## [0.1.1] - 2026-12-02

### Added

- The first public version of C4visual: department and catalog `.c4v` files with BPMN processes
  merged into one company architecture, with diagnostics for Medienbrüche, missing leading
  systems and shadow IT ([language reference](docs/reference/language-specification.md), language version 1.2).
- The company landscape, process journey, Stammdaten map, capability map, data model and lineage
  diagrams and the Architektur tables, each in Management, Key-User and Expert mode, with SVG,
  PNG, PDF, Excel and CSV exports.
- Editing in the browser's DSL editor, guided forms for KeyUsers, the process editor, uploads and
  git over HTTPS, all through change proposals with review, comments and a Rückfrage.
- Scenarios and snapshots: plan target states, compare them with `main`, refresh them and propose
  them back.
- KPIs, reports, fields and the derived business model; source schemas, tables and columns, the
  declared DWH, lineage and the dbt and MetricFlow export.
- The optional interview assistant, which drafts a department's processes, KPIs and reports as
  one proposal; off until an admin turns it on.
- Spreadsheet import, the `c4visual` command line, the VS Code extension, the MCP server with
  sign-in, API tokens, the read-only demo company and a public read-only demo mode.
- One Docker image with PostgreSQL and a git volume, sign-in with OIDC or local accounts, a push
  mirror, email notifications, audit, branding and colour profiles, in German and English.
- The reference workspace Muster Fertigung GmbH, a fictional series manufacturer of components
  (`examples/muster-fertigung`, `c4visual init --example`): every construct of the language with
  the findings it is expected to produce.
- The demo company traces 15 of its 19 KPIs to a source column: the ERP's tables for orders,
  purchase orders, confirmations, stock, deliveries, invoices and open items, and a DWH with seven
  fact tables and its customer, material, supplier, company, plant and date dimensions; four KPIs
  stay untraced on purpose, so „Herkunft der Kennzahlen“ shows its gaps.
- One documentation site in five parts (Getting started, Use, Model, Operate, Reference), with
  search, every guide in German and English (the reference pages in English) and the app's light
  and dark look. The image
  ships it as the help under `/help`: it opens in the app's theme and language, and every help
  link in the app opens its page and section. The same site is published on GitHub Pages.
- Getting started and Use as guides for their readers, in German and English: what C4visual is,
  the quick start, the tour of the demo company, reading the architecture, a page of its own for
  the KPIs and where their numbers come from, keeping a department current, the Experts' review
  and the scenarios, each in task-shaped sections with the app's labels in bold.
- Reference pages for every environment variable (Configuration), every command and option of
  the command line, and every diagnostic code with its message; a guided introduction to the
  `.c4v` language; backup and restore on a page of their own.

### Fixed

- The release workflow accepts GitHub's pagination links, which name the repository by its id.
  The tag `v0.1.0` stopped there before anything was published, so 0.1.1 is the first release.

## [0.1.0-rc.1] - 2026-12-02

### Added

- The release candidate of 0.1.0, published once to rehearse signing and publication.

<!--
Template for a release, copied above the previous one when the release is tagged:

## [x.y.z] - YYYY-MM-DD

### Added

- One line per change, for its reader.

### Changed

### Fixed

### Security

[x.y.z]: https://github.com/c4visual/c4visual/releases/tag/vx.y.z
-->

[0.2.5]: https://github.com/c4visual/c4visual/releases/tag/v0.2.5
[0.2.3]: https://github.com/c4visual/c4visual/releases/tag/v0.2.3
[0.2.0]: https://github.com/c4visual/c4visual/releases/tag/v0.2.0
[0.1.1]: https://github.com/c4visual/c4visual/releases/tag/v0.1.1
[0.1.0-rc.1]: https://github.com/c4visual/c4visual/releases/tag/v0.1.0-rc.1
