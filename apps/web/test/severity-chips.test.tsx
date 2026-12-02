// One severity look: the views' chips (`Chip` in views/ui/panel.tsx, also the
// matrix rows' severity chips), the matrix's K! cell and the letter chips of the Editor's file tree
// take the chip colours of the canvas badges and the BPMN finding chips (`SEVERITY_CHIP`
// from diagram-ui), not colours of their own.
import { SEVERITY_CHIP } from "@c4visual/diagram-ui";
import type { Severity } from "@c4visual/model";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { FileTree } from "../src/features/editor/file-tree";
import { Chip } from "../src/features/views/ui/panel";
import { createI18n } from "../src/i18n";

const SEVERITIES = ["error", "warning", "info"] as const satisfies readonly Severity[];

const sources = import.meta.glob<string>(
  [
    "../src/features/views/ui/panel.tsx",
    "../src/features/masterdata/matrix-table.tsx",
    "../src/features/editor/file-tree.tsx",
  ],
  { eager: true, import: "default", query: "?raw" },
);

describe("severity chips of the views", () => {
  test.each(SEVERITIES)("a %s chip has the shared chip colours", (severity) => {
    const { container } = render(<Chip tone={severity}>x</Chip>);
    const chip = container.querySelector<HTMLElement>(`[data-tone="${severity}"]`);
    expect(chip?.classList.length).toBeGreaterThan(0);
    expect([...(chip?.classList ?? [])]).toEqual(
      expect.arrayContaining(SEVERITY_CHIP[severity].split(" ")),
    );
  });

  test("the letter chips of the Editor's file tree have the shared chip colours", () => {
    const noop = () => undefined;
    render(
      <I18nextProvider i18n={createI18n("de")}>
        <FileTree
          refName="main"
          paths={["catalog/systems.c4v", "c4visual.json"]}
          active="c4visual.json"
          unsaved={[]}
          counts={new Map([["catalog/systems.c4v", { error: 1, warning: 2, info: 3 }]])}
          writable={false}
          onOpen={noop}
          onNew={noop}
          onMove={noop}
          onDelete={noop}
          onMoveFolder={noop}
          onDeleteFolder={noop}
        />
      </I18nextProvider>,
    );
    const names = { error: "1 Fehler", warning: "2 Warnungen", info: "3 Hinweise" };
    for (const severity of SEVERITIES) {
      const chip = screen.getByRole("img", { name: names[severity] });
      expect([...chip.classList], severity).toEqual(
        expect.arrayContaining(SEVERITY_CHIP[severity].split(" ")),
      );
    }
  });

  test("the views panel, the matrix and the file tree define no severity chip colours of their own", () => {
    expect(Object.keys(sources)).toHaveLength(3);
    for (const [file, source] of Object.entries(sources)) {
      expect(source, file).toContain("SEVERITY_CHIP");
      // A chip's fill and text; the finding cards and the KPI numbers keep their own looks.
      expect(source.match(/bg-(error|warning|info)-bg\b.*\btext-\1-text/g), file).toBeNull();
    }
  });
});
