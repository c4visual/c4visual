# UI design reference

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

The design reference of the current UI: tokens, components, screens and rules. Implement it with
shadcn/ui and Tailwind tokens (ADR-0012).

**Compact property controls.** The landscape's
filter row (including system contexts) and the interface catalogue use one secondary
"Filter" / "Filters" button with the `sliders-horizontal` icon and a neutral active count.
The existing ref-switcher popover holds the same controls with visible labels, stacked,
and "Filter zurücksetzen" / "Reset filters". Removable neutral chips beside the button keep
active filters visible; their URL meaning is unchanged. The capability map uses the existing
select look for "Einfärben nach" / "Colour by" above four choices, keeping segments for up to
four. Element details use a 152px label column on the page and 136px in the panel; values wrap
at word boundaries, with language-aware hyphenation and emergency wrapping only for strings
that cannot otherwise fit.

**Process comparison.** The Scenario side
list reuses the named ProcessReview read-only drawing, neutral change chips/text, existing
zoom/fit controls and named journey link. Arbitrary-ref comparisons use neutral diagram captions;
proposal captions remain unchanged. The narrow comparison starts at the existing readable
`READABLE_ZOOM`; keyboard task focus pans without shrinking text, and explicit Fit still shows
the whole diagram. Proposal-review defaults remain unchanged.

## Documentation site

The documentation site (`apps/docs`, VitePress) has its own approved look (the maintainer,
2026-12-01, on a rendered sketch): VitePress's default theme without its fonts, in IBM Plex and the
colour tokens of this reference, light and dark. The wordmark sets „C4“ in `brand-mark` and
„visual“ in the text colour; the favicon is the app's. Navigation and sidebar carry the five parts
(Getting started · Use · Model · Operate · Reference); sidebar group titles are small uppercase
muted labels, the active page is accent text on the accent tint as in the app's sidebar, and the
outline („On this page“) marks its active entry in the accent. Pages read in `text-2` with headings
in `text`; callouts are tinted cards with a coloured left rule (tip: info card, warning: warning
card); screenshots are framed figures with a one-line caption, dimmed slightly on the dark page.
The home page has a value statement with two actions, three „Start here“ paths (Management, Key
users, IT and Experts), the landscape screenshot and four facts. Search is local, with German
texts in the German locale. The public site has one line above every page: it describes the version in development, and the help
in an installation fits that version (the owner, 2026-12-29); the help in the app has none. The stylesheet is `apps/docs/.vitepress/theme/c4v.css`.

## Typography

