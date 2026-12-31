# Administration: AI assistant

`/admin/ai-settings` is the final Administration tab, following the approved
InterviewSettings design. It remains
reachable when AI is disabled or the server has no key. Desktop pairs configuration/key panels
and data-notice/invitation-retention panels; usage and read-only deadlines span the page. At narrow
widths the pairs stack. `AiSettingsPage` uses the existing
admin permission/403 state; non-admins do not fetch the settings. The typed query talks only to
`ROUTES.aiSettings` / `ROUTES.updateAiSettings`, never to the provider. A successful replacement
updates settings and confirmed `Session.aiAvailable`, then reloads session and audit queries.
Future interview entry controls use that session flag; this page adds no interview entry point.

The form edits enablement, model, both token limits, the value stream reviews' two limits
(ADR-0045: per review, per month), invitation expiry and transcript retention
following proposal closure. It **preserves loaded effort, maxOutputTokens and every other retention
value** in the full replacement PUT. The other seven configured deadlines are read-only. Missing
keys prevent fresh enablement, while a loaded enabled policy can still be restored after cancelling
an unsaved disable. Client
validation uses the contract's model rule, finite integer bounds and the loaded output allowance;
linked field errors focus the first refused control only on submission. Failed saves keep the draft.
AI availability/key status is neutral, and only key presence reaches the browser. Missing keys
link to the real deployment guide, never to the fictitious fixture links: the installed help in
the reader's language (`de/operate/ai-assistant#einrichten` and
`#was-an-anthropic-gesendet-wird`, else the English page), as literals that
`scripts/docs.test.mjs` checks. The table „Interviews nahe am Limit“ names each department as
`main` does (`useMainDepartments`, `lookUpDepartment`), else by its id. Once loaded, the form
stays: a failed background reload shows `reloadError` with „Erneut versuchen“ and keeps the draft;
when the saved settings change under the form (a reload, a retry, another admin's save),
`rebasedForm` gives untouched fields the new values and keeps the edited ones, **and with each what was seen when it was edited** (#1047): the save sends that along, and the server writes only
what was changed. **What is switched off goes out first and by itself** (`offRequest`), also when another field is wrong or the rest is refused, and is written whatever has happened since. **The last word counts, and a „no“ is said by the click** (`editedForm`), not by the difference to what the page believes: a switch clicked to off is sent also when the page shows it as off. A „yes“ that only takes back one's own „no“ is no change, so it turns nothing on again. **A save whose end is unknown** (`mayHaveComeIn`: the answer got lost, or a 5xx) asks at once what is stored (`saveSeen` of `lib/changed-meanwhile.ts`): what came in counts as saved. When the page cannot ask either, it stays open (`lost`) until something is loaded: a reload settles it at once, or the next save asks first and sends nothing before it knows, but for an „off“, which waits for nothing; what is stored just as it was sent is then one's own, each value for itself, and no clash. After each refusal the button and Enter wait a second (`usePause`), so that a double click replaces nothing unread. The same holds for the colours, the new name of a profile, the help for readers and the words of a file. After such a refusal (`ChangedMeanwhile` of
`lib/changed-meanwhile.ts`) the note names what another admin has changed, from what to what, for the days after which conversations are deleted also what follows from them, and saving again replaces it. Usage shows actual UTC
month, consumed and reserved tokens, with unknown/pending charges and the billing limitation, and,
from a server that sends them, the month's value stream reviews (consumed plus reserved) beside their
monthly limit (`data-report-usage`). The audit page reads `value-stream-report` as „hat eine
KI-Bewertung des Wertstroms <id> erstellt (Stand <commit>)“ (`valueStreamReportMade`).
The data notice renders only the fields in the server response and the named provider.

**The switches of single AI uses** (`ai-uses.tsx`, #577, #579) stand below the main switch. While that
is off in the form they are disabled and say why, and keep what is stored. `OFFERED_AI_USES` lists the
uses whose feature exists: a use joins it with its feature, `documentDraftsEnabled` also brings the
drafts' two limits and their month's use.

Disabling requires the standard Radix dialog: cancellation writes nothing, confirming builds the
request from the draft at that moment (a reload while the dialog is open has rebased it), focus returns to Save,
and pending writes prevent duplicate submissions/dismissal. Existing drafts/proposal rights stay
intact. Active-answer cancellation is the interview agent's;
the settings UI alone does not implement it. Expiry/deletion execution belongs to the interview
sessions. No real
provider call is needed to configure or test this page. `test/ai-settings.test.tsx` exercises actual
route rendering, permission loss, replacement preservation, availability, de/en, validation and
keyboard confirmation using fresh nonsecret fake API responses.

**"Verbindung prüfen" and the last failure (docs/design/README.md records both in words).**
The key panel's secondary button posts `ROUTES.checkAiConnection` (`useCheckAiConnection`) with
the model **in the form**, saved or not, and the loaded effort; the browser never talks to the
provider and sends no key. An invalid model name is refused at the field as on saving. The answer
is kept in the page's state only (`checked`): a neutral chip
(`admin.aiSettings.check.outcome.<outcome>.chip`) and a sentence that says what to do (`.text`,
with the checked model; `throttled` with the seconds as `count`), in a `role="status"` region that
is always in the page; "Prüfung nicht möglich" when the request itself failed, and the admin-only
state on a 403. While it runs the button reads "Wird geprüft …" and is disabled. The usage panel
shows `AiSettingsResponse.lastFailure` (the class in the chip's words and the time, `<time>`),
only when the server sent one. The audit page reads `ai-connection-check` as "hat die Verbindung
zum KI-Anbieter geprüft: <chip words>" (`aiConnectionChecked`). In the answer composer the
provider failure classes of a turn keep the design's states: `rate_limited`,
`provider_unavailable` and `network` read as state I ("Erneut versuchen", as `timeout`), the
others as state B; no provider word reaches a participant
(`test/interview-recovery-states.test.tsx`). Tests: `test/ai-connection-check.test.tsx` (every
outcome in de and en), `test/admin-audit.test.tsx`; `e2e/interview/lifecycle.spec.ts` presses the
button against the stand-in provider.

**Projektbriefing (ADR-0017, update 2026-11-16).** Below these panels the page shows the
interview's project briefing and its versions, outside the settings form:
[interview-project-briefing.md](interview-project-briefing.md).

**„Neueres Modell empfohlen“** (`recommended-model.tsx`, #549) stands above the form while the answer
has `recommendedModel`: the install stored an earlier default, and an upgrade never changes it. The
button checks the connection with the new model (`checkAiConnection`) and saves the stored settings
with only `model` replaced when the outcome is `ok`; the form's unsaved changes stay (they follow
`rebaseSettingsDraft`). A refused check keeps the model and says why with the check's own texts;
without a key it saves at once. Afterwards the focus goes to the sentence that says it is done.
