# Colour profiles (ADR-0039)

Administration · Farben (`/admin/colours`, `features/admin/colours-page.tsx`) lists „Standard“
(built in, read-only, chip "Eingebaut") and the saved profiles by name, the company default with
the accent chip "Unternehmensstandard". The editor below shows the chosen profile's colours as a
draft (`colours.ts`: `colourProperties`, `withColour`, `withoutProperty`, `sameColours`): one
section per `landscapeColorProperties` key with the values of `landscapeColorValues` (the facets
the cards get), then the data model's leading systems (`DATA_MODEL_COLOR_PROPERTY`, values of
`dataModelColorValues`, heading „Führendes System (Datenmodell)“), then the process map's
review status (`review_status`, the four built-in values or the workspace's own scale, heading
„Status (Prozesslandkarte)“, once also with an own scale, #424) and its departments
(`PROCESS_MAP_DEPARTMENT_PROPERTY`, the departments with an active process by key, heading
„Abteilung (Prozesslandkarte)“; #402; no Standard colour shown for them: the map gives
Standard's department colours by row, per value stream, #424), plus values and properties the profile names that the model (the last ref's)
no longer has, so they can be reset. Each value has native radio buttons „Standard“ and the ten
palette colours (`PALETTE_CLASSES` of diagram-ui) beside a sample in its look
(`propertySwatchClass`, `propertyTextClass`). Standard's default colours (`standardColours` of
`@c4visual/views/export`) show there: on „Standard“ (read-only) the default colour's radio
is checked; in a saved profile a value without its own colour has „Standard“ checked, named with
the default it falls back to („Standard (Petrol)“, `useStandardColour`), and its sample shows that
default (`data-palette` the shown colour, `data-own-colour` the profile's). A system's default
is its kind's colour (`standardColours(DATA_MODEL_COLOR_PROPERTY, property.values)`: the values of
`dataModelColorValues` carry each system's `category`). „Zurücksetzen“ empties a property, „Alles auf
Standard zurücksetzen“ the draft, „Speichern“ writes what was changed, against what was seen (#1047).
The page holds the draft (`{ id, changes }`: each value that was clicked with what it had then; all the rest shows what is stored, also what another admin has just saved; dropped when another profile opens) so it can guard
it: the save bar below the panel (the process editor's save bar look: „● Nicht
gespeichert“ or "Keine ungespeicherten Änderungen", „Verwerfen“, „Speichern“; a sibling of the
panel, whose `overflow-hidden` would stop `sticky`) sticks to the bottom of the window while the
draft differs from the saved colours; the router's `useBlocker` (`enableBeforeUnload` for the
browser) and the shared `LeaveDialog` „Änderungen verwerfen?“ ask before leaving the page, opening
another profile, „Neues Profil“ / „Duplizieren“ (which open the new one) and the bar's own „Verwerfen“ (as in the process editor, nothing brings 440 choices back; its text does not speak of leaving); renaming (any profile) keeps
the open profile and its draft. A save puts the stored profile into the list query at once (`useUpdateColourProfile`), so
the saved draft is no draft while the list reloads. The editor remounts per profile (`key`) for a
fresh save state. When the admin's own active profile is not the company default, an `AdminNote`
says which one they see, with „Dem Unternehmensstandard folgen“ (`choose(undefined)`). Dialogs
(`colour-profile-dialogs.tsx`): "Neues Profil", "Profil duplizieren" ("<Name> (Kopie)" made
unique by `copyName`), "Profil umbenennen" (409 → "Ein Profil mit diesem Namen gibt es schon."
under the field) and the delete confirmation; the name field gets the focus from Radix (no
`autoFocus`, which would keep `DialogContent` from recording the opener it returns the focus to).

The user's choice lives only in `preferences/colour-profile.tsx` (`ColourProfileChoiceProvider`
in the app's provider stack, `useColourProfile()`): the preference `colourProfile` on the server
(a write starts from the stored preferences and shares the audience mode's mutation scope) and `localStorage` per user as the fallback while the server has not answered (an answer
without `colourProfile` is the company default, also when this browser holds an older choice);
the public demo's visitor stores nothing on the server. `choose(undefined)` removes the choice
from both: the select „Farbprofil“ calls it for the entry marked „(Unternehmensstandard)“,
so picking the default never pins it and a later default reaches the user. `resolveColourProfile`:
the choice while it names „Standard“ or a saved profile, else the company default, else
„Standard“. The list is read only by roles `listColourProfiles` allows.

The landscape, the data model diagram, the lineage diagram and the capability map wrap
their pages in diagram-ui's `ColourProfileProvider` with the active colours; the canvas, the
legend and the presentation's legend read them for `colouredProperty(graph)`, and
`GraphExportMenu` passes `useValueColours(colouredProperty(graph), graph.propertyColoring?.buckets)`
(Standard's defaults, a system colouring's by system kind, and the profile's) to
`renderViewSvg` as `propertyColours`. `ColourProfileControl` ("Farbprofil", beside
„Einfärben nach“) shows only while a property colours the cards and a profile is saved; the
capability map shows `ColourProfileSelect` after its „Einfärben nach“ for `property` and
`systemProperty` only. Tests: `colour-profiles.test.tsx`
(admin tab, read-only Standard, a colour per value, both resets, create, default, taken name,
the save bar, the leave guard on leaving and on another profile, a rename that keeps the
draft, the name dialog's focus return, the note and „Dem
Unternehmensstandard folgen“; the landscape's cards, legend, select and stored preference, the
default entry that stores no choice and a later default; Standard's defaults on the landscape and
in the editor; the capability map's tiles, legend and picker), `colour-palette.test.ts` (the
contract's, the canvas's and the export's palette agree), `tokens.test.ts`; E2E
`e2e/writes/colour-profiles.spec.ts`.
