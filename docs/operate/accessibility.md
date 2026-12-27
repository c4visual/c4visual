# Accessibility statement

<p class="lead">What C4visual does for accessibility, what has been tested, the known limits and how to report a problem.</p>

C4visual aims to meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA. This page says what has
been tested, which limits are known and how to report a problem. It is not a certified WCAG, BITV
or EN 301 549 conformance assessment.

The interface is available in German and English, in a light and a dark theme. The application
and this help run inside your installation; reading them contacts no external service.

## What was tested

- **Automated page checks:** in November 2026, axe-core 4.10 checked 30 pages for every role, in
  the light and the dark theme, in Chromium. What it found is fixed. In December 2026 it also checked
  the lists with a search field in the form that links a step (system, role, data and process) while
  they were open, in both themes, without a violation.
- **Keyboard:** the command palette, the navigation, filters, forms and dialogs, the way from an
  element to its interfaces, the editor and the process modeler's selection, linking and saving
  work without a mouse. Browser tests check a selection of these paths on every change.
- **Themes and colours:** both themes, including the borders of form controls (3:1 or better
  against every standard surface), and the selected state in the operating system's
  high-contrast (forced colours) mode.
- **Narrow windows and zoom:** the layout at phone width (390 px) and in the space a laptop
  screen leaves at 200 % zoom.

The pages of the documents and the editor they are written in came after the automated check and have not been through it yet. Browser tests
type and correct a text and move an enlarged picture with the keyboard.

A review with a screen reader (NVDA, JAWS or VoiceOver) has not been done yet.

## Keyboard paths

- **Ctrl+K** (Command+K on macOS) opens the command palette. Links, forms and dialogs use their
  standard keys; Escape closes a dialog and returns the focus to where it was opened.
- From 780px **Ctrl+B** (Command+B on macOS) collapses or expands the navigation, except while
  the focus is in a text field, the editor or the process modeler; the button „Menü einklappen“
  / „Collapse menu“ at the foot of the navigation and the command palette's entry do the same.
- In the editor, Tab indents. **Ctrl+M** on Windows and Linux (**Control+Shift+M** on macOS, not
  Command+M) switches Tab to moving the focus, so Tab and Shift+Tab leave the editor; F1 lists
  the command as *Toggle Tab Key Moves Focus*. The same holds for both sides of a file
  comparison.
- In the editor of a document, Tab moves within lists and tables. **Escape** and then Tab leaves the text. Enter in a table goes one row
  down. An enlarged picture moves with the arrow keys.
- In a diagram, the cards can be selected with the keyboard and the zoom controls are buttons.
  An element's details list its interfaces as links, so no line of the diagram has to be
  clicked.
- On the landscape, the chevrons („Expand …“ / „Collapse …“, with their expanded state)
  and the open buttons („Open …“) are buttons of their own beside the cards, not inside them,
  since a card is itself a button. Checked in Chromium's accessibility tree and with axe's
  `nested-interactive` rule; no screen-reader result is claimed for them.
- In the process modeler, tasks can be selected and linked to systems and data, and the process
  saved, with the keyboard.

## Known limits

- **Drawing a process needs a pointer.** Creating and arranging the shapes of a BPMN drawing
  cannot be done with the keyboard alone.
- **The editor's Tab key indents** until Ctrl+M (Control+Shift+M on macOS) switches it, as
  described above.
- **A picture is as good as its description.** C4visual asks for a few words on each picture in a document, but does not insist: a picture
  without them has no text for somebody who cannot see it.
- **Diagrams need sight.** Tables, element details, findings and process descriptions give their
  information as text, but not every relationship a diagram draws has a text equivalent.
- **No language per field.** Names and descriptions carry no language of their own. An
  element's details mark them with the workspace's language (`defaultLocale` in `c4visual.json`);
  elsewhere they take the language of the interface, so a screen reader may pronounce them by
  the wrong rules.
- **Only fields have the stronger border.** Text fields, selects, text areas and the pickers that
  look like them have a border of 3:1 or better against their surface, light and dark. Buttons,
  cards, dialogs and diagram cards keep the lighter border of the approved design and are
  recognised by their label.

Content your company adds (names, imported data, your logo and accent colour) and the sign-in
page of your identity provider are outside what C4visual can test; include them in your own
review.

## Reporting a problem

Tell your installation's administrator the page, what you did (keyboard, mouse, screen reader)
and what happened, and the version shown under „About C4visual“. Leave out passwords, tokens and
private data. Administrators report problems in C4visual itself on the
[issue tracker](https://github.com/c4visual/c4visual/issues).
