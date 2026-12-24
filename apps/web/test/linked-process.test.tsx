// Linked processes on the process page (#489, ADR-0048), on a small workspace without BPMN: the
// marker in the step list, the linked process in the step details (status, archived, systems,
// data, "not checked"), „Genutzt von“, the chosen step in the address (`?step=`) with the browser's
// Back, names only in Management mode, and the proposal review's task map. The diagram's marker is
// tested in diagram-ui and process-journey.test.tsx, the dialogs in remove-/archive-process.test.
import type { UserPreferences } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import { act, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import { diagnosticLabels } from "../src/features/diagnostics/render";
import { parseJourneyStepSearch } from "../src/features/process-journey/journey-search";
import { usedByView } from "../src/features/process-journey/used-by";
import { reviewTasks } from "../src/features/proposals/process-changes-panel";
import { renderApp, session } from "./helpers";
import { holds, queriesSettled, viewsSettled } from "./settle";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    [
      'company muster "Muster GmbH" {}',
      'system lvs "Lagerverwaltung" {}',
      'system qms "QM-System" {}',
      'transactionData lieferung "Lieferung" {}',
      'transactionData pruefplan "Prüfplan" {}',
      'transactionData befund "Prüfbefund" {}',
      "",
    ].join("\n"),
  ],
  [
    "departments/logistik/logistik.c4v",
    [
      'department logistik "Logistik" {',
      '  process wareneingang "Wareneingang" {',
      '    step annehmen "Ware annehmen" { system lvs writes lieferung }',
      '    step pruefen "Ware prüfen lassen" { system lvs calls ware_pruefen }',
      '    step fax "Fax ablegen" { manual calls fax_ablegen }',
      '    step sperren "Ware sperren" { system lvs calls ware_sperren }',
      '    step nachpruefen "Nachprüfen lassen" { system lvs calls ware_pruefen }',
      "  }",
      '  process alt "Alter Wareneingang" {',
      '    properties { lifecycle "end_of_life" }',
      '    step pruefen "Prüfen" { calls ware_pruefen }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/qualitaet/qualitaet.c4v",
    [
      'department qualitaet "Qualität" {',
      '  process ware_pruefen "Ware prüfen" {',
      '    properties { review_status "approved" }',
      '    step messen "Messen" { system qms reads pruefplan writes befund }',
      '    step sperren "Bei Befund sperren" { system lvs reads befund calls ware_sperren }',
      "  }",
      '  process ware_sperren "Ware sperren" {',
      '    step buchen "Sperren buchen" { system lvs }',
      "  }",
      '  process fax_ablegen "Fax ablegen" {',
      '    properties { lifecycle "end_of_life" review_status "draft" }',
      '    step lochen "Lochen" { manual }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);
const COMMIT = "4444444444444444444444444444444444444444";

let small: CompileResult;
beforeAll(async () => {
  small = await compile(FILES);
  expect(small.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
});

async function open(
  url: string,
  audience: UserPreferences["audience"] = "keyuser",
  locale: Locale = "de",
) {
  const app = await renderApp({
    url,
    locale,
    session: session({ role: "expert" }),
    preferences: { audience },
    workspace: { result: small, files: FILES, commit: COMMIT },
  });
  await journeyShown(app);
  return app;
}

async function journeyShown(app: Pick<Awaited<ReturnType<typeof renderApp>>, "queryClient">) {
  await viewsSettled(app.queryClient);
  await queriesSettled(app.queryClient);
}

function details(name = "Schritt-Details"): HTMLElement {
  return screen.getByRole("region", { name });
}

function stepShown(): string | null {
  return within(details()).getByRole("heading", { level: 2 }).textContent;
}

function card(region = details()): HTMLElement | null {
  return region.querySelector<HTMLElement>("[data-linked-process]");
}

/** The card's rows, term → value. */
function rows(region = details()): Record<string, string | null> {
  return Object.fromEntries(
    [...(card(region)?.querySelectorAll("dt") ?? [])].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent ?? null,
    ]),
  );
}

describe("a linked step", () => {
  test("the step list marks it with an icon and the name, also for a screen reader", async () => {
    await open("/r/main/process/wareneingang");
    const marked = [...document.querySelectorAll("[data-step-linked-process]")];
    expect(
      marked.map((chip) => chip.querySelector('[aria-hidden="true"].truncate')?.textContent),
    ).toEqual(["Ware prüfen", "Fax ablegen", "Ware sperren", "Ware prüfen"]);
    expect(marked.every((chip) => chip.querySelector("svg") !== null)).toBe(true);
    expect(
      screen.getByRole("button", {
        name: /Ware prüfen lassen.*beschrieben im Prozess „Ware prüfen“/,
      }),
    ).toBeTruthy();
    // The button is one control: the link to the process is in the details.
    expect(document.querySelector("ol button a")).toBeNull();
  });

  test("the details show the process, its department, status, systems and data", async () => {
    await open("/r/main/process/wareneingang?step=pruefen");
    expect(stepShown()).toBe("Ware prüfen lassen");
    const link = within(details()).getByRole("link", { name: "Ware prüfen" });
    expect(link.getAttribute("href")).toBe("/r/main/process/ware_pruefen");
    expect(rows()).toEqual({
      Abteilung: "Qualität",
      Status: "Abgestimmt",
      Systeme: "Lagerverwaltung, QM-System",
      liest: "Prüfbefund, Prüfplan",
      schreibt: "Prüfbefund",
    });
    expect(card()?.textContent).toContain(
      "Daten werden über die Verknüpfung hinweg nicht geprüft: Was dieser Schritt liest und schreibt, wird nicht mit dem verknüpften Prozess verglichen.",
    );
  });

  test("an archived process and one that is not approved are visible as such", async () => {
    const { user } = await open("/r/main/process/wareneingang?step=fax");
    expect(rows().Status).toBe("ArchiviertEntwurf");
    await user.click(screen.getByRole("button", { name: /^4\s*Ware sperren/ }));
    expect(rows().Status).toBe("ohne Status");
    // A step without a linked process has no card.
    await user.click(screen.getByRole("button", { name: /Ware annehmen/ }));
    expect(card()).toBeNull();
  });

  test("Management sees the name only", async () => {
    await open("/r/main/process/wareneingang?step=fax", "management");
    expect(card()?.textContent).toBe("Verknüpfter ProzessFax ablegen");
    expect(card()?.querySelector("dl")).toBeNull();
    expect(card()?.querySelector("[data-not-checked]")).toBeNull();
  });

  test("an Expert also reads the key; the texts are English in English", async () => {
    await open("/r/main/process/wareneingang?step=pruefen", "expert", "en");
    const region = details("Step details");
    expect(card(region)?.textContent).toContain("Linked process");
    expect(within(region).getByRole("link", { name: "Ware prüfen" })).toBeTruthy();
    expect(card(region)?.textContent).toContain("process:ware_pruefen");
    expect(rows(region)).toMatchObject({ Department: "Qualität", Systems: "lvs, qms" });
    expect(card(region)?.textContent).toContain("Data is not checked across the link");
    // The page's heading shows the key too, which breaks instead of widening the page on a phone.
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toContain("process:wareneingang");
    expect(heading.className).toContain("[overflow-wrap:anywhere]");
  });
});

describe("the findings about the linked process, which name no step", () => {
  /** The codes of the finding cards in the step details. */
  const codes = (region = details()) =>
    [...region.querySelectorAll("[data-code]")].map((shown) => shown.getAttribute("data-code"));

  test("an archived process is named at the step that calls it, and only there", async () => {
    const { user } = await open("/r/main/process/wareneingang?step=fax");
    expect(codes()).toEqual(["C4V-PR-011"]);
    expect(details().querySelector("[data-code]")?.textContent).toContain("Fax ablegen");
    await user.click(screen.getByRole("button", { name: /Nachprüfen lassen/ }));
    expect(codes()).toEqual([]);
  });

  test("a loop is named at the step that closes it", async () => {
    // „Ware sperren“ has the goods inspected again: Ware prüfen → Ware sperren → Ware prüfen.
    const file = "departments/qualitaet/qualitaet.c4v";
    const files = new Map(FILES).set(
      file,
      (FILES.get(file) ?? "").replace("{ system lvs }", "{ system lvs calls ware_pruefen }"),
    );
    const app = await renderApp({
      url: "/r/main/process/ware_pruefen?step=sperren",
      locale: "en",
      session: session({ role: "expert" }),
      preferences: { audience: "keyuser" },
      workspace: { result: await compile(files), files, commit: COMMIT },
    });
    await journeyShown(app);
    const region = details("Step details");
    // After what the step itself causes.
    expect(codes(region)).toEqual(["C4V-PR-003", "C4V-PR-010"]);
    expect(region.querySelector('[data-code="C4V-PR-010"]')?.textContent).toContain(
      "Ware prüfen → Ware sperren → Ware prüfen",
    );
    await app.user.click(screen.getByRole("button", { name: /Messen/ }));
    expect(codes(region)).not.toContain("C4V-PR-010");
  });
});

describe("„Genutzt von“", () => {
  test("one entry per calling step, active callers only, in key order", () => {
    expect(usedByView(small.model, "process:ware_pruefen")).toEqual([
      {
        process: "process:wareneingang",
        name: "Wareneingang",
        departmentName: "Logistik",
        step: "nachpruefen",
        stepName: "Nachprüfen lassen",
      },
      {
        process: "process:wareneingang",
        name: "Wareneingang",
        departmentName: "Logistik",
        step: "pruefen",
        stepName: "Ware prüfen lassen",
      },
    ]);
    expect(
      usedByView(small.model, "process:ware_sperren").map((entry) => entry.departmentName),
    ).toEqual(["Qualität", "Logistik"]);
    expect(usedByView(small.model, "process:wareneingang")).toEqual([]);
  });

  test("lists step, process and department, and opens the calling step", async () => {
    const app = await open("/r/main/process/ware_pruefen");
    const section = screen.getByRole("region", { name: "Genutzt von" });
    expect(
      within(section)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "WareneingangSchritt „Nachprüfen lassen“Logistik",
      "WareneingangSchritt „Ware prüfen lassen“Logistik",
    ]);
    const [first] = within(section).getAllByRole("link", { name: "Wareneingang" });
    if (first === undefined) throw new Error("no entry");
    expect(first.getAttribute("href")).toBe("/r/main/process/wareneingang?step=nachpruefen");
    await app.user.click(first);
    await holds(() => app.router.state.location.pathname === "/r/main/process/wareneingang");
    await journeyShown(app);
    expect(stepShown()).toBe("Nachprüfen lassen");
  });

  test("absent when nothing calls the process; an archived process keeps its callers", async () => {
    const app = await open("/r/main/process/wareneingang");
    expect(screen.queryByRole("region", { name: "Genutzt von" })).toBeNull();
    app.unmount();
    await open("/r/main/process/fax_ablegen");
    expect(screen.getByRole("region", { name: "Genutzt von" }).textContent).toContain(
      "Schritt „Fax ablegen“",
    );
  });

  test("Management sees the process and the step, not the department", async () => {
    await open("/r/main/process/ware_pruefen", "management");
    const section = screen.getByRole("region", { name: "Genutzt von" });
    expect(section.textContent).toContain("Schritt „Ware prüfen lassen“");
    expect(section.textContent).not.toContain("Logistik");
  });
});

describe("the chosen step in the address", () => {
  test("parseJourneyStepSearch takes 1 to 256 characters, anything else is undefined", () => {
    expect(parseJourneyStepSearch({ step: "Task_Angebot" })).toEqual({ step: "Task_Angebot" });
    expect(parseJourneyStepSearch({ step: "x".repeat(256) }).step).toHaveLength(256);
    for (const step of ["", "x".repeat(257), 3, null, undefined, ["a"]]) {
      expect(parseJourneyStepSearch({ step })).toEqual({ step: undefined });
    }
  });

  test("choosing a step replaces the entry; Back from the linked process shows it again", async () => {
    const app = await open("/r/main/process/wareneingang?system=element%3Alvs");
    const { router, user } = app;
    const entries = router.history.length;
    await user.click(screen.getByRole("button", { name: /Nachprüfen lassen/ }));
    expect(stepShown()).toBe("Nachprüfen lassen");
    await holds(() => router.state.location.search.step === "nachpruefen");
    // The page's other parameters stay, and the history has no new entry.
    expect(router.state.location.search).toEqual({
      system: "element:lvs",
      step: "nachpruefen",
    });
    expect(router.history.length).toBe(entries);

    await user.click(within(details()).getByRole("link", { name: "Ware prüfen" }));
    await holds(() => router.state.location.pathname === "/r/main/process/ware_pruefen");
    await journeyShown(app);
    expect(stepShown()).toBe("Messen");
    act(() => router.history.back());
    await holds(() => router.state.location.pathname === "/r/main/process/wareneingang");
    await journeyShown(app);
    // The step wins over `?system=`, whose highlight of several steps has ended.
    expect(stepShown()).toBe("Nachprüfen lassen");
    expect(screen.getAllByRole("button", { current: true })).toHaveLength(1);
  });

  test("an unknown step id is ignored: the page opens as without it", async () => {
    const { router } = await open("/r/main/process/wareneingang?step=fehlt");
    expect(stepShown()).toBe("Ware annehmen");
    expect(router.state.location.search).toEqual({ step: "fehlt" });
  });

  test("a link to another step of the open process chooses it, one without a step the first", async () => {
    const app = await open("/r/main/process/wareneingang?step=fax");
    const go = (step: string | undefined) =>
      act(() =>
        app.router.navigate({
          to: "/r/$ref/process/$id",
          params: { ref: "main", id: "wareneingang" },
          search: { step },
        }),
      );
    // The page's own choice first, so its write is told from the links.
    await app.user.click(screen.getByRole("button", { name: /Nachprüfen lassen/ }));
    await holds(() => app.router.state.location.search.step === "nachpruefen");
    await go("sperren");
    await holds(() => stepShown() === "Ware sperren");
    await go(undefined);
    await holds(() => stepShown() === "Ware annehmen");
  });
});

test("the proposal review's task map names the linked process and its findings", () => {
  const process = small.model.elements["process:wareneingang"];
  if (process?.kind !== "process") throw new Error("no process");
  const tasks = reviewTasks(
    process,
    small.diagnostics,
    diagnosticLabels(small.model, "expert"),
    (key) => key,
    small.model,
  );
  expect(tasks.pruefen?.linkedProcess).toEqual({ label: "Ware prüfen" });
  expect(tasks.annehmen).not.toHaveProperty("linkedProcess");
  expect(tasks.fax?.findings?.map(({ code }) => code)).toEqual(["C4V-PR-011"]);
  expect(tasks.pruefen).not.toHaveProperty("findings");
});
