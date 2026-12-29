// The darker border only on inputs: text fields, selects,
// textareas and the pickers that look like them use `border-input` (WCAG 1.4.11, 3:1); buttons,
// cards, dialogs, menus and diagram cards keep the approved light `border-control`. The list
// below names every use; a new one is added here on purpose, and a button or a card fails.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "@c4visual/diagram-ui/test/strip-comments";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Every file under `dir` (repo-relative, `/`) with one of the extensions. */
function files(dir: string): string[] {
  return readdirSync(join(root, dir), { encoding: "utf8", recursive: true })
    .map((path) => `${dir}/${path.replaceAll("\\", "/")}`)
    .filter((path) => /\.(ts|tsx|css)$/.test(path) && !path.includes("/generated/"));
}

const SOURCES = new Map(
  [...files("apps/web/src"), ...files("packages/diagram-ui/src")].map((path) => [
    path,
    stripComments(readFileSync(join(root, path), "utf8"), path.endsWith(".css") ? "css" : "script"),
  ]),
);

/** A use of the token: the Tailwind class, the variable, or the Monaco theme's token name. */
const USE = /border-border-input|--c4v-border-input|"border-input"/g;

/** Each file that uses `border-input`, with how often, and what it is. */
const INPUT_BORDER_USES: Record<string, { readonly uses: number; readonly what: string }> = {
  "apps/web/src/components/auth/sign-in-page.tsx": { uses: 1, what: "sign-in fields" },
  "apps/web/src/features/account/create-token-dialog.tsx": { uses: 1, what: "token fields" },
  "apps/web/src/features/account/new-password-fields.tsx": { uses: 1, what: "password fields" },
  "apps/web/src/features/account/password-page.tsx": { uses: 1, what: "password field" },
  "apps/web/src/features/admin/all-tokens-page.tsx": { uses: 1, what: "filter field" },
  "apps/web/src/features/admin/role-fields.tsx": { uses: 1, what: "admin fields and selects" },
  "apps/web/src/features/catalog/interfaces-page.tsx": { uses: 1, what: "filter field" },
  "apps/web/src/features/catalog/data-sources-page.tsx": { uses: 1, what: "search field" },
  "apps/web/src/features/diagnostics/diagnostics-page.tsx": { uses: 1, what: "department select" },
  "apps/web/src/features/document-editor/visual-editor.tsx": { uses: 1, what: "line select" },
  "apps/web/src/features/document-editor/write-document-page.tsx": { uses: 1, what: "Markdown" },
  "apps/web/src/features/documents/document-versions.tsx": { uses: 1, what: "version selects" },
  "apps/web/src/features/documents/instructions-page.tsx": { uses: 1, what: "search field" },
  "apps/web/src/features/edit/fields.tsx": { uses: 1, what: "guided form fields" },
  "apps/web/src/features/editor/blocks-panel.tsx": {
    uses: 1,
    what: "the building blocks filter field",
  },
  "apps/web/src/features/editor/file-dialogs.tsx": { uses: 1, what: "file name field" },
  "apps/web/src/features/editor/monaco/theme.ts": { uses: 1, what: "Monaco's input.border" },
  "apps/web/src/features/editor/save-dialog.tsx": { uses: 1, what: "save fields" },
  "apps/web/src/features/import/import-dialog.tsx": { uses: 1, what: "import selects" },
  "apps/web/src/features/interviews/answer-composer.tsx": { uses: 1, what: "answer textarea" },
  "apps/web/src/features/interviews/participant-proposal.tsx": { uses: 1, what: "textarea" },
  "apps/web/src/features/kpis/kpi-table.tsx": { uses: 1, what: "catalogue search field" },
  "apps/web/src/features/my-area/my-area-page.tsx": { uses: 1, what: "department select" },
  "apps/web/src/features/process-comments/comment-entry.tsx": {
    uses: 2,
    what: "comment field and kind select (ADR-0044)",
  },
  "apps/web/src/features/process-comments/comments-page.tsx": {
    uses: 1,
    what: "date filter of the comment overview",
  },
  "apps/web/src/features/process-edit/link-panel.tsx": { uses: 1, what: "performer picker" },
  "apps/web/src/features/process-edit/new-tool-dialog.tsx": { uses: 1, what: "tool fields" },
  "apps/web/src/features/process-edit/save-dialog.tsx": { uses: 1, what: "save fields" },
  "apps/web/src/features/process-edit/step-link-form.tsx": {
    uses: 2,
    what: "system and process pickers",
  },
  "apps/web/src/features/process-journey/maturity-panel.tsx": {
    uses: 1,
    what: "the maturity panel's comparison picker",
  },
  "apps/web/src/features/process-journey/next-steps.tsx": {
    uses: 1,
    what: "the pickers of what helps a value stream next",
  },
  "apps/web/src/features/process-journey/process-map-section.tsx": {
    uses: 1,
    what: "the process map's value stream picker",
  },
  "apps/web/src/features/process-journey/report-schedule.tsx": {
    uses: 1,
    what: "the weekly review schedule's picker",
  },
  "apps/web/src/features/process-journey/step-link-edit.tsx": { uses: 1, what: "role picker" },
  "apps/web/src/features/proposals/conflict-text-editor.tsx": {
    uses: 2,
    what: "the conflict text, as textarea or Monaco",
  },
  "apps/web/src/features/proposals/map-local-dialog.tsx": { uses: 1, what: "target select" },
  "apps/web/src/features/proposals/promote-local-dialog.tsx": { uses: 1, what: "id field" },
  "apps/web/src/features/proposals/proposal-action-dialogs.tsx": { uses: 1, what: "textareas" },
  "apps/web/src/features/proposals/proposal-conversation-panel.tsx": {
    uses: 2,
    what: "comment textarea and anchor select",
  },
  "apps/web/src/features/proposals/proposal-list-page.tsx": { uses: 1, what: "filter selects" },
  "apps/web/src/features/proposals/review-submit.tsx": { uses: 1, what: "title field" },
  "apps/web/src/features/scenarios/comparison-panel.tsx": { uses: 1, what: "comparison picker" },
  "apps/web/src/features/scenarios/create-ref-dialogs.tsx": {
    uses: 3,
    what: "name field, note textarea, base select",
  },
  "apps/web/src/features/scenarios/refresh-scenario-dialog.tsx": { uses: 1, what: "select" },
  "apps/web/src/features/upload/upload-dialog.tsx": { uses: 2, what: "fields and textarea" },
  "packages/diagram-ui/src/bpmn/bpmn-modeler.css": {
    uses: 3,
    what: "the modeler's search fields (menus and Ctrl+F)",
  },
  "packages/diagram-ui/src/theme/tokens.css": { uses: 3, what: "the token, light, dark, Tailwind" },
};

