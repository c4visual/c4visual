# Consent-bound participant findings

The draft planner projects `AppliedOperations.result.diagnostics`, `introduced` and `resolved`
into optional `preview.findings`, scoped to own-department source/targets across base and result.
The optional domain-message params whitelist excludes technical file/DSL diagnostics; unsafe or
out-of-scope references retain a generic code/severity record without guessed details. Names are
actual own/catalog names referenced by those findings, with own process step names. Nothing copies
another department's model, provider history or transcript into this architecture evidence.
Projection uses actual worker output and adds no compiler load or extra compile task on the HTTP
thread. Existing simple diagnostic summaries remain compatible.

For new consents, `interviewResultHash` also binds this exact optional comparison, so a changed
finding needs renewed consent even if file edits/planHash are unchanged. Absence preserves the
older result-hash contract. `verifyStored` omits the new field only for historical frozen previews
that never contained it; when present, replay recomputes it and all existing full-intent comparisons
remain exact. No hash equality is broadly waived. Normal completion and historical backfill retain
the same optional field in `InterviewProposalEvidence`; its reader includes it in the identical
conditional result hash after raw intent/transcript cleanup. Older carriers remain readable with
explicit missing display detail. No SQL migration, public provider setting or new write path.
