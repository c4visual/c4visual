# „Wissensquellen“ on a system's page (ADR-0053, #660)

`features/knowledge/`: the panel on the page of a system or module (`knowledge-sources-panel.tsx`), the dialog that names a source and asks its two questions
(`source-dialog.tsx`), queries and writes (`knowledge-data.ts`). The pages of a source come with #666, bringing content in with #661 and #662.

- **Who sees it:** readers once there is a source, whoever maintains sources (Experts, admins) always, with the sentence that new content waits for the
  container while that is not connected (`container` of the answer). Buttons only outside Management mode, on `main` and scenarios. A source hangs on the element's key, not on a version: every version shows
  what is stored today.
- **Never „übernehmen“ or „freigeben“:** a new state is „verwendet“ or „verworfen“, and every source says „Nicht freigegeben“ in words.
- **Open questions** get a line of their own with the way into the dialog, because nothing can come in without the answers.
- **Saving goes step by step** (`saveSource`): name, facts, basis, AI. After a failure trying again goes on from what is stored, so nothing is named twice. An
  answer that did not change is not sent: it would carry today's day and another name.
- **A prepared state** is used with what the person saw (`changedAt`, `live`); after a 409 the list is loaded again and the question goes, since
  it was about something else; the message stands in the card, where it stays. Somebody else's
  upload can be refused, not looked into.
- **A source whose system is gone** has no page to stand on: `homeless-source.tsx` moves or deletes it in [„Zu erledigen“](what-waits.md).
- **The data dictionary** (`dictionary.tsx`, #664): the kind „Datenbankschema“ is offered on a system without one. Its card has „Liste einlesen“ while the container is connected and nothing is prepared; the dialog
  asks both questions again (`questions.tsx`, shared with the naming) with the last answers filled in, because they are confirmed for this very file. A file that broke off is sent up to three times from the page, which
  still has it. While something is `filling` the list asks again every 3 s. The tables themselves are read with #666.
- **A failed reload keeps the list** and the dialog somebody is writing in.
- Tests: `test/knowledge-sources.test.tsx`, `test/knowledge-dictionary.test.tsx`; the other tests get an empty list from `test/helpers.tsx`.
