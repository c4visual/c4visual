// Value scales in the change summaries: a `propertyScale` is no element, so the semantic
// diff lists it in `propertyScales`, and every summary names it beside the elements: the review
// page's "Änderungen am Modell", the element change list (the scenario side list with "Vergleichen
// mit", the upload preview, the edit panel) and the save dialog's 13px line (`ScaleLine`; the
// dialog itself in editor-save.test.tsx). A diff with only a scale change is not empty.
import type { ProposalReview, Session } from "@c4visual/api-contract";
import type { ModelDiff, PropertyScaleChange } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import type { DiagnosticLabels } from "../src/features/diagnostics/render";
import { changeKeys, ElementChangeList } from "../src/features/proposals/element-changes";
import { ScaleLine, ScaleRow } from "../src/features/proposals/field-row";
import { scaleChanges, scaleValuesText } from "../src/features/proposals/proposal-review";
import { dslPath } from "../src/features/views/names";
import { createI18n } from "../src/i18n";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { type ApiRequest, renderApp, session } from "./helpers";
import { proposalReview, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

type Mode = "expert" | "keyuser" | "management";

const CHANGED: PropertyScaleChange = {
  property: "criticality",
  change: "changed",
  before: ["niedrig", "hoch"],
  after: ["niedrig", "mittel", "hoch"],
};
const ADDED: PropertyScaleChange = { property: "aufwand", change: "added", after: ["S", "M", "L"] };
const REMOVED: PropertyScaleChange = {
  property: "lifecycle",
  change: "removed",
  before: ["plan", "active"],
};

/** A diff that changes no element, only scales (sorted by property, as `diff` gives them). */
const SCALES_ONLY: ModelDiff = {
  added: [],
  removed: [],
  changed: [],
  propertyScales: [ADDED, CHANGED, REMOVED],
};

function labels(mode: Mode): DiagnosticLabels {
  return { element: dslPath, step: (_process, step) => step, technical: mode === "expert" };
}

/** The text a reader sees: without the screen-reader words of a sign. */
function visible(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

/** `node` rendered for a user whose default audience is `mode`; its root, detached. */
function rendered(node: ReactNode, mode: Mode = "keyuser", locale: "de" | "en" = "de") {
  const client = new QueryClient();
  client.setQueryData(["session"], session({ role: mode === "management" ? "viewer" : mode }));
  const { container, unmount } = render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n(locale)}>
        <AudienceProvider>{node}</AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  const root = container.firstElementChild as HTMLElement;
  const copy = root.cloneNode(true) as HTMLElement;
  unmount();
  return copy;
}

describe("the scales of a diff", () => {
  test("scaleChanges: the diff's entry, none without one; the values read as the DSL lists them", () => {
    expect(scaleChanges(SCALES_ONLY)).toEqual([ADDED, CHANGED, REMOVED]);
    const elementsOnly: ModelDiff = { added: [], removed: [], changed: [] };
    expect(scaleChanges(elementsOnly)).toEqual([]);
    expect(scaleValuesText(["niedrig", "mittel", "hoch"])).toBe("niedrig, mittel, hoch");
  });
});

describe("ScaleRow: a scale as a field line", () => {
  test("changed: old values → new values under “Werte, niedrigster zuerst”", () => {
    const row = rendered(<ScaleRow change={CHANGED} />);
    expect(row.getAttribute("data-scale")).toBe("criticality");
    expect(visible(row)).toBe("Werte, niedrigster zuerstniedrig, hoch → niedrig, mittel, hoch");
    // The arrow carries its words for screen readers; the new values are the 600 ones.
    expect(row.textContent).toContain("wird zu");
    expect(row.querySelector("b")?.textContent).toBe("niedrig, mittel, hoch");
    expect(row.className).toContain("grid-cols-[200px_minmax(0,1fr)]");
  });

  test("added and removed: + values and − values; `named` names the property, `narrow` 112px", () => {
    const added = rendered(<ScaleRow change={ADDED} named narrow />);
    expect(visible(added)).toBe("Werteskala aufwand+ S, M, L");
    expect(added.textContent).toContain("hinzugefügt");
    expect(added.className).toContain("grid-cols-[112px_minmax(0,1fr)]");
    const removed = rendered(<ScaleRow change={REMOVED} named />);
    expect(visible(removed)).toBe("Werteskala lifecycle− plan, active");
    expect(removed.textContent).toContain("entfernt");
  });

  test("a reordered scale is a change of its own; English names it too", () => {
    const reordered: PropertyScaleChange = {
      property: "criticality",
      change: "changed",
      before: ["niedrig", "hoch"],
      after: ["hoch", "niedrig"],
    };
    expect(visible(rendered(<ScaleRow change={reordered} />, "expert", "en"))).toBe(
      "Values, lowest firstniedrig, hoch → hoch, niedrig",
    );
    expect(visible(rendered(<ScaleRow change={reordered} named />, "management", "en"))).toBe(
      "Value scale criticalityniedrig, hoch → hoch, niedrig",
    );
  });
});

describe("ScaleLine: a scale as the save dialog's sentence", () => {
  test.each([
    ["de", CHANGED, "Werte, niedrigster zuerst: niedrig, hoch → niedrig, mittel, hoch"],
    ["de", ADDED, "Werte, niedrigster zuerst: S, M, L hinzugefügt"],
    ["de", REMOVED, "Werte, niedrigster zuerst: plan, active entfernt"],
    ["en", CHANGED, "Values, lowest first: niedrig, hoch → niedrig, mittel, hoch"],
    ["en", ADDED, "Values, lowest first: S, M, L added"],
    ["en", REMOVED, "Values, lowest first: plan, active removed"],
  ] as const)("%s: %o", (locale, change, text) => {
    const line = rendered(<ScaleLine change={change} />, "keyuser", locale);
    expect(line.getAttribute("data-scale")).toBe(change.property);
    expect(visible(line)).toBe(text);
  });
});

describe("the element change list (scenario side list, upload preview, edit panel)", () => {
  function list(diff: ModelDiff, mode: Mode, locale: "de" | "en") {
    return rendered(
      <div>
        <ElementChangeList
          changes={changeKeys(diff)}
          diff={diff}
          steps={{}}
          labels={labels(mode)}
          narrow
          groupLabels={{ added: "Neu", removed: "Entfernt", changed: "Geändert" }}
        />
      </div>,
      mode,
      locale,
    );
  }

  test.each([
    ["de", "Arbeitsbereichseinstellungen", "Januar → April"],
    ["en", "Workspace settings", "January → April"],
  ] as const)("a settings-only diff in %s lists old and new values", (locale, title, months) => {
    const root = list(
      {
        added: [],
        removed: [],
        changed: [],
        workspaceSettings: [
          { setting: "currency", before: "EUR", after: "USD" },
          { setting: "fiscalYearStart", before: 1, after: 4 },
        ],
      },
      "keyuser",
      locale,
    );
    const settings = root.querySelector("[data-workspace-settings]");
    expect(settings?.textContent).toContain(title);
    expect(settings?.textContent).toContain("EUR → USD");
    expect(settings?.textContent).toContain(months);
    expect(root.textContent).toBe(settings?.textContent);
  });

  test("who is told about missing work instructions reads per company and department", () => {
    const warnings = { setting: "workInstructionWarnings" } as const;
    const root = list(
      {
        added: [],
        removed: [],
        changed: [],
        workspaceSettings: [
          { ...warnings, before: "automatic", after: "always" },
          {
            ...warnings,
            department: "org:lager",
            name: "Lager",
            before: "never",
            after: null,
          },
          {
            ...warnings,
            department: "org:vertrieb",
            name: "Vertrieb",
            before: null,
            after: "never",
          },
        ],
      },
      "keyuser",
      "de",
    );
    const texts = (tag: string) =>
      [...root.querySelectorAll(tag)].map(({ textContent }) => textContent);
    expect(texts("dt")).toEqual([
      "Warnungen bei fehlenden Arbeitsanweisungen",
      "Warnungen bei fehlenden Arbeitsanweisungen (Lager)",
      "Warnungen bei fehlenden Arbeitsanweisungen (Vertrieb)",
    ]);
    expect(texts("dd")).toEqual([
      "Automatisch → Immer",
      "Nie → wie das Unternehmen",
      "wie das Unternehmen → Nie",
    ]);
  });

  test("a diff with only a scale change is not “Keine Elemente geändert”: it names the property", () => {
    const root = list(SCALES_ONLY, "keyuser", "de");
    expect(root.textContent).not.toContain("Keine Elemente geändert.");
    const group = root.querySelector('[data-changes="propertyScales"]');
    expect(group?.textContent).toBe("Werteskalen · 3aufwandcriticalitylifecycle");
    expect(root.querySelector('[data-changes="changed"]')).toBeNull();
    const rows = [...root.querySelectorAll("[data-scales] [data-scale]")];
    expect(rows.map(visible)).toEqual([
      "Werteskala aufwand+ S, M, L",
      "Werteskala criticalityniedrig, hoch → niedrig, mittel, hoch",
      "Werteskala lifecycle− plan, active",
    ]);
    // The side list's narrow label column.
    expect(rows[0]?.className).toContain("grid-cols-[112px_minmax(0,1fr)]");
  });

  test("English, Expert mode: “Value scales”, the property in Plex Mono like a key", () => {
    const root = list({ ...SCALES_ONLY, propertyScales: [CHANGED] }, "expert", "en");
    const group = root.querySelector('[data-changes="propertyScales"]');
    expect(group?.textContent).toBe("Value scales · 1criticality");
    const chip = [...(group?.querySelectorAll("*") ?? [])].find(
      (element) => element.children.length === 0 && element.textContent === "criticality",
    );
    expect(chip?.className).toMatch(/font-mono/);
    expect(visible(root.querySelector("[data-scales]") as Element)).toBe(
      "Value scale criticalityniedrig, hoch → niedrig, mittel, hoch",
    );
  });

  test("beside element changes the scales are one more group; none without a scale change", () => {
    const elements: ModelDiff = {
      added: [{ key: "element:mes", kind: "system" }],
      removed: [],
      changed: [],
    };
    const mixed = list({ ...elements, propertyScales: [CHANGED] }, "keyuser", "de");
    expect(mixed.querySelector('[data-changes="added"]')?.textContent).toBe("Neu · 1mes");
    expect(mixed.querySelector('[data-changes="propertyScales"]')?.textContent).toBe(
      "Werteskalen · 1criticality",
    );
    const plain = list(elements, "keyuser", "de");
    expect(plain.querySelector('[data-changes="propertyScales"]')).toBeNull();
    expect(plain.querySelector("[data-scales]")).toBeNull();
    const none = list({ added: [], removed: [], changed: [] }, "keyuser", "de");
    expect(none.textContent).toBe("Keine Elemente geändert.");
  });
});

describe("the review page: Änderungen am Modell", () => {
  async function open(review: ProposalReview, user: Session, locale: "de" | "en") {
    const proposals = proposalReviewRoutes({ review });
    const refs = reviewRoutes();
    await renderApp({
      url: "/r/main/review/proposals/10",
      session: user,
      locale,
      routes: (request: ApiRequest) => proposals.routes(request) ?? refs(request),
    });
    return screen.findByText(
      (_text, element) => element?.getAttribute("data-scale") === "criticality",
      { selector: "[data-change]" },
    );
  }

  test("a proposal that changes only a scale shows it as a block, not “Keine Änderungen”", async () => {
    const block = await open(
      proposalReview({ diff: { ...SCALES_ONLY, propertyScales: [CHANGED] }, names: {} }),
      session({ role: "expert" }),
      "de",
    );
    expect(screen.queryByText("Keine Änderungen am Modell.")).toBeNull();
    expect(block.getAttribute("data-change")).toBe("changed");
    expect(visible(block)).toBe(
      "GeändertcriticalityWerteskalaWerte, niedrigster zuerstniedrig, hoch → niedrig, mittel, hoch",
    );
    // The panel's count line counts the scale with the elements.
    expect(screen.getByText("Geändert · 1")).toBeTruthy();
  });

  test("beside elements, in English: counted under New, Changed and Removed", async () => {
    const base = proposalReview();
    const block = await open(
      proposalReview({ diff: { ...base.diff, propertyScales: [ADDED, CHANGED, REMOVED] } }),
      session({ role: "keyuser", departments: ["org:vertrieb"] }),
      "en",
    );
    expect(visible(block)).toBe(
      "ChangedcriticalityValue scaleValues, lowest firstniedrig, hoch → niedrig, mittel, hoch",
    );
    // One added, two changed and one removed element, plus one scale each.
    expect(screen.getByText("New · 2 · Changed · 3 · Removed · 2")).toBeTruthy();
    const scales = [...document.querySelectorAll("[data-change][data-scale]")];
    expect(scales.map((scale) => scale.getAttribute("data-scale"))).toEqual([
      "aufwand",
      "criticality",
      "lifecycle",
    ]);
    // The scales come after the element blocks.
    const blocks = [...document.querySelectorAll("[data-change]")];
    expect(blocks.findIndex((item) => item.hasAttribute("data-scale"))).toBe(blocks.length - 3);
  });
});
