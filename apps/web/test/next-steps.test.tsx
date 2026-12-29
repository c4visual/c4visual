// „Was hilft als Nächstes?“ in the panel of the maturity badge (#727): the sentences, who gets which button, what is put aside, the goal in the
// address, and what is said when the server does not know how the instructions stand.
import type { UserPreferences } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { NextStep, OrgKey } from "@c4visual/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  isOneSentence,
  placeOf,
  readPutAside,
  reportsOf,
  writePutAside,
} from "../src/features/process-journey/next-steps-data";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { shown } from "./settle";

const DONE = 'business_owner "Leitung" review_status "approved"';
const process = (id: string, name: string, stage: string, more = DONE, step = "") =>
  `  process ${id} "${name}" { stage o2c.${stage} properties { ${more} } step a "A" { ${step || "manual"} } }`;
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster" {}
valueStream o2c "Order-to-Cash" { stage angebot "Angebot" stage auftrag "Auftrag" stage versand "Versand" stage faktura "Faktura" }
system erp "ERP" { category erp properties { lifecycle "phase_out" } }
system crm "CRM" { category crm }
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  role chef "Chefin" { count 1 }
  role innen "Innendienst"
${process("anfragen", "Anfragen", "angebot", DONE, "system crm role innen")}
${process("buchen", "Buchen", "auftrag", 'business_owner "Leitung" review_status "draft"', "system erp role chef")}
  document anfragen "Anfrage aufnehmen" { kind work_instruction describes anfragen file "documents/anfragen.md" }
}
`,
  ],
  [
    "departments/logistik/logistik.c4v",
    `department logistik "Logistik" {
${process("packen", "Packen", "versand", 'review_status "approved"')}
}
`,
  ],
  ["departments/vertrieb/documents/anfragen.md", "# Anfrage\n\nText\n"],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});
beforeEach(() => localStorage.clear());

const DOCUMENT = "document:vertrieb.anfragen";
function open(
  options: {
    role?: "viewer" | "keyuser" | "expert";
    department?: OrgKey;
    ref?: string;
    search?: string;
    audience?: UserPreferences["audience"];
    states?: "fails" | { state: string; changed?: boolean };
    reports?: readonly object[] | "fails";
    workspace?: { result: CompileResult; files: ReadonlyMap<string, string>; commit: string };
  } = {},
) {
  const { role = "expert", ref = "main", search = "", states = { state: "taken-over" } } = options;
  const asked: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | undefined => {
    asked.push(request);
    if (request.url.endsWith("/documents/states"))
      return states === "fails"
        ? apiErrorResponse(404, "ref_not_found")
        : json(200, {
            commit: "2".repeat(40),
            documents: [{ document: DOCUMENT, changed: false, ...states }],
          });
    if (request.url.endsWith("/reader-reports/open") && options.reports === "fails")
      return apiErrorResponse(404, "ref_not_found");
    if (request.url.endsWith("/reader-reports/open"))
      return json(200, {
        ...{ accepts: true, help: { text: null, link: null } },
        open: options.reports ?? [],
      });
    return undefined;
  };
  return renderApp({
    url: `/r/${ref}/process?${search}`,
    session: session({ role, departments: [options.department ?? "org:vertrieb"] }),
    workspace: options.workspace ?? { result, files: FILES, commit: "2".repeat(40) },
    ...(options.audience === undefined ? {} : { preferences: { audience: options.audience } }),
    routes,
  });
}
/** Opens the panel with the badge, unless the address has. */
async function section(app: Awaited<ReturnType<typeof open>>) {
  const badge = await shown(() => document.querySelector<HTMLElement>("[data-maturity-badge]"));
  if (badge.getAttribute("aria-expanded") !== "true") await app.user.click(badge);
  await shown(() => document.querySelector("[data-next-steps] details"));
  return document.querySelector("[data-next-steps]") as HTMLElement;
}
const stepsIn = (element: HTMLElement) =>
  [...element.querySelectorAll<HTMLElement>("[data-next-step]")].map((one) => [
    one.dataset.nextStep,
    one.dataset.nextStepOf,
  ]);

test("three steps along the flow, each with who, what for, and the way there", async () => {
  const element = await section(await open());
  expect(stepsIn(element)).toEqual([
    ["approveInstruction", "process:anfragen"],
    ["agree", "process:buchen"],
    ["nameResponsible", "process:packen"],
  ]);
  for (const text of [
    "Vertrieb gibt die Anleitung „Anfrage aufnehmen“ frei. Dann kann sich jeder, der vertritt, darauf verlassen.",
    "Vertrieb stimmt „Buchen“ ab.",
    "Logistik gibt an, wer für „Packen“ verantwortlich ist.",
  ])
    expect(element.textContent).toContain(text);
  const links = within(element).getAllByRole("link");
  const hrefs = links.map((link) => link.getAttribute("href"));
  expect(hrefs).toContain(`/r/main/e/documents/${encodeURIComponent(DOCUMENT)}`);
  expect(hrefs).toContain("/r/main/process/buchen");
  // Never a promise of hours, money or a share.
  expect(element.textContent).not.toMatch(/%|Stunden|€/);
});

test("the owner is stated right here", async () => {
  const app = await open();
  const element = await section(app);
  await app.user.click(within(element).getByRole("button", { name: "Angeben: Packen" }));
  expect(
    await screen.findByRole("dialog", { name: "Wer ist fachlich verantwortlich?" }),
  ).toBeTruthy();
});

/** The cells of a process after its name: the state of a check, or how many a reason holds for. */
const cellsOf = (element: HTMLElement, key: string) =>
  [...element.querySelectorAll<HTMLTableCellElement>(`[data-standing="${key}"] th ~ td`)].map(
    (cell) => cell.dataset.check ?? `${cell.colSpan} × ${cell.textContent}`,
  );

test("the table: a row per process with six checks, and one for a stage without any", async () => {
  const app = await open();
  const element = await section(app);
  await app.user.click(within(element).getByText("Wo die Prozesse stehen"));
  expect(cellsOf(element, "process:anfragen")).toEqual(["met", "met", "met", "met", "open", "met"]);
  // Nothing to approve and nothing to check again are one matter, with its reason.
  expect(cellsOf(element, "process:buchen")).toEqual([
    ...["met", "met", "open", "open"],
    "2 × Noch keine Anleitung",
  ]);
  // Met is the tick with its word for screen readers, open the word itself.
  const drawn = element.querySelectorAll('[data-standing="process:anfragen"] th ~ td');
  const [met, unmet] = [drawn[0], drawn[4]];
  expect([met?.textContent, met?.querySelector(".sr-only")?.textContent]).toEqual([
    "erfüllt",
    "erfüllt",
  ]);
  expect([unmet?.textContent, unmet?.querySelector(".sr-only")]).toEqual(["offen", null]);
  expect(element.querySelector('[data-standing="stage:o2c.faktura"]')?.textContent).toContain(
    "Noch kein Prozess",
  );
  expect(within(element).getAllByRole("columnheader")).toHaveLength(8);
});

describe("who gets a button", () => {
  test("a KeyUser for the own department; for another one it says who can", async () => {
    const element = await section(await open({ role: "keyuser" }));
    expect(
      within(element).getByRole("link", { name: "Anleitung öffnen: Anfrage aufnehmen" }),
    ).toBeTruthy();
    expect(within(element).queryByRole("button", { name: "Angeben: Packen" })).toBeNull();
    expect(element.textContent).toContain("Das können die Key-User von Logistik oder ein Experte.");
  });

  test("only the department's own people can approve; an Expert of another one reads who", async () => {
    const element = await section(await open({ role: "expert", department: "org:logistik" }));
    expect(within(element).queryByRole("link", { name: /^Anleitung öffnen/ })).toBeNull();
    expect(element.textContent).toContain("Freigeben können die Key-User von Vertrieb.");
  });

  test("Management mode, a snapshot and a proposal: sentences and table, nothing to press", async () => {
    for (const options of [
      { audience: "management" },
      { ref: "snapshot%2F2026-q4" },
      { ref: "proposal%2F7" },
    ] as const) {
      const app = await open(options);
      const element = await section(app);
      expect(stepsIn(element)).toHaveLength(3);
      expect(within(element).queryAllByRole("button")).toEqual([]);
      expect(element.textContent).not.toContain("Zurückstellen");
      expect(element.textContent).not.toContain("Das können");
      app.unmount();
    }
  });
});

describe("putting a step aside", () => {
  test("the next takes its place, it stays so after a reload, and all can come back", async () => {
    const first = await open();
    let element = await section(first);
    await first.user.click(
      within(element).getByRole("button", { name: "Zurückstellen: Anfrage aufnehmen" }),
    );
    const now = [
      ["agree", "process:buchen"],
      ["nameResponsible", "process:packen"],
      ["placeProcess", "stage:o2c.faktura"],
    ];
    await waitFor(() => expect(stepsIn(element)).toEqual(now));
    expect(element.textContent).toContain(
      "1 Schritt zurückgestellt, nur für Sie in diesem Browser.",
    );
    first.unmount();
    const again = await open();
    element = await section(again);
    expect(stepsIn(element)).toEqual(now);
    await again.user.click(within(element).getByRole("button", { name: "Wieder zeigen" }));
    await waitFor(() =>
      expect(stepsIn(element)[0]).toEqual(["approveInstruction", "process:anfragen"]),
    );
    expect(
      localStorage.getItem(`c4v.nextSteps.putAside.${session({ role: "expert" }).user.id}`),
    ).toBeNull();
  });

  test("is kept per person, value stream and version, and nothing odd in the browser breaks it", () => {
    const [here, there] = [placeOf("main", "valueStream:a"), placeOf("main", "valueStream:b")];
    writePutAside("a", here, ["1"]);
    writePutAside("a", there, ["2"]);
    expect([readPutAside("a", here), readPutAside("a", there), readPutAside("b", here)]).toEqual([
      ["1"],
      ["2"],
      [],
    ]);
    // „Wieder zeigen“ of one leaves the other.
    writePutAside("a", here, []);
    expect([readPutAside("a", here), readPutAside("a", there)]).toEqual([[], ["2"]]);
    for (let at = 0; at < 80; at++) writePutAside("a", `place ${at}`, ["x"]);
    expect(readPutAside("a", "place 79")).toEqual(["x"]);
    expect(readPutAside("a", there)).toEqual([]);
    for (const odd of ["{", "3", "[1]", `{"${here}":3}`, `{"${here}":[null]}`]) {
      localStorage.setItem("c4v.nextSteps.putAside.a", odd);
      expect(readPutAside("a", here), odd).toEqual([]);
    }
  });

  test("the focus goes to the heading, and what has happened is said", async () => {
    const app = await open();
    const element = await section(app);
    const heading = within(element).getByRole("heading", { name: "Was hilft als Nächstes?" });
    within(element).getByRole("button", { name: "Zurückstellen: Anfrage aufnehmen" }).focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(
      within(element).getByText("Zurückgestellt: Anfrage aufnehmen").getAttribute("role"),
    ).toBe("status");
    within(element).getByRole("button", { name: "Wieder zeigen" }).focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  test("a step that is settled is forgotten, so it is a new one when it comes up again", async () => {
    const user = session({ role: "expert" }).user.id;
    const place = placeOf("main", "valueStream:o2c");
    writePutAside(user, place, ["rework process:buchen of long ago"]);
    await section(await open());
    await waitFor(() => expect(readPutAside(user, place)).toEqual([]));
  });
});

describe("what it is about just now", () => {
  test("a system: those that are phased out come first in the list; the address keeps the choice", async () => {
    const app = await open();
    const element = await section(app);
    await app.user.selectOptions(within(element).getByLabelText("Worum geht es gerade?"), "system");
    const systems = await within(element).findByLabelText("Welches System?");
    expect([...systems.querySelectorAll("optgroup")].map((group) => group.label)).toEqual([
      "Läuft aus",
      "Weitere Systeme",
    ]);
    await app.user.selectOptions(systems, "erp");
    await waitFor(() => expect(stepsIn(element)[0]).toEqual(["agree", "process:buchen"]));
    expect(element.textContent).toContain("Steht weiter vorn, weil ein Schritt in ERP läuft.");
    expect(app.router.state.location.search).toMatchObject({ goal: "system", goalSystem: "erp" });
  });

  test("a link with single people opens the panel, and names the roles that do not say", async () => {
    const element = await section(await open({ search: "goal=people" }));
    expect(stepsIn(element)[0]).toEqual(["agree", "process:buchen"]);
    expect(element.textContent).toContain(
      "einer Rolle mit nur einer Person hängt: Chefin".slice(5),
    );
    expect(element.textContent).toContain(
      "Bei diesen Rollen ist nicht bekannt, wie viele Personen es sind: Innendienst.",
    );
  });
});

test("a report of a reader comes first, and leads to where the reports stand", async () => {
  const reports = [{ element: "process:buchen", step: "a", count: 2, latest: "2026-12-20" }];
  const element = await section(await open({ reports }));
  expect(stepsIn(element)[0]).toEqual(["reportOpen", "process:buchen"]);
  const link = within(element).getByRole("link", { name: "Hinweise ansehen: Buchen" });
  expect(link.getAttribute("href")).toBe("/r/main/process/buchen?rail=instructions");
});

test("how the instructions stand could not be loaded: that is said, and nothing counts as met", async () => {
  const element = await section(await open({ states: "fails" }));
  expect(element.textContent).toContain("Wie die Anleitungen stehen, ließ sich nicht laden.");
  expect(within(element).getByRole("button", { name: "Noch einmal laden" })).toBeTruthy();
  expect(stepsIn(element)[0]).toEqual(["agree", "process:buchen"]);
  expect(element.querySelector('[data-check="unknown"]')).not.toBeNull();
  expect(element.querySelector("[data-next-steps-met]")).toBeNull();
});

test("only the reports could not be loaded: the note says that, and not the instructions", async () => {
  const element = await section(await open({ states: { state: "approved" }, reports: "fails" }));
  expect(element.textContent).toContain(
    "Ob Hinweise von Lesern offen sind, ließ sich nicht laden.",
  );
  expect(element.textContent).not.toContain("Wie die Anleitungen stehen, ließ");
});

describe("with other companies", () => {
  const company = async (processes: string, stages: string) => {
    const files = new Map([
      [
        "c4visual.json",
        '{ "dslVersion": "0", "workInstructionWarnings": { "company": "never" } }\n',
      ],
      [
        "catalog/catalog.c4v",
        `company muster "Muster" {}\nvalueStream o2c "Order-to-Cash" { ${stages} }\n`,
      ],
      ["departments/vertrieb/vertrieb.c4v", `department vertrieb "Vertrieb" {\n${processes}\n}\n`],
    ]);
    return { result: await compile(files), files, commit: "4".repeat(40) };
  };

  test("reports that could not be loaded leave a process unknown, also without an instruction to judge", async () => {
    const workspace = await company(process("a", "Anfragen", "angebot"), 'stage angebot "Angebot"');
    const element = await section(await open({ workspace, reports: "fails" }));
    expect(element.querySelector("[data-next-steps-met]")).toBeNull();
    expect(element.querySelector('[data-check="unknown"]')).not.toBeNull();
    expect(within(element).getByRole("button", { name: "Noch einmal laden" })).toBeTruthy();
  });

  interface OneProcess {
    settings?: object;
    catalog?: string;
    status?: string;
    document?: string;
  }
  /** One process `a` with an instruction in another system, unless `document` says otherwise. */
  const oneProcess = async (more: OneProcess) => {
    const linked =
      '  document a "Anfrage" { kind work_instruction describes a url "https://dms.example/a" }';
    const files = new Map([
      ["c4visual.json", JSON.stringify({ dslVersion: "0", ...more.settings })],
      [
        "catalog/catalog.c4v",
        `${more.catalog ?? ""}company muster "Muster" {}\nvalueStream o2c "Order-to-Cash" { stage angebot "Angebot" }\n`,
      ],
      [
        "departments/vertrieb/vertrieb.c4v",
        `department vertrieb "Vertrieb" {\n${process("a", "Anfragen", "angebot", `business_owner "L" review_status "${more.status ?? "approved"}"`)}\n${more.document ?? linked}\n}\n`,
      ],
    ]);
    const compiled = await compile(files);
    expect(compiled.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    return { result: compiled, files, commit: "4".repeat(40) };
  };
  const REPORT = [{ element: "process:a", count: 1, latest: "2026-12-20" }];

  test.each<[string, number, OneProcess]>([
    ["Anleitung liegt in einem anderen System", 2, {}],
    ["Noch keine Anleitung", 2, { document: "" }],
    [
      "Anleitungen werden hier nicht geprüft",
      3,
      { document: "", settings: { workInstructionWarnings: { company: "never" } } },
    ],
  ])(
    "„%s“ stands once over the columns it holds for; an open report keeps its own cell",
    async (reason, span, more) => {
      const workspace = await oneProcess(more);
      const rest = [
        ...["met", "met", "met"],
        ...(span === 3 ? [] : [more.document === "" ? "open" : "met"]),
      ];
      const element = await section(await open({ workspace }));
      expect(cellsOf(element, "process:a")).toEqual([...rest, `${span} × ${reason}`]);
      // A joined cell names its row and every column it stands in, for those who hear the table.
      const joined = element.querySelector("[data-reason]") as HTMLElement;
      const names = joined
        .getAttribute("headers")
        ?.split(" ")
        .map((id) => document.getElementById(id)?.textContent);
      const columns = ["Anleitung vorhanden", "Anleitung freigegeben", "Passt noch"].slice(
        3 - span,
      );
      expect(names?.slice(1)).toEqual(columns);
      expect(names?.[0]).toContain("Anfragen");
      // Every row has a cell for each of the six checks, joined or not.
      for (const row of element.querySelectorAll<HTMLTableRowElement>("[data-standing]"))
        expect([...row.cells].reduce((sum, cell) => sum + cell.colSpan, 0)).toBe(8);

      cleanup();
      const reported = await section(await open({ workspace, reports: REPORT }));
      const joint = span === 2 ? "1" : "2";
      expect(cellsOf(reported, "process:a")).toEqual([...rest, `${joint} × ${reason}`, "open"]);
    },
  );

  test("a company with its own words for the status reads why „Abgestimmt“ is empty", async () => {
    const scale = 'propertyScale review_status "neu", "fertig"\n';
    const element = await section(
      await open({ workspace: await oneProcess({ catalog: scale, status: "fertig" }) }),
    );
    expect(cellsOf(element, "process:a")).toEqual([
      ...["met", "met", "1 × Eigene Statuswörter", "met"],
      "2 × Anleitung liegt in einem anderen System",
    ]);
    expect(element.textContent).toContain("Nichts mehr offen");
  });

  test("every check met: one sentence with what comes after, and a way to the test cases", async () => {
    const workspace = await company(process("a", "Anfragen", "angebot"), 'stage angebot "Angebot"');
    const element = await section(await open({ workspace }));
    const met = element.querySelector("[data-next-steps-met]") as HTMLElement;
    expect(met.textContent).toContain("ist noch etwas offen");
    expect(within(met).getByRole("link", { name: "Testfälle ansehen" }).getAttribute("href")).toBe(
      "/r/main/instructions?list=tests",
    );
    expect(element.textContent).toContain("Nichts mehr offen");
  });

  test("three times the same is one sentence with three buttons", async () => {
    const workspace = await company(
      ["a", "b", "c"]
        .map((id) => process(id, `Prozess ${id}`, "angebot", 'review_status "approved"'))
        .join("\n"),
      'stage angebot "Angebot"',
    );
    const element = await section(await open({ workspace }));
    expect(element.querySelectorAll("[data-next-step]")).toHaveLength(1);
    expect(element.textContent).toContain(
      "Vertrieb gibt bei drei Prozessen an, wer verantwortlich ist.",
    );
    expect(within(element).getAllByRole("button", { name: /^Angeben: Prozess/ })).toHaveLength(3);
  });

  test("a value stream without stages has nothing to say here", async () => {
    const workspace = await company('  process a "A" { step a "A" { manual } }', "");
    const app = await open({ workspace });
    await app.user.click(
      await shown(() => document.querySelector<HTMLElement>("[data-maturity-badge]")),
    );
    await shown(() => document.querySelector("[data-maturity-panel]"));
    await waitFor(() => expect(document.querySelector("[data-next-steps]")).toBeNull());
  });
});

test("three alike steps of one department are one sentence; anything else is not", () => {
  const step = (more: Partial<NextStep> = {}): NextStep => ({
    ...{ rule: "agree", department: "org:a", stage: "stage:s.a", mark: "" },
    ...more,
  });
  expect(isOneSentence([step(), step(), step()])).toBe(true);
  expect(isOneSentence([step(), step()])).toBe(false);
  expect(isOneSentence([step(), step(), step({ department: "org:b" })])).toBe(false);
  expect(isOneSentence([step(), step(), step({ rule: "describe" })])).toBe(false);
  expect(isOneSentence([step(), step(), step({ proposed: true })])).toBe(false);
});

test("the reports of a place change with their number and their day, not with their order", () => {
  const at = (step: string, count: number) => ({
    element: "process:a",
    step,
    count,
    latest: "2026-12-01",
  });
  const of = (...open: object[]) => reportsOf({ open } as never).get("process:a");
  expect(of(at("x", 1), at("y", 2))).toBe(of(at("y", 2), at("x", 1)));
  expect(of(at("x", 1))).not.toBe(of(at("x", 2)));
  expect(of()).toBeUndefined();
});
