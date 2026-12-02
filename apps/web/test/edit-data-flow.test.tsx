// "Daten fließen anders" (web-form-data-flow): Von, Nach, Daten and "Wie kommen die Daten
// hinüber?" → one addLocalInterface, opened from the Medienbruch card's "Datenfluss erfassen" with
// the handover filled. "von Hand" documents the handover but does
// not resolve C4V-PR-003, so the preview keeps the Medienbruch ("bleibt", with the documented
// handover) and only C4V-LOC-001 and C4V-IF-002 are new; "als Datei" and "automatisch" resolve it.
// On the author's own proposal ref the form adds to it: "Zum Vorschlag hinzufügen".
import type {
  CommitOperationsToProposalRequest,
  PreviewEditsRequest,
} from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  addressedMedienbrueche,
  DATA_FLOW_HOWS,
  dataFlowFromFinding,
  dataFlowOperations,
  keptMedienbrueche,
} from "../src/features/edit/forms/data-flow";
import {
  dataFlowPreview,
  DATA_FLOW_INTERFACE as INTERFACE,
  medienbruch,
  DATA_FLOW_NAME as NAME,
  dataFlowOperation as operation,
} from "./edit-fixtures";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, openEditPanel, REFS, refInfo, renderApp, session } from "./helpers";
import { page, proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";
import { previewSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";

const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });
describe("the form's rules", () => {
  test("von Hand → manual, als Datei → file, automatisch → no protocol; nothing until all chosen", () => {
    const chosen = {
      source: "element:crm",
      target: "element:erp",
      data: "data:angebot",
    } as const;
    expect(dataFlowOperations("org:vertrieb", { ...chosen, how: "manual" }, ` ${NAME} `)).toEqual([
      operation("manual"),
    ]);
    expect(dataFlowOperations("org:vertrieb", { ...chosen, how: "file" }, NAME)).toEqual([
      operation("file"),
    ]);
    expect(dataFlowOperations("org:vertrieb", { ...chosen, how: "automatic" }, NAME)).toEqual([
      operation(),
    ]);
    expect(dataFlowOperations("org:vertrieb", chosen, NAME)).toEqual([]);
    expect(
      dataFlowOperations("org:vertrieb", { source: "element:crm", how: "file" }, NAME),
    ).toEqual([]);
  });

  test("every answer writes a one-way interface without format or trigger", () => {
    const chosen = { source: "element:crm", target: "element:erp", data: "data:angebot" } as const;
    for (const how of DATA_FLOW_HOWS) {
      const [written] = dataFlowOperations("org:vertrieb", { ...chosen, how }, NAME);
      expect(written).toBeDefined();
      expect(written).not.toHaveProperty("bidirectional");
      expect(written).not.toHaveProperty("format");
      expect(written).not.toHaveProperty("trigger");
    }
  });

  test("a Medienbruch fills Von, Nach and Daten; another finding fills nothing", async () => {
    const finding = await medienbruch();
    expect(dataFlowFromFinding(finding)).toEqual({
      source: "element:crm",
      target: "element:erp",
      data: "data:angebot",
    });
    expect(dataFlowFromFinding({ ...finding, code: "C4V-LOC-001" })).toEqual({});
    expect(dataFlowFromFinding(undefined)).toEqual({});
  });

  test("the interface addresses the Medienbruch of its handover, a module at system level", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const finding = await medienbruch();
    expect(addressedMedienbrueche(model, diagnostics, operation("manual"))).toEqual([finding]);
    expect(
      addressedMedienbrueche(model, diagnostics, {
        ...operation(),
        target: "element:erp.vertrieb",
      }),
    ).toEqual([finding]);
    // The wrong way round, other data: not this handover.
    expect(
      addressedMedienbrueche(model, diagnostics, {
        ...operation(),
        source: "element:erp",
        target: "element:crm",
      }),
    ).toEqual([]);
    expect(
      addressedMedienbrueche(model, diagnostics, { ...operation(), carries: ["data:kunde"] }),
    ).toEqual([]);
  });

  test("a manual interface keeps the Medienbruch with the hint; a file resolves it", async () => {
    const { model, diagnostics } = await exampleCompiled();
    const finding = await medienbruch();
    expect(
      keptMedienbrueche({
        model,
        diagnostics,
        operations: [operation("manual")],
        preview: await dataFlowPreview("manual"),
      }),
    ).toEqual([{ ...finding, params: { ...finding.params, manualInterfaces: [INTERFACE] } }]);
    for (const protocol of ["file", undefined]) {
      expect(
        keptMedienbrueche({
          model,
          diagnostics,
          operations: [operation(protocol)],
          preview: await dataFlowPreview(protocol),
        }),
      ).toEqual([]);
    }
  });
});

