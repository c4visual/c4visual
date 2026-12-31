# Knowledge about your systems

<p class="lead">For IT, as Experts: which manuals, wikis and lists of tables are worth bringing in, what to clear before you copy them, and what is better written by yourselves.</p>

Somebody is stuck in a mask of the ERP. The vendor has described it, but nobody finds the page. So C4visual can hold what others wrote about a system beside the
company's own documents: as a **knowledge source** („Wissensquelle“) of the system or of one of its modules.

| What | Where it comes from | How far it counts |
|---|---|---|
| Your own documents | Your departments and IT write and approve them in C4visual | They come first, always |
| Data dictionary („Datenlexikon“) | The list of tables and columns from the system's database | Says what the database has, not what it means for you |
| Knowledge sources | The vendor's manual, a wiki, files | Describes the standard, not your adaptations. Every page says whose it is, and that your own instruction comes first |

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it where it helps.

You only want to read and search what is there already? Then go straight to [Where everybody finds this](#where-everybody-finds-this). Everything before that is for those who bring knowledge in.

## What fits which system

| You have | Take | Notes |
|---|---|---|
| A wiki or an online help of the vendor that everybody can open | the kind „Wiki“ | An admin has to allow its host first |
| A wiki behind a login, or in your own network | the kind „Files“, with a zip of its pages | C4visual never signs in anywhere and reads nothing from your own network |
| Manuals, release notes, training slides | the kind „Files“ | One source per product and version, so that a new edition replaces the right one |
| The database of an ERP, CRM or MES with cryptic names | the kind „Data dictionary“ | One per system |
| A page of your own that explains what is special in your company | no source: [a guide to the system](../use/write-instructions.md) | [What you write yourselves](#what-you-write-yourselves) |

Start with one system people ask about often. Put a source on a **module** when it is about that module only. The data dictionary always belongs to the system.

## Before you copy

**A page that anybody can read may still not be copied.** Whoever wrote it decides about copies. So clear this first:

1. **Look for a licence** on the page or in the footer of the site, for example a Creative Commons licence, and read what it asks for.
2. **No licence? Look into the contract** with the vendor: may you keep copies of the documentation, for whom, and for how long?
3. **Nothing there? Ask the publisher,** and keep the answer. A short email with a yes is enough for the field „Which one exactly?“.
4. **Look for personal data.** Names, phone numbers and pictures of people are often in training slides and in tickets. C4visual leaves out authors, comments and properties of files, but not a
   name in the middle of a text.
5. **Take out what nobody may read,** and do it before, in the file itself. A black or coloured bar or a blurred name is not enough: C4visual blacks nothing out, and the text below can [come out all the same](#bring-in-files).
6. **Remember who can read it:** everybody who signs in to C4visual. There is no source for some people only.

Before the first content comes in, C4visual asks two questions and keeps who answered them and when:

| Question | What it means |
|---|---|
| „On what basis may the company keep a copy?“ | A licence, a contract, a written consent or a document of your own, and which one exactly. For the list of tables there is „Extract of our own database“ too; the contract with the vendor can also cover the names and descriptions of its tables |
| „May excerpts go to an AI?“ | **No until you say yes.** With a no, only people read the source, in the app. A yes covers the AI programs of people that are [connected over MCP](expert-tools.md#knowledge-about-the-systems), every API token, and C4visual's own AI, which so far gets nothing from knowledge sources. What has been read cannot be called back |

::: warning No legal advice
C4visual asks these questions, but it does not check the answers. When you are not sure, ask whoever looks after contracts and data protection in your company.
:::

## Create a source

1. Switch to **Key user** or **Expert** mode at the top: in **Management** mode, where an admin begins, the button is missing. Then open the page of the system or module and choose „Add a knowledge source“ („Wissensquelle anlegen“).
2. Name it so that people recognise it, choose the kind, and say who published it, which version of the product it covers and in which language it is. A version nobody knows is shown as „Unknown“; that is better
   than a guess.
3. Answer the two questions; without them the source cannot be saved. For files and lists of tables they are asked again at each upload, with your last answers filled in. The new answers hold
   for the whole source once you use the new state; a no on AI holds at once.
4. Bring in the content, as described below for each kind.
5. **Look before you use it.** What comes in is a prepared state. One read from a wiki is seen by all Experts and admins and waits 30 days for a decision. What you uploaded, files or a list of tables, is opened **only by you, and is deleted 24 hours after the last change** when you have not decided. Other Experts and admins see that there is a new state, and can refuse it. Admins can also see its pictures, under Administration → „Pictures“. The card says how many pages are new, changed and gone, and **a click on a number shows exactly these pages**; the table of contents of the new state then says „New“ („Neu“) or „Changed“ („Geändert“) beside them, and at a folder how many such pages are in it: „inside: 5 changed, 2 new“ („darin 5 geändert, 2 neu“). On a changed page, „What has changed“ („Was sich geändert hat“) shows the difference to the page so far: new words are underlined, removed ones struck through. „Look at the prepared pages“ („Vorbereitete Seiten ansehen“) opens them, for a list „Look at the prepared tables“ („Vorbereitete Tabellen ansehen“). Then
   „Use the new state“ („Neuen Stand verwenden“) or „Refuse the new state“ („Neuen Stand verwerfen“).

Bringing in content needs the [knowledge container](../operate/knowledge-container.md). Reading what is there does not.

## Read a wiki on the internet

You need a host that an admin has [allowed](../operate/knowledge-container.md#read-a-wiki-on-the-internet).

1. On the card of the source choose „Read pages from the internet“ („Seiten aus dem Internet lesen“) and enter the address of a start page. **What is read is that page and everything in its folder**, without addresses that have a
   question mark. So take the address of the part you need, not of the whole site.
   **A MediaWiki** gives all its articles, wherever you begin. When it lets programs ask its interface, you choose its areas (name spaces) and translations before the start. Otherwise its articles are read page by page, without talk pages and translations.
2. „Look at the site“ („Website ansehen“) asks the site first: how many pages its map names, how long that takes, which licence it names, and whether it allows reading at all.
3. „Start reading“ („Lesen starten“). It goes on in the background and survives restarts: 10,000 pages take three hours or more. „Stop reading“ („Lesen anhalten“) and „Go on reading“ („Weiterlesen“) stand on the card.

**Pictures come along only if you ask for them.** Clear the rights to them first; they can have their own. Of a MediaWiki that is asked over its interface each picture has its own licence below it, as a link to its page in the wiki, where its maker is named.
Pictures without a licence are left out, unless you say before the start that the licence of the wiki covers them too; those the wiki marks as not free always are. Each page says how many are missing and why. On any other site nobody can see the rights to a
single picture. Pictures often lie on another host: „Look at the site“ names those an admin has not allowed.

When the site forbids it, there is no way around it here. A zip of the pages is the way, if your company may have them.

### Reading a wiki again

Once a wiki is in use, the source has **Update now**, and for a MediaWiki **Read everything again** as well. You need the second one when a template has changed: no number of an article changes with it, so an update does not notice.
Every update asks for the **licences of the pictures** of a MediaWiki. One that has changed stands below the picture afterwards. When the wiki does not call a picture free any more, or names no licence for it any more, it is left out, and the source says on which pages. When the article cannot be read at that moment, its old text and its other pictures stay.
**Update by itself** is **Never** until an Expert chooses **Weekly** or **Monthly**. Before each update the hosts allowed then count, and what the site's `robots.txt` says then.

A finished update is used by itself. It waits for an Expert

- when it did not come to its end,
- when it has fewer than half as many pages as before,
- when the site names another licence, or none any more; then the question on the basis of the copy is asked again, too,
- when there may be a page among them that was removed for good before, for example because the wiki has moved,
- when somebody has said meanwhile that the original does not exist any more.

When you read the site again with **Read pages from the internet** and it names another licence by now, or none any more, the basis of the copy is asked for as well before the new state is used.

When an update is due while the knowledge container is off, its host is no longer allowed, another site is being read or a prepared state is open, it waits and runs once afterwards. What waits for an Expert stands at „Review“ under **To do**, also a site that has not been read to its end.
That entry stays until somebody acts or an update succeeds.

## Bring in files

PDF, PowerPoint (`.pptx`), Word (`.docx`) or a zip file with HTML or Markdown pages, for example a saved wiki. How many and how large they may be stands in [Limits and disk space](../operate/customization.md#knowledge-sources).

::: danger What nobody may read has to be out of the file before
**Never rely on C4visual to black something out.** It does not find every covered place. Only in PDF and PowerPoint does it leave out text below a bar, and there only as far as it can tell: on a scanned page names can still come out as text, above all short names and numbers that are only blurred or pixelated, and whatever a bar does not cover completely.
**From PowerPoint a text comes along as a whole when the bar covers only a part of its box, or when a picture or a thick line lies over it. A picture comes along as a whole, too, with what a bar on the slide covers in it.** The page says so then, but the name is there. **From Word everything below a bar or a picture comes along,** without a mark. **Text in the colour of its background,** such as white on white, comes along from Word and PowerPoint, too. The app says so when the colour was set at the text itself; when it comes from a style, or a picture or a shape may lie behind the text, it says nothing. And of a cropped picture the part that was cut off comes along, too.
This list is not complete: there are more ways to hide a text than any program knows.
Remove such places in the file itself before, with a program that really deletes them and does not just cover them. Check it: if the place can still be selected, copied or found by the search in the new file, it is still there.
:::

1. **Take the best version.** Best is the file the publisher saved as a PDF: headings and tables are often marked as such in it. A printout somebody scanned is made of pictures only.
2. **Only a scan?** C4visual recognises no text in pictures, and the search finds nothing in them. Let the program of your scanner or your PDF software recognise the text before, and bring in the new file.
3. Choose „Bring in files“ („Dateien einbringen“), then the files. Say who holds the rights to them, and answer the two questions from above for exactly these files. Files with other rights belong in a source of their own. Pictures come along unless you take the tick away from „Read pictures, too“ („Bilder mit einlesen“).
4. „Read“ („Einlesen“). Keep C4visual open until all are sent; you can go on reading in it. What is missing stands there as „Not sent yet“ afterwards, and you have 24 hours to choose it once more.
5. **Look at each file** before you choose „Use the new state“: are there names, faces, customer data or marks such as *confidential* in it? Headers and footers do not come along. C4visual counts them and says so when a mark such as *confidential* or *internal* stands in them, but does not find every one: look into the original for these as well. Correct title, version and edition under „Change details“.

If somebody changes one of these answers at the source before you use the new state, the newer one holds. „Use the new state“ then shows it and uses nothing until you have confirmed it.
Elsewhere, too, a window that was open for longer takes back nothing somebody else has said in the meantime: only what you changed yourself is saved. When both have changed the same, it says what held before and what holds now, and you decide once more. A no on AI always holds at once.

**A new edition:** choose „Bring in new files“ („Neue Dateien einbringen“). The files so far stand under „These files stay“. A new one of the same name replaces the old one. If it has another name, take the tick away from the old one. Before you use the state, it says which files fall away. In a zip a title of its own on every page helps, *Create a purchase order* and not *Part 3*: by it C4visual finds the page again in the new edition, and links to it stay right.
Your answers to the two questions then hold for the files that stay as well, also a yes on AI.
**When a file comes a second time,** because you have chosen another one of the same name or have it read again without pictures, the version that was read stays until the new one is read to its end. If the new one does not arrive or cannot be read, the file says why. While the new one still waits you cannot use the state, unless you choose „Keep the version that was read“ („Gelesene Fassung behalten“).
Title, version and edition of the old file do not come along: enter those of the new one under „Change details“ before you use the new state. **The version of the source stays until somebody changes it,** and stands on every page whose file names none of its own. If it is no longer right, change it afterwards under „Edit“ („Bearbeiten“).

**Overlooked something?** Title, version and edition can still be corrected when the file is already in use, without sending it again. On the card of the source, unfold the line that says who confirmed the files, and choose „Change details“ („Angaben ändern“) at the file.
Every Expert and admin can do that, and it holds at once for everybody: on the pages, in the search and for AI programs. Links to the pages stay right.

**The PDF says that copying is not allowed?** Then it is read only after you confirm for this file that a licence or a contract allows it all the same.

| Kind | What you should know |
|---|---|
| PowerPoint | One page per slide. **The notes come along,** and so do hidden slides, with a mark. Both often hold what was not meant for everybody |
| Word | One page per main chapter. Text boxes, footnotes and formulas are missing and are counted |
| Zip | The folders become the table of contents. PDF, PowerPoint and Word files in it are not read; choose these directly |
| `.ppt`, `.doc`, `.chm`, files with macros or a password | Are refused, and the app says how to save them |

### What comes out of a file

**What comes out of a PDF file.** Headings, lists, tables and pictures come from the marks the file has, otherwise from where the text stands. A table that is not certain stays as it is printed, line by line.
Where the order of the text on a page can be read in two ways, the page says so and names the place in the original. Text nobody sees on the page, such as a name below a black bar, is left out and counted where C4visual is certain. In doubt it stays, with a mark, and on a scanned page names that somebody made unreadable can still come out ([what has to be out of the file before](#bring-in-files)).
A scanned page comes as a picture; what a scanner has recognised stands below it and says that it may be wrong. For each file the app says how many pages have no text and what is missing. We tried
files from LibreOffice, browsers, TeX and several PDF programs, not files saved by Microsoft Office itself. A sheet whose table goes over the width of two pages stays split: the second page has values without
the names of their rows. C4visual marks that page when it is certain, so not for a table of up to three rows, and not when there was room left beside its first part.

**What comes out of the other files.**

- *PowerPoint* (`.pptx`): one page per slide with its title, texts, tables, pictures and notes. A slide that is hidden in the presentation is marked. What stands beside the slide is left out and counted. A cropped picture comes whole, and the app says so. A text whose box lies wholly below one rectangle or ellipse that lets nothing through is left out and counted. When it is covered only in part, by a picture, by a thick line, by another form or only for a while in the show, the whole text comes along, and the app says so: take out of the file before what nobody may read. Charts, drawings and formulas are missing, and the app says how many.
- *Word* (`.docx`): one page per main chapter. Text boxes, footnotes and formulas are missing and counted, hidden text too.
- *Zip* with HTML or Markdown pages and their pictures, such as a wiki saved as files: the folders become the table of contents, and links between the pages work. PDF, PowerPoint and Word files in it are not read; the app gives their number, and you choose them directly.

Headers and footers of PDF, PowerPoint and Word files are left out and counted, and the app says when a mark such as *confidential* stands in one. It does not find every such mark.

Older formats (`.ppt`, `.doc`, `.chm`) and files with macros are refused, and the app says how to save them.

### What the marks on the pages mean

A page rather shows less than something wrong. What is missing or uncertain stands with it, except page numbers. For Word it stands at the file as a whole, not at the single chapter:

| Mark | What it means |
|---|---|
| „The order of the text on this page is uncertain. Please look at the original: manual.pdf, page 12.“ | In the original the text stands in columns or boxes, and C4visual is not certain what comes first. Sentences may be mixed up. Or the page goes on beside another one, as a wide sheet does: then the names of its rows stand on an earlier page. The original counts |
| „1 page missing from the file“ | The file names this page and does not have it, or not what stands on it, so the file is damaged. The other pages are read. Get the file once more from where it came |
| „1 text unreadable“ | A part of the page could not be read: it is missing from the file or damaged, or its letters cannot be told from each other. The rest of the page is there. Look at the page in the original. If it is not whole there either, get the file once more from where it came |
| „2 tables as printed“ | Which value belongs to which column was not certain. So the lines stand as they are printed, with their gaps |
| „1 page only as a picture“ | A scanned page. You see it as a picture, and the search finds nothing in it, unless the next mark stands with it |
| „1 text recognised automatically“ | The text below the picture comes from a scanner, and the search finds it. Letters and numbers may be wrong; if in doubt, the picture counts |
| „1 cropped picture is there as a whole“ | The part that was cut off can be seen now, too. If nobody may see it, really cut the picture before, and bring the file in again |
| „1 picture is there as a whole, on the slide something lies over it“ | On the slide a shape covers a part of the picture, and here the picture is without it. Often it is only decoration. **Look whether something in it was meant to be covered:** if so, cover it in the picture itself, and bring the file in again |
| „1 text is there in full, in the original it may not be visible“ | On the slide a shape, a thick line, a table or a picture lies over the text or a part of it; in Word or on the slide the text has the colour of its background; in a PDF it was not certain whether it stands out from its ground or was made unreadable. Often it is harmless, such as a picture at its edge or a shadow. **Look whether something was meant to be covered there:** if so, delete it in the file and bring the file in again |
| „240 headers or footers left out“ | They stand on every page, on a slide or in Word, and do not come along. This stands at the file only, while you decide on the state. Page numbers alone are not counted |
| „240 headers or footers with a mark such as confidential or internal left out“ | **Find out for whom the file is meant** before you use the state. Only a few words in German and English are looked for: without this mark there may still be one, for example in a picture |
| „2 places with invisible text left out“ | Nobody sees them in the original, for example in a PDF white on white or below a bar, in PowerPoint beside the slide or wholly below a shape, in Word marked as hidden. **This is no proof that everything covered is gone, and text that a website hides only through its styling comes along** |

## The list of tables and columns

With it people find what is behind a cryptic field name, and Experts see where [the model and the database differ](import.md#all-tables-and-columns-of-a-system). Names, types, keys and descriptions only, never data.

1. **Choose the tables.** The tables of the modules you use and **all of your own** are enough. A large ERP has many times more, and they only make searching harder. The page says which databases and schemas were brought in, and a search without a hit says that the name is not in this list,
   not that it does not exist.
2. **Export them.** The [queries for the common databases](import.md#filter-queries) are in the import guide. Descriptions make the difference: when your ERP keeps them in tables of its own, join them to the query.
3. „Bring in a list“ („Liste einlesen“). A new list replaces the old one as a whole, after a preview.

## What you write yourselves

A vendor's page describes the standard. Write a [document of your own](../use/write-instructions.md) for everything that is different or decided in your company:

- **who may do what:** *The head of purchasing releases a supplier*, where the vendor writes *any buyer*;
- **messages people really get**, with what helps here and whom to ask;
- **settings and own programs** the vendor does not know;
- **the way around** a known error, until it is gone.

Never correct a page from outside: C4visual does not let you, because the next edition would bring the mistake back. Where the two say something different, your document stands first.

## Where everybody finds this

On the page of a system or module everything there is about it stands under **Knowledge**. The order is the one in which you can rely on it: first your company's own documents about the system, then the instructions and test cases of the steps that run in it,
last the knowledge sources, which others wrote. A system shows the sources of its modules as well, a module those of its system.

From your work you get there from a process: choose a step and open **Instructions**. Below them **Knowledge about …** leads to the step's system and says how many documents and sources there are. Until you choose a step, it is the one the page marks by itself.

The tables and columns of a data dictionary show in **Expert** mode. Search for a name, from three characters on also for a part of one or a word of a description. Beside each column stands the field your model stores in it. A name that is not in the list
need not be missing in the database: the list need not be complete. Experts and admins also open **Differences to the model** there.

When something on a page is wrong, choose „Wrong or missing?“ („Stimmt nicht oder fehlt?“). The report goes to the system, with title and address of the page in it already.

### How to see what applies

Texts by others say at every result and on every page whose they are. Your own documents stand above them:

| Mark | What it means |
|---|---|
| „Applies in your company“ („Gilt in Ihrem Unternehmen“) | A document of your company, approved for the step or system as it is today. Beside it stands which department approved it |
| „From the vendor“ („Vom Hersteller“) | Describes the standard. If your company has its own instruction for this, that one applies |
| „From the internet“ („Aus dem Internet“) | From a wiki that is not the vendor's |
| „From outside your company“ („Von außerhalb“) | A file by somebody else, not the vendor |
| „Internal document“ („Interne Unterlage“) | A file or wiki of your company that was brought in as a source. Nobody has approved it in C4visual |
| „From the database schema“ („Aus dem Datenbankschema“) | The list of tables and columns |

A document of your company without a mark is in use as well. Whether it is approved, and by whom, stands at the top of its page ([Read an instruction](../use/read-the-architecture.md#read-and-print-an-instruction)).

A source has its version beside it, when it is known. On the page of a source the mark stays at the top while you read, also when a result has led you into the middle of the text.

## Search it

At the top of **Knowledge** on the page of a system or module stands one search field for everything about it. The results come in the order in which you can trust them:

1. **Documents of the company**, always in the version you have open.
2. **Tables and columns**, in **Expert** mode only.
3. **Knowledge sources**. Each result says whose it is, for example „From the vendor · version 7.2“ ([the marks](#how-to-see-what-applies)), and names the source, the chapter and the page or slide it stands on, and when it was read or brought in.

A result opens the page at the chapter with the passage. When other systems have something for the same words, they are named below, and a click searches there.

**Instructions** and the search with Ctrl+K have a group **Knowledge about systems** below their own results. It names the systems first: a search inside one system finds the right page much more often than one over everything.

- **Words and their forms** it always finds: `order` in `orders` as well. Codes such as `ORD-REL` count most.
- **It also searches by meaning** when the install has the [knowledge container](../operate/knowledge-container.md#search-by-meaning). Then you can ask a whole question, and a German question finds an English page too. Some results then say „May fit only loosely“: your words are not there, and the meaning is not near. Have a look all the same, above all at pages in another language. When everything fits only loosely, there may be nothing about it. After a pause, or while a file is being read, a search may go by words only. A line above the results says so; after a pause „Search again“ („Noch einmal suchen“) helps. In a scenario or another version than `main` your own documents are searched by words only.
- **Without the container** a German word finds hardly any English page. Then search a source in another language with a word of that language.
- **It does not see what a page has only in a picture**, or what was not read. The page says so.
- **After a new state** the search is prepared for a moment. Until then it says that results may be missing, and they appear by themselves.
- **When nothing is found**, you can report what is missing right there.

C4visual does not store what you search for, and it stands in no address or log.

## Keep it in order

- **Who answers for it:** name a department or role in „Responsible in the company“ („Zuständig im Unternehmen“).
- **How old it is:** after the months you set, the pages say „Possibly out of date.“ („Möglicherweise veraltet.“). For files the edition counts, or the day they were brought in when nobody knows it; for a wiki the last reading. For a list of tables „To do“ reminds you to bring in a new one.
- **The original is gone:** tick it. The pages stay and say so.
- **A page that must go,** for a name or a secret in it: „Remove page for good“ („Seite endgültig entfernen“) on that page. It disappears at once from all sources of the system and its modules, and with it every page that has the same text. It does not come in again from this wiki, not under another title either. In another version or language of the wiki it is another page and stays when the text there is another one: look there. When the wiki moves, the prepared state names the page, and you decide. **With files look again after the next edition:** a page there with another
  text comes in again, and the new state names the place. Only the reference and a fingerprint of the text stay.
- **A whole source:** „Delete“ on its card. Nobody can read it from that moment on.
- **Backups made before still hold what you deleted,** until you rotate them out ([Backup](../operate/backup.md#take-a-backup)).

## Where next

- [Switch on the knowledge container](../operate/knowledge-container.md)
- [Limits and disk space](../operate/customization.md#knowledge-sources)
- [What an AI client reads of it](expert-tools.md#knowledge-about-the-systems) and [a helpdesk assistant of your own](../operate/helpdesk-assistant.md)
