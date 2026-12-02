# Tests

The tests fail on: a key or param in only one language, unsorted keys, malformed placeholders, a
nested `$t(<key>)` whose key does not exist, a spec §15 code without a message or params entry, a
message whose params differ from `diagnosticParams`, enums that differ from the spec value sets,
glossary entries that drift from `docs/reference/glossary.md` (both read from the docs at test
time), and a German text that calls a lane "Bahn".


`interview.dataNotice.counting` distinguishes token counting from answer generation before the
first Send, and names what the opening call after „Interview beginnen“ sends: every notice field
but answers and notes, the briefing with the inviter's focus. The server test
`interview-opening-notice.test.ts` pins its phrases (de and en) to the request; it is the
only key of `interview.dataNotice`. `interview.answer.*` never claims failed admission means
notes were not transmitted, that all earlier calls were absent, or that uncertain work rolled
back. Only actual budget scope selects the interview/month message; generic scope stays generic. UI renders these stable keys,
not a server exception or tool name. Existing configured retention values remain interpolated.