async function renderPanel(
  previews: PreviewEditsRequest[],
  options: { session?: ReturnType<typeof session>; url?: string } = {},
) {
  const rendered = await renderApp({
    url: options.url ?? "/r/main/my-area",
    session: options.session ?? VERTRIEB_KEYUSER,
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: (request: ApiRequest) => {
      if (request.method !== "POST" || request.url !== PREVIEW_URL) return undefined;
      const body = request.body as PreviewEditsRequest;
      previews.push(body);
      const [first] = body.operations;
      const protocol = first?.op === "addLocalInterface" ? first.protocol : undefined;
      return dataFlowPreview(protocol).then((preview) => json(200, preview));
    },
  });
  const panel = await openEditPanel(rendered.user, "Änderung vorschlagen");
  return { ...rendered, panel };
}

/** "Datenfluss erfassen" on the Medienbruch card of "Zu prüfen". */
async function recordFromFinding(
  user: Awaited<ReturnType<typeof renderApp>>["user"],
): Promise<void> {
  const review = screen.getByRole("region", { name: "Zu prüfen" });
  const card = review.querySelector<HTMLElement>("[data-code='C4V-PR-003']");
  if (card === null) throw new Error("no Medienbruch card");
  await user.click(within(card).getByRole("button", { name: "Datenfluss erfassen" }));
}

function field(panel: HTMLElement, name: string): HTMLSelectElement | HTMLInputElement {
  return within(panel).getByRole(name === "Name" ? "textbox" : "combobox", { name }) as
    | HTMLSelectElement
    | HTMLInputElement;
}

function previewBlock(panel: HTMLElement): HTMLElement {
  const block = panel.querySelector<HTMLElement>("[data-preview]");
  if (block === null) throw new Error("no preview block");
  return block;
}

function findingStates(block: HTMLElement): string[][] {
  const findings = within(block).getByRole("region", { name: "Befunde" });
  return [...findings.querySelectorAll<HTMLElement>("[data-code]")].map((card) => [
    card.getAttribute("data-state") ?? "",
    card.getAttribute("data-code") ?? "",
  ]);
}

