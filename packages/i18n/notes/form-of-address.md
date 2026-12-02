# Form of address

German interface text uses **Sie/Ihr**, including the interview. Any informal address is
overridden by the recorded decision in `docs/design/interview.md`; leave
those design sources as the visual baseline. `resources.test.ts` guards every German resource
leaf against informal whole pronouns with Unicode-aware boundaries; plain imperatives also
need manual review. Historical participant/model text stays literal. English is unaffected.
