// „Betroffene Dokumente“ (#574): the page with its reasons, states, numbers, filters and export, the places it opens from, and
// the documents of the steps on a system's page. What is listed and how far it is: `packages/model` and the server's tests.
import type { AffectedDocumentsResponse, RefInfo } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test } from "vitest";
import { NARROW_NAVIGATION_QUERY } from "../src/components/shell/use-narrow-navigation";
import {
  affectedComparison,
  affectedCsvRows,
  affectedRows,
  parseAffectedDocumentsSearch,
  testCasesText,
  untestedStepsText,
} from "../src/features/documents/affected-documents";
import { createI18n } from "../src/i18n";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";

const COMMIT = "4d2882ba4f8cc7f7c056a168adf69de1b942039c";
const FROM = "a".repeat(40);
const SCENARIO = "scenario/neues-erp";
const texts = new Map([
  ["departments/einkauf/bestellen.md", "Im neuen ERP.\n"],
  ["departments/einkauf/pruefung.md", "Prüfen.\n"],
  ["catalog/stoerungen.md", "Neu starten.\n"],
]);
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "catalog/systems.c4v",
    'system erp "ERP" {\n  category erp\n  module mm "Materialwirtschaft"\n}\nsystem dms "DMS" {\n  category other\n}\n',
  ],
  [
    "catalog/documents.c4v",
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  ],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  process p2p "Purchase-to-Pay" {
    step bestellen "Bestellung anlegen" { system erp.mm }
    step pruefen "Bestellung prüfen" { system erp }
  }
  document bestellen "Bestellen im ERP" {
    kind work_instruction
    file "bestellen.md"
    describes p2p step "bestellen"
  }
  document pruefung "Prüfung" {
    kind test_case
    file "pruefung.md"
    describes p2p step "pruefen"
  }
}
department lager "Lager" {
  process einlagern "Einlagern" {
    step buchen "Buchen" { manual }
  }
}
`,
  ],
]);
const result = await compile(
  files,
  [...texts].map(([path, text]) => documentFileOf(path, text)),
);

const P2P = { target: "process:p2p", name: "Purchase-to-Pay" } as const;
const ANSWER: AffectedDocumentsResponse = {
  from: FROM,
  fromCommittedAt: "2026-12-01T08:00:00.000Z",
  commit: COMMIT,
  documents: [
    {
      document: "document:einkauf.bestellen",
      name: "Bestellen im ERP",
      documentKind: "work_instruction",
      department: "org:einkauf",
      departmentName: "Einkauf",
      places: [{ ...P2P, step: "bestellen", stepName: "Bestellung anlegen" }],
      reasons: [
        { reason: "text" },
        { reason: "base-text", document: "document:einkauf.anlegen" },
        {
          reason: "facts",
          changes: [
            {
              target: "process:p2p",
              step: "bestellen",
              gone: false,
              parts: [
                {
                  step: "bestellen",
                  name: "Bestellung anlegen",
                  state: "changed",
                  facts: [
                    {
                      fact: "system",
                      before: [{ fact: "system", key: "element:alt", name: "Altes ERP" }],
                      after: [{ fact: "system", key: "element:erp", name: "ERP" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      state: "ready",
      proposal: null,
    },
    {
      document: "document:einkauf.pruefung",
      name: "Prüfung",
      documentKind: "test_case",
      department: "org:einkauf",
      departmentName: "Einkauf",
      places: [{ ...P2P, step: "pruefen", stepName: "Bestellung prüfen" }],
      reasons: [{ reason: "text" }],
      state: "waiting",
      proposal: 12,
    },
    {
      document: "document:stoerungen",
      name: "Störungen",
      documentKind: "system_guide",
      places: [{ target: "element:erp", name: "ERP" }],
      reasons: [{ reason: "element", target: "element:erp", name: "ERP" }],
      state: "step-changed",
      proposal: null,
    },
    {
      document: "document:telefax.alt",
      name: "Faxen",
      documentKind: "work_instruction",
      department: "org:telefax",
      departmentName: "Telefaxstelle",
      places: [P2P],
      reasons: [{ reason: "removed" }],
      state: null,
      proposal: null,
    },
  ],
  processes: [
    {
      process: "process:einlagern",
      name: "Einlagern",
      department: "org:lager",
      change: "added",
      instructionMissing: true,
      reviewStatus: null,
      testCases: [],
    },
    {
      process: "process:p2p",
      name: "Purchase-to-Pay",
      department: "org:einkauf",
      change: "changed",
      instructionMissing: false,
      reviewStatus: "approved",
      testCases: [{ document: "document:einkauf.pruefung", name: "Prüfung", state: "waiting" }],
    },
  ],
};

const AT = { commit: COMMIT, committedAt: ANSWER.fromCommittedAt, author: "Eva" };
const PROPOSAL_REFS: RefInfo[] = [
  { name: "main", kind: "main", ...AT },
  {
    name: "proposal/12",
    kind: "proposal",
    proposal: { number: 12, title: "Neuer Text" },
    ...AT,
  },
];

async function open(
  url: string,
  options: { answer?: AffectedDocumentsResponse; audience?: "expert"; aiDrafts?: true } = {},
) {
  const asked: string[] = [];
  const list = { fails: false };
  const rendered = await renderApp({
    url,
    session: session({
      role: options.audience === undefined ? "keyuser" : "expert",
      departments: ["org:einkauf"],
      ...(options.aiDrafts === undefined
        ? {}
        : { aiUses: { documentDrafts: true, processDrafts: false } }),
    }),
    workspace: { result, files, commit: COMMIT, documents: texts },
    ...(url.includes("proposal") ? { refs: PROPOSAL_REFS } : {}),
    routes: async ({ url: requested }: ApiRequest) => {
      const { pathname, searchParams } = new URL(requested, "http://localhost");
      if (pathname === "/api/v1/proposals/12") {
        return json(404, { code: "proposal_not_found", message: "" });
      }
      if (pathname === "/api/v1/compare/documents") {
        if (list.fails) return apiErrorResponse(500, "internal_error");
        asked.push(["base", "head", "mode"].map((name) => searchParams.get(name)).join(" "));
        return json(200, options.answer ?? ANSWER);
      }
      const document = /\/refs\/([^/]+)\/documents\/(document[^/]+)$/.exec(pathname);
      if (document !== null) {
        const main = document[1] === "main";
        return json(200, {
          document: decodeURIComponent(document[2] as string),
          commit: COMMIT,
          text: main ? "Im CRM.\n" : "Im neuen ERP.\n",
          pictures: [],
          approval: null,
          target: null,
          basis: [],
          standing: {
            changes: [],
            confirmation: null,
            comparable: true,
            noKeyUser: false,
            confirm: null,
          },
        });
      }
      if (pathname.endsWith("/documents/states"))
        return json(200, { commit: COMMIT, documents: [] });
      return undefined;
    },
  });
  return { ...rendered, asked, list };
}
const PAGE = `/r/${encodeURIComponent(SCENARIO)}/instructions/changes`;
const rows = () =>
  [...document.querySelectorAll("tr[data-affected]")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent),
  );
const loaded = () => screen.findByRole("table", { name: "Betroffene Dokumente" });

describe("the page", () => {
  test("names each document with its state and reasons, first what is to be done, last what is gone", async () => {
    const { asked } = await open(PAGE);
    await loaded();
    expect(asked).toEqual([`main ${SCENARIO} fork`]);
    expect(rows()).toEqual([
      [
        "Keine Arbeitsanweisung",
        "Fehlt",
        "Der Prozess ist neu und steht auf einem Wertstrom.",
        "Einlagern",
        "",
        "Lager",
        "Arbeitsanweisung",
      ],
      [
        "Störungen",
        "System seither geändert",
        "ERP wurde geändert.",
        "ERP",
        "",
        "",
        "Systemanleitung",
      ],
      [
        "Prüfung",
        "Wartet auf FreigabeVorschlag 12",
        "Der Text wurde geändert.",
        "Purchase-to-Pay",
        "Bestellung prüfen",
        "Einkauf",
        "Testfall",
      ],
      [
        "Bestellen im ERP",
        "Fertig",
        "Der Text wurde geändert.Der Text wurde inzwischen auch auf main geändert.Bestellung anlegen – System: vorher Altes ERP, jetzt ERPTexte vergleichen",
        "Purchase-to-Pay",
        "Bestellung anlegen",
        "Einkauf",
        "Arbeitsanweisung",
      ],
      [
        "Faxen",
        "–",
        "Das Dokument wurde entfernt.",
        "Purchase-to-Pay",
        "",
        // The change removed the department too: its name comes with the document.
        "Telefaxstelle",
        "Arbeitsanweisung",
      ],
    ]);
    expect(document.querySelector("[data-count]")?.textContent).toBe(
      "1 fehlt · bei 1 Schritt oder System seither geändert · 1 wartet auf Freigabe · 1 fertig · 1 entfernt",
    );
    // What is gone can still be read where it was.
    expect(screen.getByRole("link", { name: "Faxen" }).getAttribute("href")).toBe(
      `/r/${FROM}/e/documents/document%3Atelefax.alt`,
    );
    expect(screen.queryByText("document:einkauf.bestellen")).toBeNull();
    const processes = within(screen.getByRole("table", { name: "Geänderte Prozesse" }));
    expect(processes.getAllByRole("row").map((row) => row.textContent)).toEqual([
      "ProzessAbteilungÄnderungTestfälleStatus",
      "EinlagernLagerNeukein Testfallohne Status",
      "Purchase-to-PayEinkaufGeändert1 Testfall, noch nicht fertig1 Schritt ohne TestfallAbgestimmt",
    ]);
  });

  test("„Testfälle entwerfen“ stands beside the processes of the own department once it is switched on", async () => {
    await open(PAGE, { aiDrafts: true });
    await loaded();
    const links = screen.getAllByRole("link", { name: /^Testfälle entwerfen/ });
    // Not beside „Einlagern“, which another department answers for.
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      [
        "Testfälle entwerfen: Purchase-to-Pay",
        `/r/${encodeURIComponent(SCENARIO)}/instructions/test-cases?process=process%3Ap2p`,
      ],
    ]);
  });

  test("on a narrow screen the state and the reason stand below the name", async () => {
    const wide = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({
      matches: query === NARROW_NAVIGATION_QUERY,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof matchMedia;
    onTestFinished(() => {
      globalThis.matchMedia = wide;
    });
    await open(PAGE);
    await loaded();
    expect(rows()[1]).toEqual([
      "StörungenSystem seither geändertERP wurde geändert.",
      "ERP",
      "",
      "",
      "Systemanleitung",
    ]);
  });

  test("the department and the kind in the address narrow the rows, the numbers and the processes", async () => {
    const { router } = await open(`${PAGE}?department=org%3Aeinkauf&kind=test_case`);
    await loaded();
    expect(rows().map(([name]) => name)).toEqual(["Prüfung"]);
    expect(document.querySelector("[data-count]")?.textContent).toBe("1 wartet auf Freigabe");
    expect(
      [...document.querySelectorAll("[data-affected-process]")].map((row) =>
        row.getAttribute("data-affected-process"),
      ),
    ).toEqual(["process:p2p"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Art" }), {
      target: { value: "system_guide" },
    });
    const reset = await screen.findByRole("button", { name: "Filter zurücksetzen" });
    fireEvent.click(reset);
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(router.state.location.search).toEqual({});
  });

  test("on main it asks what to compare with, and a chosen version is asked for directly", async () => {
    const first = await open("/r/main/instructions/changes");
    expect(
      await screen.findByText(/Wählen Sie, womit dieser Stand verglichen wird/),
    ).not.toBeNull();
    expect(first.asked).toEqual([]);
    first.unmount();
    const { asked } = await open(`/r/main/instructions/changes?compare=${"b".repeat(40)}`);
    await loaded();
    expect(asked).toEqual([`${"b".repeat(40)} main direct`]);
  });

  test("a change that touches nothing", async () => {
    await open(PAGE, { answer: { ...ANSWER, documents: [], processes: [] } });
    expect(await screen.findByText("Die Änderung betrifft kein Dokument.")).not.toBeNull();
  });

  test("„Texte vergleichen“ shows main's text beside the scenario's", async () => {
    await open(PAGE);
    await loaded();
    fireEvent.click(
      screen.getByRole("button", { name: "Texte von „Bestellen im ERP“ vergleichen" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Vergleich mit main" }));
    expect(await dialog.findByText("Im CRM.")).not.toBeNull();
    expect(dialog.getByText("Im neuen ERP.")).not.toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("says what each state in the list means", async () => {
    await open(PAGE);
    await loaded();
    const legend = screen.getByText("Was der Stand bedeutet").closest("details") as HTMLElement;
    expect([...legend.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "Fehlt",
      // As the table calls it: here it is a system's guide.
      "System seither geändert",
      "Wartet auf Freigabe",
      "Fertig",
    ]);
  });

  test("a list that could not be read again is still shown, and says that it may be old", async () => {
    const { user, queryClient, list } = await open(PAGE);
    await loaded();
    list.fails = true;
    await act(() => queryClient.invalidateQueries({ queryKey: ["ref", SCENARIO] }));
    expect(await screen.findByText("Die Liste ist vielleicht nicht mehr aktuell.")).toBeTruthy();
    expect(rows()).toHaveLength(5);
    list.fails = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await waitFor(() => expect(screen.queryByText(/vielleicht nicht mehr aktuell/)).toBeNull());
  });

  test("a proposal that cannot be read is said so, and nobody is asked what to compare", async () => {
    await open("/r/proposal%2F12/instructions/changes");
    expect(await screen.findByText(/Die Liste konnte nicht geladen werden/)).not.toBeNull();
    expect(screen.queryByText(/Wählen Sie, womit/)).toBeNull();
  });

  test("technical names in Expert mode only", async () => {
    await open(PAGE, { audience: "expert" });
    await loaded();
    expect(screen.getByText("document:einkauf.bestellen")).not.toBeNull();
  });
});

describe("where it opens from", () => {
  const link = async () =>
    (await screen.findByRole("link", { name: "Betroffene Dokumente" })).getAttribute("href");

  test("Mein Bereich in a scenario, with the department filled in; not on main", async () => {
    const { unmount } = await open(`/r/${encodeURIComponent(SCENARIO)}/my-area`);
    expect(await link()).toBe(`${PAGE}?department=org%3Aeinkauf`);
    unmount();
    await open("/r/main/my-area");
    await screen.findByRole("heading", { level: 1, name: "Einkauf" });
    expect(screen.queryByRole("link", { name: "Betroffene Dokumente" })).toBeNull();
  });
});

test("the page of a system names the documents of its steps, also those in a module", async () => {
  const { unmount } = await open("/r/main/e/element%3Aerp");
  const title = "Anleitungen zu den Schritten in diesem System";
  const panel = within(await screen.findByRole("region", { name: title }));
  expect(panel.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Bestellen im ERPArbeitsanweisung · Schritt: Bestellung anlegen",
    "PrüfungTestfall · Schritt: Bestellung prüfen",
  ]);
  unmount();
  await open("/r/main/e/element%3Admst".replace("dmst", "dms"));
  await screen.findByRole("heading", { level: 1, name: "DMS" });
  expect(screen.queryByRole("region", { name: title })).toBeNull();
});

describe("the rules", () => {
  test("the address drops what it does not know", () => {
    expect(parseAffectedDocumentsSearch({ department: "org:lager", kind: "test_case" })).toEqual({
      department: "org:lager",
      kind: "test_case",
    });
    expect(parseAffectedDocumentsSearch({ department: "lager", kind: "brief" })).toEqual({
      department: undefined,
      kind: undefined,
    });
  });

  test("a proposal is compared with the branch it is for, unless the address names another", () => {
    expect(affectedComparison("proposal/7", undefined, SCENARIO)).toEqual({
      base: SCENARIO,
      mode: "fork",
    });
    expect(affectedComparison("proposal/7", "main", SCENARIO)).toEqual({
      base: "main",
      mode: "direct",
    });
    expect(affectedComparison("main", undefined, undefined)).toBeUndefined();
  });

  test("the export has the columns of the table, in both languages", async () => {
    const exported = async (locale: "de" | "en") => {
      const i18n = createI18n(locale);
      const t = i18n.t as unknown as Parameters<typeof affectedRows>[0];
      const compare = new Intl.Collator(locale).compare;
      const all = affectedRows(t, ANSWER, result.model, "main", compare);
      return affectedCsvRows(t, all);
    };
    const german = await exported("de");
    expect(german[0]).toEqual([
      "Dokument",
      "Stand",
      "Grund",
      "Prozess oder System",
      "Schritt",
      "Abteilung",
      "Art",
    ]);
    expect(german[4]).toEqual([
      "Bestellen im ERP",
      "Fertig",
      "Der Text wurde geändert.; Der Text wurde inzwischen auch auf main geändert.; Bestellung anlegen – System: vorher Altes ERP, jetzt ERP",
      "Purchase-to-Pay",
      "Bestellung anlegen",
      "Einkauf",
      "Arbeitsanweisung",
    ]);
    expect((await exported("en"))[1]?.slice(0, 2)).toEqual(["No work instruction", "Missing"]);
  });

  test("test cases in words", async () => {
    const i18n = createI18n("de");
    const t = i18n.t as unknown as Parameters<typeof testCasesText>[0];
    const [, process] = ANSWER.processes;
    const one = { document: "document:a", name: "A" } as const;
    const words = (...states: ("ready" | "elsewhere")[]) =>
      testCasesText(t, {
        ...(process as NonNullable<typeof process>),
        testCases: states.map((state) => ({ ...one, state })),
      });
    expect(words("ready", "ready")).toBe("2 Testfälle, alle fertig");
    // What is kept elsewhere cannot be judged, so it is not ready.
    expect(words("ready", "elsewhere")).toBe("2 Testfälle, davon 1 fertig");
  });

  test("steps without a test case are told only where the process has one", () => {
    const t = createI18n("de").t as unknown as Parameters<typeof testCasesText>[0];
    const [none, some] = ANSWER.processes as [
      AffectedDocumentsResponse["processes"][number],
      AffectedDocumentsResponse["processes"][number],
    ];
    expect(untestedStepsText(t, result, none)).toBeUndefined();
    expect(untestedStepsText(t, result, some)).toBe("1 Schritt ohne Testfall");
    // Every step has one: nothing to say.
    const covered = {
      ...result,
      model: {
        ...result.model,
        elements: {
          ...result.model.elements,
          "document:einkauf.bestellen": {
            ...result.model.elements["document:einkauf.bestellen"],
            documentKind: "test_case" as const,
          },
        },
      } as typeof result.model,
    };
    expect(untestedStepsText(t, covered, some)).toBeUndefined();
  });
});
