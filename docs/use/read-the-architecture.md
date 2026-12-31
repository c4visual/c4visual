# Read the company architecture

<p class="lead">How to find your way around C4visual's views: the landscape, processes, master data and capabilities, the planned state and the findings. For management and everyone who reads along. You change nothing here.</p>

Every view is drawn from the same model. Nobody draws them by hand: when IT or a department
changes the model, every view shows the new state the next time you open it.

The pictures show the demo company Muster Antriebstechnik in **Management** mode and the light
theme; one that shows another mode says so. They show the German demo company, which exists in English, too:
what is called Materialstamm there is the Material master in the English one. They are taken from the app automatically, so they show
the current version.

## Find your way around

The navigation on the left leads to the main pages. Each answers one question:

| Page | Answers |
|---|---|
| **Landscape** | Which systems do we run, and how are they connected? |
| **Processes** | Which systems does a process use, and where is data passed on by hand? |
| **Instructions** | How is a step done, how is it tested, and what helps with a system's error messages? |
| **Master data** | Which system leads the customer, material or supplier data? |
| **KPIs** | What do we measure, and where does each number come from? |
| **Capabilities** | What must the company be able to do, and which systems carry it? |
| **Architecture** | Every element with its details, the interfaces and processes as tables, costs and contract dates |
| **Diagnostics** | What did C4visual find that deserves attention? |
| **Review** | Which changes have departments proposed? Everyone may read them; IT's Experts decide, for a department's documents its key users too. |

Everyone also sees **My area**: a department's roles, systems, processes and master data, for key
users their own department's. In **Expert** mode the **Editor** is added. Is one of the views missing? Your company may have
switched it off; an admin can switch it on again.

The bar along the top holds, from left to right: the version you are looking at (usually `main`
· **As-is**), the search field, the **View mode**, DE / EN, the theme and your initials. Your
initials show who you are signed in as and offer **Sign out**. The question mark beside a page's title opens the help for that page.

**Collapse menu** at the bottom of the navigation shrinks it to its icons, and **Expand menu**
brings the names back; <kbd>Ctrl B</kbd> (<kbd>⌘ B</kbd> on a Mac) does the same. Your browser
keeps the setting. In a narrow window, **Open navigation** in the top bar opens the links; choosing
one closes the menu again.

::: tip Share exactly what you see
Every page has its own address, and the address includes the version, filters and colouring. Copy
the link from your browser to show a colleague the same view. They see it as far as their role
allows.
:::

### What Architecture holds

**Architecture** lists every element with its details in the **Catalog**. Its **Overview** also
answers what is ending and what it costs:

- **Systems by lifecycle**: a phase opens the landscape with those systems.
- **Cost per year** of all systems, with how many of them state one.
- **Date hints**: support that has ended, and contracts whose last day to give notice is at most
  90 days away or has already passed.
- **Reporting** counts the KPIs and reports ([KPIs and where the numbers come from](kpis.md)).