describe("the form in the panel", () => {
  test("opened from the Medienbruch, 'von Hand': the Medienbruch stays, documented", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel(previews);
    // Switched away first: the card's link opens this form whichever one is open.
    await user.click(within(panel).getByRole("radio", { name: "Beschreibung korrigieren" }));
    await recordFromFinding(user);

    const forms = within(panel).getByRole("radiogroup", { name: "Was möchten Sie erfassen?" });
    expect(
      (within(forms).getByRole("radio", { name: "Daten fließen anders" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(field(panel, "Von").value).toBe("element:crm");
    expect(field(panel, "Nach").value).toBe("element:erp");
    expect(field(panel, "Daten").value).toBe("data:angebot");
    // The default name, from the handover.
    expect(field(panel, "Name").value).toBe(NAME);
    // How the data gets across is the Key-User's to say: nothing previewed yet.
    expect(panel.querySelector("[data-preview]")).toBeNull();

    const how = within(panel).getByRole("radiogroup", { name: "Wie kommen die Daten hinüber?" });
    expect(
      within(how)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["von Hand", "als Datei", "automatisch"]);
    await user.click(within(how).getByRole("radio", { name: "von Hand" }));

    await previewSettled();
    await within(panel).findByText("Geprüft gegen main, Stand 0123456");
    expect(previews).toEqual([{ operations: [operation("manual")] }]);
    const block = previewBlock(panel);
    // No C4V-PR-003 is resolved: it stays; only C4V-LOC-001 and C4V-IF-002 are new.
    expect(findingStates(block)).toEqual([
      ["remains", "C4V-PR-003"],
      ["introduced", "C4V-LOC-001"],
      ["introduced", "C4V-IF-002"],
    ]);
    expect(within(block).queryByText("behoben")).toBeNull();
    expect(within(block).queryByText(/behoben/)).toBeNull();
    expect(within(block).getByText("2 neu")).toBeTruthy();
    const kept = block.querySelector<HTMLElement>("[data-code='C4V-PR-003']") as HTMLElement;
    expect(within(kept).getByText("bleibt")).toBeTruthy();
    expect(within(kept).getByText("Warnung")).toBeTruthy();
    expect(
      within(kept).getByText(
        "Die Übergabe ist als manuelle Schnittstelle „Angebot CRM → ERP“ dokumentiert.",
      ).className,
    ).toContain("text-xs");
    expect(kept.textContent).toContain("Medienbruch im Prozess „Order-to-Cash“");
    // The plain note under the fields.
    const note = panel.querySelector<HTMLElement>("[data-note='medienbruch-remains']");
    expect(note?.textContent).toBe(
      "Der Medienbruch bleibt bestehen; die Übergabe ist jetzt als manuelle Schnittstelle dokumentiert. Die IT sieht sie als Kandidat für eine Automatisierung.",
    );
    expect(note?.querySelector("b")?.textContent).toBe("Der Medienbruch bleibt bestehen;");
    expect(
      (within(panel).getByRole("textbox", { name: "Titel des Vorschlags" }) as HTMLInputElement)
        .value,
    ).toBe("Manuelle Übergabe „Angebot CRM → ERP“ von CRM nach ERP dokumentieren");
  });

  test("'als Datei' and 'automatisch' resolve the Medienbruch", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel(previews);
    await recordFromFinding(user);
    const how = within(panel).getByRole("radiogroup", { name: "Wie kommen die Daten hinüber?" });

    for (const [answer, protocol] of [
      ["als Datei", "file"],
      ["automatisch", undefined],
    ] as const) {
      await user.click(within(how).getByRole("radio", { name: answer }));
      await previewSettled();
      expect(previews.at(-1)).toEqual({ operations: [operation(protocol)] });
      expect(findingStates(previewBlock(panel))).toEqual([
        ["introduced", "C4V-LOC-001"],
        ["resolved", "C4V-PR-003"],
      ]);
      const block = previewBlock(panel);
      expect(within(block).getByText("1 behoben").getAttribute("data-tone")).toBe("ok");
      expect(within(block).queryByText("bleibt")).toBeNull();
      expect(panel.querySelector("[data-note='medienbruch-remains']")).toBeNull();
    }
  });

  test("without a finding: every field chosen, the name follows until one is typed", async () => {
    const previews: PreviewEditsRequest[] = [];
    const { panel, user } = await renderPanel(previews);
    // The design's second segment.
    await user.click(within(panel).getByRole("radio", { name: "Daten fließen anders" }));
    expect(field(panel, "Name").value).toBe("");
    await user.selectOptions(field(panel, "Von") as HTMLSelectElement, "element:crm");
    await user.selectOptions(field(panel, "Nach") as HTMLSelectElement, "element:erp");
    expect(field(panel, "Name").value).toBe("CRM → ERP");
    await user.selectOptions(field(panel, "Daten") as HTMLSelectElement, "data:angebot");
    expect(field(panel, "Name").value).toBe(NAME);
    await user.clear(field(panel, "Name"));
    await user.type(field(panel, "Name"), "Angebotsübergabe");
    await user.selectOptions(field(panel, "Nach") as HTMLSelectElement, "element:erp.vertrieb");
    expect(field(panel, "Name").value).toBe("Angebotsübergabe");
    await user.click(within(panel).getByRole("radio", { name: "von Hand" }));
    await previewSettled();
    await within(panel).findByText("Geprüft gegen main, Stand 0123456");
    expect(previews.at(-1)).toEqual({
      operations: [
        { ...operation("manual"), name: "Angebotsübergabe", target: "element:erp.vertrieb" },
      ],
    });
    // A module of the ERP: the same handover, the same Medienbruch kept.
    expect(findingStates(previewBlock(panel))[0]).toEqual(["remains", "C4V-PR-003"]);
  });

  test("on the author's own proposal ref: no VORSCHLAG block, 'Zum Vorschlag hinzufügen' commits to it", async () => {
    // the guided forms add to the Key-User's own open proposal on its ref.
    const previews: PreviewEditsRequest[] = [];
    const commits: CommitOperationsToProposalRequest[] = [];
    const own = proposal(12, {
      title: "Angebotsübergabe",
      origin: "form",
      createdBy: VERTRIEB_KEYUSER.user,
    });
    const { user } = await renderApp({
      url: "/r/proposal%2F12/my-area",
      session: VERTRIEB_KEYUSER,
      refs: [
        ...REFS,
        {
          ...refInfo("proposal/12", "proposal"),
          proposal: { number: 12, title: "Angebotsübergabe" },
        },
      ],
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request: ApiRequest) => {
        if (request.method === "GET" && request.url.startsWith("/api/v1/proposals?")) {
          return json(200, page([own]));
        }
        if (request.method !== "POST") return undefined;
        if (request.url === "/api/v1/refs/proposal%2F12/edits/preview") {
          const body = request.body as PreviewEditsRequest;
          previews.push(body);
          const [first] = body.operations;
          const protocol = first?.op === "addLocalInterface" ? first.protocol : undefined;
          return dataFlowPreview(protocol).then((preview) => json(200, preview));
        }
        if (request.url === "/api/v1/proposals/12/commits") {
          commits.push(request.body as CommitOperationsToProposalRequest);
          return json(200, own);
        }
        return undefined;
      },
    });
    const panel = await openEditPanel(user, "Änderung vorschlagen");
    await recordFromFinding(user);
    const how = within(panel).getByRole("radiogroup", { name: "Wie kommen die Daten hinüber?" });
    await user.click(within(how).getByRole("radio", { name: "als Datei" }));
    await previewSettled();
    await within(panel).findByText("Geprüft gegen proposal/12, Stand 0123456");
    expect(previews).toEqual([{ operations: [operation("file")] }]);
    // The proposal has its title: no VORSCHLAG block, no "Vorschlag senden".
    expect(within(panel).queryByRole("region", { name: "Vorschlag" })).toBeNull();
    expect(within(panel).queryByRole("textbox", { name: "Titel des Vorschlags" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Vorschlag senden" })).toBeNull();

    await user.click(within(panel).getByRole("button", { name: "Zum Vorschlag hinzufügen" }));
    const status = await within(panel).findByRole("status");
    expect(within(status).getByText("Zum Vorschlag hinzugefügt")).toBeTruthy();
    expect(commits).toEqual([
      { source: "operations", expectedHead: BASE_COMMIT, operations: [operation("file")] },
    ]);
  });

  test("another department drops the request: coming back starts afresh", async () => {
    const { panel, user } = await renderPanel([], {
      session: session({ role: "expert" }),
      url: "/r/main/my-area?department=org%3Avertrieb",
    });
    await recordFromFinding(user);
    expect(field(panel, "Von").value).toBe("element:crm");

    const departments = screen.getByRole("combobox", { name: "Abteilung" });
    await user.selectOptions(departments, "org:logistik");
    await screen.findByRole("heading", { level: 1, name: /Logistik/ });
    await user.selectOptions(screen.getByRole("combobox", { name: "Abteilung" }), "org:vertrieb");
    await screen.findByRole("heading", { level: 1, name: /Vertrieb/ });
    const again = await openEditPanel(user, "Änderung vorschlagen");
    // The first segment again, and this form without the finding.
    await user.click(within(again).getByRole("radio", { name: "Daten fließen anders" }));
    expect(field(again, "Von").value).toBe("");
    expect(field(again, "Nach").value).toBe("");
    expect(field(again, "Daten").value).toBe("");
  });
});
