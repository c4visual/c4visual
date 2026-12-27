import type { ProposalChangeSummary } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  changeSummaryText,
  changesLine,
  diffSummaryText,
  keyUserLine,
} from "../src/features/proposals/proposal-line";
import {
  isFiltered,
  listedProposals,
  listFilters,
  listQuery,
  parseProposalListSearch,
  statusTotal,
} from "../src/features/proposals/proposal-list-search";
import { statusChip } from "../src/features/proposals/proposal-text";
import { createI18n } from "../src/i18n";
import { relativeTime } from "../src/lib/relative-time";
import { page, proposal } from "./proposal-fixtures";

const SABINE = { userId: "u-sabine", departments: ["org:vertrieb" as const] };

describe("proposal list search", () => {
  test("keeps valid values and drops invalid ones", () => {
    expect(
      parseProposalListSearch({
        status: "closed",
        scope: "mine",
        department: "org:einkauf",
        origin: "form",
        target: "scenario/erp-2027",
      }),
    ).toEqual({
      status: "closed",
      scope: "mine",
      department: "org:einkauf",
      origin: "form",
      target: "scenario/erp-2027",
    });
    expect(
      parseProposalListSearch({
        status: "merged",
        scope: "team",
        department: "einkauf",
        origin: "email",
        target: "proposal/3",
      }),
    ).toEqual({
      status: undefined,
      scope: undefined,
      department: undefined,
      origin: undefined,
      target: undefined,
    });
  });

  test("drops the origin ref, which no proposal has", () => {
    expect(parseProposalListSearch({ origin: "ref" }).origin).toBeUndefined();
  });

  test.each([
    ["expert", { status: "open", scope: "all" }],
    ["keyuser", { status: "all", scope: "mine" }],
    ["management", { status: "all", scope: "all" }],
  ] as const)("defaults in %s mode", (audience, defaults) => {
    expect(listFilters({}, audience)).toEqual(defaults);
    expect(isFiltered({}, audience)).toBe(false);
    expect(isFiltered(defaults, audience)).toBe(false);
  });

  test("a value other than the default, or any department, origin or target, filters", () => {
    expect(isFiltered({ status: "closed" }, "expert")).toBe(true);
    expect(isFiltered({ scope: "all" }, "keyuser")).toBe(true);
    expect(isFiltered({ department: "org:vertrieb" }, "management")).toBe(true);
    expect(isFiltered({ origin: "upload" }, "expert")).toBe(true);
    expect(isFiltered({ target: "main" }, "expert")).toBe(true);
    expect(isFiltered({ contents: "documents" }, "keyuser")).toBe(true);
    expect(listFilters({ status: "closed", target: "main" }, "keyuser")).toEqual({
      status: "closed",
      scope: "mine",
      target: "main",
    });
  });
});

describe("list query", () => {
  test("scope all is one query with the filters, most recently updated first", () => {
    const filters = listFilters(
      { status: "closed", department: "org:einkauf", origin: "form", target: "main" },
      "expert",
    );
    expect(listQuery(filters, SABINE)).toEqual({
      status: ["merged", "declined", "withdrawn"],
      department: ["org:einkauf"],
      origin: ["form"],
      target: ["main"],
      sort: "updated",
      limit: 50,
    });
    expect(listQuery(listFilters({ contents: "documents" }, "expert"), SABINE)).toMatchObject({
      contents: "documents",
      status: ["open"],
    });
    expect(listQuery(listFilters({}, "management"), SABINE)).toEqual({
      sort: "updated",
      limit: 50,
    });
  });

  test("scope mine is the viewer's own proposals widened by their departments", () => {
    const filters = listFilters({ status: "open" }, "keyuser");
    expect(listQuery(filters, SABINE)).toEqual({
      status: ["open"],
      sort: "updated",
      limit: 50,
      createdBy: "u-sabine",
      orDepartment: ["org:vertrieb"],
    });
    expect(listQuery(filters, { userId: "u-sabine", departments: [] })).toEqual({
      status: ["open"],
      sort: "updated",
      limit: 50,
      createdBy: "u-sabine",
    });
  });

  test("a department filter narrows scope mine, inside the viewer's scope or outside", () => {
    for (const department of ["org:vertrieb", "org:einkauf"] as const) {
      expect(listQuery(listFilters({ department }, "keyuser"), SABINE)).toEqual({
        department: [department],
        sort: "updated",
        limit: 50,
        createdBy: "u-sabine",
        orDepartment: ["org:vertrieb"],
      });
    }
  });
});

