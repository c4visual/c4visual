# Shared (`src/shared/`)

Parts both views draw, so they look the same in each:

- **`page-wheel.tsx`**: `usePageWheel`, `WheelHint`, `isZoomWheel`, `zoomKey`,
  `WHEEL_HINT_DURATION`, `WHEEL_HINT_PAUSE`: the wheel over a diagram scrolls the page, in
  ViewCanvas (see Wheel) and BpmnView alike. It imports only React and the canvas's
  `useTranslate`, so the `/canvas` entry stays free of bpmn-js.
- **`fit-icon.tsx`**: `FitAllIcon`, lucide's `shrink` (four arrows pointing
  inward, ISC, `data-icon="fit-all"`, `fill: none` inline against React Flow's control style),
  the icon of „Alles einpassen“ on ViewCanvas (16px, `.c4v-fit-icon`), BpmnView and apps/web's
  presentation bar (exported from the index).
- **`platform.ts`** (moved here): `isApplePlatform(source)` and `browserIsApple()`
  (`navigator.userAgentData.platform`, else `navigator.platform`; unknown is not Apple), for the
  hint's key and the ⌘ zoom gesture. Exported as `@c4visual/diagram-ui/platform` (no React, no
  style sheet), which apps/web's `lib/platform.ts` re-exports for its shortcut hints.
- **`severity.tsx`**: `SeverityIcon` (16 × 16 line icon at 12px, stroke 1.6, one shape per
  severity: octagon with a cross, triangle with "!", circled "i"; `data-severity-icon`) and
  `SEVERITY_CHIP` (severity → line, chip background and text classes). The canvas badges and legend
  and the BPMN finding chips, "not linked" marker and legend import them; each view keeps only
  its chip size and layout (canvas `h-5`, sized by the layout; BPMN `leading-4` rows).
  The index exports `SeverityIcon` and `SEVERITY_CHIP`, so app chips of a severity draw the same
  icon (the process editor's coverage chip) and colours (apps/web's `Chip` severity tones
  and the matrix's K! cell; the letter chips of the Editor's file tree).
  `test/severity.test.tsx` fails when another source draws a severity icon or repeats the chip
  colours (in code: comments may describe the shapes), and compares the rendered canvas and BPMN
  chips.