Its tabs **Interfaces** and **Processes × systems** are tables, described
[below](#read-interfaces-and-processes-as-tables). In **Expert** mode the tab **Data sources**
lists the database tables ([Look up the database tables](kpis.md#look-up-the-database-tables)).

## Choose how much detail you see

The **View mode** at the top decides how much technical detail the views show. The page stays the
same; only the presentation changes.

| Mode | For | Shows |
|---|---|---|
| **Management** | Executives, heads of division | Departments, sites, systems, capabilities and the figures at a glance. No IDs, protocols or formats. |
| **Key user** | Departments | Their own processes, the systems and modules they use, the master data they maintain, what needs review |
| **Expert** | IT and architecture | Everything, down to components, interface details, IDs and the source in the files |

You start in your role's mode; viewers and admins start in **Management**. C4visual remembers
your choice for your account, also when you sign in in another browser.

In **Management** mode the labels on the lines of a diagram appear only while the pointer is on
a line or the line is selected. That keeps a large picture readable.

::: info The view mode is not a permission
What you may see and change is decided by your role on the server, the same in every mode.
Switching to **Expert** shows more detail, not more rights. **Management** mode leaves out the buttons for changing the
architecture, whatever your role; switch to **Key user** or **Expert** to see yours.
:::

## Start with the company landscape

**Landscape** opens the **Company landscape**, the starting point for everyone.

![The company landscape: the figures at a glance, the filters and the legend above the landscape diagram, grouped by level and coloured by lifecycle](../img/landscape-en.png "The company landscape, grouped by level and coloured by lifecycle.")

### See what stands out

The figures at a glance at the top count what the company runs and what needs attention:
**IT systems**, **Interfaces**, **Manual interfaces**, **Shadow IT to review**, **Manual
handovers** and **Direct OT access**.

A coloured number is a finding. The line below it says where it is; with many departments or
processes it names the first three and counts the rest, and resting the pointer on it shows all of
them. Click a figure to open the list behind it: the systems and interfaces under
**Architecture**, the shadow IT under **Review**, a finding in its view or in the
**Diagnostics**.

### Group the landscape

Three buttons above the diagram arrange it:

- **By level (ISA-95)** stacks the systems from **Level 4 · Business** (the ERP, for example)
  through **Level 3 · Operations** (the MES) down to **Levels 2–0 · Shop floor (OT)**. This is
  the boundary between IT and production.
- **By department** and **By site** show who uses which systems.

In **Management** mode the diagram starts as an overview: each group is one card that says what
it holds (*9 systems*) and the findings inside, and the numbers on the lines between the cards
count the interfaces. The small arrow before a group's name opens or closes it; **Expand all**
and **Collapse all** beside the filters do so for every group. In **Key user** and **Expert**
mode a landscape of up to 40 cards starts expanded, and so does a filtered landscape in every
mode.

### Filter and colour

**Filters** above the diagram narrow it by **Site**, **Department**, **Category**, **Tag**,
**Origin** (**Catalog only** or **Local only (shadow IT)**) and, where IT recorded them,
**Lifecycle** and **Criticality**. Choose **Phasing out** under lifecycle to see which systems are
on their way out. The button counts the active filters, the chips beside it remove one at a time,
and **Reset filters** shows everything again. Filters stay while you drill down.

**Colour by** colours the systems by **Lifecycle** (the default), **Criticality**, **Hosting** or
**Strategy**, and by any other property IT has given an order. Every coloured card also states
its value in words, the **Legend** lists the values, and a closed group names the highest value
inside with its count. **Standard** shows the plain cards; a link you copy then opens them plain
too.

The built-in colours:

| Colour by | Colours |
|---|---|
| **Lifecycle** | Planned blue, Active green, Phasing out amber, End of life grey |
| **Criticality** | From green (low) through amber and orange to red (critical) |
| **Hosting** | Cool hues, one per value |
| **Strategy** | Keep blue, Invest green, Migrate amber, Retire red |

A value that is not set stays grey. When your admin has saved colour profiles, **Colour profile**
beside it picks one, for example a profile that shows SaaS in red. Your choice stays with your
account; until you pick one, and again after you pick the entry marked as the company default,
the company default applies, also when your admin changes it later. Exports from the app use the
same colours.

### Open a system

1. *Click a system* to see its details beside the diagram, on its right: **Usage**, **Findings**,
   the button **System context** and the link **All details**. They stay in view while you scroll
   down the page; in a narrow window they stand below the diagram. **Close details** or
   <kbd>Esc</kbd> closes them again.
2. Where IT recorded them, **Operations and portfolio** shows the system's **Lifecycle**,
   **Criticality**, **Hosting**, **Business owner**, **IT owner**, **Vendor support until**,
   **Contract end**, **Notice period (months)**, **Cost per year**, **Number of users** and
   **Strategy** (keep, invest, migrate or retire). When vendor support has ended for a system that
   processes still use, or the last day to give notice for a contract comes near, **Findings** says
   so.
3. *Click a line* between two systems, also a line of a closed group, to see the interfaces behind
   it, each with its direction, data, kind and findings. An interface's name opens its page, and
   **Show this pair in the interface list** opens the interface table for the two systems.
4. **Show neighbourhood** in a system's details keeps only that system, everything one line away
   and their groups; **2 steps** widens it. The line above the diagram says how many cards are
   hidden; **Show all** brings the whole landscape back. Filters, colours and closed groups stay.

**All details** opens the system's page. Below its details, **What depends on this system?**
lists what still hangs on it; [See what depends on a system](kpis.md#see-what-depends-on-a-system)
explains it. Between the two, **Knowledge** has everything there is to read about the system: the guides to it, under **Instructions
for the steps in this system** the work instructions and test cases of every step that runs in it, and the knowledge sources, which
others wrote, each with its origin: **From the vendor**, for example. The field at its top searches all of it at once
([Search it](../model/knowledge-sources.md#search-it)). Where there is nothing about a system, readers do not see **Knowledge**. In a process, open **Instructions**: the link **Knowledge about …** below
them leads from the marked step to this place.

![Knowledge on the page of the ERP: a field to search, the company's guide to known error messages, the instructions for the steps in it, and below them the list of tables and the vendor's wiki, each marked with where it comes from](../img/system-knowledge-en.png "Knowledge about the ERP. Your company's own documents come first.")

Dashed cards marked **local (shadow IT)** are tools a department runs on its own, such as an Excel
list. IT reviews them. The **Legend** explains the colours and lines; click **Legend** to hide
its entries or show them again, and your browser remembers the choice for every diagram.

### Drill down

The arrow button on a card or a group (*Open ERP*) opens the next level, as a double-click does.
The line under the diagram says so: **Click: details · arrow or double-click: open**.

- A system opens its **System context**: the system in the middle, its neighbours above and below
  it, each line on the side that faces its neighbour, and which master data it leads or reads. A
  system with very many lines, often the ERP, is drawn in layers instead, and in a large company
  the groups around it start closed. Several interfaces between the same two boxes are one line
  with their number; click it for the names.
- **Level** switches between **Context** and **Modules**, in **Expert** mode also **Containers**.
- A department or site opens only its part of the landscape.
- When a system leads many master data objects, usually the ERP, they appear as one card, such as
  **Leads 9 master data objects**. Its arrow opens the **Data ownership matrix**.

The path above the title (*Landscape › ERP › Modules*) leads back, a step at a time.

### Read the findings

Under the landscape, **Findings** shows what deserves attention as cards: a manual handover in a
process, master data a system gets without an interface, OT access that bypasses level 3, a
capability gap. Each card opens the view that shows it. **All diagnostics** lists every finding,
also the shadow IT and the manual interfaces the figures at a glance count.

## Follow a process

**Processes** lists every process with the number of its steps, its manual handovers (*2 manual
handovers*) and how many steps are linked to systems (*7 of 8 steps linked*). Click one to open
its journey. Above the list, the **Process map** lines the processes up along the company's value
streams ([Read the process map](process-map.md)).

![The process journey of Order-to-Cash: the BPMN flow with the system and data badges of each step](../img/process-journey-en.png "Order-to-Cash: each step names its system and data.")

1. The **Flow** shows the BPMN diagram. Badges on each step name the system and the data it works
   with. Zoomed far out, a step keeps only its findings, **Not linked** and the mark of a
   [linked process](#when-a-step-has-a-process-of-its-own); zoom in to read the badges. A process
   without a BPMN diagram shows its steps in order instead.
2. *Click a step*: the **Step details** name the **System**, the **Role**, the data the step
   **reads** and **writes**, and **via** which interface.
3. The **System path** below shows which systems and interfaces the process touches, one after the
   other. Clicking a system highlights its steps in the flow.

Below the name of the process, **Responsible:** says who answers for it, a role or function such as *Head of Purchasing*
([Say who answers for a process](keep-your-department-current.md#say-who-answers-for-a-process)).

**Present** beside **Show system names** shows only the flow, full screen and whole, for a
workshop: the page header, the step details and the system path are hidden. The small bar at the
top left names the process and holds the zoom buttons, **Fit all**, **Show system names**, the
process's status chip (set it there as in the page header, so a review session can agree on the
process while presenting it) and **End presentation**; <kbd>Esc</kbd> ends it too. Clicking a step still highlights it; its details
show again when the presentation ends. A process without a BPMN diagram has no **Present**.

### When a step has a process of its own

Some steps stand for a whole procedure that a process of its own describes, often one of another
department. The goods receipt, for example, has the goods inspected, and Quality describes that
inspection. Such a step carries a small mark with the name of that process, in the diagram and in the
list of steps. Where there is little room, beside a finding for example, only the mark's symbol
shows. The legend under a diagram calls it **linked process**.

![The goods receipt: the step Ware prüfen lassen marked with the process Wareneingangsprüfung, and in the step's details the linked process with its department, status, systems and data](../img/linked-step-en.png "The step Ware prüfen lassen and the process that describes it, in Key user mode.")

1. *Click the step*: its details show **Linked process** with its name. In **Key user** and **Expert** mode
   they also name its **Department**, its **Status** (with **Archived** when the department no longer
   runs it), its **Systems** and the data it **reads** and **writes**.
2. *Click its name* to open that process. Your browser's Back button brings you back to the step.
3. On the page of the linked process, **Used by** lists the steps that are described in it, each with
   its process. A click opens that process at the step. A process no step is linked to has no **Used
   by**.

The linked process runs *inside* the step, and then the first process continues. The link alone
makes it neither a predecessor nor a follow-up under **Before / After**, and its systems are not
part of the **System path** you are looking at.

::: info Data is not checked across the link
C4visual does not compare what the step reads and writes with the linked process, and it finds no
manual handover between the two. What the step itself says is checked as always.
:::

The address of the page names the step you clicked: copy the link, and it opens the process at that
step. The presentation and the exported picture of the flow show the marks as well; the picture of
the system path shows systems only. When a step deserves a process of its own is in
[Linked processes](../model/linked-processes.md).

### Find a word inside the instructions

You know the word on the screen, not the name of the instruction? *Type it into the field* on **Instructions**: a message
number, a transaction code or the words of an error message.

![The page Instructions after a search for EK-2140: the guide to the ERP's error messages and other documents, each with the passage that holds the number](../img/instructions-search-en.png "A search for the message number EK-2140.")

- What a name holds appears at once. A moment later the documents follow that hold the words **in their text**, each with
  the passage, the words marked. They come from all lists, test cases and guides to systems included.
- *A part is enough*: *2140* finds *EK-2140*, *order* finds *C_ORDER_ID*. German words are also found in other forms,
  *Bestellungen* as well as *Bestellung*.
- *Several words* narrow the search. When no document has them all, C4visual says so and shows those with most of them.
- Your **Department** and your **Role** narrow the results too. Guides to systems stay in, since they explain the error
  messages.
- When a system has manuals or a wiki, **Knowledge about systems** follows below: what others wrote, never approved. Choose
  a system there to [search everything about it](../model/knowledge-sources.md#search-it).

Words inside pictures are not found, and of a document that lies in another system only the name. What you search for is
neither stored nor logged.

### Read and print an instruction

**Instructions** in the navigation lists every document by the process it belongs to. *Type a word* of the
instruction, the process or the step into the field on top
([Find a word inside the instructions](#find-a-word-inside-the-instructions)), or choose your **Department** and your **Role**: then
you see only what your role works with. C4visual remembers both in this browser. **Test cases** and **About systems**
beside them show the other documents. The address of the page holds your choice, so your intranet can link to all
instructions of the warehouse.

A document is also listed on the page of the role that works with it, and of the system or interface it
describes; the page of a system also lists the documents about its modules. The page of a document shows the text with its
pictures; *click a picture* to enlarge it. **Details** beside the text names who is responsible and the process
steps the text belongs to, with their roles and systems.

Above the text stands who stands behind it:

- **Approved by … on …**: the department itself approved this text, or, for a guide to a system, IT.
- **Taken over by … on …**: an Expert accepted the text, also one the department brought in. The department itself has
  not approved it yet. Most texts from before version 0.6.1 read like this, because only Experts and admins accepted
  changes then.
- **Proposal, not approved yet**: you are looking at a change somebody proposed.
- **Step changed since the approval** (or **Step changed since the text was taken over**) and, for a guide, **System changed since the approval**: the text is as it was, but
  its step has another system, another role or other data now. The lines below say what was before, what is now and since when.
  Read the text with care until the department has checked it. **Last confirmed by … on …** says that somebody did.

You find the texts whose step changed under **Instructions**: choose **Step changed** beside the department and the role.

**Approved** and **Taken over** both count: work by the text. It also counts when its step has changed, but then read it with care. Only a
proposal does not count yet. If something in a text looks wrong to you, say so with
**Wrong or missing?** ([without your name](#say-that-something-is-wrong-or-missing)).

**Versions** beside the text lists every version with its day, who wrote it (from version 0.6.1 on) and who approved it, also when that was one
person. **Compare** puts one beside the current text; new passages are underlined, removed ones struck through. Whoever may
change the document finds **Propose the older version again** there.

A good instruction fits on one or two pages and describes one task. If you have to scroll for long to find your step,
tell its authors the same way: [Write an instruction that helps](write-instructions.md) is one page for them.

**Print** makes a sheet for the workplace: title, version, the same line on the approval, and a QR code. *Scan the
code* to open the version that is valid today; if you are not signed in, C4visual asks you to and then
opens the document. So you can tell whether the sheet on the wall is still the current one. When the document no
longer exists, the page says that the printout is no longer valid.

In a [scenario](scenarios.md) the page shows the text for the future. **Compare with main** puts it beside the one
that is valid today, with the differences highlighted.

A document kept in another system is marked **external**; **Open in the other system** leads there.

### Read an instruction beside the diagram

On the page of a process you read its instructions next to the flow, in a review session or on your own. A step
with an instruction carries a small sheet of paper in the flow and in the list of steps; the legend calls it **has an
instruction**.

1. Beside the flow, choose **Expand comments and instructions**, then the tab **Instructions**. The number in it
   counts the documents: first those of the whole process, then those of its steps in order.
2. *Click a step* in the flow or in the list of steps: only its instruction stays and opens at once. When the step has
   several, *click the one* you need. **All instructions** brings back the whole list.
3. Read the text and who approved it, and *click a picture* to enlarge it. **Open** leads to the document's page, where
   you print it.
4. Is something wrong? Say so [without your name](#say-that-something-is-wrong-or-missing), or change to **Comments** for a
   remark with it, noted on the step whose instruction you just read. What you had already typed there is still there.

When a step is described in a [process of its own](#when-a-step-has-a-process-of-its-own), the instructions of that
process stand with the step too. A process of a value stream without a work instruction says **There is no work
instruction for this process yet.** While presenting, **Instruction** in the bar opens the same text over the diagram.
In a scenario or a proposal there are no comments, so **Instructions** stands there alone, with the text of that version.

### Say that something is wrong or missing

You found a mistake in an instruction, or a step has none? Say so where you stand. You need no other rights than to read.

1. Choose **Wrong or missing?**: on the page of a document, beside a process's diagram at the foot of **Instructions** (for the step you
   clicked, also one without an instruction), or on the page of a system, a module or an interface. Beside a diagram, first choose
   **Expand comments and instructions**, then **Instructions**. On a printout, scan the QR code: it opens the document's page.
2. Choose **Something is wrong** or **Something is missing** and write a sentence or two. Leave out names and customer
   data. Before you send it, the dialog says everything that goes with it.
3. **Send**. The key users of the department, the Experts and the admins can read your report at once.

**This is no support request. You will get no reply.** If you need help now, look in the dialog: your company may have entered where to
get it.

**Your name is not stored.** Neither is the time, only the day. Somebody may still guess that it was you: from your words, or because few people
read this page. So write only what you would also say aloud.

From then on everyone sees at this place how many reports are open, such as *2 reports open, the latest from 3 Mar 2027*, but
not what they say. So the next person knows to be careful. The line goes once the reports are settled. A snapshot takes no
reports, because nothing in it can be corrected.

### Note remarks during a review

When you go through a process with its key users, note what comes up right on the process page,
on `main`: everyone who reads the model may comment, viewers too. A comment is a remark, not a
change: the model stays as it is until someone proposes the change.

![The comments on Order-to-Cash after a review: a change request on a step with a reply, a question on another step and a note on the process, each with its state, beside the flow, the field for a new comment above them](../img/process-comments-en.png "Comments on Order-to-Cash, noted during a review.")

1. **Comments** beside the flow lists the comments on the process and its steps; the number in its
   tab counts the open ones. **Open** shows the open ones, **All** every one. A step's comment
   names its step: a click shows that step. In a narrow window **Comments** sits below the flow.
2. To comment, write into the field at the top of **Comments**, pick the **Kind** (**Note** unless
   you choose **Change request**, **Question** or **Problem**) and choose **Add comment**.
   <kbd>Ctrl</kbd>+<kbd>Enter</kbd> sends it too. Without a step clicked the comment is on the
   whole process; after you click a step in the flow it is on that step, and **About** turns it
   back to the process.
3. **Comment on the step** in a step's details opens the same field for that step. A step with
   open comments carries a small speech bubble with their number in the flow.
4. While presenting, **Comment** in the bar opens the field without leaving the presentation: on
   the step you clicked, or on the process (**About**).

At first **Comments** is a narrow strip beside the flow with the number of open comments and of
[instructions](#read-an-instruction-beside-the-diagram), so the diagram gets the whole width. **Expand
comments and instructions** opens it and fits the diagram to the narrower flow; **Collapse comments and
instructions** folds it back. Your browser remembers the choice and the tab.

Under a comment, **Reply** adds a short answer. Experts, admins and the key users of the process's
department set the **State**: **open**, **done** or **rejected**; the comment then names who did
it and when. You delete your own comment as long as nobody replied; an admin deletes any. A comment
whose process changed since it was written says **Process changed since**. Comments stay with the
process when it is renamed, and with a removed or archived one. Exports of the flow never show
them.

A **Manual handover** (Medienbruch) means that between two steps data passes from one system to
another without an interface, by hand. This is where time and quality get lost, so these are the
places to look first.

## See who leads which master data

**Master data** opens the **Data ownership matrix**. In the demo company each row is a system and
each column a master data object, such as the Materialstamm, its name across the top on up to two
lines. With the pointer on a name, the whole name and the departments that maintain the data
appear.

![The data ownership matrix: one row per system, one column per master data object](../img/master-data-matrix-en.png "The data ownership matrix. Open an object to see its attribute groups.")

A cell shows the strongest symbol over the object's attribute groups:

| Symbol | Means |
|---|---|
| **L** | **leading**: the data originates here and is authoritative |
| **C** | **consumer**: the system receives the data through an interface |
| **C~** | **manual only**: someone copies the data by hand |
| **C!** | **without interface**: the system uses the data, but nothing supplies it |

With the pointer on a symbol, its meaning appears. Every attribute group must have exactly one
leading system; none or several is a finding.

### Work with the matrix

- The table fills the width of the window and scrolls sideways only when its columns do not fit.
  Only the table scrolls; its headings and first column stay in place.
- The arrow before an object's name opens its attribute groups, each with its own symbols, and
  **whole object** shows the systems that use the object as a whole. **Expand all** and **Collapse
  all** open or close every object; C4visual remembers which ones you opened.
- The search field shows only the objects or attribute groups whose name matches.
- **Filters** hides the systems that lead nothing with **Only leading systems**, and under
  **Columns** orders the systems **By ID**: the ones that lead the most come first.
- **Rows** swaps rows and columns: **Data** puts the objects in the rows, with the column
  **maintained by**; **Systems** puts the systems there. At first the longer list goes down, and
  C4visual remembers your choice.

### Open one object

*Click an object's name*, or choose **Object** under **View**, to open its master data map: **Who
leads what, and where it flows** draws the data flow, and **Findings** beside it names the
object's findings. **Matrix** takes you back.

Under the map, **Fields** lists the fields of each attribute group: **Field**, **Type**, **Key**,
**References** (the object a field points to), **Values** (the code list, one code and label per
line) and **Meaning**. A group without fields shows its attributes instead; Experts turn them
into fields with **Turn attributes into fields**.

Once IT has described the database tables, **Stored in** follows: the systems whose tables hold
the field, the leading system first. In **Expert** mode it names the table and column, such as
`CRM · ACCOUNT.ACCOUNT_NO`.

### Transaction data

In **Key user** and **Expert** mode the tabs **Data ownership**, **Transaction data** and **Data
model** sit under the heading. **Transaction data** lists the records (orders, invoices, stock …)
with their **Origin** (the system that creates them), **Grain** (what one record is, such as one
line per invoice item), **Header** (the record a line belongs to), the number of **Fields**, the
**KPIs** computed from them and **Snapshot** (stock at each period's end, never summed over
time). A name opens the record's page with its findings and fields. The **Data model** is
explained in [KPIs and where the numbers come from](kpis.md#see-what-a-number-can-be-broken-down-by).

## See what the company can do

**Capabilities** opens the **Capability map**: what the company must be able to do, from market
and customer to finance, and which systems support each capability. The areas run down and across
columns that fill the window.

![The capability map coloured by coverage, with the gaps of quality inspection and maintenance](../img/capability-map-en.png "The capability map, coloured by coverage.")

The counts at the top say how many capabilities there are, how many are **supported**, and the
**gaps** and **overlaps**.

Coloured by **Coverage**, the default, each capability has **one system**, **several systems** or
is a **Gap (no system)**. Each tile names its systems and, below, its processes.

- A *gap* is something the company does that no system carries.
- An *overlap*, several systems for one capability, is a candidate for consolidation.

Other colourings:

- **Shadow IT share**: which capabilities run with **no shadow IT**, **partly shadow IT** or
  **shadow IT only**.
- A property IT has recorded, such as **Criticality** or **Lifecycle**. A capability without a
  value shows as **not set**. A property of the systems colours a capability by its supporting
  systems: their value when they all share it, **mixed** when they differ. The tiles take the same
  colours as the landscape's cards, and the colour profile chosen beside **Colour by**.

*Click a capability* to see the systems and processes that support it. **What stands out** under
the map collects the gaps, the overlaps and the system that carries the most capabilities.

## Look at the plan or an earlier state

The version at the top left, usually `main`, is what you are looking at. Click it to choose
another:

| Group | What it is | The top bar shows, for example |
|---|---|---|
| **As-is** | `main`, the architecture as it stands today | `main` · **As-is** |
| **Scenarios** | A planned state IT works on without changing today's | `scenario/soll-2027` · **To-be** |
| **Snapshots** | A recorded earlier state, at the end of a quarter, say. It never changes. | `snapshot/ist-2026-q3` · **Snapshot** |
| **Proposals** | An open change proposal, as the model would look once accepted | The proposal's number and title |

The same page opens at that version, with every figure and finding.

- In a scenario, the top bar shows how many changes it has against `main`. On the landscape, in a
  process's **System path** and in an object's master data map, **Show changes** draws them in:
  new, changed and removed elements. Clicking the count opens the list of **Changes**.
- On a snapshot, **Compare** sets it against the version you came from, such as today's state
  against the end of the last quarter.

![Compare on the snapshot of Q3: the landscape with Show changes on and the list of changes](../img/compare-snapshot-en.png "Comparing today's state with the end of Q3: one new interface.")

To go back to today's state, open the list again and choose `main`. How Experts create and
compare scenarios and snapshots is in [Scenarios: Ist and Soll](scenarios.md).

## Work through the findings

**Diagnostics** lists the **Findings** of the version you are looking at: manual handovers, shadow
IT, manual interfaces, master data with no or several leading systems, machines that systems reach
past the operations level.

- Each row names the **Severity**, the **Finding** (in **Management** mode the **Message**) and the **Element**. An **Error** must be fixed
  by IT, a **Warning** deserves a look, an **Info** is for your information.
- In **Key user** and **Expert** mode the name of each finding stands above its message. Click it for an
  explanation: **What it means**, **Why it matters** and **How to fix it**. There you can also show only the
  findings of this kind, and **Open in the help** leads to the entry in [Diagnostics](../reference/diagnostics.md).
  <kbd>Esc</kbd> closes the explanation. On the pages of elements and processes, in **My area**, in the editor and in a comparison the name opens it in the same way.
- **All**, **Errors**, **Warnings** and **Info** filter by severity; under **Department** you pick
  one department instead of **All departments**. In **Key user** mode the list opens on your own
  department.
- A figure at a glance opens the list with only its findings; a chip with their **Code** shows
  that, and clicking it lists every finding again.
- Click the element to open its page with every detail. In **Expert** mode the finding's **Code**
  and its **Source** in the files are added.

The same findings appear on the elements themselves: as badges in the diagrams and under
**Findings** in the details.

## Jump anywhere with Ctrl+K

Press <kbd>Ctrl K</kbd> (<kbd>⌘ K</kbd> on a Mac), or click the search field, to open the
**Command palette**. Type a few letters, or paste a code or a message number: the first result is highlighted. Choose
another with the arrow keys and press <kbd>Enter</kbd>;
<kbd>Esc</kbd> closes it.

| Group | Holds |
|---|---|
| **Elements** | Systems, modules, processes, master data and attribute groups, capabilities, departments, sites, legal entities, roles, external actors, interfaces, transaction data, OT zones and assets, KPIs, reports, fields, value streams with their stages, and documents. In **Expert** mode also containers, components and the database tables and columns. |
| **Views** | Every page of the navigation, with a short explanation. **Manual handovers** and **Shadow IT** open the diagnostics filtered to them. |
| **View mode**, **Theme**, **Language** | Switch without reaching for the mouse |
| **Help** | The guide for your view mode, opened in a new tab |
| **Account** | Your API tokens |
| **Administration** | For admins: every page of the administration, such as **People** and **Audit log** |
| **Actions** | **Upload files** and **Import from spreadsheet**, where you may use them |
| **Findings** | Every kind of finding, by its code (`MD-003`) or a word of its name, with how many this version has. Opens the list with the explanation |
| **In instructions** | Documents that hold your words in their text, with the passage. They appear a moment after the rest |
| **Knowledge about systems** | Below them, when a system has [knowledge sources](../model/knowledge-sources.md#search-it): the systems first, then tables in **Expert** mode and pages of manuals and wikis |

Each element says what it is and, where useful, its department or endpoints, such as
*Interface · CRM → ERP*. A process opens its journey, master data its map, a KPI or report its
page under **KPIs**, every other element its page in **Architecture**.

The palette searches the version you are looking at. It finds elements by name or ID, best matches first. Every word
you type must appear in them, in any order; upper and lower case do not matter, accents do
(*geschaftskritisch* does not find *geschäftskritisch*). A KPI, report, master data object or
field is also found by its other names: *Net sales* finds *Nettoumsatz*. A database table is found
by its physical name (*RECHNUNGSKOPF*) or its ID, a column also as *TABLE.COLUMN*.

::: tip Find a vendor's systems
Type a vendor's name, such as *SAP*. Elements that match only by their description, vendor,
category, tags or property values appear below the pages, under **More elements**, so <kbd>Enter</kbd> still
opens the page whose name you typed.
:::

## Move around a large picture

Every diagram in C4visual works the same way, also the process flows:

- *Drag* to move the picture. A large picture starts at a readable size.
- The mouse wheel scrolls the page. To zoom with it, hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on a Mac)
  while you turn the wheel, or pinch on a trackpad. **Zoom in** and **Zoom out** do the same.
- **Fit all** (four arrows pointing inward) shows the whole picture at once.
- With the keyboard, the arrow keys move between the elements (on the landscape also the lines),
  <kbd>Enter</kbd> selects, <kbd>Enter</kbd> again opens, <kbd>Esc</kbd> clears; <kbd>+</kbd> and
  <kbd>-</kbd> zoom, <kbd>0</kbd> shows all of it.

Expanding a group on the landscape keeps it under the pointer, and the page scrolls just far enough
to show the whole picture.

**Present** in the page header shows only the picture, full screen and whole, for a workshop or a
meeting: no navigation, figures, filters or findings. A small bar at the top left names the view
and holds the zoom buttons, **Fit all**, **Legend** and **End presentation**; <kbd>Esc</kbd> ends
it too. In a presentation the wheel zooms without a key.

## Read interfaces and processes as tables

**Architecture** has the tabs **Overview**, **Interfaces** and **Processes × systems**, for Experts
and admins also **Comments** ([Work through the comments on processes](review-and-decide.md#work-through-the-comments-on-processes)).
The tables answer a question without a diagram; the command palette opens them too.

### Interfaces

One row per interface: its name, **From** and **To** (a click opens the element), the **Data** it
carries, the **Type** (the protocol; *manual* means a person moves the data), **Format**,
**Trigger**, **Direction**, **Owner / department** (*local* for a department's own tool) and its
**Findings**. The line beside the heading counts them, such as *20 interfaces, 2 of them manual*.

The search field finds names, systems and data. **Filters** narrows to the systems an interface
starts or ends at, a department, **Manual only**, **With findings only** and **Local only**. The
filters are part of the address, so a copied link shows the same rows; **Reset filters** clears
them.

### Processes × systems

One row per process, grouped by department, and one column per system. A number says how many
steps of the process run on that system; a module counts for its system, and the pointer on the
number shows the modules. The column **without IT** counts the steps done without a system.

- The pointer on a process's name shows how many steps and systems it has, on a system's name in
  how many processes it is used.
- A click on a number opens the process journey with those steps marked; a name opens the process
  or the system.
- **Rows** swaps rows and columns (**Processes** or **Systems**). At first the longer list goes
  down, and C4visual remembers your choice.

## Take a picture or a table into a report

**Export** in a view's header saves the whole diagram or table, not only what is on screen, with
its legend and a footer naming the company, view, version, source commit and date. Set the
filters, view mode, grouping, closed groups and comparison first; the export keeps them. Selection
rings, the pointer and the detail panels beside a diagram stay out of the picture. While you
present, the header is hidden: end the presentation to export.

| Format | Use it for |
|---|---|
| **SVG (.svg)** | Slides you want to edit. The text stays text: install IBM Plex Sans and IBM Plex Mono (free fonts) on the computer that opens it for exact text widths. |
| **PNG (2×)** | A fixed picture at twice the size, with C4visual's fonts built in. For a very large picture use SVG or PDF. |
| **PDF (Print…)** | A one-page document. In the print dialog choose *Save as PDF*, the document's own page size and no margins, headers or footers; check the preview. |
| **CSV (.csv)**, **Excel (.xlsx)** | The tables: data ownership, interfaces, processes × systems, KPIs and the others. The current rows, order and columns, in the interface language. |

- **Picture theme** chooses **Light (default)** or **Dark** for the exported picture; the app's
  theme stays as it is.
- In a process journey, **Diagram** chooses the **Flow** (with its badges, legend and the bpmn.io
  watermark) or the **System path**. A process without BPMN exports its system path.
- A CSV file uses UTF-8 and semicolons, and puts an apostrophe before text a spreadsheet could read
  as a formula. Excel cells stay plain text. File names include the view, version and date.

For catalog data in the import template's form, open **Architecture**, **Overview** and choose
**Export catalog**: one workbook, or a CSV of systems, master data, interfaces, capabilities or
fields. Anyone who may read the model may download it. Experts and admins find **Documents with pictures
(.zip)** there as well: every document of the open version with its pictures
([The archive of the documents](../operate/documents.md#the-archive-of-the-documents-beside-the-backup)).

In **Expert** mode **Export** also offers the **AI context pack** as **Markdown (.md)** or
**JSON (.json)**: the business data model of the open version (master data, transaction data and
KPIs with their meaning, fields and code lists) for an AI assistant, in the interface language,
without any data records. It is the same text an MCP client gets
([Expert tools](../model/expert-tools.md#export-the-ai-context-pack)).

::: info Slides in other programs
The SVG uses plain vector shapes and font fallbacks. If a program you import it into changes text
widths or arrowheads, use the PNG, or check the import before you hand out the slides.
:::

## Switch language and theme

DE / EN at the top switches the interface between German and English; the browser remembers it.
On your first visit it follows your browser's language. Names and descriptions in the model stay
as your company wrote them; they are not translated.

The button beside it switches between **Light theme** and **Dark theme**. In the command palette,
**Theme** also offers **System setting**, which follows your operating system. Both buttons are
also on the sign-in page and on the pages **Page not found**, **Something went wrong** and **No
access**, so you can switch before you sign in.

## Where next

- [KPIs and where the numbers come from](kpis.md): what the company measures, and how each number
  travels from the source table to the report.
- [Scenarios: Ist and Soll](scenarios.md): planning the to-be state and comparing it with today.
- [Keep your department current](keep-your-department-current.md): for key users who want to
  correct what they see.
