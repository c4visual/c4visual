# ADR-0039: Colour profiles are app settings

- **Status:** Accepted (admin-adjustable colours for „Einfärben nach“ with profiles, a fixed
  palette and a restore to Standard; the points of detail are in
  [Further decisions](#further-decisions))
- **Date:** 2026-11-16
- **Builds on:** [ADR-0004](0004-app-managed-git-repository.md) and root invariant 1 (git holds
  the architecture facts, PostgreSQL app data), [ADR-0008](0008-roles-department-scope-oidc.md)
  (presentation presets are no permission), [ADR-0012](0012-ui-design-direction.md) (design
  tokens), [ADR-0015](0015-derived-views.md) (views are derived, not declared),
  [ADR-0021](0021-one-write-path.md) (the audit port) and
  [ADR-0037](0037-public-read-only-demo.md) (the visitor reads, never writes).

## Context

„Einfärben nach“ on the landscape colours the system cards by a property: „Hosting“,
„Lebenszyklus“, „Kritikalität“, „Strategie“ (`disposition`) and every property with a
`propertyScale`. The approved look gives a value with a rank one of the capability heatmap's
three blue tint steps, every other value a plain card and "nicht angegeben" the neutral grey.
That fits a neutral reading, not a strategy: a company that moves to the cloud wants SaaS in one
signal colour, one that brings systems home wants On-Premises highlighted. The maintainer asked for the
colours to be adjustable by the admin, with named profiles and a way back to the defaults.

Two questions decide where this lives: are colours architecture facts (then they belong into the
`.c4v` files and git), and may anyone pick any colour (then contrast and dark mode are no longer
the design's).

## Decision

### Colours are presentation, so they are app settings in PostgreSQL

A colour profile says how to show a value, not what is true about a system. It lives in the
table `colour_profiles` (id, name, `colours` as property key → value → palette colour, whether
it is the company default, timestamps), not in the workspace: a profile change creates no
commit, needs no proposal, and every ref, scenario and snapshot shows the same colours. The views
stay pure: `packages/views` derives the same facets (value, label, grade) as before, and the
mapping value → colour is applied by the renderer (`packages/diagram-ui` on the canvas and the
legend, the web export through `renderViewSvg`'s `propertyColours`).

### A fixed palette of ten colours

Red, orange, amber, green, teal, blue, indigo, violet, pink and grey, each with a fill tint, a
border and a text token per theme in `packages/diagram-ui/src/theme/tokens.css`
(`--c4v-palette-<colour>-tint|border|text`), inlined for the standalone export in
`EXPORT_THEMES`. A unit test checks every pair in both themes: the palette text and every card
text on the tint at least 4.5:1, the border at least 3:1 against the tint and the card surface.
No free colour value: the contract takes only the ten names (`PALETTE_COLOURS`), so a profile can
never make a card unreadable or break dark mode. The value's label stays on every card, so the
colour is never the only sign.

### Profiles, the company default and „Standard“

- „Standard“ is built in: today's colours, exactly. It has no row, cannot be edited, renamed or
  deleted, and an install that never touches the feature looks as before. *(Since the update of
  2026-11-30 „Standard“ carries default colours for the well-known values.)*
- Admins save named profiles (create, rename, delete, duplicate) and mark one as the company
  default (at most one row, a partial unique index; none means „Standard“). Names are unique
  without case; „Standard“ is taken.
- In a profile, a value without a colour keeps its Standard look. „Zurücksetzen“ removes one
  property's colours, „Alles auf Standard zurücksetzen“ all of the profile's. "nicht angegeben"
  and "gemischt" never take a colour: they stay the neutral grey and the plain card.
- Everyone picks a profile beside „Einfärben nach“: a presentation preference like the audience
  mode (`user_preferences.colour_profile`), never a permission. Without a choice, or when the
  chosen profile was deleted, the company default applies.

### Routes, roles and the audit

- `GET /api/v1/colour-profiles`: every reading role, token scope `read`, so the public demo's
  visitor reads the profiles (a `GET` with `read`, ADR-0037) and keeps the choice in the browser.
- `POST|PUT|DELETE /api/v1/admin/colour-profiles[/:id]` and `PUT
  /api/v1/admin/colour-profile-default`: role `admin`, session only (`tokenScope: none`). Every
  write records one `colour-profile` audit event with the action, the profile's id and its name,
  never its colours (audit kind `colour-profiles`).

### Where the profile applies

The landscape's canvas, its legend, the presentation (focus) mode and every export from the web
app (SVG, PNG, PDF). The CLI has no database: `c4visual export landscape --color-by` keeps the
Standard colours (since 2026-11-30 „Standard“ with its default colours, see the update below).

### Amendment 2026-11-29: the data model diagram

The data model diagram colours its cards by „Führendes System“ with the same profiles, filed
under the reserved pseudo-property `leadingSystem` (`DATA_MODEL_COLOR_PROPERTY` in
`packages/views`). Its values are system element keys, not property values, and the systems have
no rank, so „Standard“ draws plain cards that name their system; colours come only from a saved
profile *(since the update of 2026-11-30, „Standard“ colours each card by its system's
kind)*. A saved colour whose system key was renamed or removed is listed so it can be reset, and
until then the system draws in the Standard look (a rename is a refactoring, invariant 3). The web
renders them and Administration · Farben lists the values. The CLI keeps Standard.

### Update 2026-11-30: default colours in „Standard“ and profiles on every „Einfärben nach“

Defaults in „Standard“ and on every view. On an install
without a saved profile the landscape coloured by Lebenszyklus showed the blue tint steps, and the
capability map white tiles and blank legend swatches: „Standard“ coloured nothing, and the
capability map did not use the profiles at all.

- **„Standard“ has default colours** for the well-known properties with a closed value set
  (ADR-0009's table in `packages/model`), palette colours only: Lebenszyklus Geplant blue, Aktiv
  green, Auslaufend amber, Abgekündigt grey; Kritikalität Niedrig green, Mittel amber, Hoch
  orange, Kritisch red; Hosting On-Premises blue, Private Cloud indigo, SaaS teal, Hybrid violet,
  Externer Betreiber pink; Strategie Beibehalten blue, Ausbauen green, Ablösen amber, Stilllegen
  red. A default is keyed by the built-in value; an alias (`hoch`) and a value of the workspace's
  own `propertyScale` that is an alias of a built-in value take that value's colour. Any other
  value keeps the earlier Standard look (the graded tint of an own scale, else the plain card);
  „nicht angegeben“ and „gemischt“ keep the neutral grey and the plain card. „Standard“ stays
  built in and read-only; admins still save, pick and set their own profiles as the company
  default.
- **A saved profile overrides value by value:** a value it leaves without a colour falls back to
  „Standard“, which now means the default colour (the sentence "a value without a colour keeps its
  Standard look" above reads this way).
- **Every view with „Einfärben nach“ uses the profile and offers „Farbprofil“,** the
  Fähigkeitenlandkarte included: its `property` and `systemProperty` colourings give a tile the
  palette's tint and border and its value line the palette's text colour, the legend's samples
  the palette swatch; coverage and the share of shadow IT keep their own looks, and a tile with a
  warning or error keeps its finding look. The picker shows, as before, with a saved profile and
  an active property colouring. This replaces the scope note "the capability map's colourings keep
  their looks" under [Further decisions](#further-decisions).
- **Where:** the defaults are a renderer's table beside the export palette
  (`STANDARD_PROPERTY_COLOURS`, `standardColours`, `withStandardColours`, `colouredProperty` in
  `packages/views/src/export/property-colours.ts`), shared by diagram-ui's canvas and legend,
  `renderViewSvg` and so the web exports, the presentation and the CLI. Graphs still carry no
  colour. The CLI, which has no database, draws „Standard“ with its defaults; an export of an own
  key without a profile's colours is byte for byte as before.
- **Contrast:** the defaults are palette colours, so the palette's contrast test covers them; a
  test pins every built-in value's colour, the aliases and each default's tint, border and text
  against the tile's texts in both themes.
- **Administration · Farben** shows Standard's defaults read-only (the default colour checked) and,
  in a saved profile, the default each value without its own colour falls back to.

### Update 2026-11-30: the system colourings by system kind
 the data model
diagram opens coloured by „Führendes System“ and the lineage diagram by „System“, but „Standard“ had
no colour for a system, so on a new install, the demo and the quick start both showed white cards
and blank legend swatches.

- **„Standard“ colours the system colourings by the kind of each card's system,** never one colour
  per system: the data model's `leadingSystem` and the lineage's system (both filed under
  `DATA_MODEL_COLOR_PROPERTY`). The kinds are the landscape's levels as it draws a system
  (`categoryOf` in `packages/views`): Ebene 4 · Geschäft (ERP and the business systems), Ebene 3 ·
  Betrieb (MES and operations), Shopfloor (OT) and extern (an `external` system). A DWH or BI
  system takes its level, as on the landscape.
- **Colours:** four palette colours, none repeated: Ebene 4 · Geschäft blue, Ebene 3 · Betrieb
  teal, Shopfloor (OT) green, extern grey (`STANDARD_SYSTEM_KIND_COLOURS` in
  `packages/views/src/export/property-colours.ts`). the decision names "the
  landscape's existing level looks", but the landscape draws Ebene 4 and Ebene 3 with the same
  white card and Shopfloor and extern only with a faint border and lane tint, so taken literally
  the levels would repeat and most cards would stay white, the very problem the decision solves.
  The palette colours follow the hues those looks lean to (the cool blue-grey of the business
  lanes, the green of the OT lane and border, the neutral external column; teal between business
  and shop floor), so no new token is needed and the palette's contrast test covers them.
- **A saved profile overrides single systems:** a system it colours takes that colour, every other
  system its kind's. „nicht angegeben“ and „gemischt“ (a Stammdaten object led by several systems)
  keep their neutral looks.
- **The legend** lists the kinds present, in the landscape's order and with its legend labels
  („Ebene 4 · Geschäft“, …), once each; then each system a profile gives a colour other than its
  kind's, by name; then „gemischt“ and „nicht angegeben“ (`propertyLegendRows`). The cards keep
  naming their system on their value line, so the colour is never the only sign.
- **Where:** a graph still carries no colour: each facet and legend bucket of a system colouring
  carries its system's kind (`ViewPropertyFacet.category`, a fact), and the renderers derive the
  colours from it (`standardColours` and `withStandardColours` take the colouring's buckets). The
  canvas, the legend, the presentation, the web exports and the CLI's pictures follow; in
  Administration · Farben „Standard“ shows each system's kind colour and a saved profile names it
  as the fallback.

### Update 2026-12-12: the process map's „Einfärben nach“

Story #402 gives the process map „Einfärben nach“ like the landscape: „Standard“ (no colouring,
the default, remembered per browser), „Status“ (the process's `review_status`), „Lebenszyklus“
(its `lifecycle`) and „Abteilung“ (its department).

- **Where the profile files them:** the statuses and the lifecycle under their property keys
  (`review_status`, `lifecycle`), the departments under the pseudo-property `processDepartment`
  (`PROCESS_MAP_DEPARTMENT_PROPERTY`, values the department keys), not `lower_snake_case`, so no
  declared property shares it (as `DATA_MODEL_COLOR_PROPERTY`).
- **„Standard“'s defaults:** Entwurf blue, In Abstimmung amber, Abgestimmt green, Überarbeitung
  nötig red (`STANDARD_PROPERTY_COLOURS.review_status`); „ohne Status“ and „nicht angegeben“ stay
  the neutral card. The departments take `STANDARD_DEPARTMENT_COLOURS` (blue, teal, violet, amber,
  green, pink, indigo, orange; no red, a finding's colour, and no grey, the neutral card) in the
  order of the map's rows, round and round. A saved profile overrides any of them value by value.
- **The approved map styling stays on top:** only the plain and the faded cards take the tint;
  the selection, its predecessors and follow-ups and a hint's card keep their looks (the
  selection outline above everything), so a colour never hides what a selection shows. The
  palette's contrast test covers the tints in both themes.
- **Everywhere the map is drawn:** the canvas, the legend (the values present), the
  presentation, the SVG, PNG and PDF exports and `c4visual export process-map --color-by`
  draw the same; the graph carries the facets, never a colour.

## Further decisions
- **Scope: the landscape's „Einfärben nach“.** The capability map's colourings (coverage, shadow
  IT share and the properties of capabilities or their systems) keep their looks; the decision
  names the landscape's choices. A later story can extend the profile to them. *(Superseded by the
  update of 2026-11-30: the capability map's property colourings use the profiles.)*
- **Values to colour:** the scale the colouring uses (the authored `propertyScale`, else the
  well-known values; `landscapeColorValues` in `packages/views`), plus any value or property a
  profile still names that the model no longer has, so it can be reset.
- **Read route with scope `read`:** the colours are no secret and every view needs them, also an
  API token's client and the public demo; the writes stay session-only, as every admin route.
- **Last write wins** for two admins editing the same profile at once: a profile is small and
  saved as a whole; a lost edit is visible in the audit log.
- **The select shows only with a saved profile and an active colouring:** with „Standard“ alone
  it would offer nothing.
- **The card's value line takes the palette's text colour**, its background the tint; the card's
  border keeps its own priority (local, focus, findings), as the Standard look's tints do.

## Consequences

- One migration (`0037_colour_profiles`): the table, the preference column and the audit type.
- The views, their layout and their golden pictures are unchanged; a test pins that an export
  without colours, or with colours for no drawn value, is byte for byte today's. *(Since the
  update of 2026-11-30 this holds for a property without default colours; the well-known values
  draw Standard's defaults, also in the CLI's pictures.)*
- A backup of PostgreSQL carries the profiles; a git clone does not, by design.
- The palette is a set of design tokens: a new colour is a decision, a token pair that passes the
  contrast test, and an entry in the contract's `PALETTE_COLOURS` (append only).

## Alternatives considered

- **Colours in the DSL or `c4visual.json`:** versioned with the model and usable by the CLI, but
  a colour preference would then need a proposal and differ between scenarios and snapshots; it
  is no architecture fact (invariant 1).
- **Free colour values (a hex field):** most flexible, but every pick needs its own contrast
  check in both themes and in exports; the fixed palette keeps the design's guarantees.
- **One company-wide setting without profiles:** simpler, but a strategy discussion needs to
  switch between readings ("cloud first" against "keep on premises") without editing.
