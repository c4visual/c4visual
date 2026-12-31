# Have the AI draft instructions and test cases

<p class="lead">For key users and project teams: get a first text from your files, revise a text when its step has changed, have test cases proposed, and know what to check before you approve.</p>

The AI writes a draft. You check it, correct it and save it. Once it is approved, your name stands above it. Nothing changes before you save.

You see the buttons on this page only when your admin has switched the drafts on. Key users get drafts for their own department, Experts and
admins for every department. Guides to systems are for Experts and admins only.

## Know what leaves your company

Uploading a file sends nothing yet. Before each draft the page lists what goes to the AI provider Anthropic, and you confirm it.

- *Take out names and customer data first*, in texts and in pictures. For a revision that holds for the present text as well: it is sent too. Untick a picture that shows some: it is not sent.
- *A PDF file always goes whole*, with every picture in it. If a page of it must not leave, do not upload the file.
- *For test cases all the texts go that the page names,* also those of another department. You cannot leave one out. If one of them must not go, do not start, and ask
  its department to correct it first.
- *Only you see your files and the draft.* The server deletes them when you save or discard, and after 24 hours at the latest. What you have
  corrected stays in this browser until you save, discard or sign out.
- *Anthropic keeps requests for a time of its own.* Deleting the draft here does not shorten it.
- *The AI does not read the [knowledge sources](../model/knowledge-sources.md) of a system.* It has only what the page lists.

