// A save of the process editor whose drawing lost described tasks (#562, ADR-0049 §3): it takes the `describes` lines
// along, asks what happens to a document that loses its last one, and deletes the text of a document that goes. The
// dialog runs alone on a real preparation (`prepareProcessSave`), as in process-save-words.test.
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf, type LastLineAnswer } from "@c4visual/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { ProcessSaveDialog } from "../src/features/process-edit/save-dialog";
import { prepareProcessSave } from "../src/features/process-edit/save-prepare";
import { createI18n } from "../src/i18n";
import { sessionQuery } from "../src/lib/api";
import { saveAudience } from "../src/preferences/audience";
import { AudienceProvider } from "../src/preferences/audience-provider";
import { json, session } from "./helpers";
import { shown } from "./settle";

const LAGER = "departments/lager/lager.c4v";
const DRAWING = "departments/lager/annehmen.bpmn";
const SCAN = "departments/lager/scan.md";
const xml = (...tasks: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
${tasks.map((id) => `    <bpmn:task id="${id}" name="${id}" />`).join("\n")}
  </bpmn:process>
</bpmn:definitions>
`;
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
  [DRAWING, xml("scannen", "pruefen", "buchen")],
  [
    LAGER,
    `department lager "Lager" {
  process annehmen "Ware annehmen" {
    bpmn "annehmen.bpmn"
    step scannen "Scannen" { manual }
    step buchen "Buchen" { manual }
  }
  document scan "Ware scannen" {
    kind work_instruction
    file "scan.md"
    describes annehmen step "scannen"
  }
  document pruefen "Ware prüfen" {
    kind work_instruction
    url "https://dms.example/1"
    describes annehmen step "pruefen"
  }
  document beides "Scannen und buchen" {
    kind work_instruction
    url "https://dms.example/2"
    describes annehmen step "scannen"
    describes annehmen step "buchen"
  }
}
`,
  ],
]);
const documents = [documentFileOf(SCAN, "s\n")];
let base: CompileResult;
beforeAll(async () => {
  base = await compile(FILES, documents);
});
afterEach(() => vi.restoreAllMocks());

const prepare = (tasks: readonly string[], answer?: LastLineAnswer) =>
  prepareProcessSave({
    process: "process:annehmen",
    bpmnFile: DRAWING,
    loaded: FILES,
    working: FILES,
    documents,
    drawing: xml(...tasks),
    base,
    answer,
    render: { texts: diagnosticTexts("de"), audience: "expert" },
  });

test("asks about every document at once, also those of a task that never had a step", async () => {
  expect(await prepare(["buchen"])).toEqual({
    kind: "asks",
    documents: [
      { key: "document:lager.pruefen", name: "Ware prüfen" },
      { key: "document:lager.scan", name: "Ware scannen" },
    ].sort((a, b) => (a.key < b.key ? 1 : -1)),
  });
});

test("writes the drawing, the lines and the deleted text as one change without a new finding", async () => {
  const prepared = await prepare(["buchen"], {
    keepDocuments: ["document:lager.pruefen"],
    removeDocuments: ["document:lager.scan"],
  });
  if (prepared.kind !== "ready") throw new Error(prepared.kind);
  expect(prepared.changes.upsert.map(({ path }) => path)).toEqual([DRAWING, LAGER]);
  expect(prepared.changes.delete).toEqual([SCAN]);
  expect(prepared.orphans).toEqual({ steps: ["scannen"], lanes: [], tasks: ["pruefen"] });
  const text = prepared.files.get(LAGER) ?? "";
  expect(text).not.toContain("document scan ");
  expect(text).toContain(
    'document pruefen "Ware prüfen" {\n    kind work_instruction\n    url "https://dms.example/1"\n  }',
  );
  expect(text).toContain(
    'document beides "Scannen und buchen" {\n    kind work_instruction\n    url "https://dms.example/2"\n    describes annehmen step "buchen"\n  }',
  );
  expect(prepared.delta.introduced.filter(({ code }) => code.startsWith("C4V-DOC"))).toEqual([]);
  expect(prepared.blocked).toBe(false);
});

test("a task that is only drawn differently keeps its documents, without a question", async () => {
  const prepared = await prepare(["buchen", "pruefen", "scannen"]);
  if (prepared.kind !== "ready") throw new Error(prepared.kind);
  expect(prepared.orphans).toEqual({ steps: [], lanes: [], tasks: [] });
  expect(prepared.changes.delete).toEqual([]);
});

test("the dialog waits for an answer to each document and sends the deletion", async () => {
  const expert = session({ role: "expert" });
  saveAudience(expert.user.id, "expert");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  client.setQueryData(sessionQuery.queryKey, expert);
  const sent: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    if (init?.method === "POST") sent.push(JSON.parse(String(init.body)));
    return json(201, { ref: "main", commit: "3".repeat(40) });
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n("de")}>
        <AudienceProvider>
          <ProcessSaveDialog
            opening={1}
            mode={{ kind: "commit", ref: "main" }}
            currentRef="main"
            process="process:annehmen"
            baseCommit={"1".repeat(40)}
            processName="Ware annehmen"
            baseModel={base.model}
            prepare={(answer) => prepare(["buchen"], answer)}
            onClose={() => {}}
            onRefChanged={() => {}}
            onSaved={() => {}}
          />
        </AudienceProvider>
      </I18nextProvider>
    </QueryClientProvider>,
  );
  const question = within(
    await shown(() => screen.queryByRole("region", { name: "Dokumente ohne Zuordnung" })),
  );
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
  const scan = within(question.getByRole("group", { name: "Ware scannen" }));
  const check = within(question.getByRole("group", { name: "Ware prüfen" }));
  await user.click(scan.getByRole("radio", { name: "Löschen" }));
  expect(save.disabled).toBe(true);
  await user.click(check.getByRole("radio", { name: "Für die Abteilung behalten" }));
  await waitFor(() => expect(save.disabled).toBe(false));
  const files = within(screen.getByRole("region", { name: "Dateien" }));
  expect(files.getByText(SCAN).parentElement?.textContent).toContain("gelöscht");
  expect(
    screen.getByText(/verlieren ihre Zuordnung zu gelöschten Aufgaben: .*Scannen und buchen/),
  ).toBeDefined();
  // The question stays, and another answer works the save out again.
  await user.click(scan.getByRole("radio", { name: "Für die Abteilung behalten" }));
  await waitFor(() => expect(screen.queryByText(SCAN)).toBeNull());
  await user.click(scan.getByRole("radio", { name: "Löschen" }));
  await shown(() => screen.queryByText(SCAN));
  await user.click(save);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ changes: { delete: [SCAN] } });
});
