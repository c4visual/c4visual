# ADR-0055: Areas that a company does not use can be switched off

- **Status:** Accepted (the owner saw the page and the rules on 2026-12-29)
- **Date:** 2026-12-29
- **Builds on:** [ADR-0039](0039-colour-profiles-are-app-settings.md) (what is presentation is an app setting), [ADR-0008](0008-roles-department-scope-oidc.md)
  (roles decide who may do what), [ADR-0021](0021-one-write-path.md) (the audit port), [ADR-0037](0037-public-read-only-demo.md) (the public demo)

## Context

C4visual has grown: value streams, KPIs, capabilities, comments, knowledge about the systems. A company that uses three of them sees all of them, every
day, in the menu, in the search and on the pages of others. People take an empty page for something they have to fill.

Three things decide what a switch may be:

- **Existing installs rely on what they see.** Nothing may disappear by an upgrade.
- **An area is not the data in it.** Whoever switches KPIs off does not want them deleted, and may be wrong about nobody using them.
- **A switch that looks like protection is dangerous.** If somebody switches an area off to hide something from somebody, it is still in git, in the API
  and over MCP.

## Decision

### 1. An area is on or off for the whole company

Not per role, department, mode or person. An admin switches it on the page „Funktionen“, in a login session. The change is in the audit log with the
person, the area and on or off.

The areas are a fixed list in the code (`AREAS`): `valueStreams`, `kpis` with the reports, `capabilities`, `processComments`, `knowledge`. A new one is appended with the story that brings it. An area gets its
switch only when all of it can be hidden. What everything else rests on has no switch: landscape,
processes, instructions, master data, Architektur, review and findings.

### 2. Off hides and does nothing else

- **Gone in the app, for everybody and in every mode:** menu entry, pages, tabs, cards, buttons, hints, hits of the search, entries in „Zu erledigen“ and
  lines of the weekly mail that belong **only** to the area.
- **Unchanged:** the model, the findings, `validate`, the editor, git, the REST API, MCP, the audit log, open proposals and their review.
- **Nothing is deleted or changed,** neither in git nor in the database. On again means as before.
- **What costs money rests:** the weekly AI review of a value stream is not made while value streams are off. Its schedule stays and goes on afterwards. The updates of a website in
  a knowledge source go on, because AI clients still read it.
- **No half areas.** No empty column, no dead link, no number nobody can open.
- **Nothing becomes untrue.** Where another page states a fact, it stays, as a name without a link: „Was hängt an diesem System?“ still names the report that runs on it. A score
  is computed as before, so the app, the command line and an AI client say the same number.
- **Findings stay** wherever findings are listed. The page of an element of an area that is off says so and, in Expert mode, names its file.
- **A page of an area that is off says so,** and who can change it. It is no error, and it is not a 404.

### 3. It is tidiness and no security

Who may do what stays with the roles, on the server. No route refuses anything because an area is off. The page, the guide and the security overview say so.

### 4. Stored as an app setting: what is off, not what is on

A table `areas_off` with one row for each area that is off (`area` as key, `since`). After the migration it is empty, so **everything is on after an upgrade**, without a step that could go
wrong. An area that comes later is on as well. Two admins who switch two areas at once do not overwrite each other. A name the program does not know, after
a downgrade, has no effect.

It is no fact about the company's architecture, so it is not in git: no commit, no proposal, the same for every version, scenario and snapshot.

### 5. Read with the session

`Session.areasOff` names the areas that are off; absent means none, also from an older server. The app has the session before it draws the first page, so nothing appears and then
goes. The admin's own app reads it again at once. The others do so when they read the session again, which happens while somebody moves
through the app, every five minutes at most. **A page somebody has open stays open:** nobody loses what they are writing.

The server reads the table itself for „Zu erledigen“ and the weekly mail.

A public demo and the read-only demo company (`demo/*`) show everything.

### 6. One place decides in the web app

`useAreas(ref).isOn(area)` is asked by the few places where an area appears. Which area a page belongs to stands in one table with an entry for **every** route; the compiler
refuses a route without one, so nobody can forget it. The kinds of elements (`measure`, `report`, `capability`, `valueStream`, `stage`) name
their area in one table as well, which the search and links follow.

## Consequences

- A test per area switches it off and on and looks at the menu, a direct link, the search and „Zu erledigen“.
- Every new feature answers one question more: to which area does it belong?
- The guides describe every area. A page of the guide does not know what is off in a company.
- Whoever connects an AI client still gets everything. The guide says so.

## Not chosen

- **In `c4visual.json`:** it would be versioned and differ between scenarios, and an admin's tidying would be a commit in the company's architecture.
- **A variable in `.env`:** needs a restart and somebody with access to the machine.
- **Per role or person:** the view modes do that already, and two people would talk about two different apps.
- **Refusing on the server:** it would look like protection, break API clients and git, and has no benefit for tidiness.
- **A switch for test cases:** they are no area but a kind of document that stands in about eight lists. Hiding them would touch all of these for little, and a form that no longer
  offers the kind could turn a test case into a work instruction.
- **Hiding by itself what is empty:** a page would come and go with the data, and nobody would find out how to begin.