describe("loaded pages and totals", () => {
  test("every proposal of the loaded pages once, in the server's order", () => {
    const totals = { open: 3, merged: 1, declined: 0, withdrawn: 2 };
    const first = page([proposal(8), proposal(9)], "x", totals);
    // #8 was updated between the pages: kept once, where it was first listed.
    const second = page([proposal(7), proposal(8)], null, { ...totals, open: 4 });
    expect(listedProposals([first])).toEqual({
      proposals: [proposal(8), proposal(9)],
      hasMore: true,
      totals,
    });
    const both = listedProposals([first, second]);
    expect(both.proposals.map((p) => p.number)).toEqual([8, 9, 7]);
    expect(both.hasMore).toBe(false);
    // The latest page's totals are the freshest.
    expect(both.totals?.open).toBe(4);
    expect(listedProposals([])).toEqual({ proposals: [], hasMore: false, totals: undefined });
  });

  test("statusTotal counts what the status filter keeps", () => {
    const totals = { open: 5, merged: 3, declined: 4, withdrawn: 1 };
    expect(statusTotal(totals, "open")).toBe(5);
    expect(statusTotal(totals, "closed")).toBe(8);
    expect(statusTotal(totals, "all")).toBe(13);
  });
});

describe("status chips", () => {
  test.each([
    [{ status: "open" }, "proposals.status.open", "accent", false],
    [
      { status: "open", reviewState: "changes_requested" },
      "proposals.status.changesRequested",
      "accent",
      true,
    ],
    [{ status: "merged" }, "proposals.status.merged", "ok", false],
    [{ status: "declined" }, "proposals.status.declined", "neutral", false],
    [{ status: "withdrawn" }, "proposals.status.withdrawn", "neutral", false],
  ] as const)("%o", (input, label, tone, strong) => {
    expect(statusChip(input)).toEqual({ label, tone, strong });
  });
});

describe("relative time", () => {
  const now = new Date(2026, 10, 6, 14, 30);

  test.each([
    [new Date(2026, 10, 6, 14, 29, 30), { key: "time.justNow" }],
    [new Date(2026, 10, 6, 14, 10), { key: "time.minutes", count: 20 }],
    [new Date(2026, 10, 6, 12, 15), { key: "time.hours", count: 2 }],
    [new Date(2026, 10, 6, 9, 12), { key: "time.today", time: "09:12" }],
    [new Date(2026, 10, 5, 23, 50), { key: "time.yesterday" }],
    [new Date(2026, 10, 4, 8, 0), { key: "time.days", count: 2 }],
    [new Date(2026, 10, 3, 8, 0), { key: "time.days", count: 3 }],
    [new Date(2026, 9, 28, 8, 0), { key: "date", date: "28. Okt." }],
    [new Date(2025, 10, 3, 8, 0), { key: "date", date: "3. Nov. 2025" }],
  ])("%s", (at, expected) => {
    expect(relativeTime(at, now, "de")).toEqual(expected);
  });

  test("English dates", () => {
    expect(relativeTime(new Date(2026, 9, 28, 8, 0), now, "en")).toEqual({
      key: "date",
      date: "28 Oct",
    });
    expect(relativeTime(new Date(2026, 10, 6, 9, 12), now, "en")).toEqual({
      key: "time.today",
      time: "09:12",
    });
  });
});

