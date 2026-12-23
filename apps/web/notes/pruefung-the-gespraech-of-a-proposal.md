# Prüfung: the Gespräch of a proposal

`features/proposals/proposal-conversation-panel.tsx` (Proposal and ProposalKeyUser designs,
docs/design/README.md "Prüfung", Conversation; ADR-0023: one thread per proposal). The route wraps
the review page in `ProposalConversationProvider` (keyed by the number) and passes
`PROPOSAL_REVIEW_SLOTS`, which spreads `conversationSlots`. Data: `proposalCommentsQuery(n)`; every write (`createComment`,
`editComment`, `deleteComment`) invalidates `PROPOSALS_QUERY_KEY` except the proposal's review,
which a comment does not change (detail: review state, timeline, comment count; lists; badge).
Texts: `proposals.review.conversation.*`; comment text is company data: plain text in a
`whitespace-pre-line` paragraph, never HTML, never translated. Rules (`proposal-conversation.ts`,
no React) only hide what the server refuses; the server decides (invariant 8).

- **Thread** (side column, between Übernahme and Verlauf): "Gespräch · <live count>", oldest
  first; a comment is a 28px avatar (`Avatar`, `components/ui/avatar.tsx`), name, time (`<time>`, full time as `title`),
  "bearbeitet", the Rückfrage chip (`proposals.status.changesRequested`, accent 600), the anchor
  chip "zu <Name>" (`track` / `text-2`; Expert adds the key in Plex Mono), the text, and
  "Bearbeiten · Löschen": edit one's own (`canEditComment`), delete one's own or, as an admin, any
  (`canDeleteComment`), only while the proposal is open; admins also delete any comment on a
  merged, declined or withdrawn proposal, where editing stays hidden. Edit in place
  ("Abbrechen" / "Speichern"); delete after an inline "Kommentar löschen? Löschen · Abbrechen". A
  deleted comment keeps its place with "Dieser Kommentar wurde gelöscht." and no chips. The
  focus follows each inline step, never falling to the page: the edit box's text and the
  question's "Abbrechen" take it when they open (`useFocusOnMount`; deleting takes a deliberate
  move to "Löschen"), "Bearbeiten" or "Löschen" again when they close, the comment itself
  (`tabIndex -1`) once it is deleted.
- **Box** (every role with a session, viewers included, while open; a closed proposal shows a
  note instead): "Kommentar", "Bezieht sich auf" (`anchorOptions(review)`: the whole proposal and
  every changed element in diff order, by name), for Experts and admins other than the author
  (`canRequestChanges`) "Als Rückfrage markieren" with the hint who sees it, and "Kommentieren".
  Whitespace only or more than 4000 characters cannot be sent (`isCommentText`). A failed write
  keeps the text and says why (`commentErrorKey`; a gone head commit, `proposal_head_missing`,
  `HEAD_MISSING_KEY`). After a post the box starts over (whole proposal, unmarked); the
  post sends the box as it was at the press (the mutation's variables), and text typed, an
  anchor or a marking changed while it was on its way stay.
- **Diff rows** (`elementActions`): a secondary 36px button with the comment icon and the count
  of anchored comments, "Kommentieren" while there is none (aria "<Name> kommentieren[, n
  Kommentare]"); it preselects the element and focuses the box (`compose`). Where nobody can
  comment (closed), only a count above zero.
- **Rückfrage for the author** (`isReplying`: the author, open, `changes_requested`): under the
  header the bordered neutral note "**Rückfrage von <Name> (IT).** …" (`openChangesRequest` of the
  thread; "Rückfrage der IT" until it loads) with "Vorschlag ändern" (the proposal's branch: the
  editor in Expert mode, else Mein Bereich of the proposal's first department with `?edit=true`,
  which brings "Änderung vorschlagen" into view; its forms add to the proposal) and the
  primary "Antworten" (focuses the box). "Vorschlag ändern" shows only where the viewer may amend
  (`changesAsAuthor` or an Expert role): the creator of an interview proposal, also a self-started
  KeyUser, only replies (docs/design/interview.md "After submit and Rückfrage") and
  reads, after the same bold lead, the InterviewLifecycle design's reply-only text "Das Interview
  ist nur noch lesbar. Sie können auf diesen einen offenen Vorschlag antworten; …"
  (`notice.replyOnly.by` / `.it`). The box
  then reads "Antwort" / "Antwort schreiben …" / "Senden", anchored like the Rückfrage
  (`shownAnchor`). The author's comment or commit resets the review state on the server; the
  refetched detail ends the note.
- **For other slots:** `useProposalConversation()?.compose({ elementKey?, requestsChanges? })`
  preselects the anchor (`null`: the whole proposal) and the marking, then focuses the box. It is
  the one way to open the box: the header's "Rückfrage" (web-proposal-actions) calls
  `compose({ requestsChanges: true })` and shows only while the hook is defined (outside
  `ProposalConversationProvider` it is `undefined`). `test/proposal-comments-compose.test.tsx`
  plays that button against the real box.
