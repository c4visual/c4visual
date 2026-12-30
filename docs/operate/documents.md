# Documents and their pictures

<p class="lead">For admins: what to settle before the first work instructions come in, where their texts and pictures lie, and how people read them at a shared terminal.</p>

Work instructions, test cases and system guides are texts in git and pictures in the database. How teams bring them in is in
[Bring your work instructions in](../use/work-instructions.md).

::: warning Do you upgrade from 0.6.0 or earlier?
Three things start with the upgrade, and none has a switch: key users approve the documents of their department, every reader can report
a mistake without a name, and C4visual keeps who wrote and who confirmed a text. *Before* you upgrade, check who has the role key
user, and tell the works council. As soon as the new version runs, enter under **Administration → Reports** where readers get help. Which
mails start is in [Email notifications](email-notifications.md#what-changes-with-release-061).
:::

## Before the first import



| Settle | With whom | Why |
|---|---|---|
| A key user for every department with documents | Departments, IT | Without one nobody can approve its texts, see [below](#who-can-approve-a-text) |
| Names under the texts, and what readers report | Works council, data protection | See [below](#who-approved-a-text-is-visible-to-everyone) |
| Where readers get help at once | IT hotline, departments | A report gets no reply: [Help for readers](customization.md#help-for-readers) |
| Which documents stay in document control | Quality management | See [below](#what-stays-in-document-control) |
| Who is warned about processes without a work instruction | Departments, IT | By default departments that have one already: [the setting](customization.md#warnings-about-missing-work-instructions) |
| Room for the pictures | IT operations | The database and each of its dumps grow with them |
| Who looks after which documents | Departments, IT | [Who looks after what](../getting-started/rollout.md#who-looks-after-what) |

### Who can approve a text

| The text belongs to | Who approves it | What stands above it |
|---|---|---|
| A department with a key user | Its key users, also their own texts | **Approved by … on …** |
| A department without a key user | Nobody. An Expert accepts it and confirms it | **Taken over by … on …** |
| The catalog: a guide to a system | Experts and admins | **Approved by … on …** |

So give each department that has documents at least one key user, better two for holidays: the role *key user* with
that department ([Plan roles and departments](sign-in.md#plan-roles-and-departments)). There is no role of its own for
approving. Whoever has the role may write *and* approve; whoever should not approve must not have it. An Expert can accept any text, but in the name of the department only a key user approves.

Key users see what waits for them under **To do** in **My area**. With email set up they also get a mail
when a text waits, and a summary on Mondays
([who gets which mail, and when the first one comes](email-notifications.md#what-changes-with-release-061)).

If the list says that not everything in a version can be read just now, the server tries again by itself. If it stays like this, `docker compose logs c4visual` has the
reason in the lines `texts of a version not looked up` and `open reader reports of a version not looked up`.

### Who approved a text is visible to everyone

Every document shows and prints **the name of the person** who approved its text or took it over, with the date.
Everybody who can sign in and read the model sees it, and it stays when the person has left the company. It says who
stands behind a text, and it cannot be switched off.

**Approved by … on …** stands there when a key user of the department accepted the text. Key users accept a proposal that
changes nothing but documents of their own department, also one they wrote themselves; C4visual then keeps both names.
**Taken over by … on …** carries the name of an Expert: the text is in, but the department has not said that it is
right. Most texts from before version 0.6.1 read like this, because only Experts and admins accepted changes then.
**Last confirmed by … on …** names who said last that a text still holds after its step had changed
([Confirm that an instruction still holds](../use/keep-your-department-current.md#confirm-that-an-instruction-still-holds)).

Have a word with the works council *before* the first import, and name the purpose: a reader must know who stands
behind an instruction. C4visual keeps these names and dates for good:

- who *wrote* a text (from version 0.6.1 on) and who *approved* it or took it over, for every version;
- who *confirmed* with **Still valid** that a text holds, and when. The page shows the last confirmation.

They show who worked on which text on which day. Agree that nobody uses them to judge a person's work. C4visual counts nothing
per person and keeps no list of who read a document ([Security overview](security.md#what-is-stored-where)).

### Readers report mistakes without their name

With **Wrong or missing?** everybody who can read says that a text is wrong or lacking. Speak about this with the works council too.

| Stored | Not stored |
|---|---|
| The text of the report and whether something is wrong or missing | The name of the reader, or anything that leads to it |
| The place and the version that was read | The time |
| The day | Who settled, dismissed or passed the report on |

**People may still guess who it was**: from the words, or because only three people work with this instruction. The server's log also names who opened which page and when, so an
admin who watches could work it out ([In a report of a reader](running.md#in-a-report-of-a-reader)). Say so openly when you introduce it.
The department's key users and all Experts and admins read the text; everybody else sees only that a report is open. A closed report is
deleted after 90 days; older backups of the database still hold it. When somebody deletes a report for good, the audit log keeps who did it, but
not the text.

### What stays in document control

C4visual has versions and approvals, but it is **no controlled document system**: no document numbers, no expiry dates, no
read confirmations, no training records, no electronic signatures. Where a standard, a customer or an authority
asks for these, the document stays in the system you have for it, and C4visual links it.

## Names in texts and pictures

| | A text | A picture |
|---|---|---|
| Where it lies | In git, with every version | In the database, once per content |
| Delete it for good | Not possible: git keeps its history, and so do clones and the mirror | **Administration → Pictures**, „Delete for good“; the same picture is then refused |
| Old backups | Hold it | Hold it until they are rotated out |

- Write *roles, not names* into texts: the purchasing manager, not a person. The import reminds people of this before they
  send.
- Take screenshots in a *test system* or with made-up data. C4visual removes the place, the device and the author from a
  picture file, but not what the picture shows.
- Word files that are being brought in are kept for 24 hours at most, for that person only.

What to do when somebody asks for the deletion of their data is in
[Personal data](running.md#personal-data).

## Pictures and their limits

The largest single picture (10 MB) and all of them together (2000 MB) are two settings:
[Pictures of documents](customization.md#pictures-of-documents). **Administration → Pictures** shows how full the store is
and lets you delete pictures that no document names today, not in an archived scenario either (it can be restored), and that
were last uploaded at least 30 days ago. An older version of a text can then lack its pictures. A typical screenshot takes 50 to 300 KB, so 2000 MB hold
several thousand.

When the store is full, new pictures are refused and everything else goes on.

The pictures of [knowledge sources](customization.md#knowledge-sources) have a limit (3000 MB) and lists of their own: choose „Knowledge sources“ at the top of the
page. They do not count against the 2000 MB, but the database and its dumps grow with them, too.

## The archive of the documents, beside the backup

An Expert downloads all documents of a version with their pictures: Architecture, „Export catalog“, „Documents with
pictures (.zip)“. Inside are text files (`.md`)
with the pictures beside them, which open without C4visual.

- *Good for:* reading during an outage, handing over a state to an auditor, keeping the state of a go-live.
- *No replacement for the backup:* it holds no history, no approvals, no processes and no knowledge sources, and cannot be brought in again. The
  [backup](backup.md) needs both halves, the repository and the database: without the database the texts come back
  without their pictures and without who approved them.

To have instructions at hand during an outage, download the archive once a month and put it where the shift leaders
can reach it.

## A read-only account for a shared terminal

At a terminal in the warehouse or on the shop floor nobody signs in for one glance at an instruction. Give the terminal an account of its
own:

1. Create it with the role *Viewer* and nothing else, one per terminal, for example `terminal-warehouse`. With
   [local accounts](sign-in.md#without-a-company-login) in „Create account“, with a company login as an ordinary account in
   the group for viewers.
2. Sign in once at the terminal, open „Instructions“, choose the department and set this page as the start page of the
   browser. The browser remembers the choice.
3. A sign-in lasts 12 hours. For a terminal you may want a longer one: [Sessions](customization.md#sessions). The
   setting holds for everybody, so weigh it against the shared office computers.

::: warning What a viewer can do
A viewer changes nothing in the model, but reads *all* of it, and may write comments on processes, which then carry the
name of the terminal. Reports with **Wrong or missing?** carry no name, so the terminal is a good place for them. Lock the browser to the address of C4visual (kiosk mode), and use the account nowhere else.
:::

A printout needs no terminal: its QR code opens the version valid today on any phone that can reach C4visual and whose
owner signs in.
