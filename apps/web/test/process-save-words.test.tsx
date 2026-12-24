// What the process editor's save dialog says under VERKNÜPFUNGEN, field by field: every link of a
// step new, changed and cleared, in Expert mode, which also shows the interfaces ("über"). The
// dialog runs alone on a real preparation (`prepareProcessSave`) of two versions of the example;
// how a save goes is process-edit-save.test's.
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { compile } from "@c4visual/engine";
import type { ProcessKey } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ProcessSaveDialog } from "../src/features/process-edit/save-dialog";
import { prepareProcessSave } from "../src/features/process-edit/save-prepare";
import { createI18n } from "../src/i18n";
import { sessionQuery } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { json, session } from "./helpers";
import { shown } from "./settle";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const PROCESS: ProcessKey = "process:o2c";

/** The example with these statements in the named steps of Order-to-Cash; `null`: no step. */
function withSteps(steps: Readonly<Record<string, string | null>>) {
  let text = EXAMPLE_FILES.get(VERTRIEB) ?? "";
  for (const [id, body] of Object.entries(steps)) {
    const next = text.replace(
      new RegExp(`    step ${id} \\{[^}]*\\}\\n`),
      body === null ? "" : `    step ${id} {\n      ${body}\n    }\n`,
    );
    if (next === text) throw new Error(`no change of ${id}`);
    text = next;
  }
  return new Map(EXAMPLE_FILES).set(VERTRIEB, text);
}

const BEFORE = withSteps({
  Task_Auftrag: null,
  Task_Auftragsbestaetigung: "system erp.vertrieb role innendienst calls p2p",
  Task_Versand: "system wms reads lieferschein via wms_spedition, erp_dms_belege",
});
const AFTER = withSteps({
  Task_Angebot: "manual reads kundenauftrag role aussendienst calls p2p",
  Task_Auftrag:
    "system erp.vertrieb reads angebot, kunde writes kundenauftrag via erp_wms role innendienst calls ware_annehmen",
  Task_Auftragsbestaetigung: "writes kundenauftrag",
  Task_Kommissionieren: "system erp.vertrieb reads kundenauftrag writes lieferschein via erp_wms",
  // The same interfaces in another order, beside a system: said as they stand now.
  Task_Versand: "system erp.fibu reads lieferschein via erp_dms_belege, wms_spedition",
  Task_Rechnung: "system erp.fibu reads lieferschein, kundenauftrag writes rechnung",
});

const EXPERT = session({ role: "expert" });

test("every link of a step in words: new, changed and cleared", async () => {
  const base = await compile(BEFORE);
  saveAudience(EXPERT.user.id, "expert");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  client.setQueryData(sessionQuery.queryKey, EXPERT);
  // The audience provider reads the stored preferences.
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json(200, {}));
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n("de")}>
        <AudienceProvider>
          <ProcessSaveDialog
            opening={1}
            mode={{ kind: "commit", ref: "main" }}
            currentRef="main"
            process={PROCESS}
            baseCommit={EXAMPLE_COMMIT}
            processName="Order-to-Cash"
            baseModel={base.model}
            prepare={() =>
              prepareProcessSave({
                process: PROCESS,
                bpmnFile: BPMN_FILE,
                loaded: BEFORE,
                working: AFTER,
                drawing: undefined,
                base,
                render: { texts: diagnosticTexts("de"), audience: "expert" },
              })
            }
            onClose={() => {}}
            onRefChanged={() => {}}
            onSaved={() => {}}
          />
        </AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  const links = await shown(() => screen.queryByRole("region", { name: "Verknüpfungen" }));
  const rows = within(links)
    .getAllByRole("listitem")
    .map((row) => [...row.children].map((part) => part.textContent));
  expect(Object.fromEntries(rows)).toEqual({
    "Angebot erstellen":
      "jetzt ohne IT (von Hand), liest jetzt auch Kundenauftrag, liest Kundenstamm nicht mehr, schreibt Angebot nicht mehr, Rolle jetzt Außendienst, jetzt beschrieben in Prozess Procure-to-Pay",
    "Auftrag erfassen":
      "ERP · Vertrieb, liest Angebot, Kundenstamm, schreibt Kundenauftrag, über Lageraufträge, Rolle Vertriebsinnendienst, Prozess Ware annehmen und einlagern",
    "Auftragsbestätigung senden":
      "kein System mehr, schreibt jetzt auch Kundenauftrag, keine eigene Rolle mehr, nicht mehr in einem Prozess beschrieben",
    Kommissionieren: "System jetzt ERP · Vertrieb, jetzt über Lageraufträge",
    "Versand an Spediteur übergeben":
      "System jetzt ERP · Finanzbuchhaltung, jetzt über Belegarchivierung, Versandaufträge",
    "Rechnung stellen": "ohne Schnittstelle",
  });
  fetchMock.mockRestore();
});