describe("a row's line", () => {
  const summary: ProposalChangeSummary = {
    summaries: [{ op: "addUsage", params: { by: "org:vertrieb" } }],
    count: 1,
  };
  const dirk = { id: "u-dirk", displayName: "Dirk Mertens" };

  test("Expert and Management: what it changes, whatever its status", () => {
    expect(changesLine(proposal(1, { changeSummary: summary, status: "declined" }))).toEqual({
      kind: "changes",
      summary,
    });
    expect(changesLine(proposal(1))).toEqual({ kind: "none" });
  });

  test("Key-User: the Rückfrage, how it ended, else what it changes", () => {
    const at = "2026-11-13T08:00:00.000Z";
    expect(
      keyUserLine(
        proposal(1, {
          reviewState: "changes_requested",
          changesRequest: { by: dirk, at },
          changeSummary: summary,
        }),
      ),
    ).toEqual({ kind: "changesRequested", by: dirk, at });
    // Closed: no Rückfrage is open any more.
    expect(
      keyUserLine(proposal(1, { status: "merged", reviewState: "changes_requested" })),
    ).toEqual({ kind: "merged", target: "main" });
    expect(
      keyUserLine(proposal(1, { status: "declined", closedBy: dirk, closeReason: "Doppelt" })),
    ).toEqual({ kind: "declined", reason: "Doppelt", redacted: false });
    // Closed by the startup reconcile: nobody and no reason, so what it changes.
    expect(keyUserLine(proposal(1, { status: "declined", changeSummary: summary }))).toEqual({
      kind: "changes",
      summary,
    });
    expect(keyUserLine(proposal(1, { status: "withdrawn" }))).toEqual({ kind: "none" });
    expect(keyUserLine(proposal(1, { status: "withdrawn", closedBy: dirk }))).toEqual({
      kind: "withdrawn",
      by: dirk,
    });
  });
});

