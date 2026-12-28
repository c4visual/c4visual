# Write an instruction that helps

<p class="lead">One page for everybody who writes instructions in Word: what goes in, how long it gets and what C4visual takes over.</p>

Start from a template. Its headings are the ones C4visual expects, and nothing in it gets lost on the way:

- [Work instruction (.docx)](../public/files/work-instruction-template.docx)
- [Test case (.docx)](../public/files/test-case-template.docx)

Then [bring the file in](keep-your-department-current.md#bring-in-word-files) under **Instructions**, **Bring in Word files**.

You can also do without Word: [write the text right in C4visual](keep-your-department-current.md#write-or-correct-an-instruction). The
editor offers the same headings, and the advice on this page holds there too.

## Write one instruction per step

- *One task, one file.* Create a purchase order is one instruction. The whole purchasing department is none.
- *One to two pages.* If it gets longer, there are two tasks in it. Split it.
- *Name it after the task:* a verb and an object, as people say it. The file name becomes the name of the document.
- *For whoever does it for the first time.* Leave out what they do not need at this step.

## Use these headings

| Heading | What stands there |
|---|---|
| *Purpose* | One sentence: what is there when you are done |
| *Before you start* | What must be ready: a release, a number, a document. Leave it out if there is nothing |
| *Steps* | Numbered, one action each. Write buttons and fields as the screen names them, in bold |
| *If something goes wrong* | The two or three errors that really happen, and what helps |

A test case has other headings: *Starting state*, *Test data* and *Steps*, with a table of two columns, the step and its
expected result.

## Write rules nobody has to guess

Does the text hold a rule, such as who signs an order or how urgent a ticket is? Then a new colleague must come to the same answer as you. So must
the AI client some people ask how a step is done: it reads your text too ([MCP clients](../model/expert-tools.md#the-documents-of-a-step)).

- *Write limits as numbers.* From 5,000 EUR the head of purchasing signs. Not: larger orders.
- *Say which line wins* in a table of rules: Read from top to bottom, the first line that fits counts.
- *Say what a word means and how it is rounded.* Coverage is stock divided by use per working day, rounded down.
- *Name the exceptions,* and the days they hold.
- *Say what to do when a detail is missing* or far off the usual. No price: ask back, and do not work out a total. Without this sentence, a
  person or an AI client assumes something.

Try the text with two or three cases whose answer you know. An AI client only prepares: a person decides.

## Take pictures that stay true

- One picture of the screen, at the start of the steps, is often enough. Number the places on it in your drawing program *before*
  you paste it into Word: arrows and text boxes drawn in Word do not come along.
- Use made-up data, or a test system. No names, no customers, no prices.
- Cut the picture before you paste it. If you only crop it in Word, the hidden part becomes visible again.
- Give each picture an *alternative text* in Word: people who cannot see it have the text read out.

## Know what C4visual takes over

| It takes over | It leaves out |
|---|---|
| Headings made with Word's styles | Text boxes, shapes, SmartArt and charts |
| Numbered lists and bullets | Headers, footers and tables of contents |
| Simple tables | Merged cells (the text stays) |
| Bold, italic and web links | Colours, fonts and page breaks |
| PNG and JPEG pictures | Footnotes, comments and embedded files |

The preview of the import counts under **Missing in the text** what is gone. It says nothing about colours and fonts, so
let no colour carry a meaning: write *Caution:* instead of making a sentence red.

## Before you bring it in

1. Let a colleague do the step with your text, without asking you. Where they stop, a sentence is missing.
2. Look once more for names and customer data, in the text and in the pictures.
3. Accept or reject all tracked changes.

## Where next

- [Bring your work instructions in](work-instructions.md): many files, a new system, several plants.
- [Read and print an instruction](read-the-architecture.md#read-and-print-an-instruction): how it looks to its readers.
