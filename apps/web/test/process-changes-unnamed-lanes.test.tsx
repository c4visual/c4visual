// "Änderungen im Ablauf" names a lane without a name by its BPMN id only in Expert mode; the
// other modes say "Unbenannte Lane" (technical ids only in Expert mode, apps/web/CLAUDE.md): the
// lane of a removed task, the lanes of a moved task or node, removed lanes and lanes whose role
// changed.
import { render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import type { DiagnosticLabels } from "../src/features/diagnostics/render";
import type { ProcessChanges } from "../src/features/proposals/process-changes";
import { otherText, ProcessChangeLines } from "../src/features/proposals/process-changes-panel";
import type { Translate } from "../src/features/views/names";
import { createI18n } from "../src/i18n";

const CHANGES: ProcessChanges = {
  elements: {},
  added: [],
  removed: [{ id: "Task_Alt", name: "Prüfen", lane: { id: "Lane_1" }, links: [] }],
  removedLanes: [{ id: "Lane_2" }, { id: "Lane_3", name: "Versand" }],
  renamed: [],
  retyped: [],
  moved: [
    {
      id: "Task_Neu",
      name: "Packen",
      before: { id: "Lane_1" },
      after: { id: "Lane_4", name: "Lager" },
    },
  ],
  relinked: [],
  relinkedLanes: [{ id: "Lane_5" }],
  flows: [],
  messageFlows: [],
  others: [],
  unlisted: false,
  layoutOnly: false,
};

function labels(technical: boolean): DiagnosticLabels {
  return { element: (key) => key, step: (_process, step) => step, technical };
}

function lines(technical: boolean, locale: "de" | "en" = "de"): string {
  const { container, unmount } = render(
    <I18nextProvider i18n={createI18n(locale)}>
      <ProcessChangeLines changes={CHANGES} labels={labels(technical)} />
    </I18nextProvider>,
  );
  const copy = container.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  const text = copy.textContent ?? "";
  unmount();
  return text;
}

function translate(locale: "de" | "en"): Translate {
  const t = createI18n(locale).t as unknown as (key: string, options?: object) => unknown;
  return (key, options) => String(t(key, { ...options }));
}

describe("unnamed lanes in 'Änderungen im Ablauf'", () => {
  test("Key-User and Management mode: 'Unbenannte Lane', never the BPMN id", () => {
    const text = lines(false);
    expect(text).not.toMatch(/Lane_\d/);
    expect(text).toContain("Prüfen (Unbenannte Lane)");
    expect(text).toContain("Unbenannte Lane");
    expect(text).toContain("Lane Versand");
    expect(text).toContain("Packen (Unbenannte Lane → Lager)");
    expect(text).toContain("Unbenannte Lane, ");
    expect(lines(false, "en")).toContain("Packen (Unnamed lane → Lager)");
  });

  test("Expert mode keeps the ids", () => {
    const text = lines(true);
    expect(text).toContain("(Lane_1)");
    expect(text).toContain("Lane Lane_2");
    expect(text).toContain("Packen (Lane_1 → Lager)");
    expect(text).toContain("Lane Lane_5, ");
  });

  test("an event moved from an unnamed lane", () => {
    const moved = {
      id: "Gw",
      lane: false,
      type: "bpmn:ExclusiveGateway",
      changes: [{ kind: "moved", before: { id: "Lane_1" } }],
    } as const;
    const de = translate("de");
    expect(otherText(moved, de)).toBe("Exklusives Gateway (Unbenannte Lane → ohne Lane)");
    expect(otherText(moved, de, undefined, true)).toBe("Exklusives Gateway (Lane_1 → ohne Lane)");
  });
});