What is sent and kept in detail, for all uses of the AI, stands in one table: [AI in C4visual](../operate/ai-assistant.md#ai-in-c4visual).

## Get a draft from your files

You have an old Word file, slides from a training or a few screenshots, and want an instruction made of them.

1. Choose **Draft with AI** on the page of the process: in the panel beside the diagram, under **Instructions**. A process that has instructions
   already also shows it on the page **Instructions**. The process is then filled in. For a guide to a system, Experts choose it at the top of the system's page.
2. Under **What is it about?** choose the **Step** and the **Kind of document**.
3. Upload your **Files**, up to five: Word, PDF, PNG, JPEG or WebP, PDF files and pictures up to 20 MB together. Pictures may stand in the draft; those in a PDF file may not, so upload a
   screenshot instead.
4. If you like, tell the AI under **Note to the AI** what matters or what to leave out.
5. Read **What is sent to Anthropic**, confirm, and choose **Create draft**. It takes a few minutes. You can leave the page: choose **Draft with AI** again,
   and the draft waits there under **Your drafts**, for up to 24 hours.

The draft opens in the editor. **Draft by the AI** above it counts the open points and shows where your files and the model say different
things. Continue with [what to check](#check-a-draft-before-you-approve-it).

*You have a finished Word instruction that is right?* Then you need no AI: [bring it in as it is](keep-your-department-current.md#bring-in-word-files).

## Revise a text when its step has changed

A new system comes, and the instruction still describes the old one. The AI knows from the model what has changed at the step.

1. In the scenario open **Affected documents** ([which instructions are affected](scenarios.md#which-instructions-are-affected)). Look for
   **Not revised**.
2. Choose **Revise with AI** in the row, or open the document and choose it there.
3. *Do you have anything about the new system?* A training slide or a screenshot makes the draft much better. Without a file the AI has only the old
   text and the model: which system, which role, which data. It does not know the menus and buttons of the new system.
4. Confirm what is sent and choose **Create draft**.

The revision opens with its **Changes**: new words are underlined, removed ones struck through. To correct it, choose **Text** below. Above it, **Draft by the AI** points out sentences with a number, an amount or a limit that are missing now or worded differently. A test case
is revised in the same way.

![The revised instruction for creating a purchase order in the editor. Above it, the panel Draft by the AI counts two open points, shows two sentences with numbers that have changed, each before and in the draft, and a contradiction between the old text and the model](../img/ai-revision-en.png "A revision for the new ERP: two points are open.")

## Have test cases proposed

Before a change goes live, somebody should have tried every step, and the exceptions too.

1. Choose **Draft test cases**: in the panel beside the diagram of the process, under **Instructions**, or in **Affected documents** under
   **Changed processes**.
2. **What is still open** shows which steps no test case describes. C4visual works that out itself, without the AI.
3. Read what is sent: the process, its instructions, the guides to its systems and its test cases. When a step calls another process, that process's
   instructions go along; each stands there with its process. Confirm and choose **Propose test cases**. The
   proposals wait on this page of the process, not under **Your drafts**.
4. Pick what you keep, and choose to edit it. One good test case for an exception is worth more than five for the normal case.
5. Correct the texts and save them together.

![The page Draft test cases for Procure-to-Pay: the AI proposes a test case for a disturbed hand-over between the two ERP systems, with one result open](../img/ai-test-cases-en.png "One proposal for an exception. One of its results is open.")

::: tip Many results are open?

That is no failure. The AI may fill in an expected result only when it names one of your texts as the source. Compare the two yourself, C4visual
does not. When there is no text to go by, no instruction, no guide and no test case, and no instruction of a process that a step calls, all results are open. Write the instructions first, or fill the results in yourself.
:::

## Have a process drafted from instructions

You have instructions, but no process they belong to? The AI can draft the process from them, in an interview, when your admin has switched
that on. How it works: [An interview about instructions](interview.md#an-interview-about-instructions).

## Check a draft before you approve it

The AI can be wrong and still sound sure. So read the draft beside the real screen, not only at your desk.

| Check | Why |
|---|---|
| *Open points* | They begin with *Open:*. The AI found no source for them. Write the answer in place of the line, or take the line out. The dialog for saving counts what is left |
| *Numbers*: limits, amounts, deadlines | One wrong digit reads as well as the right one |
| **Sentences with numbers have changed**, in a revision | C4visual compares by itself, without the AI, and shows sentences with a number that are missing or worded differently: before and now. Does the rule still hold, and is it still complete? It does not find every change, and never a rule without a number, such as *always in twos*: compare the limits yourself, also when nothing stands there |
| *Transaction codes, menus, buttons, messages* | They must read as on the screen. After a change of system none of the old ones is certain |
| *Sentences that sound right* | The AI adds conclusions that stand in none of your files, for example an extra step in a test case. Keep them only if they are true |
| *Names of people* | They do not belong in an instruction. Write the role |
| **Contradictions to the model** | Either the file is old or the model is. Find out which, and correct that one as well |
| **Sentences that speak to an AI** | Somebody wrote them into the file to make an AI do something else. The AI is told not to follow them. Check the draft with special care, and ask where the file comes from. When the hint is not there, that does not mean the file is harmless |
| *Pictures* | Does the picture show today's screen? A revision may have dropped the old one: paste a new one |
| *The step it belongs to*, for a test case | Does it test these steps, and does each expected result say what one can see? Split a case that tests two things |

Then **Save …** and **Save and approve**. With that you say: *this text is right for the step as it is today*
([what an approval says](keep-your-department-current.md#what-an-approval-says)). When you are not sure, save it as a proposal, and a second
person reads it. Whoever reviews it sees **Drafted with AI**.

## An example: purchasing gets a new ERP

In the scenario `scenario/soll-2027` of the demo company, purchasing creates its orders in a new ERP. The instruction *Bestellung anlegen* (*Create a purchase order* in the English demo company) and its
test case still describe the old one. A key user of purchasing has both revised, without a file. The AI takes from the model that the new ERP passes
each order on to today's ERP. It leaves the rest open:

| The draft left open | Purchasing wrote |
|---|---|
| *Heißt der Menüpunkt im neuen ERP auch Bestellung anlegen?* (Is the menu item called the same in the new ERP?) | *Im neuen ERP heißt der Menüpunkt Neue Bestellung.* |
| *Welche Meldung zeigt das neue ERP, wenn der Lieferant nicht freigegeben ist?* (Which message appears for a supplier that is not released?) | *Ist der Lieferant nicht freigegeben, meldet das neue ERP, dass er für dieses Werk gesperrt ist.* |

Then the key user has a test case proposed for an exception: the hand-over between the two systems is disturbed. How purchasing notices that is
open, too, and the project team has to find out. After the approval all three stand at **Ready** in **Affected documents**.

Nobody has revised the texts in the demo company. Where the drafts are switched on, you can try it yourself. The texts
here are an example: your draft will be worded differently and may leave other points open.

## Where next

- [Bring your work instructions in](work-instructions.md): the whole project, from the drive to the go-live.
- [Write an instruction that helps](write-instructions.md): what a good text looks like.
- [AI assistant](../operate/ai-assistant.md): for admins: switches, limits, cost and what to agree before.