/** The JSX elements a field class may sit on; a `button` only as a picker's trigger. */
// `CommandPrimitive.Input` (cmdk) renders an `input`: the building blocks panel's filter field.
const FIELD_TAGS = new Set(["input", "select", "textarea", "CommandPrimitive.Input"]);

/** The tag of the JSX element whose opening tag holds `index`. */
function tagAt(text: string, index: number): string {
  const open = [...text.slice(0, index).matchAll(/<([A-Za-z][\w.]*)[\s>]/g)].at(-1);
  return open?.[1] ?? "";
}

/** The string or template literal around `index`. */
function literalAt(text: string, index: number): string {
  const quote = /["'`]/g;
  let start = -1;
  for (let at = index; at >= 0; at -= 1) {
    if (quote.test(text[at] ?? "")) {
      start = at;
      break;
    }
    quote.lastIndex = 0;
  }
  const end = text.indexOf(text[start] ?? '"', index);
  return text.slice(start + 1, end);
}

describe("border-input", () => {
  test("only the listed input components use it", () => {
    const found: Record<string, number> = {};
    for (const [path, text] of SOURCES) {
      const uses = [...text.matchAll(USE)].length;
      if (uses > 0) found[path] = uses;
    }
    expect(found).toEqual(
      Object.fromEntries(Object.entries(INPUT_BORDER_USES).map(([path, { uses }]) => [path, uses])),
    );
  });

  test("no button, card, dialog or menu uses it", () => {
    for (const path of [
      "apps/web/src/components/ui/button.tsx",
      "apps/web/src/components/ui/dialog.tsx",
      "apps/web/src/components/ui/dropdown-menu.tsx",
      "apps/web/src/components/ui/popover.tsx",
      "apps/web/src/components/ui/command.tsx",
      "apps/web/src/components/shell/search-button.tsx",
      "apps/web/src/features/views/ui/panel.tsx",
      "apps/web/src/features/views/finding-cards.tsx",
      "packages/diagram-ui/src/canvas/nodes.tsx",
      "packages/diagram-ui/src/canvas/badges.tsx",
      "packages/diagram-ui/src/canvas/legend.tsx",
      "packages/diagram-ui/src/bpmn/bpmn-view.css",
    ]) {
      expect(SOURCES.get(path), path).toBeDefined();
      expect(SOURCES.get(path)?.match(USE) ?? [], path).toEqual([]);
    }
    for (const [path, text] of SOURCES) {
      if (!path.endsWith(".tsx")) continue;
      for (const match of text.matchAll(/border-border-input/g)) {
        // A button's hover fill, a card's or a menu's shadow and radius 12 mark no field.
        const literal = literalAt(text, match.index);
        expect(literal, `${path}: ${literal}`).not.toMatch(/hover:bg-|shadow|rounded-xl/);
      }
    }
  });

  test("the class sits on a field or on a picker's trigger, never on another button", () => {
    // A class held in a constant or a helper: where it is used decides.
    const holders =
      /(?:const ([A-Z_]+) =|function (fieldClass)\()[\s\S]*?(?=\n(?:const|export|function|\/\*\*|$))/g;
    for (const [path, text] of SOURCES) {
      if (!path.endsWith(".tsx") || !text.includes("border-border-input")) continue;
      const places: number[] = [];
      let imported = 0;
      let covered = 0;
      for (const holder of text.matchAll(holders)) {
        if (!holder[0].includes("border-border-input")) continue;
        covered += holder[0].split("border-border-input").length - 1;
        const name = holder[1] ?? holder[2] ?? "";
        const use = new RegExp(`className=\\{(?:cn\\()?${name}\\b`, "g");
        for (const at of text.matchAll(use)) places.push(at.index);
        // A constant another file imports (role-fields' INPUT, create-ref-dialogs' INPUT).
        for (const [other, source] of SOURCES) {
          if (other === path || !new RegExp(`import \\{[^}]*\\b${name}\\b`).test(source)) continue;
          for (const at of source.matchAll(use)) {
            expect(tagAt(source, at.index), `${other}: ${name}`).toMatch(
              /^(input|select|textarea)$/,
            );
            imported += 1;
          }
        }
      }
      const inline = [
        ...text.matchAll(/className=(?:"[^"]*border-border-input|\{cn\([^)]*border-border-input)/g),
      ];
      for (const at of inline) places.push(at.index);
      // Every use is in a holder or an element's className, so none escapes the check below.
      expect(covered + inline.length, path).toBe(text.split("border-border-input").length - 1);
      expect(places.length + imported, path).toBeGreaterThan(0);
      for (const at of places) {
        const tag = tagAt(text, at);
        if (FIELD_TAGS.has(tag)) continue;
        const before = text.slice(Math.max(0, text.lastIndexOf(`<${tag}`, at) - 120), at);
        if (tag === "button") {
          // A picker: the trigger of a dropdown that shows the chosen value, like a select.
          expect(before, `${path}: a button with border-input`).toMatch(
            /<DropdownMenuTrigger asChild[^>]*>\s*<button\b[\s\S]*$/,
          );
          continue;
        }
        // The conflict editor's Monaco frame, the same field as its textarea.
        expect(`${path} <${tag}>`).toBe(
          "apps/web/src/features/proposals/conflict-text-editor.tsx <div>",
        );
      }
    }
  });
});