describe("a line of the model diff in words", () => {
  const I18N = { de: createI18n("de"), en: createI18n("en") } as const;
  const o2c = { key: "process:o2c", kind: "process", name: "Order-to-Cash" } as const;
  const crmErp = { key: "interface:crm_erp", kind: "interface", name: "CRM → ERP" } as const;

  test.each([
    [
      { change: "added", ...crmErp },
      "Schnittstelle „CRM → ERP“ hinzufügen",
      "Add “CRM → ERP” (Interface)",
    ],
    [
      { change: "removed", key: "element:fax", kind: "system", name: "Faxserver" },
      "IT-System „Faxserver“ entfernen",
      "Remove “Faxserver” (System)",
    ],
    [
      // The kind reads as the DSL's: an attribute group is a "Datengruppe".
      { change: "changed", key: "data:kunde.kontakt", kind: "attributeGroup", name: "Kontakt" },
      "Datengruppe „Kontakt“ ändern",
      "Change “Kontakt” (Attribute group)",
    ],
    [
      { change: "stepAdded", ...o2c, step: "Bonität prüfen" },
      "Schritt „Bonität prüfen“ in Order-to-Cash hinzufügen",
      "Add the step “Bonität prüfen” to Order-to-Cash",
    ],
    [
      { change: "stepRemoved", ...o2c, step: "Auftrag prüfen" },
      "Schritt „Auftrag prüfen“ aus Order-to-Cash entfernen",
      "Remove the step “Auftrag prüfen” from Order-to-Cash",
    ],
    [
      { change: "stepRenamed", ...o2c, step: "Auftrag anlegen", from: "Auftrag erfassen" },
      "Schritt „Auftrag erfassen“ in Order-to-Cash in „Auftrag anlegen“ umbenennen",
      "Rename the step “Auftrag erfassen” in Order-to-Cash to “Auftrag anlegen”",
    ],
    // A value scale that differs: no element, the property in the review's word for it.
    [
      { change: "scaleAdded", property: "aufwand" },
      "Werteskala „aufwand“ hinzufügen",
      "Add the value scale “aufwand”",
    ],
    [
      { change: "scaleChanged", property: "criticality" },
      "Werteskala „criticality“ ändern",
      "Change the value scale “criticality”",
    ],
    [
      { change: "scaleRemoved", property: "lifecycle" },
      "Werteskala „lifecycle“ entfernen",
      "Remove the value scale “lifecycle”",
    ],
    // Who is told about missing work instructions: the company, a department, "as the company".
    [
      {
        change: "workspaceSettingChanged",
        setting: "workInstructionWarnings",
        before: "automatic",
        after: "always",
      },
      "Warnungen bei fehlenden Arbeitsanweisungen für das Unternehmen von „Automatisch“ auf „Immer“ ändern",
      "Change the warnings about missing work instructions for the company from “Automatic” to “Always”",
    ],
    [
      {
        change: "workspaceSettingChanged",
        setting: "workInstructionWarnings",
        department: "org:vertrieb",
        name: "Vertrieb",
        before: null,
        after: "never",
      },
      "Warnungen bei fehlenden Arbeitsanweisungen für Vertrieb von „wie das Unternehmen“ auf „Nie“ ändern",
      "Change the warnings about missing work instructions for Vertrieb from “as the company” to “Never”",
    ],
  ] as const)("%o", (line, german, english) => {
    expect(diffSummaryText(line, { t: I18N.de.t })).toBe(german);
    expect(diffSummaryText(line, { t: I18N.en.t })).toBe(english);
  });

  test("a change summary joins them and counts the rest, as it does for operations", () => {
    const summary: ProposalChangeSummary = {
      summaries: [
        { change: "added", ...crmErp },
        { change: "changed", ...o2c },
      ],
      count: 5,
    };
    const options = { t: I18N.de.t, locale: "de", audience: "keyuser" } as const;
    expect(changeSummaryText(summary, options)).toBe(
      "Schnittstelle „CRM → ERP“ hinzufügen; Prozess „Order-to-Cash“ ändern und 3 weitere Änderungen",
    );
    // A proposal that changes only a value scale has its line.
    const scaleOnly: ProposalChangeSummary = {
      summaries: [{ change: "scaleChanged", property: "criticality" }],
      count: 1,
    };
    expect(changeSummaryText(scaleOnly, options)).toBe("Werteskala „criticality“ ändern");
    expect(changeSummaryText(scaleOnly, { ...options, t: I18N.en.t, locale: "en" })).toBe(
      "Change the value scale “criticality”",
    );
  });
  test("new interview process and lane names come from verified summary display hints", () => {
    const summary: ProposalChangeSummary = {
      count: 1,
      summaries: [
        {
          op: "setLanePerformer",
          params: {
            process: "process:einkauf.lieferanten_bewerten",
            lane: "Lane_Einkauf",
            performer: "role:einkauf.buyer",
            processName: "Lieferanten bewerten",
            laneName: "Einkauf",
            performerName: "Einkäufer/in",
          },
        },
      ],
    };
    const options = { t: I18N.de.t, locale: "de", audience: "keyuser" } as const;
    expect(changeSummaryText(summary, options)).toBe(
      "Einkäufer/in übernimmt die Lane Einkauf in Lieferanten bewerten",
    );
    expect(summary.summaries[0]).toMatchObject({
      params: { process: "process:einkauf.lieferanten_bewerten", lane: "Lane_Einkauf" },
    });
  });
  test("missing interview name evidence stays explicit instead of revealing fallback IDs", () => {
    const summary: ProposalChangeSummary = {
      count: 1,
      summaries: [
        {
          op: "setLanePerformer",
          params: {
            process: "process:einkauf.lieferanten_bewerten",
            lane: "Lane_Einkauf",
            performer: "role:einkauf.buyer",
          },
        },
      ],
    };
    const text = changeSummaryText(
      summary,
      { t: I18N.de.t, locale: "de", audience: "keyuser" },
      { interview: true },
    );
    expect(text).toContain("Element ohne verfügbaren Namen");
    // A lane without its drawn name reads without one (live run of 2026-11-17), never its id.
    expect(text).toContain("übernimmt eine Lane in");
    expect(text).not.toMatch(/einkauf|Lane_Einkauf|buyer|ohne verfügbaren Namen in/);
  });
  test("an ordinary row names an unnamed step without its id for readers who are not Experts", () => {
    const summary: ProposalChangeSummary = {
      count: 1,
      summaries: [
        {
          op: "removeStep",
          params: { process: "process:einkauf.sonderbedarf", step: "bestellen" },
        },
      ],
    };
    const options = { t: I18N.de.t, locale: "de" } as const;
    const plain = changeSummaryText(summary, { ...options, audience: "management" });
    expect(plain).toBe("Einen Schritt aus einkauf.sonderbedarf entfernen");
    expect(changeSummaryText(summary, { ...options, audience: "expert" })).toBe(
      "Schritt bestellen aus einkauf.sonderbedarf entfernen",
    );
  });
});
