# „Wissensquellen“ on a system's page (ADR-0053, #660)

`features/knowledge/`: the panel on the page of a system or module (`knowledge-sources-panel.tsx`), the dialog that names a source and asks its two questions
(`source-dialog.tsx`), queries and writes (`knowledge-data.ts`), and the pages of a source ([below](#the-pages-of-a-source)). Files come with #661.

- **„Wissen“** (#666, `knowledge-section.tsx`) is the one section on the page of a system or module, in the order in which its parts can be trusted: documents about it (`documentsAbout` of views, so the card above leaves them out), those of its steps, sources. Each part
  stands only where it exists; without any the section is there for whoever may name a source, but not in Management mode. The server's list has the sources of a system's modules and of a module's system as well; those come last and name their place, and only the own ones count for the limits.
  `#knowledge` leads to the section (`useArrival`: the router scrolls last, so an effect alone would lose; a section that comes later does it itself, unless the person has gone on). `step-knowledge.tsx` is the way there from „Anleitungen“ of a process: for the step the page marks, also before anybody has chosen one (#806): with the step's name above it, first or among the documents of that step, and only while the tab is seen it asks for sources. „Zu diesem Prozess gibt es keine Dokumente“ waits for the answer and stands only where there is no way either.
- **Who sees the sources:** readers once there is a source, whoever maintains sources (Experts, admins) always, with the sentence that new content waits for the
  container while that is not connected (`container` of the answer). Buttons only outside Management mode, on `main` and scenarios. A source hangs on the element's key, not on a version: every version shows
  what is stored today.
- **Never „übernehmen“ or „freigeben“:** a new state is „verwendet“ or „verworfen“, and every text from outside says whose it is in words (`origin.tsx`, #825): „Vom Hersteller · Version 7.2“, „Aus dem Internet“, „Von außerhalb“, „Interne Unterlage“, „Aus dem Datenbankschema“, never „nicht freigegeben“, which reads like a mistake somebody has to
  repair. „Gilt in Ihrem Unternehmen“ stands only at an approved document of the company (`documents/approval-mark.tsx`): on `main`, for its step as it is now, with its department and never a person.
- **Open questions** get a line of their own with the way into the dialog, because nothing can come in without the answers.
- **Saving goes step by step** (`saveSource`): name, facts, basis, AI. After a failure trying again goes on from what is stored, so nothing is named twice. An
  answer that did not change is not sent: it would carry today's day and another name.
- **Naming a source brings nothing in,** and the dialog says so: which button at the new source does, by its kind (`BRINGS_IN`), or that the container is missing. `required` of `Field` marks a field in words, `required` of the control says it to a screen reader.
- **Long dialogs here have one scroll bar:** `LONG_DIALOG` and `LONG_DIALOG_BODY` of `dialog-parts.tsx`, which say why. jsdom shows none of it: `e2e/writes/knowledge-files.spec.ts` looks.
- **A prepared state** is used with what the person saw (`changedAt`, `live`); after a 409 the list is loaded again and the question goes, since
  it was about something else; the message stands in the card, where it stays. Somebody else's
  upload can be refused, not looked into.
- **The numbers of its report are buttons** (`knowledge-changes.tsx`, #805) that open the list of the pages behind them; those that fall away lead into the state in use. Plain text while pages come in and in the first state of a source, which has nothing to compare with. The sentence is a `Trans`: `knowledgeReport`
  of `e2e/support/texts.ts` says how it reads on the page. The table of contents says „Neu“ and „Geändert“ in words (`change` of the server's answer).
- **The tables of a dictionary** (#666: `dictionary-page.tsx`, `dictionary-data.ts`) are drawn by the route of the source as well, so what is typed into the search stays on the way back from a table; it is sent by `POST` and stands in no address. Only in Expert mode anything is asked for. Never write that a name does not exist: the
  list need not be complete. `described` with more than one `found`: the model's table fits several of the **list**; all are named, and no column is told. While a search runs (`isSearching`) the page says nothing about the new text, and below three letters only whole names were looked for. Half a prepared list (`filling`) is not shown.
- **Reading it again** (#663: `site-updates.tsx`): the card asks for `knowledgeUpdates` of a wiki in use. Beside a prepared state no button can start anything, but the schedule stays. Why an update was held stands at the prepared state (`HeldUpdate`); under another
  licence `UseWithBasis` takes the place of the short question and suggests nothing.
- **Reading a site** (#662: `site-reading.tsx`, `site-dialog.tsx`, `site-data.ts`): offered on a source of the kind „Wiki“ with both answers and no open state. The dialog looks first and starts what was looked at; another address or
  wish needs another look. Of a MediaWiki over its interface it shows what there is to choose (`media-wiki-choice.tsx`); a translation is never ticked by itself, nor that the licence of the wiki covers its pictures. More than ten areas or translations are one line that says what is chosen and opens (`Choices`), never a list that scrolls in the window that scrolls. Every end of a site has its sentence (`knowledge.site.closed`), some failures one that helps an admin (`FAILURES`), and the zip is named only where it is a way. While pages are read the progress is asked
  for every 5 s and the state's numbers go along.
- **A source whose system is gone** has no page to stand on: `homeless-source.tsx` moves or deletes it in [„Zu erledigen“](what-waits.md).
- **The data dictionary** (`dictionary.tsx`, #664): the kind „Datenlexikon“ is offered on a system without one. Its card has „Liste einlesen“ while the container is connected and nothing is prepared; the dialog
  asks both questions again (`questions.tsx`, shared with the naming) with the last answers filled in, because they are confirmed for this very file. A file that broke off is sent up to three times from the page, which
  still has it. While something is `filling` the list asks again every 3 s. The tables themselves are read with #666.
- **Files** (`files.tsx`, `file-queue.ts`, #661): the dialog opens the prepared state, and the queue sends the files one after the other. **The queue lives outside React,** one for each source: somebody may read on in the app while it works, and only closing the tab ends it
  (`beforeunload` asks). It holds the `File` objects, which nobody else has, so everything that sends a file again first asks whether this page still has it, and else lets the person choose it. It asks the server for the state of the files between two of them and
  never believes its own memory. The list of sources and that of the files are loaded apart; `useSameAge` loads the older one again, and „Neuen Stand verwenden“ waits until both speak of the same moment.
  Files in use (`inUse`) are ticked to stay (`stay` in the request); one that is chosen anew loses its tick by its name. When nothing is chosen and all stay, there is nothing to do and the dialog says so. The answers are those of the source, so new ones hold for the files that stay, too: when they differ from those these were confirmed with, the question before using the state names the old ones (`AnswersChange`). The question is asked with the `answers` of the state and sends the very same (#943): after `knowledge_answers_changed` it stays open, shows the new ones and says which one was changed, from what to what (`ChangedAnswers`). A new edition does not change the version of the source, and the question says so (`VersionStays`).
- **Correcting a file in use** (`ConfirmedFiles`, #803) needs no container. The list shows the words of `inUse`, not those of the day of the confirmation. After a `conflict` the dialog keeps what was typed, shows what somebody else has written, and only then sends that as `was`; when another edition has taken the place of the file, it saves nothing.
- **When the list of files does not come,** the queue asks again after `LIST_PAUSES` and is then `stuck`: the page says so and a click goes on (`goOn`). What the server refuses is not asked for again. Files are handed to the queue with the prepared state that was on the screen (`prepared`):
  another one that has files of the same name never gets them, and the page says why it asks for them again (`isOther`).
- **After every answer it waited for the queue looks again** (`isStill`, `changes`, #901): a file may have been left out, another one of its name chosen, or the queue stopped while the answer was on its way. Leaving out makes a new entry, so nothing begun with the old one goes on. A file of a name the page
  has already, unless it is the very same one, is sent in place of the first, also when that one was read. Until it is sent it is `pending`, and its row says that it waits. What the person saw when they asked (`leftOut`) goes along with each request for a place, never what the newest list says: or a click from before would bring back what was left out in another window; and a `conflict` is no mistake: the list is asked again. Whatever changes the queue after an answer hangs on the mutation itself, never beside `mutate`.
- **The request to keep the page open** stands only while something is sent, read or tried again. A file the server refused (`problems`) goes nowhere by itself: its line names what helps, another file of that name, sending it once more or leaving it out.
- **A failed reload keeps the list** and the dialog somebody is writing in.
- Tests: `test/knowledge-sources.test.tsx`, `test/knowledge-site.test.tsx`, `test/knowledge-dictionary.test.tsx`; the other tests get an empty list from `test/helpers.tsx`.

## The search

`knowledge-search.tsx` (the field at the top of „Wissen“ and its results), `hits.tsx` (one hit; „Wissen zu Systemen“ on „Anleitungen“), `knowledge-command.tsx` (the same in the palette), `search-data.ts` (what is asked, and when). The server's side: [knowledge-search](../../server/notes/knowledge-search.md).

- **Documents are those of the open version:** on `main` the layer `documents` of `searchKnowledge`, everywhere else `searchDocuments` in that version, over the documents „Wissen“ shows. A document of `main` is never asked for there. Sources are the install's, so the
  search takes the open version as `ref` and leaves out systems and modules it lacks (`hitsHere` does it once more, for a model that changed a moment ago).
- **No word in an address:** what is typed stands in the body, and in `knowledgeQuery` of the history's entry, for „Zurück“ and for the way from „Anleitungen“ and the palette. The entry is written when somebody pauses, without the router's scroll to `#knowledge`.
- **Never „nichts gefunden“** while the sources load, the index is made (`complete: false`, asked again every 3 s) or the answer is one to other words.
- **By meaning** (`by`, `weak`, #665): `weak` is a hint and no verdict. On the demo company 4 of 7 right English pages carried it, so a weak hit is never hidden, moved or put behind a click: it stands where the server puts it and says „Passt vielleicht nur lose“. When all are weak, the line
  above says that there may be nothing. Only the palette leaves them out below three words, or it would show something for every name. The field wakes the model when it gets the focus (`useWakeKnowledgeSearch`, at most once in five minutes), and so does that of „Anleitungen“. After `by: "words"` the page never asks again by itself.
- **By words a question finds no page in another language,** and the hits do not show it: so the line above them names the languages of the sources that have none (`useOtherLanguages`). By meaning only when there is nothing at all.
- **A search that went by words although the install searches by meaning** says so (`WordsOnly`, `withoutMeaning`), here and on „Anleitungen“, not in the palette, which shows hits only. It is read out by `aria-live`, not `role="status"`: the page has one status, how much was found. `late`: with a button that asks again, in place of the languages. `busy`: a file is
  being read, which takes longer, so without a button and with the languages.
- **While somebody searches the parts of the section are hidden, not taken away,** so a dialog or a running reading in them goes on.
- **The page never gets shorter meanwhile** (`kept-room.ts`, #807, at most one window below the field, and after the search until the page can do without it; the room is around the card, never white space in it): else a short page got shorter than the window, and the browser moved it under the field at the first letter. `e2e/knowledge-search-place.spec.ts` checks it.
- **The way to the passage** is `?at=`, the number of a heading (`documents/arrive-at-heading.ts`), for pages and documents alike. The server counts the lines of the
  text (`numberedHeadings` of `packages/markdown` counts the same), the page finds the drawn heading by its words, since it may draw one more or less. Each way there counts (`useHeadingToReach`), also one to the page that is open.
- **The two groups elsewhere wait for nothing and nobody waits for them:** a request of their own beside that of the documents, shown only with a hit, so an install without a source sees none.
- **A visitor of the public demo** searches the tables through `searchKnowledge` too, since that is a route they may call (ADR-0037); it gives nothing without a word, so they are told to type.
- Tests: `test/knowledge-search.test.tsx`.

## The pages of a source

`/r/$ref/e/knowledge/$source` and below it `/$page` (#666): `knowledge-page.tsx`, the tree in `knowledge-tree.tsx`.

- **The address holds the ids of source and page and no system,** so it survives an update, a rename and a move. That is why the page asks `knowledgeSource` by id and not the
  list of an element. **Never put the system into it:** AI clients and reports of readers will carry it (#667).
- **The route of the source draws the page too;** the one of the page renders nothing. So the tree stays as it was opened from page to page.
- **Foreign text:** `MarkdownView` of the documents, never HTML. `page:` links are read only here (`pageLinks` of the worker) and become links only for a place in `links`, which says the address of the page there, else their label stays as text.
  Pictures come with the address the server gives, below the source; `GET /pictures/:hash` does not know them.
- **Whose text it is stands in one line at the top of the card and stays there** (`WhoseWord`, #802): a hit opens the page far below its top. No second mark beside the title. It is one line high whatever the version is called, and everything in the card has a scroll margin of that height, so neither a heading
  nor a link with the focus goes below it. It is no live region: the heading somebody arrives at names it as its description; without one the text does.
- **The band above the text** says what ADR-0053 §7 asks for, in words. A new kind of loss or of an unread page (`KNOWLEDGE_LOST_CODES`, `KNOWLEDGE_UNREAD_CODES`) needs its text in `knowledge.page.lost` or `.unreadReason`; the
  types ask for it. Never „Stand“ for a date: the words are in `knowledge.date`, and `knowledgeDateWords` says which; the server says whether a page is `outdated`.
- **The tree** loads a level when it is opened, 200 pages at a time. A page that is not among those loaded stands below them on its own (`apart`), instead of loading up to it. It moves its own scroll box, never the
  window. A single page at the top is the file itself and opens unfolded. Nested lists with buttons, as the catalog tree, and a way past it for the keyboard.
- **A page that is gone meanwhile does not stay on the screen** from the cache: somebody may have taken it out for a name or a secret. The tree is loaded again then, too, and the note after taking one out names no title. What follows on taking one out hangs on the mutation itself (`onRemoved`), not beside `mutate`: TanStack drops that once the button is gone.
- **The question before taking one out** differs by kind: a page of a file is told again by its text only (server note), so it does not promise that nothing comes back.
- **An old address** says since when its page is gone (`knowledge_page_gone`), one that never was only that there is none. Neither says why.
- **`?prepared=true`** shows the state nobody has decided on, to whom the server shows it; its links stay in it. Anybody else gets what a wrong address gets: neither a word that something is prepared nor a request for it. How far it is (`usePreparedProgress`, #804): „wird gerade noch vorbereitet“ only while a file is read or pages are fetched; files keep
  the status `filling` until they are used, so it does not tell. A site that was stopped says „Unvollständig“; files nobody has sent are neither growing nor ready. When a reading ends or a file is through, the open levels of the tree are loaded again (`useGrownTree`, #860), not with each page: a level may have thousands. While files are still to be sent the page asks every 10 s, since another tab may send them; TanStack asks nothing in a tab nobody looks at.
- **On a phone** only the three sentences, the date and the original stand above the text; the other facts wait behind „Angaben zur Quelle“. The tree goes with the page chosen in it, and the focus with neither: it moves to the new page. Only a real browser shows this (`checkVisibility`; jsdom hides nothing).
- Below `demo/*` it asks for nothing: no source belongs to the demo company.
- Tests: `test/knowledge-page.test.tsx`. `e2e/writes/knowledge-site.spec.ts` and `knowledge-files.spec.ts` open one that the container has read.
