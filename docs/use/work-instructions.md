# Bring your work instructions in

<p class="lead">For project teams and key users: from Word files on a drive to instructions that stand at their process step, also for a system that is still to come.</p>

An instruction in C4visual stands where the work happens: at the step of the process. Whoever reads the process finds
it, and a scenario carries the new text until the go-live.

![The page Instructions with the documents of the demo company by process, a field to search and the choice of department and role](../img/instructions-en.png "Instructions of the demo company, by process.")

The picture shows the German demo company; it exists in English, too.

## Decide what belongs here

| Text | Where it belongs |
|---|---|
| *How to do a step in the system* | Here, as a **Work instruction** at the step |
| *How to test a step after a change* | Here, as a **Test case** at the step |
| *Known errors and settings of a system* | Here, as a **System guide** at the system. IT looks after it |
| *What others wrote about a system*: the vendor's manual, a wiki | At the system, as a knowledge source, which an Expert creates ([Knowledge about your systems](../model/knowledge-sources.md)). Nobody approves it, and every page says so |
| *A controlled document*: with a document number, an expiry date, a signature or proof that people read it | In your document control. Here only the link to it |

::: warning C4visual is no document control
C4visual shows who approved a text or took it over, and keeps every version. It has no document numbers, no expiry
dates, no read confirmations, no training records and no electronic signatures. If a standard, a customer or an audit asks for
these, the document stays in the system you use for them, and you
[link it](keep-your-department-current.md#link-an-instruction-that-lies-in-another-system).
:::

## If you have instructions but no processes yet

Enter the processes first. An instruction without a process can only belong to the department as a whole, and nobody
finds it at a step.

- *With the forms:* **New process**, then **List the steps**. Five to ten steps are enough to start with
  ([Create a new process](keep-your-department-current.md#create-a-new-process)).
- *From the instructions themselves*, where your admin has switched it on: bring them in first, without a process. Once they are on `main`,
  **Draft a process from these** on the page **Instructions** lets the AI assistant draft the process and put each
  instruction at its step ([An interview about instructions](interview.md#an-interview-about-instructions)). The texts go
  to the AI provider: take out names and customer data first.

Start with the processes on your value streams. The page of such a process tells you when it has no work instruction.
Once your department has its first one, **My area** also warns about each of its processes on a value stream that has none.
Your admin can switch these warnings on from the start, or off
([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions)).

## Prepare the Word files

1. *Sort out first.* Bring in what is used and right. Ten good instructions help more than three hundred old ones.
2. *Convert old files.* C4visual reads `.docx`, not the older `.doc`. The script below converts a whole folder.
3. *Give each file a good name.* The file name becomes the name of the document: *Create a purchase order.docx*, not
   *AA_0815_v3_final.docx*.
4. *Check names and customer data*, also in screenshots. A text stays in the version history for good
   ([Documents and personal data](../operate/documents.md#names-in-texts-and-pictures)).

### Convert a folder of .doc files

You need a Windows computer with Word. Copy the folder first and work on the copy. Open *PowerShell*, put your folder into the first
line and paste everything:

```powershell
$folder = "C:\Instructions"
$word = New-Object -ComObject Word.Application
$word.DisplayAlerts = 0
$word.AutomationSecurity = 3   # never run macros
Get-ChildItem -LiteralPath $folder -Recurse -File |
  Where-Object { $_.Extension -eq ".doc" -and $_.Name -notlike '~$*' } |
  ForEach-Object {
    $file = $_.FullName
    $target = [IO.Path]::ChangeExtension($file, ".docx")
    if (Test-Path -LiteralPath $target) { Write-Warning "Exists already: $target"; return }
    try {
      $document = $word.Documents.Open($file, $false, $true, $false, "-")
      $document.SaveAs2($target, 16)
      $document.Close($false)
    } catch { Write-Warning "Not converted: $file" }
  }
$word.Quit()
```

Each `.docx` file lies beside its `.doc` file afterwards, and the old files stay as they are. A file with a password
is reported and left out. Look at two or three results before you go on.

## Bring them in

[Bring in Word files](keep-your-department-current.md#bring-in-word-files) describes the page step by step. For a whole
project:

1. *Start with one process* and its two or three instructions. Read them beside the diagram, correct the Word files if
   needed, and bring them in again with **Replace the text of the existing document**.
2. *Then go department by department.* Up to 50 files fit into one import.
3. *Then somebody decides about the proposals.* A key user of the department reads them one by one and approves them; the
   texts then read **Approved by … on …**. Or an Expert accepts those of one import together
   ([Merge the proposals of a Word import together](review-and-decide.md#merge-the-proposals-of-a-word-import-together));
   they read **Taken over by … on …** until the department confirms them.

For new instructions there are Word templates and a one-page guide: [Write an instruction that helps](write-instructions.md).
A new text or a small correction needs no Word file: [write it in C4visual](keep-your-department-current.md#write-or-correct-an-instruction).
Only slides or screenshots? Where the admin has switched it on, [the AI drafts a text from them](ai-drafts.md#get-a-draft-from-your-files).

## Write for a system that is still to come

While you prepare a new ERP, the old instruction stays valid. So write the new ones in a scenario:

1. An Expert [creates a scenario](scenarios.md#create-a-scenario) for the go-live and changes the systems of the steps
   there.
2. Open the scenario in the version list, then bring your Word files in. **The documents go to** names the scenario.
   For a document that exists already choose **Replace the text of the existing document**: it keeps its place at the
   step, and only its text in the scenario changes.
3. Testers and key users read the scenario. On the page of a document, **Compare with main** shows what will change.
4. The departments revise and approve their texts in the scenario
   ([Keep a list of what is left](#keep-a-list-of-what-is-left)). On `main` the old text stays valid.
5. On the day of the go-live an Expert [proposes the scenario for main](scenarios.md#propose-a-scenario-for-main) and merges it. From then
   on everybody reads the new text, and the QR code on an old printout leads to it.

If somebody corrects the old text on `main` in the meantime, the next
[update of the scenario](scenarios.md#update-a-scenario-from-main) asks which of the two whole texts stays. C4visual never mixes two texts.

### Keep a list of what is left

In the scenario, **Affected documents** lists the instructions, test cases and system guides that the change touches, each
with the reason and its state ([Which instructions are affected](scenarios.md#which-instructions-are-affected)).

1. Open the list after each change of a step or a system. **Not revised** means: the step is another one now, and the text is still the
   old one.
2. Choose a **Department** and send its people the address of the page. It holds your choice, so they see their own part.
3. A key user opens a document from the list and corrects it, or confirms it with **Still valid**. After the approval its
   row reads **Ready**. In a department without a key user it stays at **Taken over**, also when an Expert has confirmed the text: name a key
   user there before the go-live.
4. Many texts to revise? Where it is switched on, **Revise with AI** in the row makes a first draft for the new step
   ([Revise a text when its step has changed](ai-drafts.md#revise-a-text-when-its-step-has-changed)). A person still checks each one.

The list holds up nothing. Whether you go live with an open row is for the project team to decide.

### Prepare the test day

1. In the list, set **Kind** to **Test case**. Below it, **Changed processes** says for each process how many test cases it has. Where
   **no test case** stands, decide whether the change is worth one, and write it or
   [have some proposed](ai-drafts.md#have-test-cases-proposed).
2. Have the test cases revised and approved like the instructions. They describe what should happen in the *new* system.
3. **Export** saves the list as Excel, with the rows you see. Add columns for who tests what and for the result: C4visual keeps no
   test results.
4. On the day, each tester opens the test case in the scenario, or takes the printout along, and compares every step with the
   expected result.
5. Is the *text* wrong? **Wrong or missing?** on its page tells the department. Is the *system* wrong? That belongs in the list of your
   project.

::: tip Try it with the demo company
In the scenario `scenario/soll-2027`, purchasing gets a new ERP. **Affected documents** there lists the instruction *Create a purchase
order* (*Bestellung anlegen* in the German demo company) and its test case as **Not revised**. Nobody has revised them yet, so you can, by hand or
[with the AI](ai-drafts.md#an-example-purchasing-gets-a-new-erp). The instruction for the approval by signature
is not in the list: its step stays as it is.
:::

### When plants switch one after the other

Create *one scenario per go-live date*, for example *erp-plant-north-march* and *erp-plant-south-june*. Each holds only
what changes on its day, and each goes to `main` on its day.

- While one plant works in the old system and the other in the new one, both instructions are valid. Give them
  two documents with the plant in the name, *Create a purchase order (plant south)*, rather than one text with two halves.
- After the first go-live, update the second scenario from `main`.
- With the last go-live, delete the documents of the old system: open each, choose **Edit**, then **Delete document**. A key user of the
  department can do it, or an Expert.

## After the import: close the old folder

Two copies soon say two things. On the day the documents are on `main`:

1. Set the old folder to *read-only*. Do not delete it yet.
2. Leave a link to the page **Instructions** in it. Choose your department there first: the address holds your
   choice.
3. Replace printouts on the wall by new ones. Their QR code opens the version that is valid today.

## Where next

- [Write an instruction that helps](write-instructions.md): one page, with Word templates.
- [Read and print an instruction](read-the-architecture.md#read-and-print-an-instruction): for everybody who works with them.
- [Documents and their pictures](../operate/documents.md): for admins, before the first import.
