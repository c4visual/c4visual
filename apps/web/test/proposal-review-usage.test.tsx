// The review page of the walkthrough's local-tool proposal (docs/guides/tour*.md, section 3,
// "Lokales Werkzeug": name "Preisliste Ersatzteile", Art "Excel-Liste", "Wer nutzt es?"
// Außendienst) showed the role's new `uses` item as raw JSON
// (`{"target":"element:vertrieb.preisliste_ersatzteile"}`) under "Änderungen am Modell". The diff
// here is the engine's real one, so a `uses` item is a `Usage` record, not a bare key.
import type { ProposalReview, Session } from "@c4visual/api-contract";
import { applyOperations } from "@c4visual/engine";
import { diff, type ModelElement } from "@c4visual/model";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { localToolOperations } from "../src/features/edit/forms/local-tool";
import { compiledExample, EXAMPLE_FILES } from "./example";
import { type ApiRequest, renderApp, session } from "./helpers";
import { proposalReview, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const AUSSENDIENST = "role:vertrieb.aussendienst";
const TOOL = "element:vertrieb.preisliste_ersatzteile";

const EXPERT = session({ user: { id: "u-thomas", displayName: "Thomas Wagner" }, role: "expert" });
const KEYUSER = session({
  user: { id: "u-julia", displayName: "Julia Schneider" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});

/** The walkthrough's form input, planned and compiled by the engine; its diff against main. */
async function walkthroughReview(): Promise<ProposalReview> {
  const before = await compiledExample();
  const applied = await applyOperations(
    EXAMPLE_FILES,
    localToolOperations({
      department: "org:vertrieb",
      name: "Preisliste Ersatzteile",
      kind: "spreadsheet",
      user: AUSSENDIENST,
    }),
    { base: before },
  );
  if (!applied.ok) throw new Error(`refused: ${applied.failure.reason}`);
  const changes = diff(before.model, applied.result.model);
  const names = Object.fromEntries(
    (Object.values(applied.result.model.elements) as ModelElement[]).map((element) => [
      element.key,
      element.name,
    ]),
  );
  return proposalReview({
    files: [...applied.files.keys()].map((path) => ({ path, change: "modified" as const })),
    diff: changes,
    diagnostics: { introduced: [...applied.introduced], resolved: [...applied.resolved] },
    names,
  });
}

// Planned while the file loads (the first plan runs the engine cold), not in a test's time.
const REVIEW = await walkthroughReview();

async function open(user: Session, locale: "de" | "en" = "de") {
  const proposals = proposalReviewRoutes({ review: REVIEW });
  const refRoutes = reviewRoutes();
  await renderApp({
    url: "/r/main/review/proposals/10",
    session: user,
    locale,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refRoutes(request),
  });
}

/** The text of the role's `uses` line, once the page shows it. */
async function usesLine(): Promise<string> {
  const role = await screen.findByText(
    (_content, element) => element?.getAttribute("data-key") === AUSSENDIENST,
  );
  const line = role.querySelector('[data-field="uses"]');
  if (line === null) throw new Error("no uses line");
  return line.textContent ?? "";
}

describe("a role's new uses item on the review page", () => {
  test("the engine's diff carries the item as a Usage record", () => {
    const role = REVIEW.diff.changed.find((element) => element.key === AUSSENDIENST);
    expect(role?.fields).toEqual([
      { type: "items", path: ["uses"], added: [{ target: TOOL }], removed: [] },
    ]);
  });

  test("Expert mode: the key, like the other element values, not JSON", async () => {
    await open(EXPERT);
    const line = await usesLine();
    expect(line).toBe(`Nutzt uses+hinzugefügt ${TOOL}`);
    expect(line).not.toContain("{");
  });

  test("Key-User mode: the element's name", async () => {
    await open(KEYUSER);
    expect(await usesLine()).toBe("Nutzt+hinzugefügt Preisliste Ersatzteile");
  });

  test("Key-User mode in English", async () => {
    await open(KEYUSER, "en");
    expect(await usesLine()).toBe("Uses+added Preisliste Ersatzteile");
  });
});
