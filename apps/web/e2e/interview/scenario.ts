import { ProcessDescriptionSchema } from "@c4visual/api-contract";
import type { APIRequestContext } from "@playwright/test";
import { expect } from "../support/test";

export const MOCK_KEY = "c4v-e2e-fictional-anthropic-key";
export function mockOrigin(): string {
  const value = process.env.C4V_E2E_MOCK_ORIGIN;
  if (!value || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value))
    throw new Error("Run with explicit --interview-mock");
  return value;
}
export async function mockState(request: APIRequestContext) {
  const response = await request.get(`${mockOrigin()}/mock/state`, {
    headers: { authorization: `Bearer ${MOCK_KEY}` },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as {
    cursor: number;
    requests: { path: string; body: Record<string, unknown> }[];
  };
}
/** A scripted answer of the stand-in provider: a text, or a call of one of the app's tools. */
export type MockStep =
  { readonly text: string } | { readonly tool: { readonly name: string; readonly input: object } };

/** Replaces the provider's script (and forgets its requests): one step per generation, in order. */
export async function programSteps(
  request: APIRequestContext,
  steps: readonly MockStep[],
): Promise<void> {
  const response = await request.put(`${mockOrigin()}/mock/script`, {
    headers: { authorization: `Bearer ${MOCK_KEY}` },
    data: { steps },
  });
  expect(response.status(), await response.text()).toBe(200);
}

export async function programScenario(request: APIRequestContext, id: string) {
  const role = `role:vertrieb.${id}`;
  const process = `${id}_o2c`;
  const description = ProcessDescriptionSchema.parse({
    id: process,
    name: `Order-to-Cash ${id}`,
    department: "org:vertrieb",
    pool: { id: "OrderPool" },
    lanes: [
      { id: "Office", name: "Vertriebsinnendienst", performer: role },
      { id: "Shipping", name: "Versand: Zuständigkeit klären", performer: "org:vertrieb" },
    ],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Office", name: "Kundenanfrage" },
      {
        id: "Quote",
        kind: "task",
        lane: "Office",
        name: "Angebot erstellen",
        links: { system: "element:crm", reads: ["data:kunde"], writes: ["data:angebot"] },
      },
      {
        id: "Record",
        kind: "task",
        lane: "Office",
        name: "Auftrag erfassen",
        links: {
          system: "element:erp.vertrieb",
          reads: ["data:angebot", "data:kunde"],
          writes: ["data:kundenauftrag"],
        },
      },
      {
        id: "Confirm",
        kind: "task",
        lane: "Office",
        name: "Auftragsbestätigung senden",
        links: { system: "element:erp.vertrieb", reads: ["data:kundenauftrag"] },
      },
      {
        id: "Pick",
        kind: "task",
        lane: "Shipping",
        name: "Kommissionieren",
        links: {
          system: "element:wms",
          reads: ["data:kundenauftrag"],
          writes: ["data:lieferschein"],
        },
      },
      {
        id: "Ship",
        kind: "task",
        lane: "Shipping",
        name: "Versand an Spediteur übergeben",
        links: {
          system: "element:wms",
          reads: ["data:lieferschein"],
          via: ["interface:wms_spedition"],
        },
      },
      {
        id: "Invoice",
        kind: "task",
        lane: "Office",
        name: "Rechnung stellen",
        links: {
          system: "element:erp.fibu",
          reads: ["data:lieferschein", "data:kundenauftrag"],
          writes: ["data:rechnung"],
          via: ["interface:erp_dms_belege"],
        },
      },
      { id: "End", kind: "noneEnd", lane: "Office", name: "Auftrag abgeschlossen" },
    ],
    flows: ["Start", "Quote", "Record", "Confirm", "Pick", "Ship", "Invoice", "End"]
      .slice(1)
      .map((target, i) => ({
        id: `Flow_${i}`,
        source: ["Start", "Quote", "Record", "Confirm", "Pick", "Ship", "Invoice"][i],
        target,
      })),
    openPoints: [
      {
        reason: "unknown_reference",
        statement:
          "Kommissionieren und Versand gehören zur Logistik. Die abteilungsübergreifende Ausführung muss ein Experte prüfen; die Abteilungs-Lane behauptet keine neue Vertriebsrolle.",
      },
    ],
  });
  await programSteps(request, [
    {
      tool: {
        name: "draft_operation",
        input: {
          operation: {
            op: "addRole",
            department: "org:vertrieb",
            id,
            name: `Interview Innendienst ${id}`,
            count: 12,
          },
        },
      },
    },
    { tool: { name: "draft_process", input: { description } } },
    {
      text: "Der Order-to-Cash-Entwurf ist gespeichert. Bitte prüfen Sie die Zusammenfassung und die offene Zuständigkeit der Logistik.",
    },
  ]);
  return { role, process: `process:${process}`, processId: process, description };
}
