// „Was hilft als Nächstes?“ the line above the process map (#727, #826, #928): the sentences and the way, who gets which button, what is put aside, what is
// only missing, links of old, and what is said when the server does not know how the instructions stand, also after an older answer (#829).
import type { UserPreferences } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { type CompanyModel, NEXT_STEP_RULES, type NextStep, type OrgKey } from "@c4visual/model";
import { cleanup, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { documentStatesQuery } from "../src/features/documents/queries";
import {
  placeOf,
  readPutAside,
  reportsOf,
  writePutAside,
} from "../src/features/process-journey/next-steps-data";
import { missingText, stepTexts } from "../src/features/process-journey/next-steps-text";
import { openReportsQuery } from "../src/features/reader-reports/reports-data";
import { createI18n } from "../src/i18n";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { shown } from "./settle";

const DONE = 'business_owner "Leitung" review_status "approved"';
const process = (id: string, name: string, stage: string, more = DONE, step = "") =>
  `  process ${id} "${name}" { stage o2c.${stage} properties { ${more} } ${step || 'step a "A" { manual }'} }`;
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster" {}
valueStream o2c "Order-to-Cash" { stage angebot "Angebot" stage auftrag "Auftrag" stage versand "Versand" stage faktura "Faktura" }
system erp "ERP" { category erp }
system shop "Webshop" { category ecommerce }
transactionData auftrag "Kundenauftrag" { origin shop }
masterData kunde "Kundenstamm" { leading erp consumers shop }
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
${process("anfragen", "Anfragen", "angebot")}
${process(
  "buchen",
  "Buchen",
  "auftrag",
  'business_owner "Leitung" review_status "draft"',
  'step a "Bestellung abrufen" { system shop writes auftrag } step b "Auftrag erfassen" { system erp reads auftrag }',
)}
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
    states?: "fails" | "never" | { state: string; changed?: boolean; unsure?: true };
    reports?: readonly object[] | "fails";
    workspace?: { result: CompileResult; files: ReadonlyMap<string, string>; commit: string };
  } = {},
) {
  const { role = "expert", ref = "main", search = "" } = options;
  const asked: ApiRequest[] = [];
  const routes = (request: ApiRequest): Response | Promise<Response | undefined> | undefined => {
    asked.push(request);
    // Read anew each time, so that a test can change the answer.
    const { states = { state: "taken-over" } } = options;
    if (request.url.endsWith("/documents/states"))
      return states === "never"
        ? new Promise(() => undefined)
        : states === "fails"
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
/** The line above the map; opened, unless it was left open or the address opens it. */
async function section(app: Awaited<ReturnType<typeof open>>) {
  const element = await shown(() => document.querySelector<HTMLElement>("[data-next-steps]"));
  if (element.dataset.nextSteps === "closed")
    await app.user.click(within(element).getByRole("button", { name: "Was hilft als Nächstes?" }));
  await shown(() => element.querySelector("details"));
  return element;
}
const stepsIn = (element: HTMLElement) =>
  [...element.querySelectorAll<HTMLElement>("[data-next-step]")].map((one) => [
    one.dataset.nextStep,
    one.dataset.nextStepOf,
  ]);

describe("the line above the map (#928)", () => {
  const TITLE = { name: "Was hilft als Nächstes?" } as const;
  const line = async () =>
    shown(() => {
      const element = document.querySelector<HTMLElement>("[data-next-steps]");
      return element?.textContent?.includes("…") === false ? element : null;
    });

  test("is there without a click: how many problems, and the first of them; the score is another button", async () => {
    await open();
    const element = await line();
    const button = within(element).getByRole("button", TITLE);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const says = document.getElementById(button.getAttribute("aria-describedby") ?? "");
    expect(says?.textContent).toBe(
      "3 Probleme Zuerst: Kundenauftrag wird von Hand in ERP übertragen.",
    );
    expect(stepsIn(element)).toEqual([]);
    expect(document.querySelector("[data-maturity-badge]")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  test("stands above the map, and is there while the instructions are still looked up", async () => {
    const app = await open();
    const frame = await shown(() => document.querySelector("[data-process-map]"));
    expect(frame.firstElementChild?.hasAttribute("data-next-steps")).toBe(true);
    app.unmount();
    // Never answered: the line is there and says so, and the map does not wait for it.
    await open({ states: "never" });
    const waiting = await shown(() => document.querySelector("[data-next-steps-line]"));
    expect(waiting.textContent).toBe("Es wird nachgesehen, wie die Anleitungen stehen …");
    expect(await shown(() => document.querySelector("[data-maturity-badge]"))).toBeTruthy();
  });

  test("opens with one click, stays so on the next visit, and closes again", async () => {
    const first = await open();
    let element = await line();
    await first.user.click(within(element).getByRole("button", TITLE));
    await waitFor(() => expect(stepsIn(element)).toHaveLength(3));
    // The first one stands in the list now.
    expect(element.querySelector("[data-next-steps-line]")?.textContent).toBe("3 Probleme");
    first.unmount();
    const again = await open({ ref: "snapshot%2F2026-q4" });
    element = await line();
    expect(stepsIn(element)).toHaveLength(3);
    await again.user.click(within(element).getByRole("button", TITLE));
    await waitFor(() => expect(stepsIn(element)).toEqual([]));
    again.unmount();
    await open();
    expect((await line()).dataset.nextSteps).toBe("closed");
  });

  test("is there while the map is closed, as on a phone, and in Management mode", async () => {
    localStorage.setItem("c4v.processMap.open", "false");
    await open({ audience: "management" });
    expect((await line()).textContent).toContain("3 Probleme");
    expect(document.querySelector("[data-maturity-badge]")).toBeNull();
  });

  test("says what cannot be looked up beside what is known", async () => {
    await open({ states: "fails" });
    const text = (await line()).textContent;
    // Before the title, which may be cut off.
    expect(text).toContain("3 Probleme Gerade lässt sich nicht alles nachsehen. Zuerst: ");
  });
});

test("the problems by their weight, each with the place, the way, what would help and who can do it", async () => {
  const element = await section(await open());
  expect(stepsIn(element)).toEqual([
    ["handover", "process:buchen"],
    ["writeInstruction", "process:buchen process:packen"],
    ["placeProcess", "stage:o2c.faktura"],
  ]);
  const [byHand, unwritten, empty] = [...element.querySelectorAll("[data-next-step]")].map(
    ({ textContent }) => textContent,
  );
  for (const text of [
    "Kundenauftrag wird von Hand in ERP übertragen.",
    "Buchen › Auftrag erfassen",
    "WebshopKundenauftrag, von HandnachERP",
    "Eine Schnittstelle zwischen den beiden Systemen würde diese Handarbeit ersparen.",
    "Auch Kundenstamm kommt über keine Schnittstelle in Webshop.",
    "Wer das lösen kann: Vertrieb, zusammen mit der IT",
  ])
    expect(byHand).toContain(text);
  expect(unwritten).toContain("Für 2 Prozesse gibt es keine Anleitung.");
  expect(unwritten).toContain("Wer das lösen kann: Vertrieb, Logistik");
  // The title names the stage: it does not stand below once more.
  expect(empty?.match(/Faktura/g)).toHaveLength(1);
  const hrefs = within(element)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
  // The step is marked there.
  expect(hrefs).toContain("/r/main/process/buchen?step=b");
  expect(hrefs).toContain("/r/main/editor");
  // Never a promise of hours, money or a share.
  expect(element.textContent).not.toMatch(/%|Stunden|€/);
});

test("entries that are missing are one line, which leads to the table", async () => {
  const app = await open();
  const element = await section(app);
  const line = element.querySelector("[data-next-steps-missing]") as HTMLElement;
  expect(line.textContent).toContain(
    "Außerdem fehlen Angaben: 1 Prozess ohne Verantwortliche, 1 noch nicht abgestimmt, 1 mit einer Anleitung, die nicht freigegeben ist.",
  );
  const table = element.querySelector("table")?.closest("details");
  expect(table?.open).toBe(false);
  await app.user.click(within(line).getByRole("button", { name: "In der Tabelle zeigen" }));
  expect(table?.open).toBe(true);
  expect(document.activeElement).toBe(table?.querySelector("summary"));
});

test("more than three: the others unfold as a list with the title and the process", async () => {
  const reports = [{ element: "process:anfragen", step: "a", count: 2, latest: "2026-12-20" }];
  const element = await section(await open({ reports }));
  expect(stepsIn(element).map(([rule]) => rule)).toEqual([
    ...["reportOpen", "handover", "writeInstruction"],
  ]);
  const more = element.querySelector<HTMLDetailsElement>("[data-next-steps-more]");
  expect([more?.open, more?.querySelector("summary")?.textContent]).toEqual([
    false,
    "Noch 1 weiteres Problem",
  ]);
  expect([...(more?.querySelectorAll("li") ?? [])].map(({ textContent }) => textContent)).toEqual([
    "Zum Abschnitt Faktura gehört noch kein Prozess.",
  ]);
  expect(more?.querySelector("button")).toBeNull();
});

test("a link of old that holds what it was about opens the line once, and nothing else", async () => {
  localStorage.setItem("c4v.processMap.open", "false");
  for (const search of ["goal=people", "goal=system&goalSystem=erp"]) {
    const app = await open({ search });
    const element = await shown(() => document.querySelector<HTMLElement>("[data-next-steps]"));
    await shown(() => element.querySelector("[data-next-step]"));
    expect(stepsIn(element)).toHaveLength(3);
    expect(element.querySelector("select")).toBeNull();
    // The map stays hidden, as it was left.
    expect(document.querySelector("[data-maturity-badge]")).toBeNull();
    // Out of the address, or a reload would open again what somebody has closed.
    await waitFor(() => expect(app.router.state.location.search).not.toHaveProperty("goal"));
    app.unmount();
  }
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
  test("a KeyUser for the own department; looking at the place is for everybody", async () => {
    const reports = [{ element: "process:packen", step: "a", count: 1, latest: "2026-12-20" }];
    const app = await open({ role: "keyuser", department: "org:logistik", reports });
    const own = await section(app);
    expect(
      within(own).getByRole("link", { name: /^Hinweise ansehen: Leser haben zu „Packen“/ }),
    ).toBeTruthy();
    expect(within(own).getByRole("link", { name: /^Im Prozess ansehen/ })).toBeTruthy();
    // Of two processes only the own one leads to writing, the other to the process.
    const links = [...own.querySelectorAll('[data-next-step="writeInstruction"] li a')];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/r/main/process/buchen",
      expect.stringMatching(/^\/r\/main\/instructions\/new\?process=/),
    ]);
    app.unmount();
    const other = await section(await open({ role: "keyuser", reports }));
    expect(within(other).queryByRole("link", { name: /^Hinweise ansehen/ })).toBeNull();
    // Who may not do it still gets to the place, also where the title has named it.
    const [reported] = other.querySelectorAll('[data-next-step="reportOpen"] a');
    expect([reported?.textContent, reported?.getAttribute("href")]).toEqual([
      "Prozess ansehen",
      expect.stringMatching(/^\/r\/main\/process\/packen/),
    ]);
    expect(other.textContent).toContain("Wer das lösen kann: Logistik");
    expect(within(other).queryByRole("link", { name: /^Editor öffnen/ })).toBeNull();
  });

  test("Management mode, a snapshot and a proposal: the place is a link, nothing to do or to put aside", async () => {
    for (const options of [
      { audience: "management" },
      { ref: "snapshot%2F2026-q4" },
      { ref: "proposal%2F7" },
    ] as const) {
      const app = await open(options);
      const element = await section(app);
      expect(stepsIn(element)).toHaveLength(3);
      // Only the line itself and the way down to the table are left.
      expect(within(element).getAllByRole("button")).toHaveLength(2);
      expect(element.textContent).not.toContain("Zurückstellen");
      const [first] = element.querySelectorAll("[data-next-step] a");
      expect([first?.textContent, first?.getAttribute("href")]).toEqual([
        "Im Prozess ansehen",
        expect.stringMatching(/\/process\/buchen\?step=b$/),
      ]);
      app.unmount();
    }
  });
});

/** With its marks, since a button is named without a look at the weight of a word. */
const BY_HAND = "„Kundenauftrag“ wird von Hand in „ERP“ übertragen";

describe("putting a step aside", () => {
  test("the next takes its place, it stays so after a reload, and all can come back", async () => {
    const first = await open();
    let element = await section(first);
    await first.user.click(
      within(element).getByRole("button", { name: `Zurückstellen: ${BY_HAND}` }),
    );
    const now = [
      ["writeInstruction", "process:buchen process:packen"],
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
    await waitFor(() => expect(stepsIn(element)[0]).toEqual(["handover", "process:buchen"]));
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

  test("the focus goes to the title, and what has happened is said", async () => {
    const app = await open();
    const element = await section(app);
    const heading = within(element).getByRole("button", { name: "Was hilft als Nächstes?" });
    within(element)
      .getByRole("button", { name: `Zurückstellen: ${BY_HAND}` })
      .focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(within(element).getByText(`Zurückgestellt: ${BY_HAND}`).getAttribute("role")).toBe(
      "status",
    );
    within(element).getByRole("button", { name: "Wieder zeigen" }).focus();
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  test("a step that is settled is forgotten, so it is a new one when it comes up again", async () => {
    const user = session({ role: "expert" }).user.id;
    const place = placeOf("main", "valueStream:o2c");
    writePutAside(user, place, [
      "rework process:buchen of long ago",
      "nameResponsible process:packen 1x",
    ]);
    await section(await open());
    await waitFor(() => expect(readPutAside(user, place)).toEqual([]));
  });
});

test("reports that were put aside come back for a new one, not for one that was answered (#983)", async () => {
  const of = (count: number, latest: string) => [
    { element: "process:packen", step: "a", count, latest },
  ];
  const user = session({ role: "expert" }).user.id;
  const place = placeOf("main", "valueStream:o2c");
  // Kept by 0.6.5 of two steps: comes back once, and is forgotten.
  writePutAside(user, place, ["reportOpen process:packen a:2:2026-12-20,b:1:2026-12-20"]);
  const options: Parameters<typeof open>[0] = { reports: of(2, "2026-12-20") };
  const app = await open(options);
  const element = await section(app);
  const isShown = () => stepsIn(element).some(([rule]) => rule === "reportOpen");
  const answer = async (reports: ReturnType<typeof of>) => {
    options.reports = reports;
    await app.queryClient.invalidateQueries({ queryKey: openReportsQuery("main").queryKey });
  };
  const button = { name: /^Zurückstellen: Leser haben zu „Packen“/ } as const;
  expect(isShown()).toBe(true);
  await waitFor(() => expect(readPutAside(user, place)).toEqual([]));

  await app.user.click(within(element).getByRole("button", button));
  await waitFor(() => expect(isShown()).toBe(false));
  expect(readPutAside(user, place)).toEqual(["reportOpen process:packen a:2:2026-12-20"]);
  await answer(of(1, "2026-12-18"));
  // Seen with one less, that one is what is known from now on.
  await waitFor(() =>
    expect(readPutAside(user, place)).toEqual(["reportOpen process:packen a:1:2026-12-18"]),
  );
  expect(isShown()).toBe(false);
  await answer(of(2, "2026-12-20"));
  await waitFor(() => expect(isShown()).toBe(true));

  await app.user.click(within(element).getByRole("button", button));
  await waitFor(() => expect(isShown()).toBe(false));
  await waitFor(() =>
    expect(readPutAside(user, place)).toEqual(["reportOpen process:packen a:2:2026-12-20"]),
  );
  await answer(of(1, "2026-12-21"));
  await waitFor(() => expect(isShown()).toBe(true));
});

test("a report of a reader comes first, and leads to where the reports stand", async () => {
  const reports = [{ element: "process:buchen", step: "a", count: 2, latest: "2026-12-20" }];
  const element = await section(await open({ reports }));
  expect(stepsIn(element)[0]).toEqual(["reportOpen", "process:buchen"]);
  const link = within(element).getByRole("link", {
    name: /^Hinweise ansehen: Leser haben zu „Buchen“/,
  });
  expect(link.getAttribute("href")).toBe("/r/main/process/buchen?rail=instructions");
});

test("how the instructions stand could not be loaded: that is said, and nothing counts as met", async () => {
  const element = await section(await open({ states: "fails" }));
  expect(element.textContent).toContain("Wie die Anleitungen stehen, ließ sich nicht laden.");
  expect(within(element).getByRole("button", { name: "Noch einmal laden" })).toBeTruthy();
  expect(stepsIn(element)[0]).toEqual(["handover", "process:buchen"]);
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

describe("a question that fails after an older answer", () => {
  const settled = '[data-standing="process:anfragen"]';
  const RETRY = { name: "Noch einmal laden" } as const;

  test.each([
    ["states", documentStatesQuery("main").queryKey, "Wie die Anleitungen stehen, ließ sich nicht"],
    ["reports", openReportsQuery("main").queryKey, "Ob Hinweise von Lesern offen sind, ließ sich"],
  ] as const)(
    "%s: said, the ticks stay, and nothing is claimed until an answer has come",
    async (which, queryKey, says) => {
      const options: Parameters<typeof open>[0] = { states: { state: "approved" } };
      const app = await open(options);
      const element = await section(app);
      expect(element.querySelector(settled)?.textContent).toContain("Angaben vollständig");
      expect(element.textContent).not.toContain(says);

      options[which] = "fails";
      await app.queryClient.invalidateQueries({ queryKey });
      await waitFor(() => expect(element.textContent).toContain(says));
      expect(element.textContent).toContain("Zu sehen ist der letzte Stand, der bekannt ist.");
      expect(element.textContent).not.toContain("Angaben vollständig");
      expect(cellsOf(element, "process:anfragen")).toEqual(Array(6).fill("met"));
      expect(element.querySelector('[data-check="unknown"]')).toBeNull();
      expect(stepsIn(element)).toHaveLength(3);

      if (which === "states") options.states = { state: "approved" };
      else options.reports = [];
      await app.user.click(within(element).getByRole("button", RETRY));
      await waitFor(() => expect(element.textContent).not.toContain(says));
      expect(element.querySelector(settled)?.textContent).toContain("Angaben vollständig");
    },
  );

  test("both: each is said, and what was put aside is not forgotten", async () => {
    const user = session({ role: "expert" }).user.id;
    const place = placeOf("main", "valueStream:o2c");
    const reports = [{ element: "process:packen", step: "a", count: 1, latest: "2026-12-20" }];
    const options: Parameters<typeof open>[0] = { reports };
    const app = await open(options);
    const element = await section(app);
    await app.user.click(
      within(element).getByRole("button", { name: /^Zurückstellen: Leser haben zu „Packen“/ }),
    );
    await waitFor(() => expect(readPutAside(user, place)).not.toEqual([]));
    // All that is known is put aside: that these are all is not claimed any more either.
    for (const button of within(element).getAllByRole("button", { name: /^Zurückstellen: / }))
      await app.user.click(button);
    await waitFor(() => expect(element.textContent).toContain("haben Sie zurückgestellt"));
    const aside = readPutAside(user, place);
    options.states = options.reports = "fails";
    await app.queryClient.invalidateQueries({ queryKey: documentStatesQuery("main").queryKey });
    await app.queryClient.invalidateQueries({ queryKey: openReportsQuery("main").queryKey });
    await waitFor(() => {
      expect(element.textContent).toContain("Wie die Anleitungen stehen, ließ sich nicht laden.");
      expect(element.textContent).toContain("Ob Hinweise von Lesern offen sind, ließ sich nicht");
    });
    expect(readPutAside(user, place)).toEqual(aside);
    expect(element.textContent).not.toContain("haben Sie zurückgestellt");
  });
});

test("a text that is still looked up counts as unknown, not as missing, until its answer is there (#823)", async () => {
  const user = session({ role: "expert" }).user.id;
  const place = placeOf("main", "valueStream:o2c");
  const aside = "instructionChanged document:vertrieb.anfragen 1x";
  writePutAside(user, place, [aside]);
  const NOT_APPROVED = "mit einer Anleitung, die nicht freigegeben ist";
  // What the server guesses is that somebody took it over and nothing has changed.
  const options: Parameters<typeof open>[0] = { states: { state: "taken-over", unsure: true } };
  const app = await open(options);
  const element = await section(app);
  const line = () => element.querySelector("[data-next-steps-missing]")?.textContent;
  expect(cellsOf(element, "process:anfragen").slice(-2)).toEqual(["unknown", "unknown"]);
  expect(line()).not.toContain(NOT_APPROVED);
  expect(line()).toContain("1 noch nicht abgestimmt");
  expect(element.textContent).toContain("Bei manchen Prozessen lässt sich nicht sagen");
  expect(readPutAside(user, place)).toEqual([aside]);

  options.states = { state: "taken-over" };
  await app.queryClient.invalidateQueries({ queryKey: documentStatesQuery("main").queryKey });
  await waitFor(() => expect(line()).toContain(`1 ${NOT_APPROVED}`));
  expect(cellsOf(element, "process:anfragen").slice(-2)).toEqual(["open", "met"]);
  // Now it is certain that nothing has changed: the one put aside is settled.
  await waitFor(() => expect(readPutAside(user, place)).toEqual([]));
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
    expect(element.textContent).toContain("Angaben vollständig");
  });

  test("every check met: one sentence with what comes after, and a way to the test cases", async () => {
    const workspace = await company(process("a", "Anfragen", "angebot"), 'stage angebot "Angebot"');
    const app = await open({ workspace });
    const closed = await shown(() => document.querySelector("[data-next-steps-line]"));
    await waitFor(() =>
      expect(closed.textContent).toBe(
        "Kein Problem ist bekannt, und alle Angaben sind vollständig.",
      ),
    );
    const element = await section(app);
    const met = element.querySelector("[data-next-steps-met]") as HTMLElement;
    expect(met.textContent).toContain("ist noch etwas offen");
    expect(within(met).getByRole("link", { name: "Testfälle ansehen" }).getAttribute("href")).toBe(
      "/r/main/instructions?list=tests",
    );
    expect(element.textContent).toContain("Angaben vollständig");
  });

  test("no problem is known: that is said, with what is missing, and no step is made up", async () => {
    const workspace = await company(
      process("a", "Anfragen", "angebot", 'review_status "approved"'),
      'stage angebot "Angebot"',
    );
    const app = await open({ workspace });
    const closed = await shown(() => document.querySelector("[data-next-steps-line]"));
    await waitFor(() =>
      expect(closed.textContent).toBe(
        "Auf diesem Wertstrom ist gerade kein Problem bekannt. Es fehlen noch Angaben: 1 Prozess ohne Verantwortliche.",
      ),
    );
    const element = await section(app);
    expect(stepsIn(element)).toEqual([]);
    expect(element.querySelector("[data-next-steps-none]")?.textContent).toBe(
      "Auf diesem Wertstrom ist gerade kein Problem bekannt.",
    );
    expect(element.textContent).toContain(
      "Es fehlen noch Angaben: 1 Prozess ohne Verantwortliche.",
    );
    cleanup();
    // Nobody knows whether a reader has reported something: then that is not claimed.
    const unsure = await section(await open({ workspace, reports: "fails" }));
    expect(unsure.querySelector("[data-next-steps-none]")).toBeNull();
  });

  test("a value stream without stages has no line, not even while something loads", async () => {
    const workspace = await company('  process a "A" { step a "A" { manual } }', "");
    await open({ workspace, states: "never" });
    await shown(() => document.querySelector("[data-maturity-badge]"));
    expect(document.querySelector("[data-next-steps]")).toBeNull();
  });
});

describe("the sentences", () => {
  const LOCALES = ["de", "en"] as const;
  const context = (locale: (typeof LOCALES)[number]) => {
    const i18n = createI18n(locale);
    const names = [
      "org:a A",
      "org:b B",
      "element:x X",
      "element:y Y",
      "element:t T.xlsx",
      "data:d D",
    ];
    const elements = Object.fromEntries(
      names.map((one) => {
        const [key = "", name] = one.split(" ");
        const provenance = key === "element:t" ? { department: "org:b" } : {};
        return [key, { name, provenance }];
      }),
    );
    const t = (key: string, options?: object) => String(i18n.t(key as never, options as never));
    return { t, locale, model: { elements } as unknown as CompanyModel };
  };
  const step = (more: Partial<NextStep>): NextStep => ({
    ...{ rule: "handover", ways: [], besides: [], marks: ["m"] },
    places: [{ stage: "stage:s.a", process: "process:p", department: "org:a" }],
    ...more,
  });
  const way = (from: string, to: string, data = "d") =>
    ({ from: `element:${from}`, data: `data:${data}`, to: `element:${to}` }) as NextStep["ways"][0];

  test("two that would read the same say where the data comes from", () => {
    const [one, two, other] = [
      step({ ways: [way("x", "y")] }),
      step({ ways: [way("t", "y")], tool: "element:t" }),
      step({ ways: [way("y", "x")] }),
    ];
    const titles = (steps: readonly NextStep[]) =>
      stepTexts(context("de"), steps).map(({ title }) => title);
    expect(titles([one, other])).toEqual([
      "„D“ wird von Hand in „Y“ übertragen.",
      "„D“ wird von Hand in „X“ übertragen.",
    ]);
    expect(titles([one, two, other])).toEqual([
      "„D“ wird von Hand aus „X“ in „Y“ übertragen.",
      "„D“ wird von Hand aus „T.xlsx“ in „Y“ übertragen.",
      "„D“ wird von Hand in „X“ übertragen.",
    ]);
  });

  test("a local tool: whose it is, and its department can solve it, too", () => {
    const [text, around] = stepTexts(context("de"), [
      step({ ways: [way("t", "y")], tool: "element:t" }),
      step({ ways: [way("x", "t"), way("t", "y")], tool: "element:t" }),
    ]);
    expect(text?.help).toBe(
      "„T.xlsx“ ist ein eigenes Werkzeug der Abteilung „B“ und noch nicht geprüft. Wer gleich in „Y“ arbeitet, muss nichts übertragen.",
    );
    expect(text?.who).toBe("A, B, zusammen mit der IT");
    expect(around?.title).toBe("Rund um „T.xlsx“ werden Daten von Hand übertragen.");
  });

  test("still the same with the source: then the process stands behind", () => {
    const names = { "element:e1": "Excel", "element:e2": "Excel" };
    const { model, ...rest } = context("de");
    const elements = { ...model.elements };
    for (const [key, name] of Object.entries(names))
      Object.assign(elements, { [key]: { name, provenance: {} } });
    const from = (tool: string, process: string) =>
      step({
        ...{ ways: [way(tool, "y")], tool: `element:${tool}` },
        places: [{ stage: "stage:s.a", process: `process:${process}` }],
      });
    const all = [from("e1", "p"), from("e2", "q")];
    expect(
      stepTexts({ ...rest, model: { ...model, elements } }, all).map((one) => one.title),
    ).toEqual([
      "„D“ wird von Hand aus „Excel“ in „Y“ übertragen (p).",
      "„D“ wird von Hand aus „Excel“ in „Y“ übertragen (q).",
    ]);
  });

  test("one tool that two processes use is one; a report on an instruction names it", () => {
    const place = { stage: "stage:s.a", department: "org:a" } as const;
    const uses = (tools: readonly string[]) =>
      step({
        rule: "localTool",
        places: tools.map((tool, at) => ({
          ...{ ...place, process: `process:p${at}`, tool: `element:${tool}` },
        })) as NextStep["places"],
      });
    const [one, two, reported] = stepTexts(context("de"), [
      uses(["t", "t"]),
      uses(["t", "x"]),
      step({
        rule: "reportOpen",
        places: [{ ...place, process: "process:p", document: "document:d" }],
      }),
    ]);
    expect(one?.title).toBe(
      "„T.xlsx“ ist ein eigenes Werkzeug der Abteilung „B“ und noch nicht geprüft.",
    );
    expect(two?.title).toBe("2 eigene Werkzeuge der Abteilungen sind noch nicht geprüft.");
    expect(reported?.title).toBe(
      "Leser haben zur Anleitung „d“ gemeldet, dass etwas nicht stimmt.",
    );
  });

  test("every rule has its texts for one place and for several, in both languages, and no name is left open", () => {
    const place = { stage: "stage:s.a", process: "process:p", department: "org:a" } as const;
    const all = NEXT_STEP_RULES.flatMap((rule) =>
      [[place], [place, { ...place, process: "process:q" } as const]].flatMap((places) => [
        step({ rule, places }),
        step({ rule, places, ways: [way("x", "y")] }),
        step({ rule, places, ways: [way("x", "y"), way("x", "y", "e")] }),
        step({
          rule,
          places,
          ways: [{ data: "data:d", to: "element:y" }],
          besides: [way("x", "y")],
        }),
      ]),
    );
    for (const locale of LOCALES)
      for (const { title, help, besides, who } of stepTexts(context(locale), all))
        for (const text of [title, help, who, ...besides])
          expect(text).not.toMatch(/\{\{|explore\.|^$/);
  });

  test("what is missing: the first one says what is counted", () => {
    const missing = { described: 0, responsible: 6, agreed: 4, instructionApproved: 0 };
    expect(LOCALES.map((locale) => missingText(context(locale).t, missing, true))).toEqual([
      "Außerdem fehlen Angaben: 6 Prozesse ohne Verantwortliche, 4 noch nicht abgestimmt.",
      "Some entries are missing as well: 6 processes without a responsible person, 4 not approved yet.",
    ]);
    const none = { described: 0, responsible: 0, agreed: 0, instructionApproved: 0 };
    expect(missingText(context("de").t, none, true)).toBeUndefined();
  });
});

test("the reports of a place are told with their steps, as often as there are any", () => {
  const at = (element: string, step?: string) => ({
    element,
    step,
    count: 1,
    latest: "2026-12-01",
  });
  const found = reportsOf({
    open: [at("process:a", "x"), at("document:d"), at("process:a")],
  } as never);
  expect([...found].map(([element, all]) => [element, ...all.map(({ step }) => step)])).toEqual([
    ["process:a", "x", undefined],
    ["document:d", undefined],
  ]);
});
