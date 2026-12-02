import type { ProposalReview, Session } from "@c4visual/api-contract";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, renderApp, session } from "./helpers";
import { proposalReview, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const APP = "element:erp.app";
const DB = "element:erp.db";
const REPORTS = "element:erp.reports";
const REVIEW: ProposalReview = proposalReview({
  diff: {
    added: [],
    removed: [],
    changed: [
      {
        key: "element:erp",
        kind: "system",
        fields: [
          {
            type: "items",
            path: ["relationships"],
            added: [{ source: APP, target: DB, label: "Aufträge", technology: "REST" }],
            removed: [{ source: APP, target: REPORTS, label: "Auswertung", technology: "JDBC" }],
          },
        ],
      },
    ],
  },
  names: {
    "element:erp": "ERP",
    [APP]: "Auftragserfassung",
    [DB]: "Datenbank",
    [REPORTS]: "Berichte",
  },
  parents: { [APP]: "element:erp", [DB]: "element:erp", [REPORTS]: "element:erp" },
});
async function open(user: Session, locale: "de" | "en") {
  const proposals = proposalReviewRoutes({ review: REVIEW });
  const refs = reviewRoutes();
  await renderApp({
    url: "/r/main/review/proposals/10",
    session: user,
    locale,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refs(request),
  });
  const block = await screen.findByText(
    (_text, element) => element?.getAttribute("data-key") === "element:erp",
  );
  const line = block.querySelector('[data-field="relationships"]');
  if (line === null) throw new Error("no relationship line");
  return line;
}

describe("added and removed relationship records", () => {
  test.each(["de", "en"] as const)(
    "Expert mode, %s: keys and technology, no JSON",
    async (locale) => {
      const line = await open(session({ role: "expert" }), locale);
      expect(line.textContent).toContain(`${APP} → ${DB} (Aufträge, REST)`);
      expect(line.textContent).toContain(`${APP} → ${REPORTS} (Auswertung, JDBC)`);
      expect(line.textContent).not.toContain("{");
      expect([...line.querySelectorAll(".font-mono")].map((node) => node.textContent)).toEqual([
        "relationships",
        APP,
        DB,
        APP,
        REPORTS,
      ]);
      expect(line.textContent).toContain(locale === "de" ? "+hinzugefügt" : "+added");
      expect(line.textContent).toContain(locale === "de" ? "−entfernt" : "−removed");
    },
  );
  test.each(["de", "en"] as const)(
    "Key-User mode, %s: names and labels, no technology or keys",
    async (locale) => {
      const line = await open(session({ role: "keyuser", departments: ["org:vertrieb"] }), locale);
      expect(line.textContent).toContain("ERP · Auftragserfassung → ERP · Datenbank (Aufträge)");
      expect(line.textContent).toContain("ERP · Auftragserfassung → ERP · Berichte (Auswertung)");
      for (const hidden of ["element:", "REST", "JDBC", "{", "mehrere Angaben"])
        expect(line.textContent).not.toContain(hidden);
      expect(line.querySelector(".font-mono")).toBeNull();
      expect(line.textContent).toContain(locale === "de" ? "+hinzugefügt" : "+added");
      expect(line.textContent).toContain(locale === "de" ? "−entfernt" : "−removed");
    },
  );
});
