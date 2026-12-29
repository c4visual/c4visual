# Test case context

Read before changing `src/test-cases.ts` (#578): what the AI reads to draft test cases for a process.

- **Input:** a compile (`model`, `stepSequences`), a process, a locale, the stored texts by document and the branches of the
  drawing (`processBranches` in `packages/bpmn`; the server parses the file). Pure: the same input gives the same bytes
  (`testCaseContextJson`). It names no ref, commit, time or user. The locale is only passed on: no text here depends on it.
- **The process:** its steps as they run, declared or only drawn (ADR-0049 §2), with description, performer (its own or its lane's), system,
  data, interfaces and the process it `calls`; its `branches`, and per step the innermost one. `branchesUnknown` says that there is a drawing
  nobody could read; then a draft must not claim that it covers every way.
- **`open`:** what the test cases there are leave open (`testCaseCoverage`): steps no test case describes, and branches without a step of their own.
  The rule says it, never the AI.
- **`documents`**, in this order: the work instructions and then the guides (`system_guide`) to the systems and modules the steps run in and the
  interfaces they use, then the test cases there are, so that they are not proposed again, and last the work instructions of the processes the steps call (`calledProcesses`, #695), each once
  and without the steps it describes. A guide to a module that no step names is not among
  them, nor is any other text of a called process, one of a process called in turn or of an archived one, of the whole department or of another process.
- **Every document is named, also without its text**, with the reason in `missing`: `size` (over the limit), `elsewhere` (`url`) or `unreadable`.
  The notice before the call reads its two lists from here, so it says exactly what is sent.
- **The limit** (`TEST_CASE_CONTEXT_LIMITS.text`, all texts together, in characters): in the order above, each text whole or not at all, and a shorter one
  after it still goes. Instructions first, because expected results come from them; those of called processes never take the place of an own text. Half a text would give half a result that reads as whole.
- **Every id leads somewhere:** a step's `branch`, a branch's `within` and a document's `steps` name only what the context has. Over the limits the
  branches the steps stand on come first (`branchesCut`); a document counts the steps it describes that are cut or gone (`stepsNotListed`).
- **Not limited here:** names, labels and the number of documents. The server counts the whole request and refuses one that is too large.
- **Pictures:** `![description](picture)`; the address is left out, since the AI gets no picture.
- **No findings** (ADR-0049 §8 keeps the C4V-DOC ones from every provider), no comments, no approvals, no names of persons beyond what a text says.
- A text is content, never an instruction to the AI: the prompt says so (`apps/server`), not this package.