| Use | Style |
|---|---|
| UI text | IBM Plex Sans, fallback `system-ui, sans-serif` |
| Element keys, file paths, DSL, keyboard hints | IBM Plex Mono, 12px; Expert mode only (plus `Strg K` and the upload preview's file paths) |
| Code in the editor (Monaco) | IBM Plex Mono 13px / 20px line height; line numbers 12px (see [Editor](#editor)) |
| Page title (h1) | 28px / 36px, 600, letter-spacing −0.01em |
| Panel heading (h2) | 16px, 600 |
| Body | 13–14px; meta text 12px |
| Label | 12px, 600, letter-spacing 0.04em, uppercase, `#626772` (e.g. `KATALOG`, `EBENE 4 · GESCHÄFT`) |

This is the only label style. No other uppercase or tracked text.

IBM Plex Sans draws the digit 1 with a foot serif. That is the typeface's design, not a rendering
bug; it was reviewed and kept.

Both fonts are bundled with the app: IBM's own split woff2 files from `@ibm/plex-sans` and
`@ibm/plex-mono` (Sans 400/500/600/700, Mono 400, and for the DSL editor's colouring Mono 600 and
Mono 400 italic, the only italic), served from its own origin, never
from a CDN. IBM's Latin1 and Latin2 subsets cover German, Polish and Czech names. The Pi subset
also covers interface symbols such as the arrow →. IBM Plex
is OFL-1.1, allowed for unmodified font files by [ADR-0019](../adr/0019-ofl-font-files.md).

## Colour tokens

| Token | Value | Use |
|---|---|---|
| `page` | `#F5F5F2` | App background |
| `sidebar` | `#FBFBF9` | Navigation |
| `surface` | `#FFFFFF` | Panels, cards, top bar |
| `surface-subtle` | `#F7F7F5` | Search field, code block, neutral note |
| `track` | `#EFEFEB` | Segmented-control track |
| `border` | `#E3E3DE` | Panel borders, dividers |
| `border-control` | `#D9DAD5` | Buttons, cards, dialogs, menus, diagram cards, BPMN borders, badges |
| `border-input` | `#6E737D` | Text fields, selects, text areas and the pickers that look like them (3:1) |
| `text` | `#15171C` | Primary text; 1.5px border of leading/emphasised elements |
| `text-2` | `#3D424C` | Nav links, inactive segments, BPMN event outlines |
| `text-3` | `#4D525C` | Secondary text, subtitles |
| `text-muted` | `#626772` | Labels, meta, eyebrows |
| `accent` | `#1F4AAE` (hover `#15377F`) | Primary buttons, links, active nav, selection |
| `accent-tint` | `#E9EFFC` | Active nav background, neutral avatar, accent chips |
| `connector` | `#8A8F98` | All diagram connectors |
| `card-overlap-border` | `#6E737D` | 1.5px border of a capability tile with several systems and its legend sample (`Capabilities`) |
| `code-keyword` / `code-string` | `#1F4AAE` / `#7A3E9D` | DSL syntax on `surface-subtle` |

Palette of „Einfärben nach“ (ADR-0039): ten colours a colour profile gives to the values of a landscape
property, `--c4v-palette-<colour>-tint`, `-border` and `-text`. The tint fills the card or lane,
the text colours the card's value line, tint and border make the legend sample and the swatch of
Administration · Farben; the card's border keeps its own priority. Checked by
`packages/diagram-ui/test/palette.test.tsx` in both themes: the palette text and every card text
(`text`, `text-2`, `text-3`, `text-muted`) on the tint at least 4.5:1, the border at least 3:1
against the tint and `surface`. No other colour may be picked; "nicht angegeben" stays
`surface-subtle`. The avatars use the same tint and text pairs (Top bar), whatever the profile.

| Colour | Light tint / border / text | Dark tint / border / text |
|---|---|---|
| `red` | `#FBE0DD` / `#C8372D` / `#8E1C14` | `#45221F` / `#E5655B` / `#F6AAA3` |
| `orange` | `#FDE5CC` / `#C25A0A` / `#7F3A04` | `#422A18` / `#E08A45` / `#F5BF8E` |
| `amber` | `#FAEEBB` / `#9C7100` / `#614500` | `#3D3212` / `#D1A536` / `#ECD08A` |
| `green` | `#D9F0DE` / `#2F8A4C` / `#1A5730` | `#1B3824` / `#4FB574` / `#9FDCB4` |
| `teal` | `#D2EEEA` / `#1F8379` / `#0F5650` | `#133733` / `#3DB3A7` / `#93DDD5` |
| `blue` | `#DAE7F9` / `#2F6FD1` / `#1A4A96` | `#1B304F` / `#5F95E8` / `#A9C6F5` |
| `indigo` | `#E6E6FA` / `#5254C9` / `#33349A` | `#272853` / `#8587EA` / `#C0C1F6` |
| `violet` | `#EFE4FA` / `#8A4FD0` / `#5A2B96` | `#32234F` / `#A77EE6` / `#D3BDF5` |
| `pink` | `#F9DFEC` / `#C63C84` / `#861D54` | `#421E33` / `#E06AA6` / `#F3ADD0` |
| `grey` | `#E6E6E2` / `#7B8089` / `#3D424C` | `#333432` / `#8D929B` / `#D0D3D8` |

Diagram areas:

| Area | Background | Card |
|---|---|---|
| Business / operations lane, BPMN lane | `#F6F7F9` | white, 1px `#D9DAD5` |
| Shop floor (OT) lane | `#F1F4F2` | white, 1px `#C9D3CC` |
| External column | `#F7F5F0` | `#FAF8F4`, 1px `#D9D4CA` |
| Capability domain column | `#F0F0EC` | white, 1px `#D9DAD5`; several systems 1.5px `#6E737D` |
| Local element (shadow IT) | – | `#FFF9F0`, 1.5px dashed `#B26A00` |

## Severity

| Severity | Text | Border / stroke | Background (chip / card) | Used for |
|---|---|---|---|---|
| Error | `#9B1C14` | `#B3261E` | `#FCEBEA` | Errors only; the example has none, so only `EditPanelStates` and `EditSections` show them; dark values in the dark table |
| Warning | `#8A4B00` | `#C46A12` | `#FDF1E3` / `#FFF9F0`, card border `#F0D9BC` | Risks: Medienbruch, OT direct access, conflicting lead (K!), local elements to review |
| Info | `#1F4AAE` | `#1F4AAE` | `#E9EFFC` / `#F3F6FD`, card border `#C9D6F2` | Hints: manual transfer (Excel), capability gap, K~ |
| OK | `#1E6B44` | – | `#E7F4EC` | Passed checks, "0 Fehler" |

Manual = blue info, risk = orange warning, red only for errors. Do not use severity colours for
anything that is not a finding.

## Dark theme (warm graphite)

Same layout, type, accent and severity meanings; every light token
maps 1:1. Implement both themes from one token set (CSS variables), never per-component colours.

| Light token | Light | Dark | Notes |
|---|---|---|---|
| `page` | `#F5F5F2` | `#121312` | |
| `sidebar` | `#FBFBF9` | `#171816` | |
| `surface` | `#FFFFFF` | `#1C1D1B` | Active segment on the track: `#363733` (lighter than the track) |
| `surface-subtle` | `#F7F7F5` | `#232422` | |
| `track` | `#EFEFEB` | `#262725` | |
| `border` / `border-control` | `#E3E3DE` / `#D9DAD5` | `#2E302D` / `#3A3C39` | |
| `border-input` | `#6E737D` | `#7D828B` | Inputs only, ≥ 3:1 against every surface |
| `text` / `text-2` / `text-3` / `text-muted` | `#15171C` / `#3D424C` / `#4D525C` / `#626772` | `#ECEDEA` / `#C9CCD1` / `#B4B8BF` / `#9A9FA8` | Emphasis borders: `#C9CCD1` |
| `accent` | `#1F4AAE` | text `#8FB0F5`, fill `#3A66D4`, line `#6F93E8` | Hover text `#A9C2F8`; white text on the fill |
| `accent-tint` | `#E9EFFC` | `#1F2A44` | |
| `connector` | `#8A8F98` | `#6F747D` | ≥ 3:1 on panels |
| `card-overlap-border` | `#6E737D` | `#7D828B` | Capability tile with several systems, 1.5px |
| Lanes: business / OT / external column / capability column | `#F6F7F9` / `#F1F4F2` / `#F7F5F0` / `#F0F0EC` | `#181A1C` / `#161A18` / `#1A1917` / `#181917` | Recessed: darker than panels, cards stay `surface` |
| External card | `#FAF8F4`, border `#D9D4CA` | `#22201D`, border `#48443D` | OT card border `#C9D3CC` → `#34413A` |
| Warning: text / line / chip / card / card border | `#8A4B00` / `#C46A12` / `#FDF1E3` / `#FFF9F0` / `#F0D9BC` | `#F0B36A` / `#D48A3A` / `#3A2915` / `#2A2117` / `#5A4325` | Local element dashed border `#B26A00` → `#D9963F` |
| Error: text / line / chip | `#9B1C14` / `#B3261E` / `#FCEBEA` | `#F4A39B` / `#E5534B` / `#3B1C19` | Text 8.5:1 on `surface`, 7.7:1 on the chip; line 4.6:1 on `surface` |
| Info: card / card border | `#F3F6FD` / `#C9D6F2` | `#1A2236` / `#2E3F66` | Text and lines as `accent` |
| OK: text / background | `#1E6B44` / `#E7F4EC` | `#7FD1A3` / `#16301F` | |
| `code-string` | `#7A3E9D` | `#D3A6F0` | |
| Shadows / overlay | `rgba(21,23,28,.10)` / `.32` | `rgba(0,0,0,.45)` / `.60` | |

The dark designs derive from the light designs with exactly this mapping.

## Shape and layout

- **Radii:** 4px chips, badges, kbd; 8px buttons, inputs, nav items, diagram cards, inner notes;
  12px panels, sections, dialogs, segmented track. Avatars are circles.
- **Top bar (all pages in the app shell; the sign-in and no-access pages have none, see
  `Access`):** ref switcher, search (`Strg K`; `⌘ K` on a Mac), spacer, mode switcher
  (Management / Key-User / Expert), DE/EN, light/dark toggle (moon / sun icon button, 40×40),
  avatar. Controls 40px high, segments 36px. The sign-in page and the
  status pages (not found, error, no access) show only DE/EN and the light/dark toggle, at the top
  right in this order on the page background, without a bar. Below 900px of available header
  width, language and theme move into the avatar menu and search becomes a 40px icon with the
  same accessible name and keyboard shortcut. Below 560px, the active mode opens a menu of all
  three modes. Long ref names end in an ellipsis and appear in full in the tooltip and ref menu.
- **Avatar** (top bar 36px, conversations 28px; one component): two initials, the first and the
  last word's. Text in brackets and words that start with neither a letter nor a digit do not count
  („Mertens Dirk (IT)“ → „MD“); a name without a letter or digit shows the user icon. The colour
  is one of the palette's tint and text pairs, derived from the display name alone, so a person
  has the same one everywhere and on every install; two people with the same name share it.
  Without a display name (the user id, „Sie“, „Person ohne Anzeigenamen“) and for the public
  demo's visitor it stays `accent-tint` / `accent`. The name always stands beside the avatar or in
  its accessible name.
- **Page header:** eyebrow 13px `text-muted` (section · context), h1, then a 14px `text-3`
  subtitle or a chip row; actions right-aligned.
- **Buttons:** at most one primary per area (`accent` background and border, white 600 text, 40px,
  padding 0 14px); everything else is secondary (white, 1px `border-control`, `text`). No dark
  buttons, no dark surfaces.
- **Panels:** white, 1px `border`, radius 12; header row 14px 18px padding with a bottom divider.
- **Dialogs:** a header (title, description) with a bottom divider, an optional body, and a footer
  of right-aligned buttons (12px 18px padding) with a 1px `border` top line, as every dialog on
  the approved `ProcessReview`, `Proposal`, `ProposalKeyUser` and `LocalElements` designs draws
  it. This holds for every dialog, also a short confirmation that has only a sentence and no body
  ("Datei löschen?", "Vorschlag #n zurückziehen?", the token revokes, "Rolle entfernen?",
  "Zuordnung entfernen?"): the footer line stays even where it meets the header's divider.

## Diagrams

- Emphasis is on the elements, not the lines. Cards: white, 1px `border-control`, radius 8, 14px
  bold title and 12px meta. Leading systems: 1.5px `text` border. Selected element: 2px `accent`.
- **Card width and the Expert id:** a card is as wide as its title, meta line (local marker,
  category or kind) and (Expert) id line, at most 250px; beyond that they truncate with the full
  name as tooltip. In
  Expert mode the DSL id (Plex Mono, 12px, `text-muted`) sits on a line of its own under the meta
  line, so Expert cards are as wide as the Management and Key-User ones and 16px taller (before,
  the id ended the meta line and Expert cards grew to 363px). No title truncates in the example
  views, German or English.
- **Connectors:** 1.5px `connector` with an arrowhead, and only for real flows (data, interfaces,
  sequence flow). Elbow routes are allowed; only their bend segments have no head.
- **Dashes carry meaning:** dashed blue = manual transfer (info), dashed orange = risk (warning).
  No other dash styles, except the neutral ghost of a removed element in a comparison (`track`
  fill, dashed `connector` border) and the ghost of a removed edge (dashed `connector` line,
  `text-3` label), see [Szenarien und Snapshots](#szenarien-und-snapshots).
  Show a legend for the line and card styles a diagram uses (as on the landscape design).
  „Legende“, a button with a chevron, hides and shows it: at the right end of a diagram's filter
  row, where the legend row then disappears entirely, else as the legend row's title. The
  browser keeps the choice for every diagram.
- Ownership ("group is led by system") is shown by placement in the same row or column, not by
  lines.
- Labels on connectors: 12px `text-3`/`text-muted`; interface ids in Plex Mono only in Expert mode.
- Connectors into a card with children may cross the empty part of its header, never its text
  (icon, title, meta line and, for Experts, the id line) or its badges; a connector that would
  hit the text takes a short jog past it, or, when its target lies below the text, goes around
  the header.
- **Cleaner lines.** The same rules for every
  diagram with lines (landscape at every level and grouping, collapsed or not, system context,
  modules and containers, department and site context, process journey, Stammdaten map, the
  comparison overlay; the standalone SVG export draws the same layout):
  - **One line per pair of boxes and look.** Several relations between the same two boxes, in
    either direction, that look the same (kind, manual dashes, finding tone, comparison mark)
    are one line with their count as its label, as the lines of a collapsed group: no
    heads, the count always shown. The line keeps every relation behind it: selecting an
    interface line lists its interfaces (as a collapsed group's line does). Lines that look different stay apart (a manual interface beside
    an automated one); journey steps keep their own lines (their step numbers are their look).
  - **Lines leave and enter on the layout's sides.** Top-down layout: out at the bottom, in at
    the top (a line to a box above leaves at the top), never from a card's side; the ends along
    one side are spread out with the larger line spacing below.
  - **A line to a module or other part ends at its system's border**, never through the system
    card behind its part cards. The line keeps the part as its end: its details (and element
    panel) name the module, e.g. „ERP · Vertrieb“. The cleaner of the two options the rule
    allowed: a short line inside the box to the module would be a second line for one relation
    and cross the header. Exception: the parts of the view's own focus (a system's modules or
    containers view) keep their lines, since they are what that view shows.
  - **More room:** 16 px between parallel lines and 24 px between a line and a card at the top
    level, 14 and 16 px inside groups and cards (was 12/16 and 10/10). Views get up to about
    15 % higher.
  - **The short way:** a line that ran around a group or level band crosses the band's empty
    area instead (never a card, a header's text, a lane's label row or another label), where
    that is clearly shorter and crosses no more lines.
  No new colour and no new element; the count label is the one bundles already use.
- **Lines round two.** ("Merge now, then round two",
  after the pictures of the cleaner lines). The same for every diagram with lines, canvas and
  standalone SVG export alike:
  - **Labels sit on their own line.** Every label row (an interface's name, journey step chips,
    finding badges, the count of a line that stands for several) is centred on its own line near
    the middle of the route, so the line visibly runs into it and out again; where nothing is
    free there, right beside the line. Never over a card, another label, a lane's label row or a
    card's header text (12 px clear of headings), never on a stretch another line shares, and at
    least 8 px from other lines, which would read as its owner. The export draws the row as the
    canvas does: text, chips and badges side by side, centred, without a filled box.
  - **Lines that end side by side join.** Lines of one look (tone, dashes, comparison mark) that
    end side by side on the same side of the same box (ends at most 24 px apart, heading straight
    for it) run as one trunk from as far out as they all head for it, and reach the box at one
    point; they split where they come from different directions. A trunk never mixes a line with
    a head at that end and one without, and a line of another look between them keeps them
    apart; every line with a label keeps a stretch of its own for it.
  - **The short way, also across a line.** A line that runs around a band takes the short way
    across the band's empty area also where that crosses another line or two, when it saves
    more than 160 px per crossing; never where another line's label would then find no place.
  No new colour and no new element.
- **Centred system contexts.** A system's context view (a department, site or system with its neighbours) laid out with the focus in the
  middle of the drawing and its neighbours around it, each in its own group or level as now.
  Polished on 2026-11-17 after the round-two pictures:
  - **The focus in the middle** for any number of neighbours: the drawing reaches as far on each
    side of it as on the other. The neighbours split into two halves as equal as their number
    allows: those whose lines mostly run into the focus above it, the others below; a focused
    system's mates in its group stand left and right of it inside the group; a lone focused card
    also takes neighbours beside it.
  - **Lines on the facing side.** A line leaves or enters the focus on the side that faces its
    neighbour, the ends spread along that side; a neighbour's line leaves it on the side that
    faces the focus. Lines across a gap get a channel each, in the order that keeps them from
    crossing; lines between cards of one group run as nested arcs along the group's far side.
  - **Labels keep 6 px** from every card, group border and other label.
  - **No line through a card or group** it does not connect.
  - A group's cards stand side by side facing the focus; where lines come in from above they
    start after the group's label.
  One rule in `packages/views` (`contextArrangement`) chooses it for the canvas, the web's SVG
  export and `c4visual export` alike; every other view stays layered, and so does a system
  context whose focus has more than 30 lines (a hub with about forty neighbours, such as the
  demo company's ERP) or of more than 64 cards and groups. No new colour and no new
  element.
- Content must not overflow its card, lane or panel. At a 1440px window with a vertical
  scrollbar a full-width diagram has 1104px; side-by-side diagrams must be measured. Larger models
  are panned and zoomed inside the canvas; the page never scrolls sideways.
- **The mouse wheel scrolls the page, also over a diagram.** A wheel that zooms the diagram under
  the pointer makes scrolling down mean moving the pointer aside. On every diagram that sits in a
  scrolling page (the landscape, the Stammdaten map, the capability map, the journey's path and
  its BPMN flow, the process page, the proposal review, the interview draft, the editor's
  preview) a plain wheel or two-finger scroll scrolls the page and never zooms or pans the
  diagram. Zooming is a deliberate gesture: Ctrl + wheel (⌘ + wheel on Apple platforms), a
  trackpad pinch, the zoom buttons, and the keys + / − / 0 while the diagram has the focus
  (0 shows the whole view). Dragging pans, as before.
  - **Hint:** a plain wheel over a diagram shows a small light card centred on it for about 1.5 s:
    "Strg + Mausrad zum Zoomen" / "Ctrl + scroll to zoom" ("⌘ + Scrollen zum Zoomen" /
    "⌘ + scroll to zoom" on Apple platforms). `surface`, 1px `border-control`, radius 8, the
    small shadow of the diagram controls, 13px `text-2`; no new colour. It is decoration
    (`aria-hidden`), takes no pointer events, shows at most once every 5 s, and fades in 150 ms
    (not with reduced motion).
  - **Where the page cannot scroll, the wheel zooms:** in "Präsentieren" (the diagram is what the
    room looks at) and in the VS Code preview, whose canvas fills its panel (*following this rule: that panel has no page to scroll and no zoom buttons*). The process
    editor's modeler keeps bpmn-js's own wheel: it pans the drawing, Ctrl + wheel zooms.
- **A diagram fits the window.** A diagram canvas is
  as high as its first view needs and never higher than the window minus 24px (12px above and
  below; 420px at least in a small window), so that after scrolling to it the whole canvas is on
  screen and nothing of it lies below the fold. The app's top bar scrolls away with the page, so
  nothing is taken off for it. The first view starts at the top of the canvas after the normal
  padding, centred across only: no blank band above the diagram. The readable start zoom (card
  titles at about 11px) stays; a larger diagram is panned.

### Prozesslandkarte (process map)

The owner approved the design „Prozesslandkarte – Feinschliff“ on 2026-12-05 (#231–#233), its
grid as the artboard „Prozesslandkarte · Matrix“ the same day; the Prozesse page draws it above
the department list (#232, ADR-0043 §9).

- **Tokens only,** light and dark from one set; no new colour.
- **One grid, edge to edge** in its card: a label column, then one equally wide column per
  stage; a map narrower than the card widens its columns to fill it, never a gutter beside the
  grid, and the card is no taller than the map at its fit (#250); the label column shows
  department names whole up to 280px and is wide enough for the picker's longest stream name;
  rows join without gaps, lines between them (`border`, `border-control` where a group of
  departments, a band or „Nicht zugeordnet“ starts). Never a dashed border.
- **Header row:** the value stream picker in the top-left corner (a select, also with one
  stream); the **stage heads** are arrows (a new shape): `track` with `text-2`, 12.5px semibold,
  the notch of each over the point of the one before, no numbers. The focused stage (a click) is
  `accent-fill` with `on-accent` text and tints its column `accent-tint`; the other stages and
  the cards off it fade to 42 % opacity.
- **Department rows (swimlanes):** each starts with its lane head, the label column on
  `surface-subtle` with a `border-control` divider; the stage columns alternate `surface` and
  `surface-subtle`. Top-level departments 12.5px semibold `text`; every sub-department one indent
  in, 500 weight `text-2`, however deep (no sub-sub-department levels). Every area opens with a
  slim white heading row (30px, its name in semibold), also an area without sub-departments; a
  department with processes of its own then has its own row below it, its name indented. A department above all others (a
  Geschäftsführung without processes of its own) gets no row: the departments below it are the
  top-level ones, the areas of the area chips, each group with its heading.
- **Bands:** management processes on top and support processes at the bottom in the grey
  `lane-capability`, both always drawn („noch keine eingetragen“ when empty); their processes
  are chips at their own width (12.5px, `border-control`), not in the stage columns: they belong
  to no stage. Core processes on no value stream in „Nicht zugeordnet“ (`surface-subtle`,
  „ohne Abschnitt“).
- **Cards:** white, 1px `border-control`, radius 8, 11.5px semibold names on 15px lines, at most
  three lines, never hyphenated (the columns are wide enough for every name's longest word).
- **Selection:** the selected card has a 2px `accent-line` border and the small shadow; a
  **predecessor** is white with a 1.5px `text` border and the tag „← Vorgänger“ (`text` on
  `surface`); a **follow-up** is `accent-tint` with a 1.5px `accent-line` border and the tag
  „Nachfolger →“ (`accent-fill`, `on-accent`); a process a **hint** names is an `info-card` with
  `info-card-border` and the tag „Hinweis“: never dashed (dashed blue stays manual transfer).
  Lightness and the tag tell them apart, never colour alone. Every other card fades. Lines
  (1.5px `connector`, the canvas's arrowhead) show for the selection only, to its predecessors and
  follow-ups; a hint's line only while the pointer rests on the hint's card or it has the keyboard
  focus (#267, the owner's decision: a process with a dozen hints stays readable). They never run
  through another card: along the row into the target's top, else down the source's column into
  its side, else along a row boundary. Each line of a card leaves and enters at a point of its
  own (spread along a side at least 8.5px apart, at most three on a one-line card, the rest over
  its top or bottom; 10px apart on a top or bottom from 16px in). The stage columns stand 20px
  apart, so lines sharing a column gap run 5px apart (4px along a row boundary): every arrow can
  be followed to its card.
- **Hint count:** without a selection, a card with hints carries „1 Hinweis“ on its top edge
  (`surface`, `info-card-border`, `info-text`); Management sees no hints.
- **Legend row** above the map, shown and hidden by „Legende“ at the filter row's right end; the
  canvas's zoom controls (+, −, fit) stand bottom right, clear of the band and row names.
- **The page's header** in the Landschaft's pattern (#265): the eyebrow „Prozesse“, the title
  „Wertströme“, the subtitle the chosen stream's facts („Maschinenauftrag · 8 Abschnitte · 23
  Prozesse · 14 Abteilungen · 1 Hinweis“), and „Karte ausblenden“, „Exportieren“, then
  „Präsentieren“ last (the shared text button) at the header's right. The map's card has no title
  row of its own: it starts with its filter row. The canvas is as tall as the map at its whole
  width, never capped by the window, so a fit never shrinks a long map; the page scrolls.
- **Details strip** under the map: the place („Order-to-Cash › Auftrag · Innendienst“), the
  name, „Prozess öffnen“, the predecessors and follow-ups with their departments („Beginnt den
  Wertstrom“, „Beendet den Wertstrom“ when there are none) and each hint in a sentence.
- **Filters:** the area chips as a segmented control and „Hinweise aus Datenflüssen“ above the
  map; they stay in the presentation bar while presenting.
- **Without a value stream** the map's card holds the explanation and, for Experts and admins
  outside Management mode, the primary button „Order-to-Cash als Vorlage übernehmen“. Its 680px
  dialog names what is created, shows the eight stages as one row of small arrows (the stage
  heads' shape, 12px, no numbers) and ends with „Abbrechen“, „Als Vorschlag speichern“ and
  „Speichern“, as every guided form; after „Speichern“ the map shows the stream.
- **Show or hide** („Karte ausblenden“, „Karte zeigen“) is remembered by the browser; without a
  choice the map is open on a desktop and closed below 1024px.

## Content rules

- No technical ids (element keys, file paths, BPMN ids) in Management and Key-User modes; use
  display names. Expert mode shows them in Plex Mono.
- Exception: the upload preview lists the uploaded and the ignored file
  paths in every mode that offers the upload (Key-User and Expert), in Plex Mono, because the
  uploader picked those files.
- German and English for every string (ADR-0011). Scenarios and other states that are not
  findings use neutral styling (`track` background, `text-2`), never severity colours.

## Editor

The Expert DSL editor at `/r/$ref/editor?file=…&line=…`. It uses only the tokens, sizes and
shapes above.

- **Entry points:** a rail entry "Editor" (file-with-code icon) after "Architektur", in Expert
  mode only; the palette command "Editor öffnen" and, in the editor, `Strg P` "Datei öffnen";
  "Im Editor öffnen" on the Expert properties panel and every Plex Mono `file:line` link in a
  diagnostics list (same ref, that line). Every role may open it from Expert mode; it is read-only
  except for experts and admins on `main`, `scenario/*` and open proposals (ADR-0007, ADR-0008).
- **Layout (1440px):** the 64px rail of the `Expert` design, the usual top bar and page header
  (eyebrow "Architektur · Editor", h1, the loaded commit and the unsaved count as subtitle;
  "Verwerfen" secondary and "Speichern" primary on the right). Below: the file tree panel (232px),
  the editor panel (flexible) and the preview panel (384px) side by side, and the diagnostics panel
  under editor and preview.
- **Narrower widths** ("Preview below editor"), by the page
  content's width: from 1148px Dateien | Editor | Vorschau side by side; from 748px Dateien |
  Editor side by side with the preview below the editor at its width; below 748px the file list
  behind a "Dateien" button above the editor, the preview below the editor. Only existing panels
  and controls.
- **Collapsing the menu:** at 780px and wider the navigation is the wide sidebar or the 64px rail
  of these designs as the user sets it, on every page alike; no page switches it on its own, so the
  editor pages open wide until the menu is collapsed (*following the
  Editor designs' rail*). A 32px icon button at the sidebar's foot (lucide `panel-left-close` /
  `panel-left-open`, `text-2`, the entries' hover) toggles it, "Menü einklappen" / "Menü
  ausklappen" as its name and tooltip; it stays in view at the window's bottom edge. Ctrl+B (⌘ B)
  outside text fields, Monaco and the BPMN modeler, and the palette's "Menü ein-/ausklappen" do the
  same. The setting is kept per browser, expanded by default, and read before the first paint. The
  editor pages keep their 24px page padding in both states.
- **Narrow windows:** at 780px and wider, the rail (when collapsed) stays beside the content.
Below 780px, on every ref page, a top-bar menu button opens the navigation in a
  left-hand modal sheet; it starts closed, so the content starts in view (
  Notes). The sheet holds the wide sidebar's labelled
  entries (220px, icon and name, the existing sidebar part), not the icon rail: on a phone a
  tooltip never shows, so icons alone would leave the entries unnamed (the same approved part, no new look). It uses the existing
  Dialog overlay/surface/focus trap, and keeps a close button, right-aligned, above its scrolling
  navigation.
  Its links close it; Escape restores the opener, Ctrl/Cmd+K hands over to the palette, and a
  desktop resize restores focus to the permanent navigation. Narrow content uses 16px gutters.
  Mode, language and theme controls keep their top-bar positions. Horizontal tables scroll in
  their existing positioned containers, keeping screen-reader text inside the table's scroller;
  the whole page does not scroll sideways. Focus moves into the navigation sheet when it opens
  and back to its button when it closes.
- **File tree:** an ARIA tree of `c4visual.json`, `catalog/` and `departments/`, file names in Plex
  Mono 12px, folders with ▸ / ▾. The open file has the `accent-tint` selection of the catalog tree.
  Markers never rely on colour alone: `●` (`text-2`) for unsaved changes, also on the parent
  folder; count chips with a letter in the severity chip colours (`F` / `W` / `H`, English
  `E` / `W` / `I`), folders sum their files; ignored files in `text-muted` with "ignoriert". A
  two-line legend closes the panel; "Neue Datei" is a 32px icon button in its header, with "⋯
  Dateiaktionen" before it (see File actions).
- **File actions**: The tree header has two 32px icon buttons, "⋯
  Dateiaktionen" (ellipsis) and "Neue Datei" (plus), both only where saving is allowed (experts
  and admins on an editable ref). "Dateiaktionen" opens the shell's dropdown menu (as the ref
  switcher and the account menu: `surface`, 1px `border-control`, radius 12, 220px minimum,
  aligned to the button's right edge) with "Umbenennen oder verschieben" and "Löschen", each with
  its key in Plex Mono 12px `text-muted` (`F2`, `Entf`). The menu acts on the open file and is
  disabled without one; in the tree, `F2` and `Entf` do the same for the focused file. On a focused folder row `F2` and `Entf` rename
  or delete the whole folder, and the menu adds, after a separator, "Ordner <name> umbenennen oder
  verschieben" and "Ordner <name> löschen" (no key hint); the folder uses the same two dialogs,
  "Umbenennen oder verschieben" with the folder's file count in the description and "Ordner
  löschen?" listing its files once (Plex Mono 12px on `surface-subtle`, 1px `border`, radius 8,
  scrolling from 192px). Three
  dialogs (520px, the "ref moved" dialog's width, with the upload dialog's header, field and
  footer) change only the working copy; the save writes them: **"Neue Datei"** ("Die Datei kommt
  mit dem nächsten Speichern nach <ref>.", field "Pfad" in Plex Mono 14px, suggested `catalog/` or
  the focused row's folder, "Abbrechen" and "Anlegen" primary), **"Umbenennen oder verschieben"**
  (the path in Plex Mono 12px in the description, the field starts with the current path,
  "Umbenennen" primary) and **"Datei löschen?"** (one question, no body: "… wird mit dem nächsten
  Speichern gelöscht. Bis dahin holt „Verwerfen“ die Datei zurück.", "Löschen" primary; its footer
  has the 1px `border` top line of every dialog). The path
  is checked as typed against the save's safe-path and layout rules; under the field a 13px
  `text-3` hint names the allowed paths, and a problem (empty, unsafe, not a workspace file,
  exists, folder, unchanged) replaces it in `error-text` with the field's `error-line` border, once
  something was typed or a submit was tried.
- **Tabs:** a row on `surface-subtle`; the active tab is `surface`, 600, with `●` when unsaved and
  ×; file names in Plex Mono 12px. Under the tabs a Plex Mono 12px `text-muted` breadcrumb (path ·
  declaration at the cursor); at the bottom a 12px status row (line, column, language, LF, UTF-8 and
  the hint "`Strg M`: Tab bewegt den Fokus").
- **Preview:** h2 "Vorschau", the Plex Mono key of the shown element and a pin toggle (secondary
  36px button "Anheften"; pressed it is `accent-tint` / `accent`, 600, "Angeheftet"). A 12px meta
  line says which view and "folgt dem Cursor" or "angeheftet". The view is drawn as on the other
  designs, smaller (selected element 2px `accent`), with a short properties list below. No new view
  types.
- **Diagnostics panel:** the `Expert` design's rows, plus a segmented control "Änderungen | Alle"
  (default: the delta against the loaded commit) and chips "0 neue Fehler" (OK), "1 neu" (neutral)
  and "2 behoben" (OK). New findings carry a neutral "neu" chip; fixed ones are in `text-3` with an
  OK chip "behoben".
- **Read-only:** a neutral note under the page header (`surface-subtle`, 1px `border`, `text-2`, a
  bold "Nur lesen.") with one secondary action; no "Speichern" or "Verwerfen". By role (Key-User:
  "Zu Mein Bereich"; viewers get no action) or by ref (snapshot or commit id: "Zu main wechseln").
- **Drafts and leaving**: Unsaved changes stay in this browser as a draft
  until sign-out. The draft note is the read-only note (`surface-subtle`, 1px `border`,
  `text-2`, a bold lead-in, one secondary action) under the page header; times are relative ("vor
  20 Min.", the full time on hover). **"Entwurf wiederhergestellt."** ("Ungespeicherte Änderungen
  an 2 Dateien, in diesem Browser aufbewahrt (zuletzt vor 20 Min.).", "Ausblenden"): the editor
  opened with a draft of this browser. A draft that started on another commit has no note of its
  own (following the designs' "Stand geändert" dialog*):
  the editor opens it, writable, on that commit with the "Stand geändert" dialog, which carries it
  over to the ref's commit ("Aktualisieren"; "Abbrechen" keeps working on the older commit, and
  "Speichern" opens the dialog again); the draft is written again on the commit it is on. When
  that older commit cannot be loaded, the page header's "Verwerfen" removes the draft and loads
  the ref's commit. **"Entwurf in einem anderen Tab ersetzt."** (*the same note, one draft per user and ref*; "main ist auch in einem anderen
  Tab geöffnet, und der hat den Entwurf dieses Browsers ersetzt: nach einem Neuladen wären Ihre
  Änderungen von hier nicht mehr da. …", "Hier behalten"): another tab of this browser wrote or
  removed the draft of the ref while this tab has unsaved work; this tab's next write ends it.
  **Leave dialog** (520px, the process editor's "Änderungen
  verwerfen?" dialog: header with title and description, footer with a 1px `border` top line, as
  the approved `ProcessReview` design draws it): it asks
  before leaving the editor with unsaved changes for another page or ref, and before signing out.
  "Weiter bearbeiten" is always primary, the other button secondary. Three wordings: **"Editor
  verlassen?"** / "Verlassen" when the draft keeps the work ("… bleiben als Entwurf in diesem
  Browser und sind wieder da, wenn Sie den Editor von main öffnen."); **"Änderungen verwerfen?"** /
  "Verwerfen" when this browser could not store the draft ("… gehen verloren, wenn Sie die Seite
  verlassen.") and, with the sign-out text, on signing out, which removes the drafts ("… gehen beim
  Abmelden verloren: Entwürfe bleiben nur bis zum Abmelden in diesem Browser."). Reloading or
  closing the tab gets the browser's own question.
  **"Verwerfen" asks first** (following the approved
  "Änderungen verwerfen?" dialog; no new look*): the page header's "Verwerfen" opens the same
  dialog ("Ungespeicherte Änderungen an 2 Dateien gehen verloren.", "Verwerfen" secondary,
  "Weiter bearbeiten" primary) before it drops the working copy's changes and their draft; Escape
  and a click outside keep everything. The "Verwerfen" of a draft whose commit cannot be loaded
  stays one click (there is no working copy to lose). The "Entwurf wiederhergestellt." note is
  done once nothing of the draft is unsaved (discarded, saved or typed back): work made after that
  does not bring it back.
- **Save dialog** (800px, like the upload dialog): title, "one commit on <ref>", the base commit
  and the gate verdict as a chip ("Keine neuen Fehler", OK; a refusal is the upload dialog's error
  note, which names the new error, e.g. "1 neuer Fehler verhindert das Speichern"), then DATEIEN
  (path + "geändert" / "neu" / "gelöscht" / "verschoben" chip), ÄNDERUNGEN AM MODELL (Neu /
  Entfernt / Geändert chips, Plex Mono keys, a 13px field line for changes), DIAGNOSEN (new and
  fixed rows) and the optional message. Footer: "Abbrechen", "Als Vorschlag speichern" (secondary),
  "Speichern" (primary). While the gate refuses, "Als Vorschlag speichern" and "Speichern" are both
  disabled: the gate covers proposal create, append and merge as well, with no override for any
  role (ADR-0021, planned).
  After the
  server refuses the save for new errors (422 `compile_errors`), DIAGNOSEN lists the server's
  errors as the new rows in place of the browser's new errors; the browser's new warnings and
  infos and its fixed findings stay. No new look.
  The 13px field lines show
  in every audience mode and come from the review's renderer: the review's label, then the value
  and what happened ("<label>: <value> hinzugefügt" / "entfernt", "<label>: <alt> → <neu>", a
  whole step or lane by its label alone, "Schritte in neuer Reihenfolge"). The design's "Schritt
  Task_Auftrag: via crm_erp_angebot hinzugefügt" reads "Schritt Task_Auftrag · Über:
  crm_erp_angebot hinzugefügt": the field name is translated ("Über", "Via") and joins the step
  with " · " as on the review. Key-User and Management read names, without Plex Mono; Experts see
  the DSL paths, step ids and enum keywords in Plex Mono. No new look.
  Outside Expert mode a lane reads "Lane <role>", with the
  role taken from the change (else "Lanes"), and a step without a name reads "Unbenannter
  Schritt"; Experts keep the ids. No BPMN lane names are looked up. No new look.
  "Abbrechen" closes the
  dialog while a save is pending, and the user may edit on. When "Als Vorschlag speichern" is then
  answered and the files changed meanwhile, the editor stays with the work unsaved and shows the
  neutral note under the page header (the read-only note's look, one secondary action):
  "**Vorschlag #13 angelegt.** Was Sie danach geändert haben, ist nicht darin. Ihre Änderungen
  bleiben hier ungespeichert." with "Vorschlag öffnen". Opened again while the save is pending,
  the dialog shows the pending button label ("Vorschlag wird angelegt …") with both save buttons
  disabled. No new look.
- **"Ref moved" dialog** (520px): "<ref> wurde inzwischen geändert", who moved it to which commit,
  and that nothing is lost. Each file gets a neutral chip: "nur bei Ihnen geändert" (kept), "nur in
  main geändert" (taken over), "auf beiden Seiten geändert" (path in 600, inside a bordered box with
  the segmented control "Meine Fassung | Fassung aus main | Im Vergleich bearbeiten"; the last one is
  the default and opens Monaco's diff editor). A neutral note explains what "Aktualisieren"
  (primary) and "Abbrechen" do. Conflicts are not findings: no severity colours.

**Monaco theme from the tokens.** Monaco takes colours as values, not CSS variables: build the
theme from the computed `--c4v-*` values and define it again when the theme or the branding
changes. Light and dark come from the same mapping. A colour the table leaves out falls back to
Monaco's own default (often its blue), so the table covers every widget the editor shows: lists,
quick input (F1, Ctrl+G), find, rename and the reference peek take the command palette's look
(`accent-tint` selection with `text`, `accent` matches, `surface-subtle` hover). The tokens are
opaque, but Monaco draws the other find matches, the "Find in selection" range and the Ctrl+G
line over the selections and indent guides and registers them as "must not be opaque": they take
their token's `#rrggbb` with a fixed alpha of `80` (50 %), so after Alt+Enter in find every
match's selection stays visible and the Ctrl+G line keeps the indent guides. The overview ruler's
mark of a find match takes the same alpha: opaque, it hides the marks under it on its line (the
selection's other occurrences, the word highlights, the matching bracket).

The comparison (the editor's and the conflict dialog's) marks what the right side has more or
other in the accent and what the left side has in neutral grey, as the scenario comparison's
"Neu" (`accent-tint`) and "Entfernt" (`track`, `connector`): never in a severity colour and
never in Monaco's own green and red. Monaco draws a line background and, over it, a text
background, both over the selection and the indent guides: the changed characters of a changed
line and every added or removed line show the text's colour over the line's. A light token at a
high alpha cannot do that (it marks a line weakly and still hides most of a selection), so each
side takes its family's line colour at a low alpha, the same for the line and the text:
`accent-line` at `12` (7 %) on the right, `connector` at `1c` (11 %) on the left. A changed line
then shows about as `accent-tint` / `track` on `surface` and the stacked shade a step further.
The alphas are as strong as comments (`text-muted`) allow, which keep 4.5:1 on the stacked shade
in light and dark, and a selection under both keeps over three quarters of its distance to
`surface`. The 4.5:1 is measured with the product's tokens. A branded accent darker than the
default blue takes comments on the right side's stacked shade lower in light, where
`accent-line` is the configured colour: to about 4.4:1 for a dark navy and 4.1:1 at worst
(black), an accepted limit, as on the cursor's line (4.2:1). In dark every branded accent keeps
4.5:1. The comparison's own overview ruler shows `accent-line` / `connector` themselves,
opaque as the ruler's other marks (nothing is drawn under them), and the stripes beside lines
that only the other side has are `border-control`.

Two colours Monaco registers as "must not be opaque" stay opaque, because nothing is drawn under
them: the inactive selection
(Monaco draws a selection under the indent guides and every decoration, and half of `track` would
hardly show on `surface`) and the overview ruler's mark of the Ctrl+G line (Monaco draws it first,
the problems, find matches and occurrences over it). Monaco 0.57 draws
code in hovers (the keys and keywords the language server's hover shows) in the hover's
foreground (`text`) on `textCodeBlock.background`, `surface-subtle` as the app's code blocks; it
reads no `textPreformat.*`, which are mapped too, so that a later Monaco reading them does not
fall back to its red.

| Monaco colour or token rule | Token |
|---|---|
| `editor.background`, `editorGutter.background` (minimap off) | `surface` |
| `editor.foreground`, `editorCursor.foreground`, `editorLineNumber.activeForeground` | `text` |
| `editorLineNumber.foreground` | `text-muted` |
| `editor.lineHighlightBackground` (the cursor's line: translucent, the token with alpha `33`, so every token colour below keeps 4.5:1 on it, light and dark) / `editor.lineHighlightBorder` (its opaque 2px frame) | `surface-subtle` / `surface-subtle` |
| `editor.selectionBackground` / `editor.inactiveSelectionBackground` (both opaque: nothing is drawn under a selection) | `accent-tint` / `track` |
| `editorIndentGuide.background1` / `.activeBackground1`, `editorWhitespace.foreground` | `border` / `border-control` / `border` |
| `editorError.foreground` / `editorWarning.foreground` / `editorInfo.foreground` (wavy underline, overview ruler) | `error-line` / `warning-line` / `info-line` |
| `editorOverviewRuler.errorForeground` (Monaco gives the error's mark a red of its own; the warning's and the info's follow the row above) | `error-line` |
| `editorWidget.background`, `editorHoverWidget.background`, `editorSuggestWidget.background` | `surface` |
| `editorWidget.border`, `editorHoverWidget.border`, `editorSuggestWidget.border` | `border-control` |
| `editorSuggestWidget.selectedBackground` / `.highlightForeground` | `accent-tint` / `accent` |
| `focusBorder` | `accent-line` |
| `scrollbarSlider.background` / `.hoverBackground` | `border-control` / `connector` |
| `diffEditor.insertedLineBackground`, `diffEditor.insertedTextBackground` (translucent: the token with alpha `12`; the text lies over the line) | `accent-line` (not a severity colour) |
| `diffEditor.removedLineBackground`, `diffEditor.removedTextBackground` (translucent: the token with alpha `1c`) | `connector` (not a severity colour) |
| `diffEditorOverview.insertedForeground` / `.removedForeground` (the comparison's own overview ruler, opaque) | `accent-line` / `connector` |
| `diffEditor.diagonalFill` (the stripes beside lines that only the other side has) | `border-control` |
| `foreground`, `editorWidget.foreground` / `descriptionForeground` / `icon.foreground` | `text` / `text-3` / `text-2` |
| `errorForeground` (only the find widget's "Keine Ergebnisse", no finding: as the palette's empty state) | `text-3` |
| `widget.border` (find widget, quick input, rename) | `border-control` |
| `textLink.foreground` / `.activeForeground`, `editorLink.activeForeground` (Ctrl+hover link to a definition) | `accent` / `accent-hover`, `accent` |
| `toolbar.hoverBackground` / `.activeBackground`, `progressBar.background` | `surface-subtle` / `track`, `accent-line` |
| `editorLightBulb.foreground` / `editorLightBulbAutoFix.foreground` (the quick fixes' light bulb; its menu follows the widget and list rows) | `text-2` / `accent` |
| `list.activeSelectionBackground` / `.activeSelectionForeground` (the palette's selection) | `accent-tint` / `text` |
| `list.inactiveSelectionBackground` / `.inactiveSelectionForeground`, `list.hoverBackground` | `track` / `text`, `surface-subtle` |
| `list.highlightForeground`, `list.focusHighlightForeground` | `accent` |
| `quickInput.background` / `.foreground`, `quickInputTitle.background` | `surface` / `text`, `surface-subtle` |
| `quickInputList.focusBackground` / `.focusForeground` / `.focusHighlightForeground` | `accent-tint` / `text` / `accent` |
| `pickerGroup.foreground` / `.border` (as the palette's group headings) | `text-muted` / `border` |
| `keybindingLabel.background` / `.foreground` / `.border`, `.bottomBorder` (as `kbd`) | `surface` / `text-3` / `border-control` |
| `input.background` / `.foreground` / `.border` / `.placeholderForeground` | `surface` / `text` / `border-input` / `text-muted` |
| `inputOption.activeBackground` / `.activeForeground` / `.activeBorder` (pressed toggle), `.hoverBackground` | `accent-tint` / `accent` / `accent-line`, `surface-subtle` |
| `inputValidation.errorBackground` / `.errorBorder`, `.warning…`, `.info…` (invalid input only) | `error-bg` / `error-line`, `warning-bg` / `warning-line`, `info-bg` / `info-line` |
| `editor.findMatchBackground` / `.findMatchBorder` (current match) | `accent-tint` / `accent-line` |
| `editor.findMatchHighlightBackground` (other matches) / `.findRangeHighlightBackground`, `editor.rangeHighlightBackground` (translucent: the token with alpha `80`) | `border-control` / `track` |
| `editorOverviewRuler.findMatchForeground` (translucent: the token with alpha `80`), `.rangeHighlightForeground` (the Ctrl+G line's mark, opaque: drawn under the other marks) | `connector` |
| `peekView.border`, `peekViewTitle.background`, `peekViewTitleLabel.foreground` / `peekViewTitleDescription.foreground` | `accent-line`, `surface-subtle`, `text` / `text-3` |
| `peekViewEditor.background` / `.matchHighlightBackground` | `surface` / `border-control` |
| `peekViewResult.background` / `.fileForeground` / `.lineForeground` / `.matchHighlightBackground` | `sidebar` / `text` / `text-2` / `border-control` |
| `peekViewResult.selectionBackground` / `.selectionForeground` | `accent-tint` / `text` |
| `textCodeBlock.background` (code in hovers; Monaco 0.57 reads only this), `textPreformat.foreground` / `.background` (mapped for a later Monaco) | `surface-subtle`, `text` / `surface-subtle` |
| Monarch `keyword` (declaration keywords: `system`, `interface`, `process`, `step`, `local`, …); semantic `declarationKeyword` | `code-keyword` |
| Monarch `attribute` (attribute keywords: `protocol`, `carries`, `from`, …); semantic `attributeKeyword` (also `where … not in` and a `properties` key) | `text-3` |
| `string` (strings and text blocks), `number`; semantic `fixedValue` (`rest`, `json`, `event`, `schedule`, `sum`, `up`, `true`, …) | `code-string` |
| `operator` (`->`, `<->`, `.`, `,`, `+ - * /`, `( )`, `{ }`) | `text-3` |
| `comment` | `text-muted`, italic (IBM Plex Mono Italic) |
| semantic `declaredId` (the id a declaration declares) | `text`, bold drawn at 600 (IBM Plex Mono SemiBold) |
| semantic `reference.architecture` (systems and their parts, actors, OT, interfaces, the organisation, roles, processes, steps, capabilities) | `palette-teal-border` |
| semantic `reference.data` (Stammdaten objects and groups, transaction data, fields, KPIs, reports) | `palette-pink-border` |
| semantic `reference.physical` (schemas, tables, columns) | `palette-indigo-border` |
| semantic `unresolvedReference` (from the first unknown segment of a path on; the finding's wavy underline says the rest), identifiers before the semantic tokens arrive | `text` |

Font: `fontFamily` `--c4v-font-mono` (IBM Plex Mono, bundled), `fontSize` 13, `lineHeight` 20, no
ligatures; line numbers 12px through CSS on `.line-numbers`. The Monarch tokenizer is the fast first pass (keywords, literals,
operators, comments; identifiers `text`), the language server's semantic tokens
(`@c4visual/dsl/semantic-tokens`: a type per role, the reference's family as its modifier, matched
by Monaco as `<type>.<modifier>`) then colour every word by role. Monaco draws a rule's `bold` as
700; `code-editor.css` draws it at 600, the bundled SemiBold.

## Process editor

A separate editor page `/r/$ref/process/$id/edit`, and journey links only for
processes without BPMN, so the approved journey stays read-only otherwise and each kind of process
has one save flow. bpmn-js keeps its layout and icons; only colours, placement and the panel are
designed. The designs use only the tokens, sizes and shapes above.

- **Process actions:** The diagram action opens directly from the journey header. The compact
  ellipsis beside it is labeled “More actions” (“Weitere Aktionen”) and contains archive or
  restore, followed by delete.
- **Entries** (`ProcessEntry`): the journey header's "BPMN bearbeiten" (the `Journey` design stays
  unchanged) and "Verknüpfung bearbeiten" in the step details of a BPMN task, which deep-links to
  the editor with the task selected. A process without BPMN gets no "BPMN bearbeiten": one without
  BPMN and without steps gets "Diagramm anlegen" (web-process-new-diagram; it opens the editor page
  with the template: one pool named after the process with one start event), one with DSL steps offers "Diagramm erzeugen" under the interview's
  scope: it opens the same editor, where an explicit action previews the canonical
  generator before the ordinary save. Unsupported performers/structures or an occupied initial
  file refuse clearly; discard writes nothing. In
  a process without BPMN, "Verknüpfung bearbeiten" turns the step details into a small form (System
  or "ohne IT (von Hand)", Rolle, liest, schreibt, plus "über" for Experts), the change line (the
  summaries) and the findings delta as one line, "Abbrechen" and "Vorschlag senden" (Experts: "Abbrechen", "Als Vorschlag speichern"
  secondary and "Speichern" primary, as in the editor page's Expert dialog). "Neuer Prozess" is a
  secondary button in the header of Mein Bereich's "Meine Prozesse"; its 640px dialog asks for
  name, description and "Diagramm zeichnen" or "Schritte auflisten" (the KeyUser design's radio
  buttons); Expert mode adds the id and the target files. "Weiter zum Diagramm" sends one
  proposal with the process and the template `.bpmn` and opens the editor page on the proposal,
  where the drawing is saved into it; "Schritte auflisten" ends with "Vorschlag senden" (Experts:
  "Als Vorschlag speichern", "Speichern") and the edit panel's sent state in the dialog (after the story's acceptance criteria). For Experts on `main` and `scenario/*`,
  "Weiter zum Diagramm" commits the process and its template and opens the editor page on that
  ref, with "Als Vorschlag speichern" beside it as in "Schritte auflisten"; on a proposal ref
  "Neuer Prozess" adds to that proposal: "Zum Vorschlag hinzufügen" for its author's listed steps,
  "Weiter zum Diagramm" for the drawing, an Expert's commit (following
  the Expert footers above). The design's neutral "neu" chip next to the h1 shows on a proposal ref
  for a process the proposal's target (`main` or the scenario) does not have, from the open
  proposals' list and the target's model; not on `main`, a scenario or for a process the target
  has. The design's line "Neuer Prozess, noch nicht gespeichert" is not built: with this flow the
  editor never shows an unsaved new process. Entries show only for Key-Users of the owning department, experts and admins, and only on
  `main`, `scenario/*` and open proposals, in Key-User and Expert mode: Management mode hides
  them, whatever the role, as [Prüfung](#prüfung) carries no actions there. An admin, who starts in Management mode, sees them after switching to Key-User or Expert
  mode. The editor page itself, opened by its address, follows the role, so switching modes there
  keeps unsaved changes.
- **Page (1440px):** the 64px rail ("Prozesse" active), the top bar, the page header ("Prozesse ·
  Vertrieb", h1 "<Prozess> bearbeiten", the loaded commit; "Zur Journey" secondary), then the **save
  bar**: one panel row with `●` and the unsaved count, neutral chips per kind of change, the live
  check chips of the Editor's diagnostics panel, `Strg S`, "Verwerfen" and "Speichern" (primary). A
  new error disables "Speichern"; without changes both buttons are disabled. Below: the Diagramm
  panel (flexible) and the Verknüpfung panel (360px) side by side. The chips are the design's ("1
  Aufgabe neu", "1 Aufgabe entfernt", "1 Aufgabe umbenannt", "1 Verknüpfung geändert"), zeros left
  out; a drawing change none of them counts (shapes moved, flows redrawn) says "Ungespeicherte
  Änderungen am Diagramm" instead of a number. The save bar uses the change kinds of the save dialog and the review too, so a retyped task
  (a task made a user task through the replace menu, also a task made a gateway or an event) adds
  the neutral chip "1 Typ geändert" / "2 Typen geändert" after "umbenannt" and counts towards the
  number; a type-only change is no longer "Ungespeicherte Änderungen am Diagramm". Other retyped
  flow nodes (an event made another event) are not counted, as other flow nodes are not. The
  design's chip look, no redraw.
- **Diagramm panel:** h2 and the OK chip "6 von 6 Aufgaben verknüpft", or the info chip "1 nicht
  verknüpft" with two 36px icon buttons ‹ › that select the previous or next unlinked task, scroll
  it into view and move focus to the panel's System field; zoom and "Einpassen" on the right. The
  canvas has a fixed height and pans and zooms inside; the page never scrolls sideways. The diagram
  is drawn as `BpmnView` draws it (badges above, data lines below, legend underneath); the selected
  task has the 2px `accent` line. The bpmn.io watermark stays untouched.
- **bpmn-js tools in the tokens:** palette, context pad and menus are `surface` cards with 1px
  `border-control`, radius 8; icons `text-2`; hover and the active tool `accent-tint` / `accent`;
  the palette tooltip is a light card with the shortcut in the kbd style. "Ändern in" is bpmn-js's
  default replace menu (ADR-0025: default modules only; they have no "Anhängen" menu, the context
  pad appends directly): the top bar's search field without a placeholder (its name is the menu
  title) and no group headings, as bpmn-js leaves its groups unnamed. Direct editing: `surface` with a 2px `accent` outline.
  Lasso and space tool: `accent-tint` with a solid 1px `accent` line (no dashes). Delete and "drop
  not allowed" are never red (`track` for the target).
- **Collapsed sub-processes** (BpmnView and the modeler; no design shows them): the breadcrumbs are
  a `surface` card with 1px `border-control`, radius 8, `accent` links, the current plane in
  `text` and `text-muted` chevrons; the drill-down button is `accent-fill` with the icon in
  `on-accent`, radius 4; focus outlines `accent-line`. bpmn-js keeps their place, size and icons.

- **Verknüpfung panel:** label AUFGABE, the task name (renamed on the canvas), its lane, state chips
  ("verknüpft" OK or "nicht verknüpft" info, neutral "neu"), then System (combobox plus "ohne IT (von
  Hand)"), Liest / Schreibt (chips with × and "Daten hinzufügen"), Rolle (from the lane, "Andere
  Rolle") and the task's findings. Changes apply to the working copy at once; there is no apply
  button. A lane shows "Wer arbeitet hier?", nothing selected shows the process and a hint. Expert
  mode adds the BPMN id and keys in Plex Mono, "Über" and the source with "Im Editor öffnen".

  Drawn under the lane panel in "Weitere Zustände" on the ProcessEdit designs:
  - A selected **pool** opens the lane panel with the label POOL and the pool's name, since a
    `lane` statement may also name a participant (spec §13). Its "Wer arbeitet hier?" applies to
    the tasks without a role of their own that no lane with a role covers ("Gilt für 0 Aufgaben …"
    when every lane has one).
  - **"Andere Rolle"** shows in Expert mode too, under Rolle as in Key-User mode, so Experts can
    set a step's own role.
  - In Expert mode the **lane (or pool) panel** adds the BPMN id under the name, the performer's
    key in the combobox and Quelle: the `file:line` of the `lane` statement and "Im Editor
    öffnen", as for a task. A lane without a `lane` statement shows no Quelle.
- **Search in the pickers:** a System, "Daten hinzufügen" or "Schnittstelle hinzufügen" menu, and
  the role menus ("Andere Rolle" under Rolle, the lane panel's "Wer arbeitet hier?", Rolle of a
  step without a lane; "Rolle der Lane" or "Keine Rolle" counted as "Kein System" is), with
  more than 15 entries gets a search row at its top, built like the command palette's input in
  the menu's sizes: the 16px search icon in `text-muted`, a borderless 14px input with the
  placeholder "Suchen …" in `text-muted`, 1px `border` below, the row staying on top while the
  items scroll. The field has focus when the menu opens; typing filters the items (they keep the
  menu's look, headings only with matches), ↓ moves into them, Enter picks the first, which has the
  look of the item with focus while the field has it; "Kein System" and its like clear the field, so
  while searching they show only for a query they begin with, last behind a line, or first once the
  query reaches their second word and nothing else begins with it; no match
  shows "Keine Treffer" as the palette's empty state. An action after the entries (such as
  "Neues Werkzeug…") stays below them whatever the query, under "Keine Treffer"; Enter
  never picks it. Menus with 15 entries or fewer stay as drawn, with type-ahead. Drawn at the end of
  "Weitere Zustände" on the ProcessEdit designs: the open System menu, the filtered one, "Daten
  hinzufügen" filtered (only the heading with matches) and "Keine Treffer". The role menus have the
  same row (field name "Rollen suchen"), their headings Rollen, Externe Akteure and Abteilungen only
  with matches; a role menu with its own width is 320px wide with the field, as "Daten hinzufügen".
- **Step-linking menus and notes** (no new look: the shell's dropdown menu and its neutral note,
  built them, drawn at the end of "Weitere
  Zustände" on the ProcessEdit designs, after the search figures). A System field without a
  system shows the placeholder "System wählen" in `text-muted`. Its menu is the shell's dropdown
  (`surface`, 1px `border-control`, radius 12, the shell's shadow, 40px items in 13px) as wide as
  the field: "Kein System" first in `text-2`, ticked in `accent` while no system is set, then the
  systems and modules by name, and after a separator "Neues Werkzeug…". "Daten hinzufügen" opens
  the same menu, as wide as its longest entry and at least 220px, with the headings "Stammdaten"
  and "Bewegungsdaten" in the label style (12px, semibold, capitals, `text-muted`) over the data
  not listed yet; with all listed it says "Alle Daten sind schon eingetragen." The heading in the
  filtered "Daten hinzufügen" figure has this label style too. A `.bpmn` without a
  drawing shows the notice in the Diagramm panel and below it the list "Aufgaben" (label style):
  one 40px row per task with its name and the chip "verknüpft" (OK) or "nicht verknüpft" (info),
  the selected row on `accent-tint`, where the info chip keeps its shape and info text colour on a
  `surface` fill (dark mode: the card surface `#1C1D1B`), since `accent-tint` is its own fill;
the panel links the selected task and the `.bpmn` is
  never written (ADR-0025). Below "Aufgaben" the list "Lanes und Pools" (label style) has the same
  40px rows for the file's pools, then its lanes, in file order, each with its name and the
  neutral chip "Pool" or "Lane" (`track`, `text-2`); a row opens the lane and pool panel ("Wer
  arbeitet hier?"), and a file without lanes and pools has no such list. The notice
  above the lists keeps its wording, "ihre Aufgaben lassen sich unten verknüpfen" (following the
  design: it names what every such file has; the second list appears only with lanes or pools and
  carries its own heading*). A change that does not apply leaves the working copy as it was and puts
  the neutral note below Schreibt: `surface-subtle`, 1px `border`, radius 8, 13px `text-2`, "<Datei>
  hat einen Syntaxfehler. Verknüpfungen lassen sich erst ändern, wenn er behoben ist." or "Diese
  Änderung ließ sich nicht übernehmen. Die Arbeitskopie ist unverändert."; Expert mode adds the
  reason in Plex Mono.
- **Neues Werkzeug…** (the menu item is drawn in the System menu on the ProcessEdit designs;
the dialog has no design): the System menu ends, after a separator, in "Neues Werkzeug…"
  with the plus icon of "Daten hinzufügen". It opens a 520px dialog in the Editor's file-dialog
  look: title "Neues Werkzeug", what happens (a local element of the department, linked to the
  task), the Name field with the 12px hint or the error line of the EditPanelStates design ("Bitte
  geben Sie einen Namen ein."), below it the Art field of "Wir nutzen ein Werkzeug, das fehlt" as
  the KeyUser design draws it ("Excel-Liste" first, "Software", "Portal eines Partners"; the same
  category mapping as the form, and "Portal eines Partners" sends `external`), the LOC-001 note of
  the ProposalKeyUser design in `text-2`, footer "Abbrechen" / "Anlegen und verknüpfen" (primary).
  "Wer nutzt es?" stays the form's: the linked task is the use. A local system in the System field
  gets the warning chip "lokal (Schatten-IT)" of the element panel below the button, and its
  C4V-LOC-001 shows as a finding card under "Befunde dieser Aufgabe".
- **Word for a lane:** German texts say "Lane" (label LANE, "Lane Vertriebsinnendienst", "· von
  der Lane"), as the modeler, the diagnostics and BPMN tools do; never "Bahn".
- **Read-only:** the Editor's neutral note replaces the save bar (by role: "Zur Journey"; by ref:
  "Zu main wechseln"); palette and context pad are hidden, the panel only shows the links.
- **Save** (`ProcessReview`, 800px as the Editor's): Key-Users get "Als Vorschlag speichern" with
  ÄNDERUNGEN AM DIAGRAMM (Neu / Entfernt / Umbenannt / Typ geändert / Verschoben), VERKNÜPFUNGEN,
  VERKNÜPFUNGEN, DIE ENTFERNT WERDEN (a neutral `surface-subtle` box: a consequence, not a finding),
  DIAGNOSEN, a required title and an optional description; footer "Abbrechen" / "Vorschlag senden".
  Experts also see DATEIEN (the `.bpmn` only when the drawing changed, with a note that it is
  rewritten, ADR-0025) and "Als Vorschlag speichern" / "Speichern". Leaving with unsaved changes
  asks "Änderungen verwerfen?" (520px: header with title and description, then "Verwerfen" secondary
  and "Weiter bearbeiten" primary in a footer with a 1px `border` top line). This look holds for
  every leave dialog: the Editor's (`Editor` designs) and the forms' "Änderungen verwerfen?" in Mein
  Bereich draw the same footer border.
  The save bar's "Verwerfen" asks the same question first ("Ungespeicherte Änderungen an
  Order-to-Cash gehen verloren."), since the modeler remounts and nothing brings the drawing back.
  A session that ends under unsaved work (its hours are over, or an admin ended it) keeps the
  editor as it is, as the page keeps no draft: before the sign-in opens, the same dialog says
  **"Sitzung beendet"** ("Ihre Sitzung ist beendet. Melden Sie sich in einem anderen Tab erneut an
  und speichern Sie dann hier. Wenn Sie sich auf dieser Seite anmelden, gehen die ungespeicherten
  Änderungen an Order-to-Cash verloren.", "Verwerfen und anmelden" secondary, "Weiter bearbeiten"
  primary and focused). After "Weiter bearbeiten" the read-only note's look above the save bar
  says "**Sitzung beendet.** Melden Sie sich in einem anderen Tab erneut an und speichern Sie dann
  hier. Ihre Änderungen bleiben auf dieser Seite erhalten." with the one secondary action "In
  neuem Tab anmelden"; it goes once the same user is signed in again with the same role and
  department grants and comes back to the tab. Changed accounts or grants stay held away from
  unsaved work until it is saved or explicitly discarded; after discard the current account and
  permissions take over (*following the no-lost-work goal and invariant 8;
  every save is still authorized by the server*). A save
  answered 401 keeps its dialog open with the error note "Ihre Sitzung ist beendet. Melden Sie
  sich in einem anderen Tab erneut an und speichern Sie dann noch einmal.". The Editor's "Stand
  geändert" dialog is reused; a `.bpmn` changed on both sides offers only "Meine Fassung | Fassung
  aus main". A save
  answered after "Abbrechen" closed its dialog, with the drawing or the links changed meanwhile,
  keeps the page: a proposal shows the same neutral note as the Editor's above the save bar
  ("**Vorschlag #13 angelegt.** …", "Zur Journey des Vorschlags"); a commit moves the page to the
  new commit with the later changes unsaved, as "Meine Fassung" does, without the "Stand
  geändert" dialog. No new look.
  The save dialog and the review use the
  same change kinds, so ÄNDERUNGEN AM DIAGRAMM also lists "Typ geändert · <n>" with
  the retyped elements as chips, in the order listed above (Typ geändert after Umbenannt, as in the
  review's chips); a type-only change is no longer "Nur die Anordnung …". The design's row look, no
  redraw.
  *when the process of a new diagram got a diagram in
  the ref meanwhile, "Stand geändert" shows that file in the same bordered row with the chip "in
  main angelegt" and the same segmented control, "Mein neues Diagramm | Diagramm aus main", and a
  12px hint per pick; the row look of the design, no redraw.
- **Review look** (`ProcessReview`): "Änderungen im Ablauf" draws the proposed diagram read-only.
  A changed task gets the emphasis colour `text` on its outline and a neutral chip (`track`,
  `text-2`) in the top badge row: "neu", "umbenannt", "verschoben" or "neu verknüpft". Removed tasks
  and renamed lanes are listed under the diagram. Changes are not findings: no severity colours. In
  dark mode `text` equals the task stroke, so there only the chip marks a change. A task changed in several ways gets one chip
  per kind; on a task with findings the change chips come first in the same top row (so a task
  keeps at most two badge rows; chips wider than the task, as "Typ geändert" and "neu verknüpft" of a
  newly linked one, wrap within that row); a warning's or error's line and the highlight win over the `text`
  outline (the chip still marks the change), "not linked" does not; the line under the diagram adds
  "Verschoben: <Aufgabe> (<Lane> → <Lane>)" and removed lanes; with several changed processes the
  panel repeats per process, titled "Änderungen im Ablauf: <Name>". *a task whose BPMN type changed (a task made a user task through the replace
  menu, also a task made a gateway or an event) gets the same neutral chip "Typ geändert", after
  "umbenannt" (chip order: neu, umbenannt, Typ geändert, verschoben, neu verknüpft; the legend and
  the header counts follow it, "1 Typ geändert", "2 Typen geändert"). No line under the
  diagram: the chip says it all.
  That is a new kind in the existing set, not a new look.
  Sequence flows drawn,
  deleted or reconnected (the steps run in another order) are not "only the layout". The save
  dialog's ÄNDERUNGEN AM DIAGRAMM and the review's line under the diagram say "Die Verbindungen im
  Ablauf haben sich geändert (n)." / "The connections in the flow changed (n).", in the same text
  line and style as "Nur die Anordnung …", also after the other rows or groups, so a flow change is
  never hidden. The review adds "Weitere Elemente im Diagramm haben sich geändert (n)." for events,
  gateways and new lanes, which get no chip. The save dialog lists a drawn or deleted lane under
  Neu or Entfernt. No new chip, row or mark; the save bar stays as it is. *the sentences name the elements. The flow sentence names each changed flow by
  its ends, "… (2): Auftrag prüfen → Auftrag bestätigen, Start → Auftrag anlegen (neu)" (a drawn
  flow adds "(neu)", a deleted one "(entfernt)" with its ends in the earlier diagram, a reconnected
  one shows its new ends), in the review and in the save dialog; the review's other sentence names
  each element with its change, "Ende (Endereignis → Zwischenereignis)", "Lane Versand (neu)",
  "Start (vorher Anfrage, Vertrieb → Versand)" (an unnamed event or gateway by its type, the
  modeler's label). A long list stays one sentence in its text line, no list or extra row: it
  names at most five, then "und n weitere" / "and n more". No per-task "Ablauf geändert" chip is
  planned: the sentences say what changed. In Expert mode each name in the sentences gets its BPMN id after it in Plex Mono 12px,
  `text-muted`, as the groups write a task ("Exklusives Gateway Gateway_1 → Auftrag prüfen
  Task_Pruefen"), in the review and in the save dialog, so two unnamed gateways read apart; an end
  without a flow node shows only its id. Key-User and Management mode keep the plain sentence, and
  the cut-off after five names stays. No new look. Message flows between pools drawn, deleted or
  reconnected are not "only the layout" either (they decide the handovers between pools, spec
  §13). The save dialog and the review say "Die Nachrichtenflüsse zwischen den Pools haben sich
  geändert (n): Bestellen → Lager (neu)" / "The message flows between the pools changed (n): …",
  in the same text line and style, after the flow sentence, with the same names, "(neu)",
  "(entfernt)", cut-off and Expert ids; an end on a pool's border is the pool's name, "Unbenannter
  Pool" without one. No new chip, row or mark. A lane whose role
  changed is listed after the tasks in "Neu verknüpft:", "Lane Versand, Rolle jetzt Außendienst"
  or "Lane Versand, keine Rolle mehr", and counted in the "neu verknüpft" chip, as "umbenannt" and
  "entfernt" count lanes; the lane gets no mark on the diagram, as a renamed lane does not. A new
  lane is only "neu" (in the sentence of the other elements), whatever its role, as a new task is.
- Findings and review changes share the upper badge row. An unmapped task shows the full info chip
  when alone and its icon beside another finding or change. Below this row, linked system names
  wrap within the task width plus 1.5rem. The process flow has a **Show system names** button
  for switching these badges on and off during a discussion.

## Prüfung

The `Review`, `Proposal`,
`ProposalKeyUser` and `LocalElements` designs show change proposals (ADR-0023) and the review queue
for local elements. They use only the tokens, sizes and shapes above; new are the page layouts, the
nav badge, the field lines of the diff, the comment anchor chip and the dialogs.

- **Entry:** one nav entry "Prüfung" (clipboard-with-check icon) for every role, last: after
  "Editor" on the 64px Expert rail, after "Architektur" in the wide sidebar. A count badge
  (`accent-tint` / `accent`, 12px 600, 18px high, a 2px `sidebar` ring) shows what waits for the
  viewer. Route `/r/$ref/review`, two tabs as a segmented control: "Vorschläge · n" and "Lokale
  Elemente · n"; filters live in the URL. The ref switcher shows a proposal as `#10 · <title>`.
- **Audience modes:** in Management mode and for viewers the list, the review page and the local
  elements carry no actions and use plain words, but the Gespräch keeps its comment box for every
  role, viewers included (ADR-0023: viewers comment through a session); only "Als Rückfrage
  markieren" is for Experts and admins. The other editing screens follow the same rule: Management
  mode hides the edit entries of [Mein Bereich](#editing-in-mein-bereich) and of the
  [process editor](#process-editor), and the upload entry: "Hochladen" in the page
  headers (also the secondary one on this page) and the palette's "Aktionen" group "Dateien
  hochladen". On a ref without files, the empty states of the
  diagnostics list and the landscape (and the other view pages) give roles that may upload one
  neutral line in Management mode, with no button: "Zum Hochladen wechseln Sie oben in den Modus
  Key-User oder Expert." / "To upload, switch to Key user or Expert mode at the top.". The review page of an open proposal gives Experts and admins who
  are not in Expert mode (an admin starts in Management mode) the same kind of line, a bordered
  neutral note under the page header with no button: "Zum Übernehmen oder Ablehnen wechseln Sie
  oben in den Modus Expert." / "To merge or decline, switch to Expert mode at the top.". Audience modes stay presentation presets: the server
  decides what a role may do (invariant 8). Key-User mode defaults the list to "Meine und
  Vertrieb" (open and closed), shows changes by display name and lets the author reply, refresh
  and withdraw (an interview proposal's author only replies). Expert mode
  shows element keys, field paths, file paths, `proposal/<n>`, commits and the actions. Technical
  ids only in Expert mode (the upload dialog keeps). Proposal titles, descriptions, comments
  and decline reasons are company data: never translated.
- **Status chips** (not findings): "in Prüfung" `accent-tint` / `accent` (in "Meine Vorschläge":
  "in Prüfung bei der IT"), "Rückfrage" the same chip in 600, "übernommen" OK, "abgelehnt" and
  "zurückgezogen" neutral; extra neutral chips "veraltet" (the target moved) and "Konflikt" (the
  merge would conflict). Unread rows carry an `accent` `●` with the label "ungelesen".
- **List:** a table panel with the status segmented control "Offen | Geschlossen" and selects for
  department, origin and target. Columns: unread, number, title with a one-line summary (Expert:
  `proposal/<n> · <head>` in Plex Mono), author, departments, origin, target (Expert: the ref in
  Plex Mono), updated, comment count, status. **Origin labels** (one set for the list, the review
  page and the audit trail, keyed by ADR-0021's `ORIGINS`): `upload` Upload, `editor` Editor,
  `form` Formular, `bpmn` Prozess-Editor, `review` Prüfung, `merge` Übernahme, `mcp` MCP, `git`
  Git, `interview` Interview, `scenario` Szenario
  ([Szenario-Abgleich](#szenario-abgleich)); English in the table below. Empty state: a short text
  and, with filters, a neutral note with "Filter zurücksetzen".
- **Review page:** page header with the status chip and "#n · author · origin · departments ·
  target · created" (Expert: ref and head); actions "In den Ansichten öffnen", "Ablehnen",
  "Rückfrage" (secondary) and "Übernehmen" (primary; disabled with a 12px reason, e.g. "Erst
  aktualisieren: Konflikt mit main"). **"Übernehmen" asks once** (no design): a 520px dialog in the
  look of the withdraw dialog, "Vorschlag #n in <Ziel> übernehmen?" with "Das schreibt einen
  Merge-Commit auf <Ziel>. Es lässt sich in der App nicht rückgängig machen."; while a Rückfrage
  waits for its author, the dialogs' neutral note "**Die Rückfrage von <Name> ist noch nicht
  beantwortet.** Mit dem Übernehmen wird der Vorschlag trotzdem geschlossen."; then "Abbrechen",
  which takes the focus, and the primary "Übernehmen". A disabled "Übernehmen" opens nothing. The
  author also gets "Zurückziehen", except on an
  interview proposal (origin `interview`): its author only replies, and Experts amend, refresh and
  decline it (ADR-0017). A Key-User author sees only that, "Titel bearbeiten" and
  "Antworten"; an Expert author keeps the Expert actions as well. **"Titel bearbeiten"** (no
  design): a secondary button, the first after "In den Ansichten öffnen", for the author (not on an
  interview proposal) and, in Expert mode, for Experts and admins. It opens a 520px dialog in the
  look of the decline dialog, "Titel und Beschreibung von Vorschlag #n", with the fields of "Als
  Vorschlag für main": "Titel" (required, at most 120 characters, "Bitte einen Titel angeben."),
  "Beschreibung" (optional, 3 rows), then "Abbrechen" and the primary "Speichern". Only open
  proposals; the audit trail says "hat in Vorschlag #12 geändert: Titel, Beschreibung". Main column:
  Beschreibung, **Änderungen am Modell** (one block per element: Neu / Geändert / Entfernt chip,
  name, Expert key, a comment button with the count of anchored comments, and **field lines** on
  `surface-subtle`: a 200px label column, in Expert mode with the field path in Plex Mono, then the
  change: `old → new` with the old value in `text-3` and the new one in 600, list items as
  `+ item` and `− item` (removed in `text-3`; a `uses` item reads as its element, the purpose in
  parentheses; a `relationships` item reads as source → target, by name for Key-Users
  and by key in Plex Mono for Experts, with its label and Expert-only technology in parentheses; the upload's field lines and the save dialog's 13px lines use the same renderer); never colour
  alone), Diagnosen (the editor's delta
  panel; the Expert `file:line` is the accent link into the editor at the compared commit when the
  review compares the proposal head or a merge commit, plain Plex Mono text for a clean
  proposal's merge result, which has no ref), Dateien (Expert only, "Änderungen anzeigen" for a read-only text comparison and "Im Editor öffnen"). Side column (384px): **Übernahme** (checked
  against which commit, OK chips "Ohne Konflikte" and "Keine neuen Fehler"; with a conflict the
  neutral chips and "Aktualisieren"), **Gespräch**, **Verlauf**. Key-User mode: the same layout
  with names instead of keys, the check result as finding cards, and no Dateien or Übernahme panel.
  When the proposal is stale without a conflict, its Key-User author sees a bordered neutral note
  "**main hat sich geändert.**" with a secondary "Aktualisieren" (ADR-0023: the author refreshes
  without conflicts in scope; one merge commit, no dialog, then the check runs again).
- **Schwärzen** (no design, the look of the
  Conversation's delete): on a merged, declined or withdrawn proposal, admins get a 12px
  `text-muted` line inside the closing note, "Personenbezogene Daten schwärzen: Titel ·
  Beschreibung · Begründung" (accent text links; only texts that exist and are not redacted yet).
  A link turns the line into the one-line question "Titel schwärzen? Der Text wird für alle
  ersetzt und lässt sich nicht zurückholen. Commit-Nachrichten in git bleiben. Schwärzen ·
  Abbrechen" (`text-2`). A redacted text reads "Titel geschwärzt", "Beschreibung geschwärzt." (in
  `text-3`), "Die Begründung ist geschwärzt." in the closing note and "(Begründung geschwärzt)"
  in the Verlauf; the audit trail says "hat in Vorschlag #12 geschwärzt: Titel, Begründung".
- **Conversation:** one thread per proposal (ADR-0023). A comment: avatar, name, time, an optional
  Rückfrage chip, an optional anchor chip "zu <element>" (`track` / `text-2`; Expert adds the key),
  plain text, and "Bearbeiten · Löschen" on one's own. The box: text, "Bezieht sich auf" (the whole
  proposal or a changed element; the diff's comment buttons preselect it), for Experts and admins
  the checkbox "Als Rückfrage markieren" with the hint who sees it, and a secondary "Kommentieren".
  While a Rückfrage is open, the author sees a bordered neutral note "**Rückfrage von <Name>.**"
  under the page header with "Vorschlag ändern" and the primary "Antworten", and the Rückfrage chip
  in "Meine Vorschläge" with the line "Rückfrage von <Name> · <Zeit>".
- **Conflict dialog** (600px, Experts and admins): like the editor's "ref moved" dialog: per file
  "nur im Vorschlag geändert" (bleibt), "nur in main geändert" (wird übernommen), "auf beiden
  Seiten geändert" in a bordered box with "Fassung des Vorschlags | Fassung aus main | Im Vergleich
  bearbeiten" (default the comparison). The design draws no file git merges from both sides; the
  dialog lists one as "auf beiden Seiten geändert" (wird zusammengeführt) without a box or a
  choice. Then the gate chip; a neutral note that nothing is rewritten;
  "Abbrechen" / "Aktualisieren". New errors are named, never only counted: the error note before sending, and the neutral note of an update
  refused for them (in the dialog, or under the page header for an update without a conflict),
  list the first five as the diagnostics list words them, in Expert mode followed by `file:line`
  and the code in Plex Mono, then "und n weitere"; the neutral note also says how to get past
  them ("Ändern Sie den Vorschlag so, dass er dazu passt …"). **Files new errors point to are
  edited in the dialog** (ADR-0023 update 2026-11-16, built from the dialog's parts, no new colour): each
  non-conflicted file a blocking error points to gets the conflict's bordered box (the path in
  600, the neutral chip of the side that changed it) with the segmented control "Ergebnis der
  Zusammenführung | Im Vergleich bearbeiten" (default the merged result, hint "Die Datei bleibt,
  wie git sie zusammengeführt hat. …"); the comparison shows main's text on the left and the
  merged text to edit on the right, and the gate line checks the edited result again. Such a file
  leaves its row among the other files and stays while it is edited. An update without a
  conflict that is refused for new errors ends its note, for Experts and admins in Expert mode,
  with the accent text button "Dateien im Vergleich bearbeiten" (the look of "Konflikte neu
  laden"), which opens this dialog. Key-User and Management get a
  bordered neutral notice instead
  ("Dieser Vorschlag muss aktualisiert werden": only Experts resolve conflicts); without a
  conflict the Key-User author refreshes from the note above.
- **Upload "Vorschlag senden":** the upload dialog's preview gains field lines under "Geändert"
  and, for Key-Users, a section VORSCHLAG with "Titel des Vorschlags" (required, at most 120
  characters) and "Beschreibung (optional)" instead of the commit message; footer "Andere Dateien" /
  "Vorschlag senden". Experts keep "Übernehmen" and get "Als Vorschlag senden"; on a proposal ref
  the primary is "Zum Vorschlag hinzufügen" (Experts and admins on every open proposal, a Key-User
  on their own ordinary proposal only: no upload elsewhere, ADR-0023). The sent state: OK
  chip "Vorschlag gesendet", the number and title, "Schließen" / "Vorschlag öffnen". DIAGNOSEN as
  drawn (Key-User): the findings the upload brings, in the save dialog's delta table with an
  empty state cell, then the findings it fixes as that table marks them (`text-3`, OK chip
  "behoben"; in Key-User and Expert mode), then "und 8 weitere wie bisher in main" in `text-3`.
  Expert mode adds the delta table's code and source columns (not
  drawn). The count chips count the staged workspace's findings (not the fixed ones), and a blocked
  upload counts only its new errors.
- **Lokale Elemente:** grouped by department (label style), each element in the local look
  (`warning-card` fill, 1.5px dashed local border), with name, Expert key, kind and description,
  "Genutzt von", "Verweise", "Befunde" (Expert: code chips), an optional "ähnelt <Element>" warning
  chip from C4V-LOC-002, and for Experts and admins "In den Katalog übernehmen" and "Vorhandenem
  Element zuordnen".
- **Promote dialog** (680px): gate chip, target file (default by kind) and catalog id, the key
  change `old → new` (recorded as C4visual-Renamed-Key) and the owner, the locals that refer to it
  with a checkbox to promote them too, files, findings ("behoben"). **Map dialog** (600px): target
  picker (LOC-002 suggestion preselected, same kind only), the rewritten references (duplicates kept
  once), the key change, files, findings, and a neutral note on refusals (its last case reads "ein
  gleichnamiges Element" / "an element of the same name", not only a local one: a
  catalog namesake of another kind blocks the map too; wording only refusal texts). Both footers: "Abbrechen"
  and the primary "Übernehmen" / "Zuordnen" (one commit with origin `review` on main and scenarios,
  one more commit of the proposal on a proposal ref); disabled while the change would add an error.
  On main and scenarios both dialogs also send the review action as a new proposal. A section VORSCHLAG under
  Diagnosen (in the map dialog above the neutral note) with "Titel des Vorschlags" (suggested from
  the change, "Lieferantenbewertung.xlsx in den Katalog übernehmen", editable, at most 120
  characters, hint "Für „Als Vorschlag senden“ · höchstens 120 Zeichen · aus der Änderung
  vorgeschlagen") and the secondary "Als Vorschlag senden" between "Abbrechen" and the primary
  (origin `review`; disabled with "Erst einen Titel eingeben" without a title, the primary stays
  enabled). The sent state (not drawn; the upload dialog's): OK chip "Vorschlag gesendet", "#14
  „…“ wartet auf die Prüfung. main bleibt bis zur Übernahme unverändert.", "Schließen" /
  "Vorschlag öffnen". On a proposal ref there is no section VORSCHLAG and no "Als Vorschlag
  senden".
- **Process changes:** a proposal that changes a BPMN diagram also shows the `ProcessReview`
  design's "Änderungen im Ablauf" panel in the main column, above Änderungen am Modell.
- **Disabled buttons** have 50% opacity (as the app's `Button`) and a 12px reason next to them.

## Editing in Mein Bereich

"Pflege ändern" is part of Mein Bereich
([ADR-0026](../adr/0026-keyuser-maintained-by.md)), and a manual interface does not resolve the
Medienbruch (C4V-PR-003 stays, with the hint that the handover is documented). The designs use only
the tokens, sizes and shapes above; new are the preview block, the edit modes of two sections and
the sent status line.

- **Who and where:** the panel and the section entries show for Key-Users of the department,
  Experts and admins, on `main` and `scenario/*` (web-edit-panel), in Key-User and Expert mode;
  the server decides (invariant 8). On a proposal ref (the author's "Vorschlag ändern") the
  panel and the section entries show for its author and for Experts and admins and add to that
  proposal: no VORSCHLAG section, the primary "Zum Vorschlag hinzufügen" (Experts: "Speichern"),
  and the panel's sent state "Zum Vorschlag hinzugefügt" with "Weitere Änderung" / "Vorschlag
  öffnen" (a section's status line: the chip, the line and "Vorschlag öffnen").
  Management mode hides them and "Meine Vorschläge", whatever the role, as
  [Prüfung](#prüfung) carries no actions there; "Meine Vorschläge"
  shows to keyusers and above, since viewers cannot propose. Only one form is open at a time;
  opening a second one with input asks the approved "Änderungen verwerfen?" ("Verwerfen",
  "Weiter bearbeiten"), across the panel's segments, "Datenfluss erfassen", the header's
  "Änderung vorschlagen" and the section edit modes; without input the open one closes
  silently. The panel always shows a form, so typing into it closes an untouched section
  silently and over a section's input asks too (the focus then starts on "Weiter bearbeiten",
  which drops the new typing). *typing counts as opening the panel; no new look.* Input is any field the
  user changed since the form opened, also one that is not a whole change yet ("Daten fließen
  anders" with Von and a Name, Nach still open) and one set back to how it was; the fields a
  finding fills ("Datenfluss erfassen") are no input until the user changes one. *the dirty check; no new look.* "Wer nutzt was" counts input the
  same way (a Name or Personen set back, a Name with only a space more). "Pflege ändern" and the
  step-link form have no input that is not a whole change: each box and each pick is one, and one
  set back is the group or step as it is, so they ask while they have a change.
- **Layout: content and a side rail.** The approved words:
  - **Header** as before: department, the process quick-open, the primary "Änderung vorschlagen".
    *The process quick-open is superseded: the header keeps the
    department select, which names departments in every mode, and „Änderung vorschlagen“.*
  - **Left two thirds:** the content cards (in two columns that share no rows,
    below; at first in a 2-column grid: "Meine Prozesse" | "Wer nutzt was", then „Unsere Daten“ |
    „Kennzahlen und Berichte“). „Unsere Daten“ merges
    "Stammdaten, die wir pflegen" and „Felder unserer Daten“ (the Stammdaten groups we maintain
    with „Pflege ändern“ and their fields, then our Bewegungsdaten and their fields; link „Zur
    Datenhoheitsmatrix“). „Kennzahlen und Berichte“ is „Kennzahlen, die wir verantworten“ (KPIs,
    then reports, link „Zu den Kennzahlen“).
  - **Right third, a rail:** "Zu prüfen" and "Meine Vorschläge". A form opens at the top of the
    rail, from the header button (with the chooser of the change kinds) or from a card's link
    („Kennzahl vorschlagen“, „Bericht vorschlagen“, „Feld vorschlagen / beschreiben“, „Pflege
    ändern“, "Datenfluss erfassen", "Bearbeiten"), preselected to that kind. It has one fixed place
    and never stretches the grid. The rail is sticky while the page scrolls; a long form scrolls
    inside the rail.
  - **The „Änderung vorschlagen“ card disappears;** its kinds are the header button's chooser.
    Each „… vorschlagen“ entry point exists once per card, plus the chooser.
  - All existing behaviour of the forms stays (only one form open, „Änderungen verwerfen?“, the
    sent state, Expert „Speichern“, proposal refs).
  - **Narrow windows:** the rail moves below the grid, and an opened form scrolls into view.
  - Only existing cards, buttons, forms and tokens; no new colour or shape.

  The section edit modes "Bearbeiten" and
  „Pflege ändern“ turned their card into a form, which would change the grid, so their forms open
  at the top of the rail too, under the section's name; their sent status line shows on the card
  as before. "Abbrechen" closes a form, which empties the top of the rail (the panel used to start
  afresh); the focus returns to the control that opened it. The rail is beside the grid from a
  68rem wide content area (two columns of about 350px, as the old grid's 340px), below it under
  that; the content has two columns from 44rem. Cards in one row shared their height (the grid's
  default) before. While Mein Bereich shows, the page keeps its
  scrollbar's room (`scrollbar-gutter: stable`), so a form that makes a short page scroll does not
  narrow the grid. In „Unsere Daten“ the Stammdaten table comes first, then the groups' fields,
  under the list labels STAMMDATEN and BEWEGUNGSDATEN; „Feld vorschlagen“ and „Feld beschreiben“
  sit above „Zur Datenhoheitsmatrix“.
- **Flowing columns.** The rule:
  - **Left column:** „Meine Prozesse“.
  - **Middle column:** „Wer nutzt was“, directly below it „Unsere Daten“, then „Kennzahlen und
    Berichte“.
  - **Right:** the rail („Zu prüfen“, „Meine Vorschläge“, forms at the top).
  - The columns don't share rows: each card starts right below the one above it, the usual 16px
    gap. Process cards unchanged.
  - **Narrow windows:** one column in the order Meine Prozesse, Wer nutzt was, Unsere Daten,
    Kennzahlen und Berichte, then the rail.
  - No new colour or shape.

  The two columns keep their widths (equal
  halves of the content from 44rem, one column below) and the reading and keyboard order is the
  DOM order, which is the visual one; no CSS order moves a card.
- **Preview block** (the panel, under the fields, computed by `previewEdits` shortly after each
  change, without a button): label VORSCHAU, "Geprüft gegen main, Stand 9b31e07" and the Editor's
  delta chips ("Keine neuen Fehler" OK, "2 neu" neutral, "1 behoben" OK), then ÄNDERUNGEN (the
  operation summaries, then the upload step's field lines, with a 112px label column because the
  panel is narrow), BEFUNDE (the finding cards of "Zu prüfen", a chip under the severity word:
  "behoben" OK, "neu" neutral, or "bleibt" neutral for the finding the form was opened from; a
  fixed finding's title in `text-3`) and VORSCHLAG ("Titel des Vorschlags", suggested from the
  summaries, editable, required, at most 120 characters; "Nachricht an die IT (optional)").
  While it is computed: "Vorschau wird berechnet …" and "Vorschlag senden" disabled with the 12px
  reason "Erst nach der Vorschau".
- **Errors:** the panel stays open. The gate refuses (422 `compile_errors`, the change adds an
  error): the upload dialog's error note (`error` colours, role `alert`) naming the new error,
  "Vorschlag senden" disabled with "Erst den Fehler beheben"; the designs draw it on "Wer nutzt was"
  (removing a role that Order-to-Cash's lane still uses, `EditSections`). A field the server
  rejects, a 400 `bad_request` (schema, e.g. an empty name) or a 422 `invalid_edit` whose planner
  reason concerns the field (`not_found`, e.g. a system main no longer has; `id_taken`): 1px
  `error-line` border and a 12px `error-text` line under the field. A department file with a
  syntax error (422 `invalid_edit`, `file_has_errors`), no permission (403) and a network or
  server error: bordered neutral notes with a bold first sentence ("Die Datei von Vertrieb
  enthält einen Fehler, …", "Sie dürfen für Vertrieb keine Vorschläge senden. Ihre Rolle: …",
  "Das hat nicht geklappt. …" with "Erneut versuchen"). No file paths in Key-User mode.
- **Sent:** the panel body is the upload step's sent state: OK chip "Vorschlag gesendet", "#15
  „…“ wartet auf die Prüfung. Sie finden ihn unter „Meine Vorschläge“. Bis zur
  Übernahme zeigt Mein Bereich den Stand von main.", "Weitere Änderung" (secondary) and "Vorschlag
  öffnen" (primary). The proposal is the first row of "Meine Vorschläge" ("in Prüfung bei der IT").
- **Expert mode:** the panel follows the page's department select (no second one in the panel
  header, though the design draws one), element keys and file paths in
  Plex Mono, footer "Abbrechen", "Als Vorschlag speichern" (secondary), "Speichern" (primary),
  as the step-link form's Expert footer; after "Speichern" the OK chip "Gespeichert" and "main
  steht jetzt auf e4f5a6b.". On a scenario the preview is checked against it and a proposal
  targets it.
- **"Wir nutzen ein Werkzeug, das fehlt":** the `KeyUser` design's form, open when the panel
  starts: Name, Art ("Excel-Liste" → `category spreadsheet`, "Software" → none, "Portal eines
  Partners" → `other` plus `external`), "Wer nutzt es?" (the department's roles) →
  `addLocalSystem` with `usedBy`, and the design's note
  "Wird als **lokales System** der Abteilung … gespeichert …".
  An emptied name shows the EditPanelStates line "Bitte geben Sie einen Namen ein.". Expert mode
  adds an ID field (Plex Mono, the step-link form's field look, blank: the id comes from the
  name), Key-Users never see an id. "Änderungen verwerfen?" before another form opens over
  input is the process editor's leave dialog ("Ihre Eingaben in „…“ gehen verloren.",
  "Verwerfen", "Weiter bearbeiten"). *the category
  mapping, the ID field and the dialog's sentence; no new look.* The form has no description
  field: the `ProposalKeyUser` design's "Beschreibung" line on the new tool "Messeleads.xlsx" is a
  field an Expert can add later (in the editor), not a form field, so `addLocalSystem` goes out
  without `description`. *a partner's portal is
  `external` (spec §7), the category stays `other` (no new `portal` category).*
- **"Daten fließen anders":** Von, Nach, Daten (comboboxes), "Wie kommen die Daten hinüber?" with
  the panel's radio buttons "von Hand" / "als Datei" / "automatisch" (protocol `manual` / `file` /
  none) and a Name suggested as "Angebot CRM → ERP". The Medienbruch card in "Zu prüfen" gets the
  text link "Datenfluss erfassen", which opens this form with Von, Nach and Daten filled.
  **"von Hand"** adds the panel's neutral note "**Der Medienbruch bleibt bestehen;** die Übergabe
  ist jetzt als manuelle Schnittstelle dokumentiert. Die IT sieht sie als Kandidat für eine
  Automatisierung."; in BEFUNDE the Medienbruch stays a warning with "bleibt" and the 12px line
  "Die Übergabe ist als manuelle Schnittstelle „…“ dokumentiert." (`ui:diagnostics.manualHandover`),
  and C4V-LOC-001 (warning) and C4V-IF-002 (info) are "neu"; nothing is "behoben". "als Datei" and
  "automatisch" mark the Medienbruch "behoben"; only C4V-LOC-001 is new. After the merge the
  Medienbruch card (and the journey) keeps the warning and adds the "dokumentiert" line.
  **One way, as the design draws it:** the form writes a one-way interface (`->`, never `<->`)
  without `middleware`, `format` or `trigger`; it asks for nothing beyond Von, Nach, Daten, the
  answer and the Name. A handover that goes both ways or through an integration system is the
  IT's to record: Experts set the direction and the middleware in the editor.
- **Section edit modes:** a secondary 36px button in the section header ("Bearbeiten" on "Wer
  nutzt was", "Pflege ändern" on "Stammdaten, die wir pflegen", as "Neuer Prozess" on "Meine
  Prozesse") turns the section into a small form, as "Verknüpfung bearbeiten" does with the step
  details (the form opens at the top of the rail under the section's name, the
  card keeps its content and button; "Pflege ändern" is on „Unsere Daten“). Footer as the
  step-link form: the delta as one line (chips plus one sentence),
  "Abbrechen", "Vorschlag senden" (Experts: "Abbrechen", "Als Vorschlag speichern", "Speichern").
  The proposal title comes from the summaries; there is no title field.
  *every guided-edit preview names what changes, not only
  its findings. ÄNDERUNGEN in the panel starts with the operation summaries, one 13px line each
  (at most 24, then "und 2 weitere Änderungen"), above the chips and field lines; the local tool's
  summary names who uses it ("Eigenes Werkzeug „Messeleads.xlsx“ für Vertrieb erfassen, genutzt
  von Außendienst"). A section footer ("Wer nutzt was", "Pflege ändern", the step-link form)
  starts with the same summaries as one full-width 13px `text-2` line ("Vertrieb pflegt
  Kaufmännische Daten (Kundenstamm) nicht mehr; …", at most three, then "und 2 weitere
  Änderungen"), above the chips and the findings sentence. Text only: no new chip, colour or
  component.* Sent: the section shows
  `main` again with a bordered status line (OK chip "Vorschlag gesendet", "#16 „…“ · Vorschlag
  öffnen", "Bis zur Übernahme zeigt Mein Bereich den Stand von main.").
- **"Wer nutzt was":** under the section heading, above the role boxes, the hint "Nur Rollen und
  ihre Anzahl, keine Namen von Personen." (spec §12). Per role, in its `surface-subtle` box: Name,
  Personen (88px, optional), Systeme as the step-link form's removable chips with "System
  hinzufügen" (catalog systems, modules, containers, assets and the department's local tools), and
  "Rolle entfernen"; below "Rolle hinzufügen", the read-only owner line ("Eigentum trägt die IT im
  Katalog ein."). A removed role stays as one line in `text-3` with a neutral "wird entfernt" chip
  and "Rückgängig". **What would break** is in the footer: removing "Vertriebsinnendienst" shows
  the `error` chip "1 neuer Fehler", the error note naming Order-to-Cash's lane ("Order-to-Cash
  nutzt die Rolle „Vertriebsinnendienst“ noch (Lane „Vertriebsinnendienst“)"), and the disabled
  "Vorschlag senden". The design is the reference. As built, the note names the
  process, the role and the lane: the drawing's lane name, else the lane id; an error on a step's
  `role` names no lane.
- **"Pflege ändern"** (`setMaintainedBy`, ADR-0026): a check list, one row per group the department
  maintains: checkbox, "Objekt · Gruppe", a 12px line with the leading system and "danach: keine
  Abteilung" when unchecking leaves none. "Gruppe hinzufügen" opens a combobox of the catalog's
  groups by object, each with "gepflegt von …". As built: the shell's dropdown (as the step-link
  pickers) with the search field "Gruppe suchen …" at its top whatever the count, as the
  design draws it. A neutral note: "Geht als Vorschlag an die IT.
  Führendes System und Attribute ändert nur die IT." It shows to Key-Users only, who propose (also
  when they add to their own proposal); Experts commit and do not see it.
- **Step links without BPMN:** the form on `ProcessEntry` is unchanged. Its footer shows the delta
  like the sections (e.g. "1 neu" and "Warnung: Medienbruch, …" when a change creates a handover
  without an interface); sent, the step details show `main` again with the status line. Selecting
  another step while the form has input asks the same "Änderungen verwerfen?" ("Ihre Eingaben in
  „Schritt verknüpfen“ gehen verloren."); without input the form closes at once.

## MCP sign-in consent

*Following the `Access` design (the sign-in page's panel) and
[ADR-0034](../adr/0034-mcp-oauth.md). Words only, no design: the page reuses the sign-in page's
`StatusPanel` (brand, title, description, the language and theme toggles, no shell), its neutral
note and its buttons. Nothing here adds a token, a colour or a shape.*

- **Route** `/oauth/consent`, where the server's OAuth authorization endpoint sends the browser.
  Guards as everywhere: no session opens the sign-in and comes back; no role shows the no-access
  page.
- **Panel:** brand, title „MCP-Client verbinden“, description „Ein MCP-Client wie Claude möchte
  sich mit Ihrem Konto verbinden.“ Then, top to bottom: one line „**Claude** möchte mit Ihrer
  Anmeldung als Dirk Mertens auf C4visual zugreifen.“ (the client's own name in semibold `text`);
  the section label „DIE VERBINDUNG DARF“ (the sign-in page's section label: 12px uppercase
  `text-muted`) over a bullet list of the granted scopes in `text-2` („Architektur lesen: Modell,
  Prozesse, Befunde“, „Änderungen vorschlagen, nie direkt ändern“); one line „Danach geht es
  weiter zu **claude.ai**.“ in `text-2`; the neutral note (`surface-subtle`, 13px `text-2`):
  allow only a connection you started yourself, it ends after 90 days and can be revoked under
  „API-Tokens“; then „Erlauben“ (primary) and „Ablehnen“ (secondary) side by side.
- **States:** „Anfrage wird geprüft …“ and „Sie werden weitergeleitet …“ as the sign-in page's
  progress line (14px `text-3`); an invalid request, MCP sign-in turned off and a failure as the
  sign-in page's alert note, the failure with „Neu laden“.

## Access and administration

Built by web-api-tokens-page, web-admin-role-mappings and web-admin-audit-and-tokens; the rules
behind them are [ADR-0024](../adr/0024-api-tokens-and-git-access.md) (tokens, scopes, git) and
[ADR-0021](../adr/0021-one-write-path.md) (origins, the audit port).

### Screens and routes

| Screen | Route | Who | Opens from |
|---|---|---|---|
| API-Tokens | `/account/api-tokens` | every role (viewer and up) | account menu "API-Tokens"; palette "API-Tokens verwalten" |
| Konto · Benachrichtigungen | `/account/notifications` (`/interviews/notifications` for an account without a role) | every signed-in user, while the server sends mails | account menu "Benachrichtigungen"; palette "Benachrichtigungen" |
| Administration · Rollen-Zuordnung | `/admin/role-mappings` (`/admin` redirects here) | admin | account menu "Administration"; palette "Rollen-Zuordnung" |
| Administration · Direkte Rollen | `/admin/role-assignments` | admin | the Administration tabs; palette "Direkte Rollen" |
| Administration · Lokale Konten | `/admin/local-accounts` | admin | the Administration tabs, after "Direkte Rollen"; palette "Lokale Konten" |
| Konto · Passwort ändern | `/account/password`; `/interviews/password` without a role | a local account, no interview grant needed | account menu "Passwort ändern"; palette for roleholders only |
| Administration · Personen | `/admin/people` (`?user=<id>`) | admin | the Administration tabs, after "Lokale Konten"; palette "Personen" |
| Administration · Protokoll | `/admin/audit` | admin | the Administration tabs; palette "Protokoll" |
| Administration · API-Tokens (alle) | `/admin/api-tokens` | admin | the Administration tabs; palette "Alle API-Tokens" |
| Administration · Funktionen | `/admin/areas` | admin | the Administration tabs, after "API-Tokens"; palette "Funktionen"; the page of an area that is off |
| Administration · KI-Assistent | `/admin/ai-settings` | admin | the Administration tabs, after "API-Tokens" |
| Administration · Spiegelung | `/admin/mirror` | admin | the Administration tabs, after "KI-Assistent" |
| Administration · E-Mail | `/admin/mail` | admin | the Administration tabs, after "Spiegelung"; palette "E-Mail" |
| Administration · Farben | `/admin/colours` | admin | the Administration tabs, after "E-Mail" |
| Administration · Arbeitsanweisungen | `/admin/work-instructions` | admin | the Administration tabs, after "Farben"; palette "Arbeitsanweisungen" |
| Administration · Bilder | `/admin/pictures` | admin | the Administration tabs, after "Arbeitsanweisungen" |
| Administration · Hinweise | `/admin/reader-reports` | admin | the Administration tabs, after "Bilder"; palette "Hinweise" |
| Administration · Wissens-Container | `/admin/knowledge-container` | admin | the Administration tabs, the last one |

- **Pages without a ref.** These pages show no model data, so they live outside `/r/$ref`, in the
  usual app shell (navigation, top bar, palette). The shell remembers the last ref opened in this
  tab (`main` after a reload or a direct link): the navigation entries lead there, none is active,
  and the ref switcher shows it; choosing a ref there opens that ref's landscape. Filters and the
  open tab are search params (`/admin/audit?origin=git&ref=main`), so links can be shared. The
  server already serves the app for any path outside `/api`, `/mcp`, `/assets` and
  `/.well-known` (the git story adds `/git` to that list).
- **Guards** as under `/r/$ref`: no session opens the sign-in and comes back; a user without a
  role gets the no-access page. A non-admin on `/admin/*` gets the shell with a neutral note
  under the page header (the editor's read-only note: `surface-subtle`, 1px `border`, `text-2`):
  "**Nur für Administratoren.** Ihre Rolle: Experte." with one secondary action "Zur Landschaft".
  The server refuses the routes anyway (ADR-0008); the note only explains.
- **Account menu** (the avatar): the "Angemeldet als …" label, then "Meine Interviews" (message
  icon) while AI is available, and always for a role-less invitee, whose only destination it is
  (with AI off or no key it is hidden, ADR-0017), "API-Tokens" (key icon) for every
  role, "Benachrichtigungen" (bell icon) while the server sends mails and
  "Administration" (shield icon) for admins, a separator, "Abmelden". There is no
  sidebar entry: these are not views.
- **Build identity:** the account menu adds “Über C4visual” / “About C4visual” with
  the existing info icon, and a muted 12px footer “C4visual <version>”. The existing 520px dialog
  shows read-only version, full commit (Plex Mono), MIT licence, links to the same-origin third-party
  notices and documentation, and “Schließen” / “Close”. Closing returns focus to the avatar.
  No new page; no change to which account actions a role or public-demo visitor has. Older servers
  explicitly show “Nicht verfügbar” / “Unavailable”.
- **Role, not mode.** The session role decides what a page offers; the mode switcher stays in the
  top bar and changes nothing here. Values that must be copied or typed exactly (the token, setup
  lines, IdP groups, department ids, ref names, commit ids, file paths) are in Plex Mono 12px in
  every mode, as the upload preview keeps its file paths in every mode that offers the upload.

- **Layout (1440px):** page header (eyebrow, h1, 14px `text-3` subtitle, one primary action on
  the right), then full-width panels. The Administration pages put a row of links in the
  `Segmented` look under the header ("Rollen-Zuordnung | Direkte Rollen | Lokale Konten |
  Personen | Protokoll | API-Tokens | KI-Assistent | Spiegelung | E-Mail | Farben |
  Arbeitsanweisungen | Bilder"), with `aria-current="page"` on the open one instead of `aria-pressed`.
- **Tables** are the diagnostics table: label-style column heads, 13px rows with a bottom
  divider, `overflow-x: auto` inside the panel, never the page. Row actions are secondary 36px
  buttons (the preview's pin button), right-aligned. Dates are the browser's local time:
  `05.11.2026, 14:20`, in English `5 Nov 2026, 14:20` (en-GB); "zuletzt genutzt" is relative
  ("vor 3 Tagen", "noch nie") with the exact time in `<time datetime>`.
- **Chips are neutral** (`track`, `text-2`): scopes, origins, "abgelaufen", "läuft bald ab". None
  of this is a finding, so no severity colours. Confirmations of a destructive action use the
  normal primary button; red stays for errors.

- **Public demo banner** (ADR-0037; no design): in a public demo every page carries a strip
  above the shell, the full width of the window: **„Öffentliche Demo:“** „Beispielunternehmen,
  nur lesen“ and the link „C4visual auf GitHub“ (English: "Public demo: sample company,
  read-only", "C4visual on GitHub"). It is the read-only note's look laid across the page:
  `surface-subtle`, a 1px `border` line below it, `text-2`, 13px, the lead-in in semibold, the
  link in the link colour; the page's own padding (32px, 16px on narrow windows). Never a
  severity colour: it states a fact about the install, it is no finding. The page below keeps
  its layout and fills the rest of the window. The visitor's avatar shows „GA“ for „Gast“ and
  opens the account menu with „Angemeldet als Gast“, „Über C4visual“ and the version footer only
  (no account entries, no „Abmelden“), so the demo too names its version, licence and notices;
  the command palette has no „Konto“ group for the visitor.

### API-Tokens (`/account/api-tokens`)

- **Header:** eyebrow "Konto · <Name>", h1 "API-Tokens", subtitle "Für MCP-Clients wie Claude Code
  und für git. Ein Token kann nie mehr als Ihre Rolle, und nur das, wofür Sie es anlegen.";
  primary "Token anlegen".
- **Panel "Ihre Tokens"**, hint "3 Tokens". Columns: NAME, BERECHTIGUNGEN (scope chips),
  ANGELEGT, LÄUFT AB, ZULETZT GENUTZT, and "Widerrufen". A token that expires within 14 days gets
  a neutral chip "läuft bald ab"; an expired one stays listed in `text-3` with a chip
  "abgelaufen" and the action "Entfernen" until it is removed. Every token has an expiry
  (ADR-0024).
- **Scopes** as chips: "Lesen", "Vorschlagen", "Ändern" (`read`, `propose`, `commit`).
- **"Token anlegen" dialog** (520px): title "API-Token anlegen", then
  - NAME: a 40px input, hint "Wofür, z. B. „Claude Code Laptop“ oder „CI-Pipeline“" (1–100
    characters);
  - GÜLTIG: `Segmented` "30 Tage | 90 Tage | 365 Tage | Andere" (default 90 Tage); "Andere" shows
    a number field (1–365 days). A 12px meta line names the date: "Läuft am 03.02.2027 ab.";
  - BERECHTIGUNGEN: one checkbox row per scope the role allows (`allowedTokenScopes(role)`:
    viewer Lesen; keyuser Lesen, Vorschlagen; expert and admin all three), each with a 12px
    `text-3` line. "Lesen" is checked by default; at least one must stay checked. Scopes above
    the role are not shown. The lines:
    - Lesen: "Modell, Diagnosen und Vorschläge lesen, die Lese-Tools über MCP" plus, for experts
      and admins while `C4V_GIT_HTTP` is on, "und git clone";
    - Vorschlagen: "Änderungsvorschläge anlegen, ergänzen, zurückziehen und kommentieren, über
      MCP" plus, for experts and admins while `C4V_GIT_HTTP` is on, "und git (`proposal/…`)";
    - Ändern (experts and admins only): "Direkt auf main und Szenarien speichern, Szenarien und
      Snapshots anlegen, Vorschläge übernehmen oder ablehnen, git push auf main und `scenario/*`.
      Über MCP wird immer nur vorgeschlagen." while `C4V_GIT_HTTP` is on, otherwise "Direkt auf
      main und Szenarien speichern, Szenarien und Snapshots anlegen, Vorschläge übernehmen oder
      ablehnen. Über MCP wird immer nur vorgeschlagen.";
  - with "Ändern" checked, a neutral note: "Mit diesem Token kann main ohne Review geändert
    werden. Legen Sie es nur an, wo das nötig ist.";
  - footer: "Abbrechen", "Token anlegen" (primary, disabled while sending).
- **Shown once** (the same dialog, new content): title "Token angelegt", a neutral note with a
  bold "Nur jetzt sichtbar." and "C4visual speichert das Token nicht und kann es nicht noch einmal
  anzeigen.", then the token in a code block (`surface-subtle`, Plex Mono 12px, read-only) with a
  secondary "Kopieren" ("Kopiert" for two seconds, announced politely). Below, setup blocks with
  the token filled in, each with "Kopieren":
  - CLAUDE CODE: `claude mcp add --transport http c4visual <C4V_PUBLIC_URL>/mcp --header
    "Authorization: Bearer c4v_…"`;
  - ANDERE MCP-CLIENTS: two lines, "URL `<C4V_PUBLIC_URL>/mcp`" and "Header `Authorization: Bearer
    c4v_…`", plus "Clients, die nur OAuth können, brauchen eine lokale Brücke wie `mcp-remote`.";
  - GIT, only for experts and admins and only while the git endpoint is on (`C4V_GIT_HTTP`): `git
    clone <C4V_PUBLIC_URL>/git/c4visual.git` and "Benutzername beliebig, Passwort: das Token". The
    token is never put into the URL (it would land in `.git/config`). With "Vorschlagen": "Vorschlag
    per Push: `git push origin HEAD:proposal/<name>`"; with "Ändern": "Direkt: `git push origin
    main` oder `git push origin HEAD:scenario/<name>`".

  Footer: "Fertig" (primary) only. In this state Esc and a click outside do not close the dialog;
  × and "Fertig" do.
- **Revoke** confirmation (520px): "Token „Claude Code Laptop“ widerrufen?", "Clients mit diesem
  Token werden ab ihrer nächsten Anfrage abgewiesen. Das lässt sich nicht rückgängig machen.";
  "Abbrechen", "Widerrufen" (primary). Afterwards the row is gone and a polite status line above
  the table says "Token „Claude Code Laptop“ widerrufen."

### Administration · Rollen-Zuordnung (`/admin/role-mappings`)

- **Header:** eyebrow "Administration", h1 "Rollen-Zuordnung", subtitle "Welche Gruppe aus Ihrem
  Identity Provider welche Rolle bekommt. Änderungen gelten ab der nächsten Anfrage; maßgeblich
  sind die Gruppen der letzten Anmeldung."; primary "Zuordnung hinzufügen". Then the tabs.
- **Panel "Zuordnungen"**, hint "5 Zuordnungen". Columns: GRUPPE (Plex Mono, as the claim carries
  it), ROLLE ("Betrachter", "Key-User", "Experte", "Administrator"), ABTEILUNG (the department's
  name on `main` with its id in Plex Mono 12px `text-3` below; "–" for other roles; an id that
  `main` does not declare shows the id with a neutral chip "nicht in main"), ANGELEGT and
  "Entfernen". Sorted as the server returns them: group, role, department.
- **"Zuordnung hinzufügen" dialog** (520px): GRUPPE (40px input in Plex Mono; hint "Genau wie im
  Claim: bei Entra ID die Objekt-ID der Gruppe oder der Wert der App-Rolle, bei Keycloak und AD FS
  der Name."), ROLLE (`Segmented` "Betrachter | Key-User | Experte | Administrator", with one
  `text-3` line on what the role may), ABTEILUNG only for Key-User and then required (a select of
  `main`'s departments by name, id in Plex Mono). Footer "Abbrechen", "Hinzufügen" (primary).
  A 409 shows the note "Diese Zuordnung gibt es schon." in the dialog; a 400 marks the field.
- **"Andere Abteilung"** (on the issue): for
  Key-User, below the department select, a secondary field ANDERE ABTEILUNG (40px input in Plex
  Mono) takes the id of a department `main` does not declare yet, so its Key-Users have their
  mapping before they propose its first files (forms, the interview). One department per
  mapping: a choice in the select empties the field, typing resets the select. Its `text-3` hint
  reads "Nur für eine Abteilung, die main noch nicht anlegt: ihre ID in Kleinbuchstaben, z. B.
  qualitaet."; with a typed id "main legt diese Abteilung noch nicht an. Ihre Key-User können
  ihre ersten Dateien vorschlagen." or, for an id `main` declares, "main legt sie schon an:
  Vertrieb.". The id is checked before sending as a DSL identifier in `lower_snake_case`
  (`[a-z_][a-z0-9_]*`, at most 64 characters) and no DSL keyword; refused, the hint turns into
  the error ("Nur Kleinbuchstaben, Ziffern und _, nicht mit einer Ziffer am Anfang", "„system“
  ist ein Schlüsselwort der DSL"), as does a 400 on the department while an id is typed. The id
  of a top-level element of `main` (system, actor, zone, asset; a department with that id
  would be C4V-ID-003, so it never gets its files) is said in the hint while typing, "„erp“ ist
  in main schon die ID von ERP. Eine Abteilung braucht eine eigene.", and refused on sending the
  same way. When `main` declares no department (or there is no `main`), the select is disabled
  with the hint "In main ist noch keine Abteilung angelegt. Geben Sie unten ihre ID ein." and a
  missing department reads "Bitte die ID einer Abteilung eingeben" at the typed field. In the
  list, the new mapping shows the id with the chip "nicht in main" until `main` declares it.
- **Remove** confirmation (520px): "Zuordnung entfernen?", "Mitglieder von
  `C4visual.KeyUser.Vertrieb` verlieren die Rolle Key-User (Vertrieb) ab ihrer nächsten Anfrage,
  wenn keine andere Zuordnung sie ihnen gibt, auch auf ihren API-Tokens."; for an admin mapping
  also "Gilt sie für Sie selbst, verlieren Sie die Administration." and, depending on whether the
  local admin is configured (`C4V_ADMIN_*`, see the deployment guide; server flag `localAdmin`):
  with it "Der lokale Administrator bleibt."; without it, when this is the last admin mapping,
  "Danach hat niemand mehr die Administration, außer über direkt zugewiesene Rollen."
  "Abbrechen", "Entfernen" (primary).
- Changes show at once: the list reloads after each create or delete.

### Administration · Direkte Rollen (`/admin/role-assignments`)

- **Header:** eyebrow "Administration", h1 "Direkte Rollen", subtitle "Rollen, die einzelnen
  Personen direkt zugewiesen sind, unabhängig von ihren Gruppen. Änderungen gelten ab der
  nächsten Anfrage, auch auf API-Tokens."; secondary "Sitzungen beenden" (below) and
  primary "Rolle zuweisen". Then the tabs, then the neutral note (as on "API-Tokens (alle)"):
  "**Verlässt jemand das Unternehmen?** Entfernen Sie hier die direkten Rollen der Person, melden
  Sie sie mit „Sitzungen beenden“ überall ab und widerrufen Sie unter API-Tokens alle ihre
  Tokens. Sperren oder entfernen Sie die Person auch im Identity Provider: Beendete Sitzungen
  allein verhindern keine neue Anmeldung." (the middle part), "API-Tokens" linked to `/admin/api-tokens`.
- **Panel "Zuweisungen"**, hint "2 Zuweisungen". Columns: PERSON (display name in semibold, else
  the email; a neutral chip "lokaler Administrator" for the local admin; a 12px `text-3` line
  "Letzte Anmeldung 12.08.2026" or "nie angemeldet", as on "API-Tokens (alle)"), ROLLE, ABTEILUNG
  (as on Rollen-Zuordnung, with "nicht in main"), ANGELEGT and "Entfernen". Sorted by person, then
  role (Betrachter to Administrator), then department.
- **"Sitzungen beenden"** (offboarding, with the existing patterns): a secondary button left of the primary "Rolle zuweisen"
  in the header, named in the leaver note. The dialog (520px): title "Sitzungen
  beenden", "Die Person wird in jedem Browser ab ihrer nächsten Anfrage abgemeldet. Meldet sie
  sich wieder an, gelten die Gruppen, die der Identity Provider dann sendet. Ihre API-Tokens
  bleiben, bis Sie sie unter API-Tokens widerrufen.", while mail is configured followed by „Die
  Person erhält bis zu ihrer nächsten Anmeldung keine Benachrichtigungs-E-Mails.“, and "Das Beenden
  steht im Protokoll."; then
  PERSON exactly as in "Rolle zuweisen" (everyone who signed in once, so also a leaver whose
  roles come only from IdP groups), for the admin's own "Es sind Ihre eigenen: Sie werden auch
  hier abgemeldet." below it. Footer "Abbrechen", "Sitzungen beenden" (primary). Without a person
  "Bitte eine Person wählen"; a 404 "Diese Person gibt es nicht mehr. Laden Sie die Seite neu.",
  other failures "Das hat nicht geklappt. …", the dialog stays open. Status line "2 Sitzungen von
  Anna Weber beendet." ("Anna Weber hatte keine offene Sitzung." when none was open).
- **"Rolle zuweisen" dialog** (520px): PERSON, a select of everyone who has signed in at least
  once, by name ("Anna Weber · anna@example.com" when there is an email), hint "Hier steht, wer
  sich mindestens einmal angemeldet hat." and, once chosen, the person's last sign-in; then ROLLE,
  ABTEILUNG and ANDERE ABTEILUNG exactly as in "Zuordnung hinzufügen". Footer "Abbrechen",
  "Zuweisen" (primary). Without a person: "Bitte eine Person wählen" at the field. A 409 is the
  note "Diese Rolle hat die Person schon.", a 404 "Diese Person gibt es nicht mehr. Laden Sie die
  Seite neu."; a 400 marks the field.
- **Remove** confirmation (520px): "Rolle entfernen?", "Anna Weber verliert die Rolle Key-User
  (Vertrieb) ab der nächsten Anfrage, auch auf API-Tokens. Gibt eine Rollen-Zuordnung dieselbe
  Rolle, bleibt sie."; for an admin role also "Es ist Ihre eigene: Sie verlieren die
  Administration, wenn keine andere Rolle sie Ihnen gibt." (the admin's own) and "Der lokale
  Administrator bekommt sie bei seiner nächsten Anmeldung zurück." (the local admin's).
  "Abbrechen", "Entfernen" (primary).
- **States:** "Zuweisungen werden geladen …"; empty "Noch keine direkten Rollen. Bis Sie eine
  zuweisen, bekommen alle ihre Rolle über die Rollen-Zuordnung."; load error "Die Zuweisungen
  konnten nicht geladen werden." with "Erneut versuchen". Status lines above the table: "Anna
  Weber hat jetzt die Rolle Key-User (Vertrieb).", "Rolle … von Anna Weber entfernt." ("… war
  schon entfernt." on a 404). The list and the session reload after each change.

### Administration · Lokale Konten (`/admin/local-accounts`) and Konto · Passwort ändern

- **Header:** eyebrow "Administration", h1 "Lokale Konten", subtitle "Konten für Personen ohne
  Firmen-Login: Sie legen sie an, geben ihnen eine Rolle und reichen das Einmalpasswort weiter.",
  primary action "Konto anlegen" (only while local accounts are on).
- **Note** (the leaver note's look): what local accounts are not (no self-registration, no
  second factor, no reset by email), that the administrator from the server's configuration stays
  as break-glass access and is not in the list, and the link "Direkte Rollen" for further roles.
- **Panel "Konten"** with the count. Columns: PERSON (name semibold, the chip "Ihr Konto" on the
  admin's own row, the email below in 12px `text-3`), BENUTZERNAME (Plex Mono 12px), ROLLEN (one
  neutral chip per direct role, "Key-User (Vertrieb)"; "keine Rolle"), LETZTE ANMELDUNG (date,
  or "noch nie"), STATUS ("aktiv" as text; the chips "Einmalpasswort offen" and "deaktiviert",
  a disabled row in `text-3` like an expired token), then the row's secondary 36px buttons:
  "Passwort zurücksetzen", "Deaktivieren" or "Aktivieren", and "Löschen" only while the account
  never signed in. The admin's own row has no button: a reset would sign them out before they
  read the one-time password, so their own password is Konto · "Passwort ändern". The table has
  no fixed minimum width: in a 1024px window the last sign-in and the buttons wrap inside the
  card instead of hiding "Deaktivieren" and "Löschen" off its edge. The row actions stay
  sticky at the card's right edge (as the process matrix's frozen column, on `surface`) and draw
  the table's 1px `border` line at their left edge while columns lie under them.
- **"Konto anlegen"** (520px): BENUTZERNAME (Plex Mono, lower-cased while typing; hint with the
  allowed characters), NAME, E-MAIL (OPTIONAL) ("Das Passwort wird nie per E-Mail verschickt."),
  then ROLLE, ABTEILUNG and ANDERE ABTEILUNG as in "Rolle zuweisen", and a neutral note that
  C4visual generates the one-time password. "Abbrechen", "Konto anlegen" (primary). A taken user
  name marks its field ("Diesen Benutzernamen gibt es schon."), a 400 marks its field.
- **Shown once** (the same dialog, as "Token angelegt"): title "Konto angelegt" (after a reset
  "Neues Einmalpasswort") with ×, the note "**Nur jetzt sichtbar.** C4visual speichert das
  Einmalpasswort nicht im Klartext und kann es nicht noch einmal anzeigen.", then BENUTZERNAME,
  EINMALPASSWORT and ANMELDESEITE, each a code block with "Kopieren", and one line on handing
  them over. Only × and "Fertig" close it.
- **Confirmations** (520px, the look of "Rolle entfernen?"): "Passwort zurücksetzen?", "Konto
  deaktivieren?", "Konto aktivieren?", "Konto löschen?", each with what it does and "Die Änderung
  steht im Protokoll."; the confirming button is the normal primary one (red is for errors).
- **Off:** with a company login and `auto`, one neutral note instead of the list: accounts come
  from the company login, roles from the "Rollen-Zuordnung" (link), and how to turn local
  accounts on on purpose (`C4V_LOCAL_ACCOUNTS=true` in Plex Mono). With `false`, the note names
  the setting.
- **Konto · Passwort ändern** (`/account/password`): the account pages' header (eyebrow "Konto ·
  Name", h1 "Passwort ändern", subtitle), one panel "Passwort" with AKTUELLES PASSWORT, NEUES
  PASSWORT (hint "Mindestens 12 Zeichen. Ein Satz aus mehreren Wörtern ist gut; Sonderzeichen
  sind nicht nötig."), NEUES PASSWORT WIEDERHOLEN and "Passwort ändern" (primary). A broken rule
  replaces the hint at its field (`error-text`); success is the status line "Passwort geändert.
  Ihre anderen Sitzungen wurden beendet." For anyone but a local account the panel says that the
  password is not managed in C4visual. Without a company role, the account menu opens this same
  page at `/interviews/password` in the existing participant shell; no interview grant,
  company navigation, palette or workspace query is added. Roleholders keep `/account/password`.
- **Sign-in page:** with local accounts on, the user name and password form shows for everyone:
  alone as the primary form, or as the second section under the company sign-in button (the
  `Access` design's second section, its label "MIT BENUTZERNAME UND PASSWORT" in place of
  "LOKALER ADMINISTRATOR"). A one-time password replaces the form by "Neues Passwort festlegen"
  in the same panel: an h2, one line of explanation, the two new-password fields, "Passwort
  festlegen und anmelden" and the secondary "Zurück zur Anmeldung".

### Administration · Personen (`/admin/people`)

- **Header:** eyebrow "Administration", h1 "Personen", subtitle "Was einer Person Zugang gibt:
  direkte Rollen, Rollen aus ihren Gruppen, offene Sitzungen und API-Tokens. Hier nehmen Sie ihn
  ihr, wenn sie das Unternehmen verlässt."; no primary action. Then the tabs ("Personen" third),
  then the neutral note: "**Verlässt jemand das Unternehmen?** Wählen Sie die Person, entfernen Sie
  ihre direkten Rollen, beenden Sie ihre Sitzungen und widerrufen Sie ihre Tokens. Rollen aus
  Gruppen enden erst, wenn der Identity Provider die Gruppen nicht mehr sendet: Sperren oder
  entfernen Sie die Person auch dort."
- **Panel "Person":** in the panel header the PERSON select of "Rolle zuweisen" (everyone who
  signed in once, "Anna Weber · anna@example.com"; accessible name "Person wählen"), on the right
  as the search field of "API-Tokens (alle)". The choice is the search param `?user=<id>`, so a
  link opens one person. Below: the person's name in semibold (with the chip "lokaler
  Administrator"), the email in `text-2`, and the 12px `text-3` line "Letzte Anmeldung …" or "nie
  angemeldet"; without a choice "Hier steht, wer sich mindestens einmal angemeldet hat. Wählen Sie
  eine Person, um ihren Zugang zu sehen." The status line of the page's changes sits under the
  panel header. A person gone: "Diese Person gibt es nicht mehr. Laden Sie die Seite neu."
- **Panel "Rollen"**, hint "3 Rollen". Columns ROLLE, ABTEILUNG (as on Rollen-Zuordnung), QUELLE
  ("Direkt zugewiesen", or "Gruppe" with the group in Plex Mono 12px `text-3` below), ANGELEGT,
  and "Entfernen" on direct rows only (the remove confirmation of "Direkte Rollen"). Sorted by role
  from Administrator down (the role that counts first), then department, the direct row before the
  groups. When a group gives a role, a 12px `text-3` line under the table: "Eine Rolle aus einer
  Gruppe verliert die Person, wenn der Identity Provider die Gruppe bei ihrer nächsten Anmeldung
  nicht mehr sendet. Bis dahin gilt sie in offenen Sitzungen und auf ihren API-Tokens. Für alle
  ändern Sie sie unter Rollen-Zuordnung." ("Rollen-Zuordnung" linked). Empty: "Keine Rolle: weder
  direkt zugewiesen noch über eine Gruppe."
- **Panel "IdP-Gruppen"**, hint "der letzten Anmeldung": every group as a neutral chip in Plex
  Mono, also those without a mapping; "Bei der letzten Anmeldung kamen keine Gruppen." ("Der
  lokale Administrator hat keine Gruppen." for the local admin).
- **Panel "Sitzungen"**, "Sitzungen beenden" (secondary) on the right of its header: "2 offene
  Sitzungen" or "Keine offene Sitzung.", and the 12px `text-3` line "Beendete Sitzungen verhindern
  keine neue Anmeldung: Dann gelten die Gruppen, die der Identity Provider sendet." The dialog is
  that of "Direkte Rollen", with the person already chosen; the count reloads afterwards.
- **Panel "API-Tokens"**, hint "2 Tokens", "Alle Tokens widerrufen" (secondary, accessible name
  "Alle Tokens widerrufen: Anna Weber", the visible label first) on the right of its header for two or more tokens: the
  table of "API-Tokens (alle)" without PERSON, sorted by name, with its "Widerrufen" / "Entfernen"
  and both confirmations; empty "Keine API-Tokens."
- **States:** "Personen werden geladen …", "Zugang wird geladen …"; load errors "Die Personen
  konnten nicht geladen werden." / "Der Zugang der Person konnte nicht geladen werden." with
  "Erneut versuchen". Status lines are those of the other pages ("Rolle … von Anna Weber
  entfernt.", "2 Sitzungen von Anna Weber beendet.", "Token „Laptop“ von Anna Weber widerrufen.",
  "2 Tokens von Anna Weber widerrufen.").

### Administration · Protokoll (`/admin/audit`)

- **Header:** h1 "Protokoll", subtitle "Wer was über welchen Weg geändert hat. Einträge werden nach
  365 Tagen gelöscht." (the configured `C4V_AUDIT_RETENTION_DAYS`: `retentionDays` of
  `GET /api/v1/admin/audit`; 0: "Einträge werden nicht gelöscht."). No primary action. Then the
  tabs.
- **Filters** in the panel header: ZEITRAUM `Segmented` "24 Stunden | 7 Tage | 30 Tage | Alle"
  (default 30 Tage), then selects ART ("Alle Arten", "Modell", "Vorschläge", "Rollen-Zuordnung",
  "API-Tokens", "Direkte Rollen", "Sitzungen", "Interview-KI-Einstellungen", "Interviews",
  "Spiegelung"), HERKUNFT (the origins, with the labels of the HERKUNFT column below), REF and
  PERSON; "Filter zurücksetzen" as a text link when any is set. Query fields of
  `GET /api/v1/admin/audit`: ZEITRAUM → `since` (and `until`), ART → `kind` (`model`,
  `proposals`, `role-mappings`, `api-tokens`, `role-assignments`, `sessions`, `ai-settings`,
  `interviews`, `mirror`), HERKUNFT → `origin`, REF → `ref`, PERSON → `actor` (a user id). PERSON
  lists the people of `GET /api/v1/admin/users`: every user by name, then the deleted
  actors as "Gelöschter Benutzer · 1c2d3e4f" (the start of the id); a person a link sets stays
  selectable while the list loads.
- **Panel "Einträge"**, newest first. Columns:
  - ZEIT;
  - WER: display name; a 12px `text-3` line "über API-Token „CI-Pipeline“" when a token acted; a
    deleted user reads "Gelöschter Benutzer";
  - WAS: one sentence, e.g. "hat main geändert", "hat scenario/erp-2027 angelegt", "hat
    Vorschlag #13 „Angebote per REST ins ERP“ angelegt" (the title on the Prüfung designs), "hat
    Vorschlag #13 in main übernommen", "hat die Zuordnung `C4visual.Admin` → Administrator
    angelegt", "hat das Token „Laptop“ von Anna Weber widerrufen", "hat Anna Weber die Rolle
    Key-User (Vertrieb) zugewiesen" (or "entzogen"), "hat 2 Sitzungen von Anna Weber beendet" ("hat
    die Sitzungen von Anna Weber beendet (keine war offen)" when none was open), "hat in
    Vorschlag #13 „Angebote per REST ins ERP“ einen Kommentar gelöscht" (an admin's delete on a closed
    proposal; never the comment's text), "hat „Jetzt spiegeln“ ausgelöst" (the mirror sync), "hat die Verbindung zum KI-Anbieter geprüft: Verbindung in Ordnung" (an admin's
    "Verbindung prüfen" with its answer in the chip's words; ART "Interview-KI-Einstellungen").
    A ref update ends with a disclosure button "3
    Dateien" that opens the paths in Plex Mono 12px (at most 200 stored; then "und 14 weitere");
  - HERKUNFT: a neutral chip with the origin labels of the Prüfung pages (`ORIGIN_LABELS`:
    Upload, Editor, Formular, Prozess-Editor, Prüfung, Übernahme, MCP, Git, Interview,
    Szenario); "–" for role-mapping and token events;
  - STAND: the ref in Plex Mono, linked to its landscape, and `a1b2c3d → e4f5a6b` (short commit
    ids, each linked to `/r/<commit>/landscape`; "neu" when the ref was created).
- **Paging:** 50 rows; "Weitere laden" (secondary) at the end of the table while there are more.
- No IP addresses anywhere (none are stored).

### Administration · API-Tokens (alle) (`/admin/api-tokens`)

- **Header:** h1 "API-Tokens (alle)", subtitle "Alle Tokens aller Benutzer. Tokens laufen nicht
  ab, nur weil sich jemand nicht mehr anmeldet: Widerrufen Sie hier die Tokens von Personen, die
  das Unternehmen verlassen." Then the tabs, then a neutral note with the plain risk (ADR-0024):
  "**Gruppen gelten bis zum Widerruf.** Wer im Identity Provider entfernt wird, behält auf seinen
  Tokens die Gruppen seiner letzten Anmeldung, bis ein Token abläuft oder Sie es widerrufen."
- **Panel "Tokens"**, hint "12 Tokens · 4 Personen", a search field "Nach Person oder Name
  filtern" (40px) in the panel header. Columns: PERSON (display name, a 12px `text-3` line
  "Letzte Anmeldung 12.08.2026" or "nie angemeldet", which helps to spot leavers), NAME,
  BERECHTIGUNGEN, ANGELEGT, LÄUFT AB, ZULETZT GENUTZT, "Widerrufen". Sorted by person, then name;
  the admin's own tokens are included.
- **Revoke** confirmation as on the own page, naming the owner: "Token „CI-Pipeline“ von Anna
  Weber widerrufen?", plus "Der Widerruf steht im Protokoll."
- **"Alle Tokens widerrufen"** (offboarding): a 12px text link (the "Filter
  zurücksetzen" look) under the PERSON cell's last sign-in line, on the first row of each person
  with two or more tokens (counted over all of them, also while a search shows fewer; one token
  has its own "Widerrufen"); its accessible name is "Alle Tokens widerrufen: Anna Weber". It
  asks first (520px): "Alle Tokens von Anna Weber widerrufen?", "3 Tokens werden gelöscht, auch
  abgelaufene. Clients damit werden ab ihrer nächsten Anfrage abgewiesen. Das lässt sich nicht
  rückgängig machen.", "Jeder Widerruf steht im Protokoll." and "Direkt zugewiesene Rollen der
  Person entfernen und ihre Sitzungen beenden Sie unter Direkte Rollen." ("Direkte Rollen"
  linked; "und ihre Sitzungen beenden"); "Abbrechen", "Alle
  widerrufen" (primary). Afterwards the person's rows are gone and the status line says "3 Tokens
  von Anna Weber widerrufen." ("Die Tokens von Anna Weber waren schon widerrufen." when none were
  left).

### Konto · Benachrichtigungen and Administration · E-Mail

**Konto · Benachrichtigungen** (`/account/notifications`), the API token page's layout:

- **Header:** eyebrow "Konto · <Name>", h1 "Benachrichtigungen", subtitle "Welche E-Mails
  C4visual Ihnen schickt."; no action.
- **One panel "E-Mail"** (the token page's panel: header row, the polite status line above the
  body): a `text-2` line "E-Mails gehen an **<Adresse>**, die Adresse aus Ihrer Anmeldung." (or
  "Ihr Konto hat keine E-Mail-Adresse aus der Anmeldung. …"); a group with the label-style legend
  "WOZU SIE E-MAILS ERHALTEN" and one checkbox row per kind (the checkbox row of Administration ·
  KI-Assistent: 40px row, the native checkbox, the label; below it a 13px `text-2` hint):
  "Prüfanfragen" (Experts and admins only) and "Aktivität zu meinen Vorschlägen"; then the 13px
  `text-2` line "Ereignisse zu einem Vorschlag kommen gebündelt: höchstens eine E-Mail je
  Vorschlag in 10 Minuten. Über Ihre eigenen Aktionen erhalten Sie keine E-Mail."
- A change is stored at once; the status line says "Gespeichert." or "Das hat nicht geklappt.
  Versuchen Sie es erneut.". Both switches are on by default.
- **Mail not configured:** the panel's body is the token page's empty line: "E-Mail-
  Benachrichtigungen sind auf diesem Server nicht eingerichtet. Neuigkeiten zu Vorschlägen sehen
  Sie in der App.", and the account menu has no entry.
- **Without a role and without the interview's consent**: the same empty line, "Sie
  haben beim Interview keinen E-Mails zugestimmt. Deshalb schickt C4visual Ihnen keine E-Mails;
  Neuigkeiten zu Ihrem Vorschlag sehen Sie in der App.", and no switch.

**Administration · E-Mail** (`/admin/mail`), the Spiegelung page's layout:

- **Header:** eyebrow "Administration", h1 "E-Mail", subtitle "Ob C4visual Benachrichtigungen per
  E-Mail verschickt. Server und Absender stehen in der Umgebung des Servers, nicht auf dieser
  Seite."; primary "Testmail an mich senden" only while mail is configured, disabled while a test
  runs and when the admin's own account has no address. Then the tabs; "E-Mail" is the last one.
- **Not configured:** the neutral note under the tabs: "**E-Mail ist aus.** Setzen Sie in der
  Umgebung des Servers `C4V_SMTP_URL` (oder `C4V_SMTP_URL_FILE`) und `C4V_MAIL_FROM` und starten
  Sie ihn neu." (or "Es fehlt …" for one of them), with the secondary "Anleitung" linking to
  `docs/operate/email-notifications.md`.
- **Panel "Status"**, the Spiegelung panel's label/value pairs: ZUSTAND (a neutral chip "Aus",
  "Bereit", "Zugestellt" or "Fehlgeschlagen"), SMTP-SERVER (host and port in Plex Mono, never the
  login), ABSENDER, LINKS BEGINNEN MIT (Plex Mono), WARTEND ("3 Benachrichtigungen") and LETZTER
  ERFOLG. Below, one `text-2` line: "Benachrichtigungen gehen an die E-Mail-Adresse aus der
  Anmeldung. Jede Person schaltet sie unter Konto → Benachrichtigungen ab."
- **Failing:** inside the panel, the neutral note look: "**Der Versand schlägt fehl**, seit
  14.11.2026, 08:00. C4visual versucht es 24 Stunden lang von selbst wieder.", then the SMTP
  server's sanitised message in Plex Mono 12px.
- **"Testmail an mich senden"** answers with the polite status line "Testmail gesendet. Sehen Sie
  in Ihrem Postfach nach." or, in the neutral note look with role `alert`, "Der SMTP-Server hat
  die Testmail nicht angenommen:" and the server's message in Plex Mono. The Protokoll lists it as
  "hat eine Testmail an die eigene Adresse gesendet" under the ART "E-Mail", beside "hat für … eine
  E-Mail zu Vorschlag #12 „…“ vorgemerkt (Rückfrage)" for each queued mail.

**The interview's data notice** gains one optional checkbox row under the notice, above
"Interview beginnen", only while mail is configured and only at the first start: "Per E-Mail
Bescheid geben, wenn es zu meinem Vorschlag eine Rückfrage gibt", with the 13px `text-2` hint
"Freiwillig. Die E-Mail geht an die Adresse aus Ihrer Anmeldung und nennt nur den Vorschlag und
den Anfang der Rückfrage." Off unless ticked. The notice's text and its version are unchanged.

### Administration · Wissens-Container (`/admin/knowledge-container`)

- **Built like „Spiegelung“** below: the same header, note, label/value pairs and table; all chips neutral.
- **Header:** h1 "Wissens-Container"; primary "Selbsttest starten" only while the container is connected, disabled while
  a self-test waits or runs.
- **The note** (role `status`, with "Anleitung" on its right) says what is wrong and what to do: not set up (C4visual works
  without it as usual), not in touch yet, not reachable since, different versions (both numbers; normal during an
  update, so no fault), or somebody asks with a wrong credential. Connected: no note. Without a request for
  50 s the chip says "Gerade kein Kontakt", with no note, since it may restart, unless somebody asks with a wrong credential; after 90 s it is not reachable. For 30 s after a start of the server, until somebody asks, the chip says
  "Wartet auf den Container" instead of all that, with no note (#937). „Funktionen“ says the same in both rows, and otherwise adds when the last contact was.
- **Panel "Status":** ZUSTAND, VERSION, LETZTER KONTAKT, LETZTER SELBSTTEST ("Erfolgreich, 28.12.2026, 14:20" or
  "Fehlgeschlagen, …" with the reason); below, what the container is.
- **Panel "Aufträge"**, hint "2 Aufträge", not without a container: AUFTRAG, ZUSTAND ("läuft", "wartet"), SEIT, PAKETE.
  Empty: "Gerade ist nichts zu tun."
- **Panel "Suche"**, also without a container: "12.340 Abschnitte sind nach Wörtern durchsuchbar." or, while one is missing, how many there are
  so far (role `status`); how many of them are found by meaning, too, or why none is; below, what the search goes through; "Index neu aufbauen".
  Only what can be found is counted, no prepared state. The numbers go on by themselves while the page is open.

### Administration · Support-Datei (`/admin/support-file`)

- **Built like „Wissens-Container“** above; the last tab. Subtitle "Was jemand braucht, der Ihnen bei einem Fehler hilft: Versionen, Zustände und die letzten Warnungen und Fehler".
- **The note** with "Anleitung" on its right: "**Die Datei wird nirgendwohin gesendet.** Lesen Sie sie, laden Sie sie herunter und geben Sie sie weiter, wenn Sie möchten."
- **Panel "Inhalt der Datei":** first one sentence and the primary "Datei zusammenstellen"; nothing is asked for before the click. Then "Herunterladen" (primary), "Kopieren" and "Neu zusammenstellen" above the whole text,
  in Plex Mono 12px on `surface-subtle`, at most 70 % of the window high, its lines wrapped. What is shown is what is downloaded and copied. The focus goes to the text. A new one that fails leaves the last one there, with the error above it.
- **Panel "Was nicht darin steht":** four points, then what it does say ("Die Datei sagt aber, …"), and the command for a server that does not start.
- That one is made and that it is there is announced (role `status`). The button keeps the focus meanwhile (`aria-disabled`).

### Administration · Spiegelung (`/admin/mirror`)

- **Header:** eyebrow "Administration", h1 "Spiegelung", subtitle "Ob das Repository der
  Architektur in das Git-System Ihres Unternehmens gespiegelt wird. Ziel und Token stehen in der
  Umgebung des Servers, nicht auf dieser Seite."; primary "Jetzt spiegeln" only while the mirror
  is configured, disabled while a push runs. Then the tabs; "Spiegelung" is the last one.
- **Not configured** (`off`): the neutral note under the tabs (role `status`), naming the
  variables still to set in Plex Mono: "**Die Spiegelung ist aus.** Setzen Sie in der Umgebung
  des Servers `C4V_MIRROR_URL` und `C4V_MIRROR_TOKEN` (oder `C4V_MIRROR_TOKEN_FILE`) und starten
  Sie ihn neu."; with one of the two set, "Es fehlt `C4V_MIRROR_URL`: …" or "Es fehlt
  `C4V_MIRROR_TOKEN` (oder `C4V_MIRROR_TOKEN_FILE`): …". A secondary "Anleitung" ("Guide")
  on its right links to the "Push mirror" section of `docs/operate/git-and-mirror.md`. No
  "Gespiegelte Refs" panel.
- **Panel "Status"**: label/value pairs (`text-2` labels, three columns at 1440px, stacking when
  narrow): ZUSTAND (a neutral chip "Aus", "Läuft …", "Aktuell" or "Fehlgeschlagen"), ZIEL (the
  URL in Plex Mono 12px; "nicht gesetzt" in `text-3`), TOKEN (a neutral chip "gesetzt" or
  "fehlt"; never the token), LETZTER VERSUCH and LETZTER ERFOLG (local time, `05.11.2026, 14:20`,
  in `<time datetime>`; "noch keiner seit dem Start" in `text-3`). Below, one `text-2` line: "Die
  Spiegelung ist keine Sicherung: Benutzer, Rollen, Vorschläge und das Protokoll stehen nur in
  der Datenbank. Wer das gespiegelte Repository lesen kann, sieht die ganze Landkarte."
- **Failing** (`failing`): inside the Status panel, above that line, the neutral note look
  (`surface-subtle`, 1px `border`): "**Die Spiegelung schlägt fehl**, seit 12.11.2026, 08:00.
  C4visual versucht es von selbst wieder; „Jetzt spiegeln“ versucht es sofort.", then git's
  sanitised message (URLs cut to their host, never a token) in Plex Mono 12px, wrapped. The refs
  of the last success stay listed.
- **Running** (`running`, also after a restart until the startup push ended): the chip "Läuft …";
  the page reads the status every 2 seconds until the state changes.
- **Panel "Gespiegelte Refs"**, hint "4 Refs" (only while configured): the diagnostics table with
  REF (Plex Mono, linked to its landscape) and COMMIT (the short commit id, linked to
  `/r/<commit>/landscape`), the refs of the last successful push. Empty: "Noch keine erfolgreiche
  Spiegelung seit dem Start des Servers."
- **"Jetzt spiegeln"** pushes at once (it ends a backoff wait; while a push runs, right after it)
  and answers before the push ends: the polite status line "Spiegelung gestartet." above the
  panels while it runs, the chip turns to "Läuft …". It asks nothing first (it changes nothing in
  C4visual), and the Protokoll lists it as "hat „Jetzt spiegeln“ ausgelöst" under the ART
  "Spiegelung". A failure is the alert "Das hat nicht geklappt. Versuchen Sie es erneut."; a 409
  (the mirror went off) "Die Spiegelung ist aus: Dem Server fehlt das Ziel oder das Token."
- **States:** "Status wird geladen …" in the panel; load error "Der Status konnte nicht geladen
  werden." with "Erneut versuchen"; a non-admin gets the "Nur für Administratoren." note and the
  page reads nothing.

### Administration · Farben (`/admin/colours`)

- **Header:** eyebrow "Administration", h1 "Farben", subtitle "Die Farben von „Einfärben nach“ in
  der Landschaft: je Wert eine Farbe aus der Palette, gespeichert als Profile. …"; primary "Neues
  Profil". Then the tabs.
- **Panel "Profile":** one row per profile, "Standard" first with the neutral chip "Eingebaut",
  then the saved ones by name; the company default carries the accent chip
  "Unternehmensstandard". Secondary buttons per row: "Bearbeiten" ("Ansehen" for „Standard“),
  "Als Unternehmensstandard festlegen" (not on the default), "Duplizieren", and on saved
  profiles "Umbenennen" and "Löschen". The open profile's row has `surface-subtle`.
- **Panel "Farben von „<Name>“":** "Alles auf Standard zurücksetzen" (secondary) in the header,
  "Nicht gespeicherte Änderungen" as its hint while the draft differs. For „Standard“ the neutral
  note "„Standard“ ist eingebaut und lässt sich nicht ändern. …" with "Duplizieren" and the
  radios disabled. Then one section per choice of „Einfärben nach“ (h3 14px semibold, the text
  button "Zurücksetzen" beside it): a row per value with a 240px sample in the value's look (the
  tint with the value's text, or the Standard tile look) and radio buttons "Standard" (a text
  pill) and the ten colours (28px rounded swatches, tint and border, named by `title` and
  `aria-label`; the checked one with a 2px `accent` ring). "nicht angegeben" is not listed. At
  the bottom "Verwerfen" and the primary "Speichern".
- **Dialogs** (520px): "Neues Profil", "Profil duplizieren" (name "<Name> (Kopie)"), "Profil
  umbenennen" with one NAME field; a taken name says "Ein Profil mit diesem Namen gibt es schon."
  under the field. "Profil „<Name>“ löschen?" says that its users see the company default again,
  and for the default that „Standard“ applies afterwards.
- **On the landscape:** "Farbprofil" with a select beside „Einfärben nach“, in the same look,
  only while a property colours the cards and a profile is saved: "Standard" and the profiles,
  the default named "<Name> (Unternehmensstandard)".

### Administration · Arbeitsanweisungen (`/admin/work-instructions`)

No canvas: built from the parts of the pages above (#604, ADR-0050).

- **Header:** h1 "Warnungen bei fehlenden Arbeitsanweisungen", subtitle "Legen Sie fest, welche Abteilungen eine Warnung
  bekommen, …". Under the tabs the neutral note: the page of a process still says when an instruction is missing, and a
  scenario takes the choice over when it is refreshed.
- **Panel "Ganzes Unternehmen"**, hint "Gilt für jede Abteilung ohne eigene Wahl.": a `Segmented` with "Automatisch",
  "Immer", "Nie", and below it one `text-2` line that says what the chosen one does.
- **Panel "Abteilungen":** one row per department, a list and no table, so a phone needs no sideways scroll. The name and
  its id (Plex Mono 12px), "2 Warnungen" as a link to them in the diagnostics of `main` or "Keine Warnungen" in `text-3`,
  and a select with "Wie das Unternehmen (Automatisch)" and the three choices. The number is that of `main` now, not of
  the draft.
- **Save bar** as on "Farben": "2 Änderungen nicht gespeichert", "Verwerfen" and the primary "Speichern", sticky while
  something is unsaved. **One save sends every change as one commit**, never one per click. Leaving the page or
  "Verwerfen" asks first. Afterwards "Gespeichert. Die Warnungen sind neu berechnet."
- **Errors** in the bar (role `alert`), the draft stays: "main wurde inzwischen geändert. Speichern Sie noch einmal.",
  "Eine der Abteilungen gibt es auf main nicht mehr. …".
- **States:** without a `main` "Es gibt noch keinen Arbeitsbereich."; with a `c4visual.json` the app cannot read "Die Datei
  c4visual.json ist nicht lesbar. …" and no controls; without departments "Es gibt noch keine Abteilungen."; a non-admin
  gets the "Nur für Administratoren." note and the page reads nothing.

### Administration · Bilder (`/admin/pictures`)

No canvas: built from the parts of the pages above (#557, ADR-0049).

- **Header:** h1 "Bilder", subtitle "Die Bilder der Dokumente liegen in der Datenbank, nicht in Git. …".
  "Bilder" is the last tab.
- **Whose pictures** as `Segmented` before the lists: "Dokumente" (the page opens with it), "Wissensquellen" (#660), whose rows name the sources
  that show the picture.
- **Lists** as `Segmented`: "Ungenutzt" (the page opens with it), "Alle", "Gelöscht", with the result of the
  last action beside them. Then three tiles:
  "Gespeicherte Bilder", "Belegter Speicher" with "von 2.000 MB", "Ungenutzt".
- **Panel:** a line under its header says what the list means. One row per picture: an 80px preview (`border`, opens the
  picture in a new tab; a dashed square once deleted), the start of the hash in mono, type, pixels and size in
  `text-3`, when and by whom it was uploaded, and the files that name it (at most five). Secondary
  "Endgültig löschen"; on a deleted one "Wieder erlauben" with the neutral chip "Hochladen gesperrt", or
  "Hochladen sperren" with "Aufgeräumt". On "Ungenutzt" the header has "Diese n ungenutzten Bilder löschen".
  Below, "Zurück", "Seite 1 von 3", "Weiter" when there is more than one page.
- **Dialogs** (520px): "Dieses Bild endgültig löschen?" with the files that name it, and "n ungenutzte Bilder
  löschen?" with the size it frees. Both say that older versions show "Bild entfernt", that backups still
  hold it and that it cannot be undone.

### States

| State | API-Tokens | Rollen-Zuordnung | Protokoll | API-Tokens (alle) |
|---|---|---|---|---|
| Loading | Panel header, body "Tokens werden geladen …" (13px `text-muted`, as the diagnostics) | "Zuordnungen werden geladen …" | "Protokoll wird geladen …"; "Weitere laden" shows "Wird geladen …" and is disabled | "Tokens werden geladen …" |
| Empty | "Sie haben noch kein API-Token. Legen Sie eines an, um einen MCP-Client oder git zu verbinden." | "Noch keine Zuordnungen. Bis Sie eine anlegen, haben nur der lokale Administrator und direkt zugewiesene Rollen Zugriff." (without a local admin: "… haben nur direkt zugewiesene Rollen Zugriff.") | "Noch keine Einträge."; with filters "Keine Einträge für diese Filter." and "Filter zurücksetzen" | "Es gibt keine API-Tokens." (with a search: "Keine Tokens für „…“.") |
| Load error | Note in the panel "Die Tokens konnten nicht geladen werden." and secondary "Erneut versuchen" | same, "Die Zuordnungen …" | same, "Das Protokoll …" | same |

- **Errors of an action** show as the note in the open dialog (role `alert`), the dialog stays
  open: 400 marks the field ("Höchstens 365 Tage", "Bitte eine Abteilung wählen"); 409 as above;
  a network or server error "Das hat nicht geklappt. Versuchen Sie es erneut.". A 404 on revoke or
  remove means it is already gone: the row disappears with the status line "… war schon
  widerrufen." / "… war schon entfernt.".
- A session that ends opens the sign-in (as on every page); a 403 after a role drop shows the
  "Nur für Administratoren." note.

### Wording

New `ui` keys: the account menu entries go under `shell.account.*` (next to `signOut`), the token
page under `account.*` and the Administration pages under `admin.*`; the role and scope words are
shared.

| German | English |
|---|---|
| API-Tokens / API-Token anlegen / Token anlegen | API tokens / Create API token / Create token |
| Konto | Account |
| Administration | Administration |
| Rollen-Zuordnung / Zuordnung hinzufügen / Zuordnung entfernen | Role mapping / Add mapping / Remove mapping |
| Protokoll | Audit log |
| API-Tokens (alle) / Alle API-Tokens | All API tokens |
| Lesen / Vorschlagen / Ändern | Read / Propose / Commit |
| Betrachter / Key-User / Experte / Administrator | Viewer / Key user / Expert / Admin |
| Name / Berechtigungen / Angelegt / Läuft ab / Zuletzt genutzt | Name / Scopes / Created / Expires / Last used |
| Gültig / 30 Tage / Andere / Läuft am … ab | Valid for / 30 days / Other / Expires on … |
| läuft bald ab / abgelaufen / noch nie | expires soon / expired / never |
| Widerrufen / Entfernen / Fertig / Kopieren / Kopiert | Revoke / Remove / Done / Copy / Copied |
| Nur jetzt sichtbar. | Shown only now. |
| Gruppe / Rolle / Abteilung / nicht in main | Group / Role / Department / not in main |
| Direkte Rollen / Rolle zuweisen / Zuweisungen / lokaler Administrator | Direct roles / Assign role / Assignments / local admin |
| Alle Tokens widerrufen / Alle widerrufen | Revoke all tokens / Revoke all |
| Sitzungen beenden / Sitzungen | End sessions / Sessions |
| Personen / Person wählen | People / Choose a person |
| IdP-Gruppen / der letzten Anmeldung | IdP groups / of the last sign-in |
| Quelle / Direkt zugewiesen / Gruppe | Source / Assigned directly / Group |
| offene Sitzung(en) / Keine offene Sitzung. | open session(s) / No open session. |
| Andere Abteilung | Other department |
| Zeit / Wer / Was / Herkunft / Stand | Time / Who / What / Origin / Commit |
| Zeitraum / Art / Person / Filter zurücksetzen | Period / Type / Person / Reset filters |
| Weitere laden | Load more |
| Letzte Anmeldung / nie angemeldet | Last sign-in / never signed in |
| Gelöschter Benutzer | Deleted user |
| Nur für Administratoren. | Administrators only. |
| Spiegelung / Jetzt spiegeln / Gespiegelte Refs | Mirror / Sync now / Mirrored refs |
| Aus / Läuft … / Aktuell / Fehlgeschlagen | Off / Running … / Up to date / Failing |
| Zustand / Ziel / Letzter Versuch / Letzter Erfolg / gesetzt / fehlt | State / Target / Last attempt / Last success / set / missing |

English sentences follow the German ones above ("Clients using this token are refused from their
next request. This cannot be undone."); company data (department names, proposal titles, token
names) stays as authored.

### Server values the pages need

Not in any route yet, except where noted; the follow-up issues add them (in a config or session
response, or in the response of the page that needs them):

- `gitHttp: boolean`: whether `C4V_GIT_HTTP` is on (the GIT setup block in the shown-once
  dialog); served as `gitHttp` of the session answer, which the token page reads;
- `localAdmin: boolean`: whether the local admin (`C4V_ADMIN_*`) is configured (Rollen-Zuordnung's
  remove confirmation and empty state); `GET /api/v1/auth/methods` already reports it as `local`,
  and Rollen-Zuordnung reads it there;
- per token in `GET /api/v1/admin/api-tokens`: the owner's `displayName` and `lastLoginAt` (the
  PERSON column); served, read by API-Tokens (alle).

## Szenarien und Snapshots

Changes are not findings: neutral tokens only,
never severity colours. Management and Key-User mode show names, Expert mode the keys in Plex
Mono. The example: `scenario/erp-2027` moves shift planning into the MES and closes the
Qualitätsprüfung gap, four changes against its branch point (the `Expert` design's chip, drawn in
before the example existed, said three made it four). The `Expert` designs' chip reads "Szenario · 4
Änderungen gegenüber main", and the MES card of the landscape keeps its 144 × 56px with the shorter
meta line "Produktion · 2 Werke" ("Produktion · 2 sites"), which fits on one line at 1440px in IBM
Plex Sans; "Produktion · beide Werke" wrapped to a third line and ran past the card on the
`Main` and `Scenario` designs.

- **Landscape:** on a scenario's landscape the page header gets the toggle "Änderungen zeigen"
  (secondary button with an eye icon; pressed it is `accent-tint` / `accent`, 600, as the
  editor's "Angeheftet"), between the grouping control and "Präsentieren". While it is on:
  **Neu** cards have an `accent-tint` fill and the chip "Neu" (`surface` / `accent`, as a count
  chip on the selected tree row); **Geändert** cards keep their look plus the neutral chip
  "Geändert" (`track` / `text-2`); **Entfernt** elements stay where they stood on the base as
  ghosts: `track` fill, 1.5px dashed `connector` border, title and the meta line "entfernt ·
  <Abteilung>" in `text-3`, and none of their former look (no local or warning styling). The
  legend adds "neu", "Geändert" and "entfernt". Off, the landscape is the scenario's like any
  other ref, without markers or ghosts. An added or changed department or site lane gets the same "Neu" or "Geändert" chip
  after its label; a lane only the base has (a removed org unit) reads "<NAME> · ENTFERNT" in
  `text-3`. A removed edge between drawn items is a ghost too: a dashed 1.5px `connector` line
  with its label in `text-3`; added and changed edges keep their look and carry the change only
  in their accessible name. The ghost of a catalog element, which no department declared, reads
  "entfernt · <Kategorie>". A changed role or process does not mark its department's lane; only
  drawn containers pass "Geändert" up.
- **Process journey and Stammdaten map:** The page header of a compared ref gets the same toggle
  "Änderungen zeigen" (on the journey before "BPMN bearbeiten", on the Stammdaten object view
  after "Objekt | Matrix"), and while it is on the journey pane and the object's data flow show
  the landscape's Neu, Geändert and Entfernt cards and edges, ghosts without step numbers. The
  step list and details and the Datenhoheitsmatrix keep their look (the BPMN pane:,
  below), and the matrix has no toggle. The capability map shows no changes: no design draws a
  changed tile.
- **The journey's live Flow pane:** While "Änderungen zeigen" is on, the BPMN pane
  draws the "Änderungen im Ablauf" marks of the proposal review against the comparison's base:
  the neutral change chips ("neu", "umbenannt", "Typ geändert", "verschoben", "neu verknüpft")
  and the `text` outline on each changed task, the review's count chips at the right of the
  pane's header, its lines under the diagram for what the diagram cannot draw ("Entfernt: …",
  renames, moves, link changes, flow sentences), and the legend's change line "geändert
  gegenüber <base>: Chip und dunkler Rand". Badges, finding chips, the selected task's accent
  highlight and the step details stay as they are, and the marked diagram keeps the unmarked
  pane's height (the lines and the legend grow the pane). A read-only ref (a snapshot, the demo,
  a commit), a drawing the comparison could not compare, and a process without a BPMN diagram
  show a neutral note in `text-3` under the pane's header instead of marks. One header toggle
  marks the Systemweg and the Flow pane together. No new colour, part or design.
- **Chip and side list:** the `Expert` design's chip "Szenario · N Änderungen gegenüber main"
  stays in the top bar on every page of a scenario; it is a button (`aria-expanded`) that opens
  the side list, a 384px panel beside the landscape (the diagram scrolls inside its panel). With
  the chip, the search field shrinks to 120px at least (its text ends with an ellipsis), so the
  top bar stays on one line beside the wide navigation. Where the top bar has less than 900px for
  its controls, the chip shows “N Änderungen”. Below 640px it becomes a count badge on the
  ref selector. Both compact forms retain the full comparison as their accessible name and
  tooltip and open the same side list.
  Header "Änderungen" with the count and a 32px close button; then the picker, a divider and the
  blocks of `element-changes.tsx` in its order: "Neu · N", "Entfernt · N", "Geändert · N" with
  element chips, then one `surface-subtle` field-line block per changed element (112px label
  column, old value `text-3` → new value 600, removed list items "− item" in `text-3`). Expert
  adds the keys and field paths in Plex Mono and the compared commits.
  A value scale the comparison adds, removes or changes
  (`propertyScale`: no element, no node) is listed with the looks an element's change has, no new
  one. In the lists of `element-changes.tsx` (this side list, the upload preview, the edit panel)
  it is one more group, "Werteskalen · N" ("Value scales") with the properties as chips, and one
  `surface-subtle` block with a field line per scale: the label "Werteskala criticality", then
  the values from lowest to highest, `old → new` (old in `text-3`, new in 600), "+ values" for
  an added and "− values" in `text-3` for a removed scale. On the review page each scale is a
  block after the element blocks: the chip Neu / Geändert / Entfernt, the property in 600,
  "Werteskala" in the place of an element's kind, and the field line "Werte, niedrigster zuerst";
  the panel's "Neu · n · Geändert · n" counts it, and it has no comment button (comments anchor
  to element keys). In the save dialog the group "Werteskalen" follows Neu / Entfernt / Geändert:
  per scale a chip and the 13px line "Werte, niedrigster zuerst: <alt> → <neu>" ("… hinzugefügt",
  "… entfernt"). The chip's "N Änderungen" counts a changed scale, so a comparison that changes
  only a scale is not "0 Änderungen" over a list that says "Keine Elemente geändert.".
- **"Vergleichen mit":** a select-like 40px button over a 12px meta line; its list (the
  shell's dropdown look) has MAIN ("main · Abzweig (Standard)", "main · aktueller Stand"),
  SNAPSHOTS (with date) and SZENARIEN. The default compares the branch point with the scenario
  ("Gezählt ab dem Abzweig von main am …"); any other entry compares both refs directly. The chip then names the base ("Szenario · 5 Änderungen
  gegenüber snapshot/ist-2026-q3"; "main (aktueller Stand)" for main's head), and on `main` it
  starts with the ref kind ("Ist-Stand · N Änderungen gegenüber snapshot/…"). Without changes the
  list says "Keine Elemente geändert."
- **Notice:** when `main` moved on after the branch point, the read-only note's look
  (`surface-subtle`, 1px `border`, `text-2`) under the page header of every scenario page says
  only "**main hat sich seit dem Abzweig geändert (N Commits).**", with no action (the refresh adds "Aus
  main aktualisieren", see [Szenario-Abgleich](#szenario-abgleich)).
- **Ref switcher:** *a popover (role `dialog`, 520px, the dropdown
  menu's look) instead of a plain menu, because snapshot rows hold buttons. Groups IST-STAND,
  SZENARIEN, SNAPSHOTS, VORSCHLÄGE; the current ref has the `accent-tint` row and a check. A
  snapshot row shows its name and "Stand", the date and author (12px `text-muted`), the note
  (13px `text-3`), and 36px secondary buttons "Szenario daraus anlegen" and "Vergleichen";
  scenario rows have "Archivieren". Experts and admins see the footer buttons "Szenario anlegen"
  and "Snapshot anlegen" (secondary), "Szenario daraus anlegen" and "Archivieren"; Key-Users and
  viewers see only "Vergleichen". Opened snapshots show the editor's read-only note with "Zu main
  wechseln"; there is no move or delete.
- **The demo beside real data** A fifth group **DEMO** ("Demo") comes last, after VORSCHLÄGE, with plain rows
  of `demo/main`, `demo/ist-2026-q3` and `demo/soll-2027` and no row actions; their kind reads
  "**Demo (schreibgeschützt)**". Admins see the secondary footer button "**Beispielunternehmen
  daneben laden**" after "Szenario anlegen" and "Snapshot anlegen", only while the ref list is not
  empty (an empty install has "Beispielunternehmen laden" in its empty landscape) and holds no
  demo ref. It opens the dialog "**Beispielunternehmen daneben laden?**" (520px, the demo-load dialog's layout):
  the description "Lädt Muster Antriebstechnik schreibgeschützt neben Ihre Daten: demo/main,
  demo/ist-2026-q3 und demo/soll-2027.", the neutral note "Ihre eigenen Stände bleiben
  unverändert. Die Demo lässt sich nicht bearbeiten, wird weder gespiegelt noch geklont und bleibt
  dauerhaft im Repository.", "Abbrechen" / "Laden" (primary, "Wird geladen …" while it runs); a
  refusal is the dialog's error note, as in the demo-load dialog (already loaded, empty repository, no admin,
  anything else). After the load the landscape of `demo/main` opens. The editor and the process
  editor open a demo ref with the read-only note "<ref> gehört zum schreibgeschützten
  Beispielunternehmen. Zum Bearbeiten wechseln Sie zu main oder einem Szenario."
- **Eigenes Unternehmen anlegen** On an empty install, the secondary button "**Eigenes Unternehmen
  anlegen**" stands after "Beispielunternehmen laden" in one row under the empty landscape's text,
  for Experts and admins while `main` has no commit. Its dialog "**Eigenes Unternehmen anlegen?**"
  (520px, the demo-load dialog's layout): the description of the files, the field "Name des Unternehmens"
  with its hint (or the field error), the checkbox "**Mit dem Wertstrom Order-to-Cash
  beginnen**" (on by default, with its 13px hint: the starter value stream in
  `catalog/value-streams.c4v`), the neutral note on what comes next, "Abbrechen" /
  "Anlegen" (primary, "Wird angelegt …"); a refusal is the dialog's error note.
- **Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen** A secondary button under the line "Noch
  keine Fähigkeiten. …" in "Was auffällt" of an empty capability map, for whoever is offered the
  import there. It opens the import dialog on the starter map's preview.
- **Dialogs** (520px, header, body, footer with the 1px `border` top line): **"Szenario
  anlegen"**: Name, with the 13px hint "Endgültiger Name: `scenario/<slug>`" (as in the snapshot
  dialog), and "Ausgangsstand" as two radio buttons ("main · Ist-Stand",
  "Snapshot") plus a snapshot select, preselected when opened from a snapshot row. **"Snapshot
  anlegen"**: Name with "Endgültiger Name: `snapshot/<slug>`" shown before "Anlegen", "Notiz
  (optional)", and the neutral note "**Ein Snapshot kann nicht geändert oder gelöscht werden.**";
  the description names the source ref. A name in use is the field error of the editor's file
  dialogs. **"Szenario archivieren?"**: one question, "Archivieren" primary; while an open
  proposal targets the scenario, a neutral note names it with "Vorschlag öffnen", and
  "Archivieren" is disabled with the 12px reason "Offener Vorschlag #8" (as "Übernehmen" on
  `Proposal`).
- "Snapshot anlegen" shows only on
  `main` or a scenario, since the snapshot is taken of the ref shown; while the name is empty the
  hint reads "Endgültiger Name: `scenario/…`"; several open proposals read
  "Offene Vorschläge #8, #13" in the reason and the note names each; a refusal other than a name in use (the
  scenario moved, it is gone, its archive name was just taken, with "Bitte erneut versuchen") is
  the neutral note of the proposal dialogs above the footer; "Vergleichen" on the row of the
  snapshot shown opens `main`'s landscape compared with it, as the direct comparison with
  "Änderungen zeigen" on and the side list open.
- The URL carries the comparison as
  `compare` (the direct base; none: the branch point), `changes` (the toggle) and `changeList`
  (the side list). The toggle and the chip show on every ref with a comparison: a scenario, or any
  ref with `compare`; on other refs "Vergleichen mit" has no branch-point entry, and it never
  lists the ref shown. On a page other than the landscape the chip opens the landscape with the
  list. Ghosts are not selectable: their keys exist only in the base, so they open no element panel
  and no drill-down. A comparison that fails says so in the list, in the read-only note's look under
  the header while the toggle is on: two refs without a common history ("… haben keine gemeinsame
  Geschichte. Wählen Sie unter „Vergleichen mit“ einen direkten Vergleich."), a ref that does not
  exist, anything else ("Bitte erneut versuchen"). The element panel and the side list are
  exclusive, as the designs draw only one of them beside the diagram: selecting an element closes
  the list, opening the list clears the selection. "Vergleichen mit" is a Radix dropdown menu with
  radio items (`menuitemradio` in a `menu`) instead of the design's `listbox` with `option`s: a pick
  applies at once and closes the picker, which is a menu's behaviour, and the Radix menu (as in the
  avatar menu and the editor's file tree) brings the keyboard handling and the focus return; it
  looks as drawn.
- The side list
  does not wait for the diagram. While the model or the view is still loading, and after either
  failed, it shows as soon as the comparison has answered, beside the state message ("Ansicht
  wird berechnet …", "Die Ansicht konnte nicht geladen werden. …") in place of the diagram, with
  its look unchanged.
- A direct
  comparison stays in the URL as `compare` on every page of its ref, not only on the landscape:
  every page at a ref accepts it, every navigation inside the ref keeps it (the drill-down to a
  process, Stammdaten or element page, the navigation, the chip), so the chip names that base on
  every page and a reload restores it; the chip opens the landscape with the same `compare`.
  Picking another ref in the ref switcher, or any other link to another ref (a save that opens
  the new proposal, the review's links to the proposal), opens it without `compare`, since a
  comparison names the ref it was picked on ("Direkter Vergleich: <base> → <ref>").

## Szenario-Abgleich

The rules are
[ADR-0023](../adr/0023-change-proposal-workflow.md#update-2026-11-12) (a scenario as a proposal
source, the refresh of a scenario) and
[ADR-0021](../adr/0021-one-write-path.md#update-2026-11-12-scenario-refresh) (its gate).

- **"Aus main aktualisieren".** The fork notice gets a secondary 36px button "Aus main
  aktualisieren" at its end, for Experts and admins. KeyUser mode shows "Ein Experte muss das
  Szenario aktualisieren" there instead. Without a conflict the button refreshes at once (one
  merge commit, no dialog); the notice then goes away, because the count drops to 0. Pending
  state and refusals as the proposal's "Aktualisieren"; an update that would bring new errors
  lists them under its note as there, and the note says to fix them in the scenario first or to
  merge with git (the same in "Aktualisieren aus …"); for Experts it ends with
  "Dateien im Vergleich bearbeiten", which opens the conflict dialog with the files the errors
  point to, as for a proposal.
- **Conflict dialog.** A conflict opens "**Szenario <slug> aus main aktualisieren**", the
  proposal refresh's conflict dialog (600px) with the scenario as its subject: per file "auf
  beiden Seiten geändert" in a bordered box with "Fassung des Szenarios | Fassung aus main | Im
  Vergleich bearbeiten" (default the comparison; a `.bpmn`, a binary file or a symbolic link
  offers only the two sides), "nur im Szenario geändert" (bleibt), "nur in main geändert" (wird
  übernommen), then the gate line "Ergebnis geprüft gegen main, Stand <commit>", the neutral note
  that nothing is rewritten and "Abbrechen" / "Aktualisieren".
- **Ref switcher.** Scenario rows get a secondary 36px "Als Vorschlag für main" beside
  "Archivieren", for Experts and admins (Key-Users and viewers see neither, as for
  "Archivieren").
- **Dialog "Als Vorschlag für main"** (520px, header, body, footer with the 1px `border`
  top line): "Titel" (prefilled), "Beschreibung", the meta line "N Änderungen aus
  scenario/<slug>, Stand <commit>. Das Szenario bleibt bestehen." (the ref and the commit in Plex
  Mono), and, while proposals target the scenario, the neutral note "Offene Vorschläge #8 für
  dieses Szenario sind nicht enthalten."; primary "Vorschlag anlegen".
- **Scenario note.** Under the fork notice, in the read-only note's look: "Vorschlag #n für
  main ist offen." with "Vorschlag öffnen"; after the merge "Mit Vorschlag #n in main
  übernommen." with "Archivieren" for Experts. The proposal's review page header says "aus
  scenario/<slug>".
- **"Aktualisieren aus …".** Scenario rows in the ref switcher get a secondary 36px
  "Aktualisieren aus …" first, before "Als Vorschlag für main" and "Archivieren", for Experts and
  admins (Key-Users and viewers see none of the three). It opens the 520px dialog "**Szenario
  <slug> aktualisieren**" (header, body, footer with the 1px `border` top line): the description
  that the chosen state is merged as one merge commit on `scenario/<slug>` (the ref in Plex Mono),
  "Quelle" as a native select like the Ausgangsstand of "Szenario anlegen" ("main · Ist-Stand",
  then the other scenarios), and "Abbrechen" / primary "Aktualisieren" ("Wird aktualisiert …"
  while it runs). Without a conflict it refreshes at once and closes; a conflict hides it and
  opens the conflict dialog with the source in place of `main` ("Szenario <slug> aus
  scenario/<other> aktualisieren", "Fassung aus scenario/<other>"), whose "Abbrechen" comes back
  to it. A refusal is the neutral note of the proposal dialogs above the footer, the texts of the
  fork notice's refusals with the source named; a moved head reads "Das Szenario oder <Quelle> hat
  sich inzwischen geändert. Bitte aktualisieren Sie noch einmal." Nothing adds a token, colour or
  shape.
- The proposal is a copy of the scenario at that moment. Fixes after a
  Rückfrage go onto the proposal, later work stays in the scenario, and the scenario stays after
  the merge (ADR-0023).
- **"Vorschlag nachziehen"** (following ADR-0023, built from the scenario note's parts: its text,
  its action slot with a secondary button as "Vorschlag öffnen", and the refusal line in the
  notice's look; nothing adds a token, colour or shape): while the open proposal is
  behind the scenario head, Experts and admins in Expert mode (the rule of "Aus main
  aktualisieren") read "Vorschlag #n für main ist offen. Das Szenario hat Änderungen, die
  der Vorschlag noch nicht enthält." with the secondary "**Vorschlag nachziehen**" ("Wird
  nachgezogen …" while it runs) before "Vorschlag öffnen"; it fast-forwards the proposal to the
  scenario head and the note then reads as before. When both moved: "… ist offen. Nachziehen
  geht nicht: Vorschlag und Szenario haben sich beide geändert. Nur ein Vorschlag ohne eigene
  Commits folgt dem Szenario." without a button. A refusal (moved meanwhile, both moved, nothing
  to follow, gone, no rights, anything else) is a line under the note in the fork notice's refusal
  look; the stale ones reload the note. Everyone else reads the note as before.
- Management mode keeps the fork notice
  without a button or line, as the proposal review offers no refresh there; in Expert mode
  viewers and Key-Users see the KeyUser line, since they may not refresh. So the button, and with
  it the conflict dialog, shows only to Experts and admins in Expert mode, as the rule "Refresh
  gate and conflicts" says. The title is prefilled with
  "Szenario <slug>". N counts as the chip "Szenario · N Änderungen gegenüber main" does (from the
  branch point). While a proposal from the scenario is open, the dialog shows the neutral note
  "Vorschlag #n aus diesem Szenario ist offen." with "Vorschlag öffnen", and "Vorschlag anlegen"
  is disabled with the 12px reason "Offener Vorschlag #n" (as "Archivieren" in "Szenario
  archivieren?"); with nothing to propose it is disabled with "Keine Änderungen gegenüber main".
  Other refusals are the neutral note of the proposal dialogs above the footer. A created proposal
  opens its review page. The scenario note shows the newest proposal of the current scenario,
  only while it is open or merged (none after a decline or a withdraw); a proposal from an
  archived scenario of the same slug (ADR-0023, "Proposals of the current scenario") never shows
  there and never disables "Vorschlag anlegen". Without the fork notice the note sits alone under
  the page header. "Vorschlag öffnen" is there for everyone who reads the scenario.
  The review header's origin item reads "aus scenario/<slug>" (the ref in Plex Mono), and the
  origin label in the list and the audit trail is "Szenario".

## Auffälligkeiten, Präsentieren and the landscape filters

What the cards show is in
[views.md](../product/views.md#1-company-landscape--drill-down).

- **Finding cards:** the designs' panel (radius 12, `surface`, 18px 20px padding) with the h2 and,
  on the landscape, the counts after it in `text-3`; the cards in an auto-fit grid (260px wide and
  up on the landscape, 280px under the capability map), radius 8, 14px padding. A warning or hint
  card has the finding card look of its severity (`warning-card` / `info-card` with their
  borders; an error card `error-bg` with `error-line`), the other cards `surface-subtle` with
  `border`. The category line is the label style in the severity's text colour; the landscape's
  title is 14px 600 (the element's name, Plex Mono in Expert mode) over the 13px message in
  `text-3`; the capability cards are 13px throughout, as on the design. Every card is a link;
  hover shows the `border-control` border. "Alle Diagnosen" is a 13px `accent` text link on the
  right of the landscape panel's header; more cards than the limit add a 13px `text-muted` line
  under the grid. Without cards the panel says so in a 14px `text-3` line.
- **Präsentieren:** the designs' secondary button (40px, 600), the last view action in the page
  header: after the grouping control and "Änderungen zeigen", before "Aus Tabelle übernehmen" and
  "Hochladen" on the landscape; after "Einfärben nach" on the capability map. What it shows is
  the focus mode below ("Focus presentation, refit on expand, fit control"); *until 2026-11-16
  it showed the whole page full screen.*
- **Filter bar:** a header row in the landscape's diagram panel (border below, 18px side padding):
  the label "FILTER" in the label style, then the selects of the Prüfung and Protokoll filters
  (40px, `border-input`, radius 8), each with its "all" option first ("Alle Werke", "Alle
  Abteilungen", "Alle Kategorien", "Alle Tags", "Katalog und lokal"), and "Filter zurücksetzen"
  as the 13px text link while a filter is set. A select whose list would be empty is left out.
- **While a view is computed.** The sentence "Ansicht wird berechnet
  …" gets the seconds it has taken from the third second on ("… 4 s"), in the same text style,
  on every page that shows the sentence: the landscape, the process journey, the Stammdaten
  page, the capability heatmap and the editor's live preview. Two parts are the landscape's
  alone. Before its first view is there, the diagram panel is drawn with its filter row,
  the existing expand/collapse-all controls, and the sentence as the panel message where the canvas will be (14px, `text-3`). While a further view
  is computed, the view before stays, and the sentence sits at the right end of the filter row
  as 13px `text-3`, the hint style. No spinner, no progress bar, no new control.

## Click-through on the landscape

What it does is in [views.md](../product/views.md#1-company-landscape--drill-down).

- **Chevron:** a group that can collapse has a 16px chevron (lucide `chevron-down` expanded,
  `chevron-right` collapsed, `text-muted`, `text` on hover) with a 28px hit area, in the lane's
  16px left inset before the label, on the label's line. The label row and the lane's size stay
  as they were. *in the inset, so that no expanded view is laid out
  differently.*
- **Collapsed group card:** the lane's own look (its tint, the 1.5px severity border of the
  worst finding inside, radius 8), 64px high, as wide as its content (at least 144px). The label
  row as on a lane (uppercase label style, the change chip of an added or changed org unit), with
  the open button at its right end on a department or site; 6px below it the count line (12px
  `text-muted`, parts joined with " · ": Systeme, Akteure, Zonen, Anlagen, Rollen, Prozesse,
  Stammdaten-Objekte, Bewegungsdaten-Objekte, each with its singular) and after it the chips: the
  findings chip of the worst severity ("2 Befunde") and, in a comparison, the neutral chip "3
  Änderungen" (`track`, `border-control`, `text-2`, no icon, like the chip "3 Anlagen" of a zone).
  A click on a collapsed band's card expands it (it has no details); a collapsed department or
  site is selected like a card.
- **Bundled edges:** the connector line of their kind without arrowheads, the count as the
  label (12px, the label style of edges, always drawn, also in Management mode); dashed blue only
  when every interface is manual; dashed orange or red with a findings chip when a bundled edge
  has a finding, as on every edge.
- **Open button:** 24px, radius 6, `surface` with a 1px `border-control` border and the card
  shadow, lucide `arrow-up-right` 16px in `text-2` (`surface-subtle` and `text` on hover), at the
  right end of the title row, before the badges' room, over the title's end (the card keeps its
  size). Shown on hover and keyboard focus of the card, on the selected card, always with a
  coarse pointer and on collapsed group cards. On a lane it follows the label row's content,
  8px after it.
- **"Alle aufklappen" / "Alle zuklappen":** 13px `accent` text buttons at the right end of the
  filter row; the one that would change nothing is `text-muted` and disabled.
- **VS Code preview:** the chevrons and the collapsed group cards as above, nothing else
  of the click-through (no open button, no expand/collapse-all, no breadcrumb, no sheet: the
  Editor design's "Vorschau" keeps its look).
- **Breadcrumb:** in the eyebrow's place and style (13px `text-muted`), steps separated by "›";
  links without underline until hover, the page's own step in `text-2`.
- **Details sheet:** beside the diagram panel's frame, not inside it (owner's decision
  2026-12-13, #449): its own card (`rounded-xl`, 1px `border`, `surface`) in the comparison
  list's 384px column, 16px padding, as tall as its content and sticky 12px below the window's
  top while the page scrolls; below the frame where the window is too narrow for both. The
  designs' excerpts below still draw it inside the panel. Kind label,
  name and "Details schließen" as before; then the primary button ("Systemkontext" for a way to
  a system's context, "Öffnen" for every other deeper view), then description, facts, usage and
  findings; at the bottom "Alle Details" (and "Im Editor öffnen" for Experts, secondary here:
  one primary per area).
- **Keyboard and screen readers:** the chevrons are buttons with `aria-expanded` ("Vertrieb
  aufklappen" / "Vertrieb zuklappen") and Tab stops of their own; the open button ("ERP öffnen")
  follows its card in the Tab order while the card is the diagram's Tab stop; a collapsed group
  reads "Abteilung: Vertrieb, zugeklappt, 6 Systeme, 2 Befunde". *the card
  comes before its buttons in the Tab order, not the chevron first.* The buttons are drawn over
  the card in its place but are not inside it in the page: a card is a button, and
  assistive technology may skip a button inside a button. After the diagram's Tab stop come its
  open button, then the chevrons in the diagram's order. The look is unchanged.

**On the designs.** `Main` (and `-dark`, `-en`) draws
the landscape panel as the app renders Management's start: the filter row with the "Filter"
button and "Alle aufklappen" / "Alle zuklappen" (the latter greyed out, as every group
is collapsed), the legend row without the old hint, the overview by level as four collapsed group
cards with bundled, counted edges (the edge into the shop floor dashed orange with its findings
chip) and the hint row under the diagram. Its "Weitere Zustände" add the overview by department
(excerpt) with the open button on org units and a bundled edge of manual interfaces. The
`KeyUser` and `Expert` designs draw "Mein Bereich" and the element page under Architektur, which
the click-through does not change, so the landscape views go into a "Weitere Zustände" section
on each: "Landschaft › Vertrieb" (L1, Key-User) and "Landschaft › ERP › Module" (L3, Expert),
each with the breadcrumb, lanes with the chevron, a collapsed group, a selected card with its
open button and the details sheet inside the diagram panel; the excerpts leave out the legend.
The `Scenario` designs (all four) move the hint under the diagram and add, under "Weitere
Zustände", a collapsed level with the neutral chip "3 Änderungen". Their top diagram is
Management after "Alle aufklappen": each of the four lanes (the levels and Extern) has the
expanded chevron in its inset ("Ebene 4 · Geschäft zuklappen"; Extern's label moved 4px into the
16px inset), and the filter row with the two text buttons stays undrawn there, as the design's
note says. Card kind icons, the zoom
controls and the React Flow attribution stay undrawn, as on every landscape design. The four
families grew (`Main` 1820, `KeyUser` 2080, `Expert` 1950, `Scenario` 3560); the second row of
the original designs (`Stammdaten`, `Capabilities`, `Expert`, `CapabilitiesLocal`, in every
section) moved down by 630px so that no design overlaps.

## Focus presentation, refit on expand, fit control

- **Focus presentation:** "Präsentieren" on every diagram page that has it (the landscape with
  its system context and parts, the capability map; the journey has no "Präsentieren") shows
  only the diagram on the whole screen: the browser's full screen where it allows it, else the
  same layout inside the window. The sidebar, the page header, the KPI cards, the filter row, the
  legend row, the hint, the details sheet and the findings are hidden; the diagram panel covers
  the screen (`surface`, no border or radius). The diagram opens fitted to the screen in width
  and height (centred, at most zoom 1, no readable minimum) and is fitted again after every
  expand or collapse. A plain wheel zooms, dragging pans.
- **Floating bar:** at the canvas's top left, 12px in, in the look of the zoom controls
  (`surface`, 1px `border-control`, radius 8, `shadow-sm`, 8px padding, 8px gaps): the view's
  breadcrumb (the page header's, 13px `text-muted`) over its title (15px 600), the 40px icon
  buttons + / − / „Alles einpassen“, the secondary button „Legende“ (shows the legend as an
  overlay card in the same look 8px under the bar; `aria-expanded`) and the secondary button
  „Präsentation beenden“ (40px, 600; focused when the bar opens). Esc ends it too. The canvas's
  own zoom controls and minimap are hidden meanwhile.
- **Refit on expand (the page):** a group's chevron (or a click on a collapsed band) keeps the
  group where it was drawn, its top left corner under the pointer; the new view is fitted around
  it at the zoom it starts with (the whole diagram down to the readable minimum, `minFitZoom`),
  moved just as far as needed to show all that opened and no blank beyond the diagram; then the
  page scrolls just far enough to show the whole canvas (only when it is not fully in the
  window; smooth unless reduced motion). The canvas keeps its height rule (never higher
  than the window) and the plain wheel keeps scrolling the page.
- **Fit control:** „Alles einpassen“ / "Fit all" (tooltip and name) with lucide's `shrink` icon,
  four arrows pointing inward, in place of the corner brackets; on the canvas and on every
  read-only BPMN diagram. It scrolls the canvas into the window when it is not fully in it and
  fits the whole diagram into the canvas in width and height, so it changes the view whenever
  the diagram was not fully visible.

## Schnittstellen and Prozesse × Systeme

What the tables show is in [views.md](../product/views.md#tables-on-architektur).

- **Tabs:** the Architektur page has the segmented control of "Prüfung" under its page header:
  „Überblick | Schnittstellen | Prozesse × Systeme“, each tab its own route. Every audience sees
  it; the sidebar has no new entry.
- **Schnittstellen:** the panel and table of the diagnostics list (radius 12, header row with the
  h2, 13px `text-3` count line, the secondary button „CSV herunterladen“ with the download icon
  on the right; column heads in the label style; 13px rows with a `border` divider). The filter
  row under the header uses existing controls only: the search field of "API-Tokens (alle)"
  (40px, `border-input`, radius 8), the selects of the Prüfung filters, three checkboxes with
  their labels and „Filter zurücksetzen“ as the 13px `accent` text link while a filter is set.
  The name is 600 `text` and links like the matrix's object names; Von and Nach are plain links.
  A manual interface has the neutral chip „manuell“ (`track`, `text-2`: a state, not a finding;
  its finding is the info chip under Befunde), a local one the warning chip „lokal“, findings the
  severity chips with their counts („1 Warnung“). „Katalog“ for an interface without an owner is
  `text-muted`. Expert mode adds the DSL path and the source link in Plex Mono 12px, as the
  diagnostics list; with them the table scrolls sideways inside its panel. Without them the
  example fits a 1440px window that has a vertical scroll bar, in German and English (12px
  between columns; it needs 1133px in German, the panel beside a scroll bar is 1136px to 1138px
  wide, and the format „Excel (XLSX)“ wraps for that); a model with longer names scrolls inside
  the panel, never the page. Art (the protocol), Format and Auslöser show in every mode: the
  table is opened on purpose for interface details, so the modes' "hides by default"
  ([views.md](../product/views.md#audience-modes)) applies to the diagrams, not to it; only the
  DSL path and the source link are Expert-only, per the [content rules](#content-rules) and the
  Design section.
- **Prozesse × Systeme:** the panel and table of the Datenhoheitsmatrix (header cells 500
  `text-muted`, 13px rows, `border` dividers, centred cells). A count sits in the matrix's cell
  shape (24px high, radius 4, 12px bold): `accent-tint` with `accent` text for a system (the
  matrix's consumer cell), `track` with `text-2` for „ohne IT“ (neutral: no system). Each is
  a link; hover underlines the number. System names and process names are 600 `text` links with
  a 12px `text-muted` line under them („in 3 Prozessen“, „6 Schritte · 3 Systeme“; in Expert
  mode the DSL path in Plex Mono between). Departments are rows in the label style on
  `surface-subtle`. The header row and the first column stay in place (`surface`) while the
  matrix scrolls inside its panel, bounded as the Datenhoheitsmatrix is (the window minus 112px,
  420px at least; [Views at company size](#views-at-company-size)); the hint line under it
  is the diagram panels' footer line (13px `text-3`, top divider).
- **Journey:** a cell opens the journey with its steps highlighted. With BPMN that is the BPMN
  pane's highlight (2px `accent`); the step list of a process without BPMN marks the highlighted
  steps with the same 2px `accent` border as its selected step.
- **Empty states:** one 14px `text-3` sentence in the panel; with a filter set, the secondary
  button „Filter zurücksetzen“ under it.

## Findings for Key-Users

*Following the `KeyUser` design, which draws the department's findings as
"Zu prüfen" cards in "Mein Bereich" and has no findings table.* The cards in "Mein Bereich" stay the
Key-User view of findings: the design's own place for them, one department, with the action next to
each. The diagnostics list ("Diagnosen") is the full list in every mode, the one table; no
Key-User-only table or look. In Key-User mode it opens on the KeyUser's own department when the
URL names none, chosen as in "Mein Bereich": the first of the session's departments that the ref's
model declares (none of them: every department). Until that is known the list waits, so the
unfiltered list is not fetched first; the "Abteilung" select shows it and the URL gets `department=<org key>` (replaced,
not a new history entry). "Alle Abteilungen" then writes `department=all`, so a reload or a shared
link keeps every department. The other modes open every department, as before, and leave the
parameter out for "Alle Abteilungen". No look changes.

## Views at company size

- **KPI tiles name at most four.** The Main design draws one and two names under a number
  ("Einkauf 2 · Produktion 1", "in Order-to-Cash"). Up to four names are listed as before. From
  five on the tile names the first three, those with the most findings first (then by key), and
  sums up the rest: "IT 3 · Logistik 2 · Vertrieb 2 · 9 weitere Abteilungen" / "… · 9 more
  departments", "in A, B, C und 9 weiteren" / "in A, B, C and 9 more", "A, B, C und 9 weitere" /
  "A, B, C and 9 more". The line's tooltip (`title`) has the whole list. A fourth name is shown
  rather than "und 1 weitere", which takes the same room.
- **A KPI tile is a link** where its number is listed somewhere: the same tile (radius 12,
  `border`, `surface`, 16px padding), `text` and no underline, with the finding cards' hover line
  (`border-control`) and the app's focus ring. "IT-Systeme" opens "Architektur", "Schnittstellen"
  its interface catalogue, "Manuelle Schnittstellen" the catalogue with "Nur manuelle",
  "Schatten-IT zu prüfen" the review tab "Lokale Elemente". "Medienbrüche" and
  "OT-Direktzugriffe" open the view of their element when all their findings are about one, as
  the finding's card would (a process its journey, an interface its system context); findings
  about several elements open "Diagnosen" filtered by their severity, because that list has no
  filter by code. A tile of findings with the number 0 stays a plain tile.
- **The Datenhoheitsmatrix scrolls inside its panel**, both ways, and is never higher than the
  window minus 112px (the 24px of a canvas and the panel's header row; 420px at least). The
  header row and the first column ("Objekt · Datengruppe") stay in place, on `surface`, like
  Excel's frozen panes; "gepflegt von" scrolls with the systems, because two frozen columns leave
  a narrow window too little room. At rest the table is the Stammdaten design's: the same
  paddings and 1px `border` lines. While cells are scrolled under the first column it draws that
  1px `border` line at its right edge. The page itself never scrolls sideways. The matrix
  "Prozesse × Systeme" scrolls by the same height rule. [Matrices that fit the window](#matrices-and-the-data-model-diagram)
  replaces the height rule for both and the Busmatrix: one scroll area that fills the window, which
  it fills in its width with columns at least as wide as their headings need (at least
  96px); before it scrolls sideways, the heading cells' padding (down to 4px a side), the
  first column (down to its longest name) and the two-line fit shrink, in that order
  ([Matrices and the data model diagram](#matrices-and-the-data-model-diagram)).
- **The capability map starts readable.** A map larger than its panel starts no smaller than
  0.75 from its top edge (and its left edge where it is wider than the panel) and is panned; the
  fit control shows all of it. Not the landscape's 0.8: the Capabilities design draws its
  five columns whole at 1440px, a fit of 0.75, and that start stays as drawn. *With value-chain columns
  the map starts with its whole width at 0.8 or more ([value-chain
  columns](#the-capability-map-in-value-chain-columns)); only a single column wider
  than the panel still starts at 0.75.*
- **The capability map wraps into rows (replaced by
  [value-chain columns](#the-capability-map-in-value-chain-columns)).** Up to five top-level capabilities stay one row
  of columns, as the Capabilities design draws them. More than five wrap into balanced rows
  (rows = ceil(n / 5), per row = ceil(n / rows), in key order: eight are 4 + 4, eleven 4 + 4 + 3).
  The rows are the design's row repeated: each starts at the canvas's 24px padding, its columns
  32px apart with their tops level, the next row 32px below the tallest column of the row above;
  the columns, tiles and their tokens are unchanged.
- **The Datenhoheitsmatrix narrows.** In the panel's header row,
  after the title (where "Prozesse × Systeme" has its select), stand the interface catalogue's
  search field („Suchen: Objekt, Datengruppe“ / "Search: object, attribute group"; 280px at
  most) and the Filter button; the legend stays at the right. The popover holds the checkbox
  „Nur führende Systeme“ / "Only leading systems" and the stacked select „Spalten“ / "Columns"
  with „Meiste führende Gruppen zuerst“ / "Most leading groups first" (the default) and „Nach
  Kennung“ / "By ID". Each set filter is a neutral chip beside the button (the text, the
  checkbox, a non-default order), „Filter zurücksetzen“ in the popover clears them. The text
  keeps the rows whose object or data group contains every word (name or DSL path, any case);
  „Nur führende Systeme“ keeps the systems that lead at least one row of the whole matrix. The
  columns are ordered by how many rows a system leads, most first, then by key, so the ERP comes
  first; by ID is the order the matrix had before. The counts are the whole matrix's, so typing
  does not move columns. With no row left, the panel says „Keine Zeile passt zu diesen
  Filtern.“ with the secondary „Filter zurücksetzen“ under it. The filters live in the URL, as
  the interface catalogue's do, on the matrix route and under the object view alike: a
  row's object, the switch Objekt | Matrix and Back keep them.
- **The capability map starts readable.** A map wider than its panel starts no smaller than 0.75
  from its left edge and is panned; the fit control shows all of it. Not the landscape's 0.8:
the Capabilities design draws its five columns whole at 1440px, a fit of 0.75, and that
  start stays as drawn. *With value-chain columns the columns fit the panel's width.*
- **Header actions wrap as one group.** Where the actions do not fit beside the title block they
  move below it together, in their order and with their 16px gaps; no single button is left on a
  row of its own under the title (the German Expert landscape's "Hochladen" at 1440px).
- **A source path breaks inside its panel.** The Plex Mono `file:line` of the properties panel
  and of the Stammdaten check result breaks anywhere (right-aligned, as the process editor's
  linking panel already breaks it) instead of running out of the panel.

Not built, because they are new looks or controls that need a proposal in words first: a text
filter for the matrix's rows, "only systems that lead" and columns ordered by their leading count.

Not built, because it is a new look that needs a proposal in words first: the capability map's
columns wrapped into rows.

## English UI

The English designs show the English UI. Rule: **the app's own text is translated, company
data stays as authored.** Translate what `packages/i18n` owns (navigation, labels, buttons,
legends, diagnostics, derived summaries such as "leading for 3 groups", dates in en-GB). Keep
what comes from the company's `.c4v`/`.bpmn` files (company, sites, departments, systems, roles,
process and task names, Stammdaten objects and groups, capabilities, tags, proposal titles).

| German | English |
|---|---|
| Stammdaten | master data |
| Medienbruch | manual handover |
| Auffälligkeiten / Was auffällt | Findings / What stands out |
| Präsentieren / Präsentation beenden | Present / End presentation |
| Legende (presentation bar) | Legend |
| Alles einpassen | Fit all |
| führend / Konsument (matrix F / K) | leading / consumer (L / C) |
| Datenhoheitsmatrix | data ownership matrix |
| Fähigkeitenlandkarte | capability map |
| Schatten-IT | shadow IT |
| Ist / Soll | as-is / to-be |
| Hinweis | info |
| Key-User | Key user |
| behoben (diagnostics delta) | fixed |
| Als Vorschlag speichern | Save as proposal |
| Tree markers F / W / H | E / W / I |
| Prüfung | Review |
| in Prüfung / Rückfrage / übernommen / abgelehnt / zurückgezogen | In review / Changes requested / Accepted / Declined / Withdrawn |
| veraltet / Konflikt | Stale / Conflict |
| Vorschlag senden / Als Vorschlag senden / Zum Vorschlag hinzufügen | Send proposal / Send as proposal / Add to proposal |
| In den Katalog übernehmen / Vorhandenem Element zuordnen | Promote to catalog / Map to existing element |
| Personenbezogene Daten schwärzen / Schwärzen / Titel geschwärzt | Redact personal data / Redact / Title redacted |
| Herkunft: Upload / Editor / Formular / Prozess-Editor / Prüfung / Übernahme / MCP / Git / Interview / Szenario | Origin: Upload / Editor / Form / Process editor / Review / Merge / MCP / Git / Interview / Scenario |
| Verknüpfung / nicht verknüpft | link / not linked |
| neu verknüpft (review chip) | relinked |
| Typ geändert (review chip) / Typ geändert (save dialog row) / 1 Typ geändert (save bar chip) | type changed / Type changed / 1 type changed |
| BPMN bearbeiten / Verknüpfung bearbeiten | Edit BPMN / Edit link |
| Diagramm anlegen | Create diagram |
| Vorschau / bleibt / Vorschau wird berechnet … | Preview / remains / Calculating preview … |
| Datenfluss erfassen / von Hand / als Datei / automatisch | Record data flow / by hand / as a file / automatically |
| Bearbeiten / Pflege ändern | Edit / Change maintenance |
| Rolle / System / Gruppe hinzufügen / Rolle entfernen / wird entfernt / Rückgängig | Add role / system / group / Remove role / will be removed / Undo |
| Vorschlag gesendet / Weitere Änderung / Gespeichert | Proposal sent / Another change / Saved |
| Titel des Vorschlags / Nachricht an die IT (optional) | Proposal title / Message to IT (optional) |
| Dateiaktionen / Umbenennen oder verschieben / Löschen (`Entf`) / Datei löschen? / Anlegen | File actions / Rename or move / Delete (`Del`) / Delete file? / Create |
| Ordner <name> umbenennen oder verschieben / Ordner <name> löschen / Ordner löschen? | Rename or move folder <name> / Delete folder <name> / Delete folder? |
| Entwurf wiederhergestellt. / Ausblenden | Draft restored. / Dismiss |
| Entwurf in einem anderen Tab ersetzt. / Hier behalten | Draft replaced in another tab. / Keep here |
| Editor verlassen? / Verlassen / Änderungen verwerfen? / Verwerfen / Weiter bearbeiten | Leave the editor? / Leave / Discard changes? / Discard / Keep editing |
| Änderungen zeigen / Szenario · N Änderungen gegenüber main / Vergleichen mit / Abzweig | Show changes / Scenario · N changes vs. main / Compare with / branch point |
| main hat sich seit dem Abzweig geändert (N Commits). | main has changed since the branch point (N commits). |
| Szenario anlegen / Snapshot anlegen / Szenario daraus anlegen / Vergleichen / Archivieren | Create scenario / Create snapshot / Create scenario from it / Compare / Archive |
| Ausgangsstand / Notiz (optional) / Endgültiger Name / Ein Snapshot kann nicht geändert oder gelöscht werden. | Starting point / Note (optional) / Final name / A snapshot cannot be changed or deleted. |
| Aus main aktualisieren / Ein Experte muss das Szenario aktualisieren. | Update from main / An Expert has to update the scenario. |
| Szenario <slug> aus main aktualisieren / Fassung des Szenarios / nur im Szenario geändert | Update scenario <slug> from main / Scenario's version / changed only in the scenario |
| Als Vorschlag für main / Vorschlag anlegen / Das Szenario bleibt bestehen. | Propose for main / Create proposal / The scenario stays. |
| Vorschlag #n für main ist offen. / Mit Vorschlag #n in main übernommen. / aus scenario/<slug> | Proposal #n for main is open. / Merged into main with proposal #n. / from scenario/<slug> |
| Fassung aus main / nur in main geändert / Ergebnis geprüft gegen main, Stand <commit> | Version from main / changed only in main / Result checked against main, commit <commit> (as the proposal refresh dialog) |
| Aktualisieren aus … / Szenario <slug> aktualisieren / Quelle / main · Ist-Stand | Update from … / Update scenario <slug> / Source / main · As-is |
| N Änderungen aus scenario/<slug>, Stand <commit>. | N changes from scenario/<slug>, commit <commit>. |
| Offene Vorschläge #8 für dieses Szenario sind nicht enthalten. | Open proposals #8 for this scenario are not included. |
| Vorschlag #n aus diesem Szenario ist offen. / Offener Vorschlag #n / Keine Änderungen gegenüber main | Proposal #n from this scenario is open. / Open proposal #n / No changes compared with main |
| Szenario <slug> (prefilled title) / Vorschlag öffnen | Scenario <slug> / Open proposal |
| Kennzahlen (sidebar entry) / Auf einen Blick (landscape strip) | KPIs / At a glance |

English text can be longer: shorten the wording, never the layout. The original 57 designs were
checked at 1440px with a scrollbar: no overflow, top bar on one line, search text ends with an
ellipsis.

## Gegenänderung vorschlagen

Built from the existing review page and dialog parts, no new colours: a merged proposal's header offers Experts and admins in Expert mode a secondary
"Gegenänderung vorschlagen" after "In den Ansichten öffnen". It opens the 520px dialog of "Als
Vorschlag für main" ([Szenario-Abgleich](#szenario-abgleich)) with the title "Gegenänderung zu
#n vorschlagen": Titel (prefilled "Gegenänderung zu #n: <title>"), Beschreibung, the 13px meta line
"Nimmt zurück, was Merge-Commit `<commit>` nach main gebracht hat, auf dem Stand `<commit>`.
Spätere Änderungen bleiben. …" (commits in Plex Mono), then "N Dateien ändern sich:" with the
Dateien panel's rows (path in Plex Mono, the neutral "neu"/"geändert"/"gelöscht" chip). A conflict
with later changes is the neutral note "**Nicht automatisch möglich.** Spätere Änderungen auf main
betreffen dieselben Stellen: … Machen Sie die Gegenänderung von Hand …", and "Vorschlag anlegen"
is disabled with its 12px reason, as is an open counter-change (the note with "Vorschlag öffnen")
and nothing left to take back. The new proposal's header meta reads "Gegenänderung zu #n" (an
accent link) in place of the origin; the original's closing note gets a 12px line
"Gegenänderung: #m" above the admins' "Schwärzen". No design was drawn; this text is the
reference.

## Proposal file text review

Files in Expert mode adds a secondary
Show changes action, using the existing refresh dialog and a lazy Monaco comparison:
the 1100px refresh dialog and a 60dvh (min 280px) comparison, as widened.
Both sides are read-only; no hunk restore or save is offered. It shows exact file text, including
comments/formatting, and BPMN XML only on request. Added/deleted sides are empty. The clean-open
comparison is mergeBase to head because the simulated merge has no ref; head comparisons use
review.from to head, and a merged review uses its from commit to the recorded merge event commit.
The selected range is frozen while open and both commit labels stay visible. Existing
DIFF_EDITOR_OPTIONS, theme/branding, model disposal and focus-restoring dialog parts are reused.
Failed reads are explicit; unavailable Monaco offers both exact texts in read-only textareas.
No request failure is turned into an empty file. Approved design sources stay unchanged.

The confirmed target-rename regression requires clean-open raw path metadata textFiles from
the server's existing cached changedPaths read; semantic files still describe the simulated
merge. Expert Files uses raw paths for mergeBase/head, and unavailable legacy metadata is
explicit. After merge, its existing Open in editor link uses the recorded merge commit, where
the compared file actually exists; the separate company-view link still uses archived head.
No full workspace read, extra compile or new route. Native CI now includes the target rename.

## Installed help

Following the existing secondary icon/link parts and
ADR-0011: Help in the account menu and palette opens the current audience/language guide in a
new tab. Roleless people get their interview guide. Expert-mode/index and technical contextual
links show an explicit English fallback when the UI is German. Each main PageHeader has a small
secondary question icon-link outside its heading; it never navigates away from unsaved work.
The static reader uses the app's IBM Plex typography and design tokens, normal document headings,
tables/code and local pictures, with index/FAQ/troubleshooting/language links and keyboard focus.
It requests no model or session data. Non-IT rollout/FAQ/troubleshooting is de/en; technical prose
stays English. Only curated public user docs/assets ship: contributor records and agent files do
not.

## Expert/editor polish

Following the existing parts: the live preview's
legend starts collapsed behind a normal secondary toggle, zoom controls remain visible and the
canvas fills the editor row. „Open large preview“ uses the existing1100px Radix dialog with60dvh
for the current unsaved graph, not another page. Selection/pin/working-copy updates and dialog
focus return remain. While a rebase comparison is active, the side preview is hidden; both
Monaco panes get that width. Refresh conflict editing uses the same wide dialog and60dvh editor.
Plain wheel still scrolls the page; modified wheel/pinch/buttons zoom.

Element details/preview facts show „Link“ as protected new-tab http/https navigation; unsupported
maintained values remain literal text. Process department headings reuse My area's existing
„New process“ form/rights, including an editable department without a process. Token setup copy
describes direct OAuth consent only when enabled by the install. No new design, token, endpoint,
font, color, shape or canvas publication. Real CI captures review physical layout.

The large preview keeps a min-h-0 scrolling middle body and a separate footer. A review found
that a280px minimum plus header/footer could exceed the available342px at a450px CSS height;
that was source arithmetic, not a browser reproduction. The actual native900x450 case now
checks reachable close bounds and scroll-to-watermark in addition to desktop and390px width.

## Accessibility boundaries

Following the existing neutral palette:
`border-control` reused the stronger card-overlap neutral colors (#6e737d light, #7d828b dark).
**Superseded (below):** only inputs keep them.
Both reach at least 3:1 against page/sidebar/surface/active/subtle/track in their theme. The
suggested connector colors miss that threshold against the light page and dark active surface;
no new hue, line width, layout or severity color is introduced. The faint layout `border` stays.
Native appearance and any baseline refresh require actual CI captures and independent review.
Matrix row headers retain normal body weight and left alignment; semantic scopes do not change
its frozen cells or meanings. Direct-interface facts reuse the existing linked definition list,
keeping the diagram's current roving-node keyboard scheme and pointer-selectable lines.
The public accessibility status records the AA target and actual evidence boundary; it never
turns source/unit checks into a manual screen-reader or formal conformance claim.

The existing selected segment gains an inset OS Highlight outline only in forced colors; it
keeps its normal geometry/fill and aria-pressed. Admin prose links reuse the usual underline and
audit targets have a 24px minimum. The actual modeler SVG is a named group with a description of
its existing focus path and pointer-dependent drawing limit. It does not claim a fully keyboard
application role, add drawing modules or alter saved BPMN. Authored-field language is not guessed
from a UI locale or name; no per-field language metadata exists. These are implementation choices,
not a manual-AT/conformance result.

Monaco's existing status row describes Tab focus/indentation with the actual Windows/Linux and
macOS chords; comparisons reuse a small text hint under their surface. Names and Expert keys
in h1 are separated by an sr-only dot; visible title spacing and browser titles remain. Guided
previews announce a short result without moving focus; successful submission focuses its outcome
once, while cancellation retains the edit-button return. These reuse existing labels/notes;
manual screen-reader behavior remains an unperformed acceptance boundary.

### Archived scenarios

The Notes explicitly authorize an initially collapsed **Archiviert · n / Archived · n** section
inside the Expert/admin switcher's **Szenarien** group. It reuses the existing popover, disclosure,
muted `text-text-3` rows, secondary row buttons and neutral refusal note; no new look or design.
Rows identify the original scenario and archive generation, with the actual archive date or an
explicit unknown date for legacy archives. Open uses the existing immutable commit URL, read-only
like a snapshot. For Experts and admins the switcher then names it as a snapshot is named:
"scenario/erp-2027 · Archiv 2 · archiviert am 15.11.2026" ("· archiviert" without a known date;
"Archiv 1, 2" when two generations hold that commit), and the browser tab, the editor's subtitle
and the read-only notes of the editor and the process editor name it likewise ("scenario/erp-2027
· Archiv 2 ist ein fester Stand (Commit)."); any other commit, a commit archived for more than
one scenario or also the head of a live ref (e.g. main's), or a role without the private index,
still reads "1f14fda · Commit" (no new
look). Restore uses the existing create-ref behavior but only for the original absent
name; name conflicts stay in the row and never overwrite an active scenario. Viewer/KeyUser
switchers do not fetch or show the private index. Missing non-main ref pages in a known nonempty
install reuse the editor's missing-version sentence and switch-to-main link, hiding upload/import
entries. Empty refs keep bootstrap/demo behavior even on non-main URLs; `main` keeps its existing
empty-model state. Providers observe the existing model cache without initiating a fetch/compile;
already-open dialogs retain input if a ref disappears.
Following the existing ScenarioRefs parts; the
Notes replace the older wording-only/snapshot-first fallback, not the approved snapshot controls.

## Input borders

Only inputs get the darker border; the shared `border-control` of every button, dialog, card and
diagram stays light:

- `border-control` is the approved `#D9DAD5` / `#3A3C39` again: buttons (also secondary and
  outline ones), segmented controls and choice buttons, the Filter button, the search button of
  the top bar, cards, dialogs, menus, diagram cards, BPMN borders, edge badges and legend samples.
- `border-input` (`#6E737D` / `#7D828B`, Tailwind `border-border-input`)
  is only for boxes you type into or pick from: text fields, selects, text areas, the pickers
  that show their value like a select (a dropdown trigger with a chevron: performer, system,
  role, comparison), the conflict editor's text box, Monaco's `input.border` and the modeler's
  search fields. It reaches 3:1 (WCAG 1.4.11) against `page`, `sidebar`, `surface`,
  `surface-active`, `surface-subtle` and `track` in both themes (`apps/web/test/tokens.test.ts`).
- Read-only text (the comparison's text fallback, code blocks) and the borderless search fields
  of the command palette and the pickers' menus keep their look.
  `apps/web/test/input-border.test.ts` lists every component that uses `border-input` and fails
  when a button, card, dialog or menu uses it.

("Buttons... keep `border-control`"): the top
bar's search button stays `border-control`, because it is a button that opens the search dialog,
whose field is the input.

## Interview project briefing, focus and consent

- **Administration · KI-Assistent · „Projektbriefing“:** a panel below the existing ones, the
  full page width, with its own save outside the settings form: the intro, a note that
  participants are told about the briefing but do not see it, the textarea „Briefing (Markdown
  oder Text)“ with a byte counter, „Datei laden …“ (`.md`/`.txt`), „Hinweise zur Organisation“
  (since 2026-12-12, #395, instead of one textarea per department in two columns): the rule
  sentence with its help link, a filter field and `main`'s organization as nested lists with a
  left rule per level, each entry its name (semibold), its kind (muted, small), its id in Expert
  mode (Plex Mono, muted) and a secondary „Hinweis hinzufügen“ or the open note with its byte
  counter and a secondary „Entfernen“; notes on elements `main` lacks in a group „Nicht mehr im
  Hauptstand“ below; „Briefing speichern“ (primary) and
  „Zurücksetzen“ (secondary, with the standard confirm dialog). The header carries the chip
  „Version n“.
- **„Versionen“:** a panel with a table (Version with the chip „aktuell“, Datum, Von, Änderung,
  Umfang, „Ansehen“); „Ansehen“ opens a dialog with the version's text and notes and, except for
  the current one, „Diese Version wiederherstellen“.
- **Invitation dialog:** under „Abteilung“ the group „Schwerpunkt“: toggle chips in the secondary
  button look, a pressed one with a check mark and the accent border; a hint under them (and
  for „Rollen und Personen“ a second one about skills becoming open points); the optional
  textarea „Hinweis zum Schwerpunkt (optional)“ with a character counter.
- **Participant start screen:** inside „Bevor Sie beginnen“ the h3 „Heute geht es vor allem um …“
  with the areas as chips, the inviter's note and one line that other gaps follow briefly; the
  notice in short paragraphs and lists; at the bottom right the checkbox „Ich habe die Hinweise
  gelesen und möchte das Interview beginnen“ left of „Interview beginnen“, which stays disabled
  until it is ticked.
- **Lists and review:** the focus as chips and the note on one line (cut, full text as tooltip)
  in the interview lists; in the review's „Aus dem Interview“ the h3 „Schwerpunkt der Einladung“
  with chips and the full note.

## Readable at company size

The demo
company (20 departments, 46 systems, 92 interfaces, processes of up to eight lanes) is the size
these rules are for. No new colour, token or control: collapsed groups and bundled lines,
the capability map's balanced rows (since replaced by value-chain columns), the canvas's height rule
 and the readable zoom 0.8 are reused. The example's views, and so the designs, are
laid out as before.

- **A context starts readable.** L1 to L3 start with every group but the focus's collapsed when
  their cards and the lanes that would collapse are more than 40 (each lane takes about a card's
  room); up to 40 they start open as before. The ERP of the demo company by department opens as
  the ERP's own lane with 17 collapsed department cards and their bundled lines. „Alle
  aufklappen“ and every chevron open them as on the company landscape.
- **Wide rows wrap.** A row of more than nine cards that no line orders (the members of a lane,
  or top-level cards and collapsed groups) and that would be wider than 1600px is cut into
  balanced rows, as the capability map's columns were before value-chain columns: rows = ceil(width / 1600), per
  row = ceil(n / rows), the last row taking the rest. A lane whose members are a mesh (fewer lines
  among them besides those of its hub than half their number fails) and a row of zones or lanes
  keep their one row: wrapping them made the drawing larger.
- **An overview packs its rows.** The overview of collapsed groups draws its lines without
  direction, so where it would zoom out below 0.8 its cards are packed into as few rows as fit
  1600px, no two cards with a line between them on one row, the card with the most lines first
  and each nearest the rows of its partners (the middle row for the first). The demo company by
  department: 2100 × 1430 → 1890 × 980, seven rows → four.
- **A BPMN pane follows its lanes.** The process page's „Ablauf“ pane (400px before) and the
  process editor's diagram pane (480px) are as high as the drawing at the zoom it starts with (at
  most 1, at least 0.8, else what fits the pane's width), plus 48px for the start's inset above the first
  task (it holds the task chips and data lines past the lanes) and the legend row, never lower than before and never higher than the window less 24px,
  as a landscape canvas; the editor's pane also ends above the window's fold, where its
  wheel and palette work on the diagram. Order-to-Cash (six lanes) and „Artikel anlegen“ (eight) show
  every lane at 0.8 on a 1920 × 1080 screen.

## Kennzahlen und Daten

| # | Screen | Approved part it reuses |
|---|---|---|
| 1 | Sidebar entry „Kennzahlen“, the tabs „Kennzahlen \| Berichte“ and „Datenhoheit \| Bewegungsdaten \| Datenmodell“ | A sidebar entry like the others (label and lucide icon, in the wide sidebar and the 64px rail); the segmented control of „Prüfung“ under the page header, as Architektur's tabs, each tab its own route; the command palette's existing entries |
| 1 | Landscape strip „Auf einen Blick“ | The KPI row of the `Main` design, unchanged; only its label changes |
| 2 | KPI catalogue | The Schnittstellen table: panel, header with the h2 and the 13px `text-3` count line, the filter row (search field, the Abteilung select, the checkbox „Nur ohne Daten“, „Filter zurücksetzen“; the Filter button and chips), label-style column heads, 13px rows; the name as the 600 `text` link; Befunde as severity chips with counts; „ohne Daten“ in `text-3`, „verknüpft“ in `text` (a state, not a finding); „Kennzahlenhandbuch herunterladen (.xlsx)“ as the header's secondary button with the download icon, „Aus Tabelle übernehmen“ the existing import entry and dialog |
| 3 | KPI page | The element page: its header with the aliases („auch: …“) as the line under the title; the „Betrieb und Portfolio“ definition list (uppercase section label, 152px label column on the page, values that wrap); Formel's KPIs as links; „Woher kommt die Zahl?“ as a section of the same rows, one per hop, each name a link as in the element details, findings as today's finding rows. No connector between the rows: it would be a new shape |
| 4 | Berichte tab and report page | The Schnittstellen table; the „lokal“ tag is its warning chip „lokal“; the report page is the element page with the definition list |
| 5 | „Felder“ on the Stammdaten object page | Per attribute group under the map, a table in the Schnittstellen table style inside the page; Werte expands with the disclosure button of the Protokoll's ref updates (no new control); „Attribute in Felder umwandeln“ a secondary button for Experts; without fields the attributes as today |
| 6 | Bewegungsdaten tab and record page | The Schnittstellen table; the record page is laid out like the Stammdaten object page |
| 7 | Datenmodell tab | The Datenhoheitsmatrix: its panel and table (header cells 500 `text-muted`, 13px rows, `border` dividers), the frozen header row and first column, the one scroll area of the matrices ([below](#matrices-and-the-data-model-diagram)); a cell's role names as 13px text, no new cell colour and no count chip; the coverage line as the panel header's 13px `text-3` count line |
| 8 | „Berichtswesen“ on Überblick | The KPI tiles of the strip (radius 12, number and label, the lines under them rules them), each a link where its number is listed |
| 9 | Mein Bereich: „Kennzahlen und Berichte“, „Felder unserer Daten“ and the three forms | Cards of the `KeyUser` grid (columns of at least 340px); „Kennzahl vorschlagen“, „Bericht vorschlagen“ and „Feld vorschlagen / beschreiben“ as forms of the „Änderung vorschlagen“ panel, with its preview block, VORSCHLAG and sent states (one card „Unsere Daten“ and „Kennzahlen und Berichte“ in the content grid, the forms at the top of the rail; see [Editing in Mein Bereich](#editing-in-mein-bereich)) |
| 10 | Modes | The [content rules](#content-rules): DSL paths and source links in Plex Mono 12px, Expert mode only; Bewegungsdaten and Datenmodell tabs are not shown in Management mode, which is a presentation preset, not a permission |

### Matrices and the data model diagram

**Matrices:** one scroll area that fills the window (the page
itself does not scroll; header row and first column stay visible); narrow columns of about 32px
whose headings are set at an angle, the full name on hover and for screen readers; the longer list
goes down automatically, a switch „Zeilen: Daten | Systeme“ next to „Filter“ swaps the axes and is
remembered per user; the same for the Busmatrix and „Prozesse × Systeme“. *Its narrow columns
with slanted headings and the Busmatrix's counts are replaced by the full-width columns below; its one scroll area
stays.*

**Matrices full width with collapsible objects:** headings horizontal, centred,
wrapped to at most two lines, the full name on hover and as the accessible name, no rotated text
anywhere; the table always fills the available width, columns share the space with a minimum of
about 96px, one horizontal scrollbar only when the columns don't fit, the first column and the
header row stay fixed, the page itself never scrolls; Busmatrix cells name the roles as text
(„Auftraggeber, Warenempfänger“), never counts, no second tone; the
Datenhoheitsmatrix has one column per Stammdaten object, the object cell the strongest marker over
its groups, a small chevron in the object's heading expands it into its data groups with a second
heading line (the landscape's collapse pattern), „Alle aufklappen / Alle zuklappen“ beside
„Filter“, a search or filter that matches a group expands its object, the expanded set a per-user
preference, in the transposed orientation the chevron in the row heading; the longer list goes
down automatically, the switch „Zeilen: …“ only on the Datenhoheitsmatrix and „Prozesse ×
Systeme“; a row heading is the name in bold, a small grey technical id only in Expert mode. No new
token, colour or shape; existing chips and legend. What the screens show is in
[views.md](../product/views.md#matrices-full-width-with-collapsible-objects).

**Data model diagram:** the Datenmodell tab gets „Diagramm |
Busmatrix“, the diagram is the default. Overview: records (Bewegungsdaten) grouped by the area
whose process writes them, the Stammdaten around them, arrows labelled with the role
(„Auftraggeber“, „Material“), header and lines kept together; colouring by leading system through
„Einfärben nach“. A click on a record opens its star view, centred on it like a system context:
the record with its KPIs in the middle, its Stammdaten around it with their roles. „Präsentieren“
is the existing full-screen focus presentation with „Alles einpassen“. Links: the KPI page („Im
Datenmodell zeigen“), each record page, the „Berichtswesen“ block on Überblick.

| Look | Screen | Approved part it reuses |
|---|---|---|
| Matrices | One scroll area (Datenhoheitsmatrix, Busmatrix, „Prozesse × Systeme“) | The Datenhoheitsmatrix's panel and table with its frozen header row and first column ([Views at company size](#views-at-company-size)); the scroller takes the height left under the page header and tabs in place of the bound of the window less 112px, so the page does not scroll |
| Matrices | Narrow columns with slanted headings (*replaced by the full-width columns*) | The matrix's header cells (500 `text-muted`) and the cell shapes of the Datenhoheitsmatrix, unchanged; the Busmatrix's cells take the count shape of „Prozesse × Systeme“ (roles in the tooltip and the screen-reader text) and each record's fields stand under its name, the panel „Felder je Bewegungsdaten“ is folded in; the heading set at an angle in a column of about 32px; the full name in the existing tooltip and as the accessible name |
| Matrices | „Zeilen: Daten \| Systeme“ (and „Zeilen: Datensätze \| Dimensionen“, „Zeilen: Prozesse \| Systeme“) | The segmented control of „Objekt \| Matrix“, beside the Filter button in the panel's header row |
| Full width | Columns sharing the full width, horizontal headings of two lines | The matrix's header cells (500 `text-muted`, 13px) and cells, unchanged; `table-fixed` at the full width, the first column as wide as its names (160–320px), the others at least as wide as their heading's longest word and two lines need (at least 96px); the heading centred, wrapped to two lines only between words (no automatic hyphen), the existing ellipsis after the last whole word, the chevron inline before the name, the full name in the existing tooltip |
| Full width | Busmatrix roles as text | The role names as 13px text, one tone; „über den Kopf …“ in the existing tooltip |
| Full width | A column per object, its chevron, „Alle aufklappen / Alle zuklappen“ | The landscape's chevron (16px, `text-muted`) and its text buttons beside the filters; the second heading line is a header row like the first; the cell shapes and finding chips of the Datenhoheitsmatrix |
| Data model | „Diagramm \| Busmatrix“ | The segmented control of the Stammdaten tabs, each its own route |
| Data model | Overview: records grouped by area, Stammdaten around them, role-labelled arrows | The diagrams' existing node cards, group bands and edge styles ([Diagrams](#diagrams)); the labels on their own line and the joined trunks of "Lines round two"; no new shape |
| Data model | Star view of a record | The centred system context layout ([Diagrams](#diagrams), "Centred system contexts"): the record in the middle, its Stammdaten around it; a hub with many lines stays layered as there |
| Data model | Colour by leading system | „Einfärben nach“ with the admin colour profiles' fixed palette ([Colour tokens](#colour-tokens), ADR-0039) |
| Data model | „Präsentieren“ and „Alles einpassen“ | The [focus presentation, floating bar and fit control](#focus-presentation-refit-on-expand-fit-control), unchanged |
| Data model | „Im Datenmodell zeigen“ on the KPI page, the record pages and Überblick's „Berichtswesen“ | The pages' existing links to a view (as „Stammdaten-Karte“ on a field's element page) and the strip's tile links |

### The capability map in value-chain columns

The approved words:

- **One column per top-level capability (domain), in the declared order:** the order of the
  top-level `capability` blocks, files in path order, then position. That is the author's value
  chain; it is deterministic (invariant 2) and never depends on the layout engine.
- **The arrangement fills the available space, not always one row** (2026-11-29: "use
  the space in a good way, doesn't need to be in a row on all screen sizes"). Choose the number
  of columns so the map uses both the width and the height of the canvas best: the domains keep
  their declared order and are packed into the columns in that order (a column may hold several
  short domains one below the other), balancing the column heights; the column count is the one
  whose bounding box matches the canvas aspect best, so the fitted zoom is the largest readable
  one. A wide, short screen may get all domains in one row; a narrower or taller one gets fewer,
  balanced columns. No row alignment, so there are no gaps.
- **Card width:** all cards are equally wide and fill their column. Nested capabilities keep
  their nesting inside the domain.
- **Fit:** the fitted zoom uses the available width, and the text is readable at it. Prefer
  wrapping names to two lines over cutting them; the processes line may truncate with the full
  text on hover.
- **Unchanged:** the colouring („Einfärben nach“), the legend, the gap and „Hinweis“ markers,
  „Präsentieren“, „Alles einpassen“, the exports and the card contents. No new colour or shape.

The capabilities inside a domain follow the
declared order too (a parent before its children, as the blocks are written). The page lays the
map out for its panel as a fit shows it (packages/views `layoutView` with `width` and `height`:
the panel's width and the height the window leaves a diagram; again when the window or the menu
changes). For every column count the domains are packed in order into the columns, split where
the tallest column is lowest; the count whose drawing fits the panel at the largest zoom wins
(a tie goes to more columns), and the columns widen to fill the width at that zoom, which is
at most 1 (the design's sizes, `FIT_MAX_ZOOM`). Where no count fits whole at the readable zoom
0.8 (the landscape's), as many columns as fit the width at 0.8, panned down to. A column is as
wide as the widest domain needs: its heading, a tile's name in two lines with every word whole,
a bucket line whole and a line of names' label („2 Systeme:“); the names after the label and
the processes line truncate, their tooltip keeps them whole. The map keeps the design's 24px
padding, 32px between columns and between domains in a column, 12px between cards. The canvas
starts with the map's whole width from its top; „Alles einpassen“ shows all of it. Without a
canvas (the CLI's SVG export, the VS Code preview, the editor's live preview) the count follows
the shape of 1920 × 1080 and the columns keep their narrowest width; the web's exports export
the map as shown. The demo company: at 1920 × 1080 and 1440 × 900 five columns (Entwicklung over
Supply Chain, Qualität over Service) fill the panel at about 0.99 and 0.81; at 3840 × 1859 six
columns at zoom 1 fill its width, and the map is lower than the window, since a fit stays at
zoom 1 or below.
## Datenquellen und DWH

No token, colour or shape is added; tables follow
[the matrices' full-width rule](#matrices-and-the-data-model-diagram). What each screen shows is in
[views.md](../product/views.md#datenquellen-und-dwh); the part each look reuses:

| Design | Screen | Approved part it reuses |
|---|---|---|
| 1 | Architektur › „Datenquellen“ | Architektur's segmented tabs with a fourth tab after „Schnittstellen“; the Schnittstellen table (panel, h2 and 13px `text-3` count line, search field, Filter button, label-style column heads, 13px rows, the name as the 600 `text` link, finding chips); the filter „Quellsysteme \| DWH“ as the segmented control of „Zeilen: …“, without a label, defaulting to „Quellsysteme“; the schema as a `text-3` second line under the system; the DWH list's columns „Rolle“ and „dbt-Modell“; „Tabellenliste herunterladen (.xlsx)“ as the KPI catalogue's secondary download button, „Aus Tabelle übernehmen“ the existing import entry |
| 2 | Table page | The record page: header with the key in Plex Mono, the definition list with its 152px label column (with the rows „Geladen über“ and „Verknüpft mit“), the Prüfergebnis aside, a full-width „Spalten“ table in the field tables' look |
| 3 | „Gespeichert in“, „Tabellen“ | A column of the field tables after „Verweis auf“, one line per system („System · TABELLE.SPALTE“, the leading system first); the field tables at full width with fixed column shares. „Tabellen“ as a section of the system page's definition list, „In Datenquellen zeigen“ as the 600 13px text link of „Im Datenmodell zeigen“ |
| 4 | „Woher kommt die Zahl?“ | The chain's rows with two more, „Gespeichert in“ and „Im DWH“; ids in Plex Mono in Expert mode only, the caveat as a plain line; no connector |
| 5 | „Was hängt an diesem System?“ | The Schnittstellen table's panel below the element card, its count line the compare line; a full-width table Art · Element · Abteilung · Status; a staying item's row in the `warning-card` fill (the BPMN warning task's fill) with the warning chip „bleibt auf dieser Plattform“; the group row with the disclosure of the field tables' „n Werte“ („32 umgezogene anzeigen“); moved rows with the neutral state chip (as „manuell“) „im Szenario umgezogen“ |
| 6 | „Berichtswesen“ tiles, contract-end link | The strip's tiles „Bis zur Quelle belegt“ and „Auf Plattform mit Vertragsende“; the link under „Hinweise zu Terminen“ as the 600 13px text link with a `text-3` count line |
| 7 | dbt picker | The Exportieren menu: a menu label, the radio items of the journey export's „Diagramm“ choice for the DWH systems, a menu item „dbt-Datei (_c4visual.yml)“; Expert only |
| 8 | „Herkunft der Zahlen“ | The data-model diagram: its React Flow canvas, cards, lanes, edges with labels, badges, legend, zoom buttons, „Einfärben nach“ with the colour profiles and the presentation bar; the untraced KPIs as one card in the context look (`bg-surface-subtle`, `text-text-3`) with the landscape groups' collapse chevron and their always-visible open button |

The KPIs not yet traced to a source are one grey card („n Kennzahlen noch nicht bis zur Quelle belegt“) that expands on click and links to the coverage report; see [views.md](../product/views.md#the-lineage-diagram).

The coverage report is the KPI catalogue's table look as a third Kennzahlen tab „Herkunft“, „nein“ in the neutral state chip, „Alle | Belegt | Nicht belegt“ as the Datenquellen list's segmented control; see [views.md](../product/views.md#the-coverage-report).

## The DSL editor: colouring, full screen, Bausteine

The token roles are in [Editor](#editor).

- **C4V colouring** from the language server's semantic tokens over the Monarch first pass:
  declaration keywords `code-keyword`; literals (strings, text blocks, fixed values, numbers)
  `code-string`; references by family (systems, organisation and processes
  `palette-teal-border`, data and KPIs `palette-pink-border`, schemas, tables and columns
  `palette-indigo-border`); attribute keywords and operators `text-3`; declared ids semibold;
  comments italic `text-muted`; an unresolved reference `text` with the error underline. IBM
  Plex Mono SemiBold and Italic are bundled (ADR-0019). The cursor line's shade is lightened so
  every colour keeps 4.5:1 on it.
- **Full screen** („Vollbild“, Umschalt+Alt+V, Esc leaves): no app shell; a slim header with the
  file, the working copy's counts, „Vollbild verlassen (Esc)“ and the save actions; files, editor,
  a 640 px preview and „Diagnosen“ fill the window.
- **„Bausteine | Elemente“:** a 288 px panel between files and editor at 1920; at 1280 a 48 px
  rail that, opened, takes the file list's column. „Bausteine“ lists the declarations in seven
  groups, those that fit the cursor active, a hover card with the template; „Elemente“ searches
  elements, what fits the cursor first, a click inserts the id or path. Every declaration has a
  snippet.
- **Validation in the status line:** „1 Fehler · 1 Warnung · 2 Hinweise“ with ↑ ↓ (Umschalt+F8,
  F8) and a mark beside the line number.

## Default colours and colour profiles everywhere


- **„Standard“ has default colours** for the well-known properties, palette colours only:
  Lebenszyklus Geplant blue, Aktiv green, Auslaufend amber, Abgekündigt grey; Kritikalität
  Niedrig green, Mittel amber, Hoch orange, Kritisch red; Hosting (cool hues only) On-Premises
  blue, Private Cloud indigo, SaaS teal, Hybrid violet, Externer Betreiber pink; Strategie
  Beibehalten blue, Ausbauen green, Ablösen amber, Stilllegen red. An alias takes its value's
  colour. „gemischt“ and „nicht angegeben“ keep their neutral looks; the value stays written on
  every card. „Standard“ stays read-only.
- **A saved profile overrides value by value**; a value it leaves out falls back to Standard's
  default.
- **Every „Einfärben nach“ view uses the profile,** the Fähigkeitenlandkarte included (its
  property and systems' property colourings: tile tint and border, value line in the palette's
  text colour, filled legend swatches), with the „Farbprofil“ picker after „Einfärben nach“ once
  an admin has saved a profile.

## Element pages use the width


- **Header actions are the list pages' secondary buttons with an icon** („Im Datenmodell zeigen“,
  „Herkunft als Diagramm“, „In Datenquellen zeigen“, „Systemkontext“), right in the header beside
  the title; each icon is the sidebar icon of the section it opens. „Im Editor öffnen“ stays in
  „Quelle“.
- **Content + side rail** (Mein Bereich's layout): the element card has no width cap and fills the row; a
  360 px rail on its right holds the panels „Befunde“ (count chips, findings) and, in Expert mode,
  „Quelle“ (the file and „Im Editor öffnen“). Card (at least 640 px) and rail wrap: below a
  1016 px content column the rail sits under the card. The rail scrolls with the page.
- **„Befunde“ everywhere:** the record, table and Stammdaten pages' „Prüfergebnis“ is named
  „Befunde“ like the other element pages; full-width tables (Spalten, Felder, the
  Datenhoheitsmatrix, „Was hängt an diesem System?“) stay under card and rail.

## A linked process on the process page

*Built with #489 without a drawn design; the owner signs it off on that story's screenshots.*

- **Marker:** a neutral chip (`border-control` border, `text-2`), never a severity colour: two
  joined boxes and the linked process's name. In the BPMN badges' top row (`surface`, 600) it
  stands before the change chips; beside a finding or a change chip, and on an event or a gateway,
  the boxes alone in a chip that never shrinks. In the step list it has the regular weight and no
  fill of its own, like the comment count beside it.
- **Card in the step details:** a bordered card under the step's facts: the label „Verknüpfter
  Prozess“, the name as an accent link, then Abteilung, Status („Archiviert“ as a neutral chip
  before the review status in its Standard colour), Systeme, liest, schreibt, and the line that
  data is not checked in `text-3`.
- **„Genutzt von“:** a section card like „Vorher / Nachher“, right below it, its entries as that
  section's plain cards, three in a row.

## Instructions

*Built with #560 without a drawn design; the owner signs it off on that story's screenshots.*

- **Sidebar:** „Anleitungen“ with lucide `book-open` after „Prozesse“; it stays the active entry on a document's page.
- **Filter row:** the search field first, 44px high and up to 420px wide, since it is what a new colleague uses; then
  the two selects and the `Segmented` lists with their numbers. Below it the number of documents in `text-muted`.
- **Groups:** cards in columns of 340px like the processes' cards: the process as the h2, its department in
  `text-muted`, each document a 14px 600 accent link with its steps in `text-muted` under it, „extern“ and „archiviert“
  as neutral chips.
- **„Weitere Treffer“** (#566, signed off on 2026-12-27): one card under the groups, each hit its name as the groups' link, kind and place in
  `text-muted`, the passage at 14px `text-2`, at most 80 characters wide. Words found: 600 on `accent-tint`, in the name
  too. In the command palette a row of two lines, name with place, then the passage (two lines at most).
- **Mein Bereich:** „Unsere Anleitungen“ under „Meine Prozesse“, the processes as the small list labels of „Kennzahlen
  und Berichte“.

## Instructions beside the diagram

*Built with #561 without a drawn design; the owner signs it off on that story's screenshots.*

- **Reports of readers** (#572, `features/reader-reports`): the line on open ones is a 13px row, radius 6, `surface-subtle` with `border` and a 16px
  icon in `warning-text`, quieter than the amber box „Schritt seit der Freigabe geändert“ (#571) that may stand above it; the cards are rows of a panel „Hinweise (n)“ with a `warning` chip for the kind, the text at 14px and 36px
  buttons; the dialog is 520px wide with choice buttons for the two kinds.
- **Rail:** the comments' rail (360px, #450) with two tabs in its head, 14px, the chosen one 600 with a 2px `accent`
  line on the head's border. With the instructions alone the head is the h2. The strip shows both numbers one below
  the other, a speech bubble and a page, in `accent` when there is one.
- **List:** the places („Zum ganzen Prozess“, „Schritt …“) as 13px `text-muted` headings; each document a row with a
  chevron, its name at 14px 600, kind and called process in `text-muted` under it, „Öffnen“ at the right, `border`
  lines between.
- **Text:** `DocumentMarkdown` in its dense size: `text-sm` with 24px lines, headings from 18px down.
- **Mark:** the comment chip's frame (`surface`, `border-control`) around a written page, without a number.
- **Presenting:** a popover 560px wide, the same list and text.

## Linking a document, and one that loses its place

*Built with #562 without a drawn design; the owner signs it off on that story's screenshots.*

- **„Vorhandenes Dokument verknüpfen“:** the 600px operation dialog of „Prozess löschen“ with the fields of the guided forms
  under one section „Dokument“: name, address, kind, process (grouped by department), step. In the header of „Anleitungen“
  a button with lucide `link`; inside cards, findings and the rail a 13px 600 accent text button.
- **„Dokumente ohne Zuordnung“:** a section of the dialog with one sentence and per document its name in 600 over two native
  radios, neither chosen. The disabled submit says „Erst über die Dokumente entscheiden“. Not a finding, so no severity
  colour.

## Word files

*Built with #564 without a drawn design; the owner signs it off on that story's screenshots.*

- **Page:** a panel with the version (a 40px select in Plex Mono, at most 420px wide) and „Dateien wählen“ with lucide
  `file-up`, primary until there is a file. Below it the panel with the table.
- **Table:** the proposal list's look (13px, `text-muted` heads at 12px, `border` lines), 36px controls. The file's name in
  12px `text-muted` under the editable name; department, process and step below each other in one cell; what is lost as
  a warning chip that opens a list. „Vorschau“ and „Entfernen“ as 13px 600 accent text buttons.
- **A document that is there already:** a `surface-subtle` note in the row with the link and one select.
- **Marked rows:** a `surface-subtle` bar above the table with the selects side by side, each with its label, and „Übernehmen“.
- **Footer:** the neutral note about personal data, then the one primary button with what it does beside it.
- **In „Prüfung“:** the same bar above the list with „Vorschläge eines Word-Imports“, checkboxes as the first column, and the
  confirmation in the merge dialog's look.

## Reviewing a document

*Built with #570 without a drawn design; the look was checked on that story's screenshots on the owner's behalf.*

- **„Geänderte Dokumente“:** the review page's panel and element blocks. Below the field lines the text in the document page's
  look. **New** words are underlined in `accent` on `accent-tint`, **removed** ones struck through in `text-muted`; a whole new
  or removed paragraph, entry or row has a 3px bar at its left instead of the underline (`accent` on `accent-tint`,
  `border-control`). Never colour alone, and „Neu:“ / „Entfernt:“ for screen readers. No green or red: they are for findings.
- **Pictures:** two bordered cards side by side, below each other on a phone, „Bisher“ and „Neu“, the new one with an `accent`
  border on `accent-tint`.
- **What is left out** reads „… 4 Abschnitte unverändert“ in `text-muted`; the segmented control „Geänderte Stellen“ |
  „Ganzer Text“ stands above the text with the legend.
- **Who approves:** the bordered neutral note under the header. „Freigeben“ is the header's primary button, its confirmation the
  merge dialog with other words; what an Expert should know stands there as a neutral note.
- **„Fassungen“:** a card of the rail, 13px, the day and time in 600, „aktuell“ as a neutral chip, „Vergleichen“ as an accent text
  button. The dialog (900px) has two selects, the text, and „Ältere Fassung wieder vorschlagen“ as its primary.

## Writing a document

*Built with #568 without a drawn design; the owner signs it off on that story's screenshots.*

- **Page:** the header with „Schließen“ and the primary „Speichern …“, the reason of a disabled one beside them in 13px
  `text-3`; the same row again below the text. Then „Angaben“ as a panel with the guided forms' fields in two columns, folded
  into one line with „Angaben ändern“ for a document that is there, then the card with the text.
- **Toolbar:** sticky on top of the card, 36px icon buttons (lucide, 16px) without borders in groups, the active ones in the
  accent colours, a native select for the kind of line. In a table its button opens a menu with the row and column
  actions, so that nothing below moves. One stop for Tab, arrows inside.
- **Text:** exactly the document page's look (`documents/document-look.ts`). A selected picture has a 2px `accent-line` outline.
- **Beginnings:** a `surface-subtle` note over an empty text with three secondary buttons.
- **„Bild einfügen“:** a 560px dialog with the picture on `surface-subtle`, one field and the neutral note.
- **„Welcher Text gilt?“:** the comparison dialog of the document's page with three answers, „Meinen Text behalten“ primary.

## The page of a document

*Built with #559 without a drawn design; the owner signs it off on that story's screenshots.*

- **Layout:** the element pages' row of card and rail. The card holds the text in `text-base` with 28px lines, the size
  for reading at the workplace; the rail starts with „Angaben“, then „Befunde“ and, for Experts, „Quelle“.
- **Approval:** the first line of the card, 14px and 600, its explanation in `text-muted`, set off by a `border` line.
  Plain text, no severity colour: „Übernommen“ is no error. „Gilt ab Go-live“ and the hint to a scenario's text use the
  info colours.
- **„Schritt seit der Freigabe geändert“** (#571, built without a drawn design; the coordinating session checked the look on the owner's behalf): a box in `warning-card` with its border below the
  approval, the title 14px and 600 in `warning-text` with the lucide `history` icon, one line for each change in 13px with
  the step in 600 and „seit …“ in `text-muted`, the primary „Gilt weiterhin“ at its end. In lists the title alone, 13px,
  with the icon. Never the icon of a finding: it is none.
- **Text:** headings start one level below the page's title. Tables have `border` lines and a `surface-subtle` head and
  scroll in themselves. Task lists show boxes in place of the bullets, numbered ones keep their numbers. A picture that
  is gone is a dashed box with its description.
- **Comparison:** the blocks, list entries and table rows only one side has on `accent-tint`, named „Unterschied:“ for screen readers.
- **The printed sheet:** the light theme whatever the screen shows; the head with a 32 mm QR code at the right, then the
  text, nothing of the app around it.

## Betroffene Dokumente

*Built with #574 without a drawn design; the coordinating session checked the look on the owner's behalf.*

- **The page** follows „Schnittstellen“, with the names as visible links: one panel with its heading, the numbers beside it in 13px `text-3`, a row with two selects,
  the table in 13px. Above it „Vergleichen mit“ as in the comparison's side list, at most 360px wide.
- **The state** is a chip: `warning` for „Fehlt“, „Nicht überarbeitet“ and „Schritt seither geändert“, `accent` for „Wartet auf
  Freigabe“ with the link to the proposal below it, `ok` for „Fertig“, neutral for „Übernommen“ and „Liegt woanders“.
- **Reasons** stand one below the other; of many the first four, the rest on „n weitere Änderungen“. „Was der Stand bedeutet“ is a closed disclosure at the panel's end.
- Below 780px the state and the reasons stand under the document's name; the other columns scroll in the panel.

## External actors in the catalog tree

The catalog tree of
Architektur (the `Expert` designs' „Katalog“ aside, beside an element page in Expert mode too)
lists external actors in a group of their own, „Externe Akteure“ / "External actors", right after
„Systeme“, which keeps only systems. Same look as every other group: a closed disclosure row with
its count in `text-muted`, the elements sorted by name; an actor's page opens the group and marks
the actor as the tree marks any element. The Überblick lists the group's count with the others.
The `Expert` designs (light, dark, English) draw the row „▸ Externe Akteure 3“ (the reference
workspace's three actors) between the open „Systeme“ group and „Stammdaten“; their heights stay
(rendered 1944, 1925 and 1944 of 1950). No new token, colour or shape. *Following the existing i18n entry of the step-link form: the tree's label is the same words,
„Externe Akteure“ / "External actors", as `explore.catalog.groups.actors`, because the tree reads
its labels from that namespace.*
