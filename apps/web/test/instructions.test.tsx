// „Anleitungen“ (#560): the documents by process, found by name, department and role, what the address and the
// browser remember, and the same documents in Mein Bereich, on a role's and on a system's page.
import { compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import {
  instructionChoices,
  instructionGroups,
  searchedDocuments,
} from "../src/features/documents/instructions-data";
import { parseInstructionsSearch } from "../src/features/documents/instructions-search";
import { pasteInto, renderApp, session } from "./helpers";

const document = (id: string, name: string, more: string) =>
  `  document ${id} "${name}" {\n    ${more}\n  }\n`;
const instruction = 'kind work_instruction\n    url "https://dms.example/1"';
const files = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [
    "catalog/systems.c4v",
    `system lvs "Lagerverwaltung" {
  category wms
  module handgeraet "Handgerät" { }
}
system erp "ERP" {
  category erp
}
interface lvs_erp lvs -> erp "Bestände an das ERP" {
  protocol rest
}
`,
  ],
  [
    "catalog/documents.c4v",
    [
      'document neustart "LVS neu starten" { kind system_guide  url "https://dms.example/2"  describes lvs }',
      'document akku "Akku tauschen" { kind system_guide  url "https://dms.example/3"  describes lvs.handgeraet }',
      'document fehler "Übertragungsfehler" { kind system_guide  url "https://dms.example/4"  describes interface lvs_erp }',
      'document regeln "Regeln für Passwörter" { kind system_guide  url "https://dms.example/5" }',
    ].join("\n"),
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  role lagerist "Lagerist/in"
  role leiter "Lagerleitung"
  process annehmen "Ware annehmen" {
    step scannen "Lieferschein scannen" { role lagerist  system lvs }
    step buchen "Wareneingang buchen" { role leiter  system erp }
  }
  process alt "Ware auf Papier annehmen" {
    properties { lifecycle "end_of_life" }
    step a "A" { manual }
  }
${document("scan", "Lieferschein scannen", `${instruction}\n    describes annehmen step "scannen"`)}${document("buchung", "Ablauf Ärmellager", `${instruction}\n    describes annehmen`)}${document("test", "Testfall Mindermenge", 'kind test_case\n    url "https://dms.example/6"\n    describes annehmen step "scannen"\n    describes annehmen step "buchen"')}${document("papier", "Papierformular", `${instruction}\n    describes alt`)}${document("ordnung", "Hausordnung", instruction)}}
`,
  ],
  [
    "departments/zoll/zoll.c4v",
    `department zoll "Zoll" {
  partOf lager
  role zoellner "Zollbeauftragte/r"
  process verzollen "Verzollen" { step pruefen "Prüfen" { role zoellner } }
${document("zollpapiere", "Zollpapiere", `${instruction}\n    describes verzollen step "pruefen"`)}}
`,
  ],
  [
    "departments/einkauf/einkauf.c4v",
    `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  role leiter "Lagerleitung"
  process bestellen "Bestellen" { step anlegen "Anlegen" { role einkaeufer  system erp } }
  process freigeben "Freigeben" { step pruefen "Prüfen" { role leiter  system erp } }
${document("bestellung", "Bestellung anlegen", `${instruction}\n    describes bestellen step "anlegen"`)}${document("regeln", "Einkaufsregeln", `${instruction}\n    describes freigeben`)}}
`,
  ],
]);
const result = await compile(files, [documentFileOf("departments/lager/unbenutzt.md", "x\n")]);
const workspace = { result, files, commit: "1".repeat(40) };
const errors = result.diagnostics.filter(({ severity }) => severity === "error");

type Filter = Parameters<typeof instructionGroups>[1];
const names = (filter: Partial<Filter> = {}) =>
  instructionGroups(result, { list: "instructions", ...filter } as Filter, "de").map(
    ({ name, documents }) => [name ?? "-", ...documents.map((one) => one.document.name)],
  );

test("the fixture has no error", () => {
  expect(errors).toEqual([]);
});

describe("the groups", () => {
  test("by process and by name, archived processes behind, documents of none last", () => {
    expect(names()).toEqual([
      ["Bestellen", "Bestellung anlegen"],
      ["Freigeben", "Einkaufsregeln"],
      ["Verzollen", "Zollpapiere"],
      ["Ware annehmen", "Ablauf Ärmellager", "Lieferschein scannen"],
      ["Ware auf Papier annehmen", "Papierformular"],
      ["-", "Hausordnung"],
    ]);
  });

  test("a department with the ones below it, and what a role performs, the whole process included", () => {
    expect(names({ department: "org:zoll" })).toEqual([["Verzollen", "Zollpapiere"]]);
    expect(names({ department: "org:lager" }).map(([name]) => name)).toEqual([
      "Verzollen",
      "Ware annehmen",
      "Ware auf Papier annehmen",
      "-",
    ]);
    expect(names({ role: "role:lager.lagerist" })).toEqual([
      ["Ware annehmen", "Ablauf Ärmellager", "Lieferschein scannen"],
    ]);
    expect(names({ role: "role:lager.leiter" })).toEqual([["Ware annehmen", "Ablauf Ärmellager"]]);
    expect(instructionChoices(result, { list: "instructions", department: "org:zoll" })).toEqual({
      departments: ["org:einkauf", "org:lager", "org:zoll"],
      roles: ["role:zoll.zoellner"],
    });
  });

  test("the search reads the names of documents, processes and steps, without accents or case", () => {
    expect(names({ query: "armel" })).toEqual([["Ware annehmen", "Ablauf Ärmellager"]]);
    expect(names({ query: "ware scannen" })).toEqual([["Ware annehmen", "Lieferschein scannen"]]);
    expect(names({ query: "gibt es nicht" })).toEqual([]);
  });

  test("test cases and guides to systems are lists of their own", () => {
    expect(names({ list: "tests" })).toEqual([["Ware annehmen", "Testfall Mindermenge"]]);
    expect(names({ list: "systems", department: "org:einkauf" })).toEqual([
      ["Bestände an das ERP", "Übertragungsfehler"],
      ["Handgerät", "Akku tauschen"],
      ["Lagerverwaltung", "LVS neu starten"],
      ["-", "Regeln für Passwörter"],
    ]);
  });
});

test("the texts that are searched: of the department and the role from every list, and every guide to a system", () => {
  const guides = ["akku", "fehler", "neustart", "regeln"].map((id) => `document:${id}`);
  const searched = (filter: Parameters<typeof searchedDocuments>[1]) =>
    searchedDocuments(result, filter)?.toSorted();
  const withGuides = (...ids: string[]) =>
    [...guides, ...ids.map((id) => `document:${id}`)].toSorted();
  expect(searched({})).toBeUndefined();
  expect(searched({ department: "org:einkauf" })).toEqual(
    withGuides("einkauf.bestellung", "einkauf.regeln"),
  );
  // With the departments below it.
  expect(searched({ department: "org:lager" })).toEqual(
    withGuides(
      ...["buchung", "ordnung", "papier", "scan", "test"].map((id) => `lager.${id}`),
      "zoll.zollpapiere",
    ),
  );
  expect(searched({ role: "role:lager.lagerist" })).toEqual(
    withGuides("lager.buchung", "lager.scan", "lager.test"),
  );
  expect(searched({ department: "org:zoll", role: "role:zoll.zoellner" })).toEqual(
    withGuides("zoll.zollpapiere"),
  );
  // A role of another department performs nothing here.
  expect(searched({ department: "org:zoll", role: "role:lager.lagerist" })).toEqual(guides);
});

test("an address that holds nonsense is no filter", () => {
  expect(parseInstructionsSearch({ department: "x", role: "org:lager", list: "alles" })).toEqual({
    department: undefined,
    role: undefined,
    list: undefined,
  });
});

describe("the page", () => {
  beforeEach(() => localStorage.clear());
  const open = (url: string) => renderApp({ url, session: session({ role: "viewer" }), workspace });
  const typed = (router: Awaited<ReturnType<typeof open>>["router"]) =>
    router.state.location.state.instructionsQuery;
  const groups = () =>
    screen
      .getAllByRole("region")
      .map((region) => region.getAttribute("aria-label"))
      .filter(Boolean);

  test("is one click from the landscape, a document one more", async () => {
    const { user, router } = await open("/r/main/landscape");
    const nav = within(screen.getByRole("navigation", { name: "Hauptnavigation" }));
    await user.click(nav.getByRole("link", { name: "Anleitungen" }));
    await user.click(await screen.findByRole("link", { name: "Lieferschein scannen" }));
    await screen.findByRole("heading", { level: 1, name: /Lieferschein scannen/ });
    expect(decodeURIComponent(router.state.location.pathname)).toBe(
      "/r/main/e/documents/document:lager.scan",
    );
    // The document belongs to „Anleitungen“, also in the sidebar.
    expect(nav.getByRole("link", { name: "Anleitungen" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(nav.getByRole("link", { name: "Architektur" }).getAttribute("aria-current")).toBeNull();
  });

  test("the address carries the choice, the browser remembers it, and an address that names one wins", async () => {
    const { user, router, unmount } = await open("/r/main/instructions");
    await user.selectOptions(await screen.findByLabelText("Abteilung"), "Lager");
    await user.selectOptions(screen.getByLabelText("Rolle"), "Lagerist/in");
    expect(router.state.location.search).toMatchObject({
      department: "org:lager",
      role: "role:lager.lagerist",
    });
    expect(groups()).toEqual(["Ware annehmen"]);
    unmount();

    const again = await open("/r/main/instructions");
    await waitFor(() =>
      expect(again.router.state.location.search).toMatchObject({ role: "role:lager.lagerist" }),
    );
    expect(groups()).toEqual(["Ware annehmen"]);
    again.unmount();

    const linked = await open("/r/main/instructions?department=org%3Aeinkauf");
    await screen.findByRole("link", { name: "Bestellung anlegen" });
    expect(groups()).toEqual(["Bestellen", "Freigeben"]);
    // Another department drops the role; everything again forgets the choice.
    await linked.user.selectOptions(screen.getByLabelText("Abteilung"), "");
    expect(groups()).toHaveLength(6);
    linked.unmount();
    await open("/r/main/instructions");
    await screen.findByRole("link", { name: "Hausordnung" });
    expect(groups()).toHaveLength(6);
  });

  test("what is chosen keeps its name on a list where it has no document", async () => {
    const { user } = await open(
      "/r/main/instructions?department=org%3Aeinkauf&role=role%3Aeinkauf.leiter",
    );
    await user.click(await screen.findByRole("button", { name: "Testfälle (1)" }));
    const chosen = (label: string) =>
      (screen.getByLabelText(label) as HTMLSelectElement).selectedOptions[0]?.textContent;
    expect([chosen("Abteilung"), chosen("Rolle")]).toEqual(["Einkauf", "Lagerleitung"]);
  });

  test("roles of one name are told apart by their department", async () => {
    await open("/r/main/instructions");
    const select = within(await screen.findByLabelText("Rolle"));
    expect(select.getAllByRole("option").map((one) => one.textContent)).toEqual([
      "Alle Rollen",
      "Einkäufer/in",
      "Lagerist/in",
      "Lagerleitung · Einkauf",
      "Lagerleitung · Lager",
      "Zollbeauftragte/r",
    ]);
  });

  test("the sidebar's entry starts again, the search field included", async () => {
    const { user, router } = await open("/r/main/instructions");
    await pasteInto(user, await screen.findByRole("searchbox"), "zoll");
    const field = await screen.findByRole<HTMLInputElement>("searchbox", {
      name: /Wort im Text/,
    });
    expect(groups()).toEqual(["Verzollen"]);
    const nav = within(screen.getByRole("navigation", { name: "Hauptnavigation" }));
    await user.click(nav.getByRole("link", { name: "Anleitungen" }));
    await waitFor(() => expect(field.value).toBe(""));
    expect(router.state.location.search).toEqual({});
    expect(groups()).toHaveLength(6);
    // What is typed letter by letter stays as typed.
    await user.type(field, "zoll");
    await waitFor(() => expect(typed(router)).toBe("zoll"));
    expect(field.value).toBe("zoll");
  });

  test("searches while typing and says when nothing fits", async () => {
    const { user, router } = await open("/r/main/instructions");
    const field = await screen.findByRole("searchbox", { name: /Wort im Text/ });
    await pasteInto(user, field, "zoll");
    expect(groups()).toEqual(["Verzollen"]);
    expect(screen.getByRole("status").textContent).toMatch(/^1 Dokument · /);
    expect(typed(router)).toBe("zoll");
    // No address holds the words: a server and its proxy log addresses.
    expect(router.state.location.href).toBe("/r/main/instructions");
    await pasteInto(user, field, "xyz");
    expect(await screen.findByText(/Kein Dokument passt/)).toBeDefined();
  });

  test("test cases and system guides are one click, those without department and role", async () => {
    const { user } = await open("/r/main/instructions");
    await user.click(await screen.findByRole("button", { name: "Testfälle (1)" }));
    expect(screen.getByRole("link", { name: "Testfall Mindermenge" })).toBeDefined();
    expect(screen.getByText("Schritte: Lieferschein scannen, Wareneingang buchen")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Zu Systemen (4)" }));
    expect(groups()).toContain("Die Systeme insgesamt");
    expect(screen.queryByLabelText("Abteilung")).toBeNull();
  });
});

describe("the same documents elsewhere", () => {
  const open = (url: string) => renderApp({ url, session: session({ role: "viewer" }), workspace });

  test("Mein Bereich lists the department's own by process, with a link to all of them", async () => {
    await open("/r/main/my-area?department=org%3Alager");
    const card = within(await screen.findByRole("region", { name: "Unsere Anleitungen" }));
    expect(card.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual([
      "Ware annehmen",
      "Ware auf Papier annehmen",
      "Ohne Prozess",
    ]);
    expect(
      card.getByText("Testfall · Schritte: Lieferschein scannen, Wareneingang buchen"),
    ).toBeDefined();
    expect(card.queryByRole("link", { name: "Zollpapiere" })).toBeNull();
    const all = card.getByRole("link", { name: "Alle Anleitungen der Abteilung" });
    expect(decodeURIComponent(all.getAttribute("href") ?? "")).toBe(
      "/r/main/instructions?department=org:lager",
    );
  });

  test("a finding about a document leads to it", async () => {
    await open("/r/main/my-area?department=org%3Alager");
    const findings = within(await screen.findByRole("region", { name: "Zu prüfen" }));
    const link = findings.getByRole("link", { name: "Dokument öffnen" });
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toBe(
      "/r/main/e/documents/document:lager.papier",
    );
  });

  test("from a step the guides to its system are one click away, on the system's page", async () => {
    const { user } = await open("/r/main/process/annehmen");
    const step = within(await screen.findByRole("region", { name: "Schritt-Details" }));
    await user.click(step.getByRole("link", { name: "Lagerverwaltung" }));
    expect(await screen.findByRole("link", { name: "LVS neu starten" })).toBeDefined();
  });

  test.each([
    ["role:lager.leiter", ["Ablauf Ärmellager", "Testfall Mindermenge"]],
    ["element:lvs", ["Akku tauschen", "LVS neu starten"]],
    ["element:lvs.handgeraet", ["Akku tauschen", "LVS neu starten"]],
    ["interface:lvs_erp", ["Übertragungsfehler"]],
  ])("the page of %s", async (key, expected) => {
    await open(`/r/main/e/${encodeURIComponent(key)}`);
    await screen.findByRole("link", { name: expected[0] });
    // Of a system or module they stand in „Wissen“, of everything else among the details.
    const about = window.document.querySelector<HTMLElement>("[data-system-documents]");
    const shown = (about === null ? screen : within(about))
      .getAllByRole("link")
      .filter((link) =>
        /\/e\/(documents\/)?document:/.test(decodeURIComponent(link.getAttribute("href") ?? "")),
      )
      .map((link) => link.textContent ?? "");
    expect(shown.toSorted()).toEqual(expected.toSorted());
  });
});
