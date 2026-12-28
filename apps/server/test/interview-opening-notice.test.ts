import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { AI_DATA_NOTICE_FIELDS } from "@c4visual/api-contract";
import { resources } from "@c4visual/i18n";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { aiSettings, interviews } from "../src/db/schema.ts";
import { AGENT_DSL, agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// What the opening call after „Interview beginnen“ sends (ADR-0017: the data notice names what is
// sent, consent is given on it): every part of the opening request, the token count
// included, falls into one of the notice's fields (AI_DATA_NOTICE_FIELDS), every field but the
// answers and the pasted notes is sent, and the participant's sentence on Begin
// (`interview.dataNotice.counting`) names each of them. Offline: a scripted provider.

withAgentFiles({
  "catalog/value-streams.c4v":
    'valueStream o2c "Order-to-Cash" { stage auftrag "Auftrag" stage versand "Versand" }\n',
  "catalog/data.c4v": [
    'masterData kunde "Kunde" {',
    '  group vertrieb "Vertriebsdaten" { leading erp maintainedBy sales',
    '    field branche "Branche" { type code } } }',
    "",
  ].join("\n"),
  [AGENT_DSL]:
    'department sales "Sales" { role clerk "Clerk" {} process order "Order" { step erfassen "Erfassen" { system erp role other.secret } } document anlegen "Anlegen" { kind work_instruction file "anlegen.md" } }\n',
  "departments/sales/anlegen.md": "# Auftrag anlegen\n",
  "departments/other/other.c4v":
    'department other "Other" { description "OTHER_PRIVATE_DETAIL" role secret "Secret" {} measure umsatz "Umsatz" { description "OTHER_KPI_DEFINITION" aliases "Erlös" } process liefern "Liefern" { category core stage o2c.versand description "OTHER_PROCESS_DETAIL" step packen "OTHER_STEP_NAME" { system erp } } }',
});

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
let s: Fixture;
beforeEach(async () => {
  s = await agentFixture(async (request, response) => {
    if (request.path === "/v1/messages/count_tokens") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    sendAnthropicEvents(response, scriptedEvents([], "Welche Aufträge erfassen Sie?"));
  });
});

type Field = (typeof AI_DATA_NOTICE_FIELDS)[number];
/** The parts of the user message that are the department's own architecture. */
const EXCERPT = [
  "department",
  "acceptedPreviewIsStale",
  "unresolvedReplayIssues",
  "elements",
  "stepSequences",
  "openPoints",
] as const;
/**
 * Where each field stands in the participant's sentence on Begin, by language. The briefing's
 * field carries the inviter's focus too: the notice names both together (`briefingNotice`).
 */
const NAMED: Readonly<Record<Exclude<Field, "answers" | "pasted-notes">, [string, string]>> = {
  "department-excerpt": ["the excerpt of your department", "der Auszug Ihrer Abteilung"],
  "catalog-summary": ["the catalog entries needed", "die benötigten Katalogeinträge"],
  "department-data-fields": [
    "the fields of the data your department maintains or creates",
    "den Feldern der Daten, die Ihre Abteilung pflegt oder erzeugt",
  ],
  "other-department-names": ["other departments' names", "die Namen anderer Abteilungen"],
  "value-streams": ["the value streams with their stages", "die Wertströme mit ihren Abschnitten"],
  "other-department-processes": [
    "their process names with their stages",
    "ihre Prozessnamen mit ihren Abschnitten",
  ],
  "other-department-role-names": ["their role names", "ihre Rollennamen"],
  "other-department-kpi-names": [
    "their KPI names with their other names",
    "ihre Kennzahlnamen mit deren weiteren Bezeichnungen",
  ],
  "project-briefing": [
    "the project briefing, the focus of your invitation",
    "das Projektbriefing, der Schwerpunkt Ihrer Einladung",
  ],
  "process-context": [
    "for an interview about one process, that process with its steps, links, hand-offs and findings",
    "bei einem Interview zu einem Prozess dieser Prozess mit seinen Schritten, Verknüpfungen, Übergaben und Befunden",
  ],
  "chosen-documents": [
    "for an interview about instructions, their complete texts",
    "bei einem Interview zu Anleitungen deren vollständige Texte",
  ],
};

/** The notice fields one opening request carries; throws on a part no field names. */
function sentFields(body: MessageCreateParamsStreaming): Set<Field> {
  const fields = new Set<Field>();
  const system = body.system as TextBlockParam[];
  // The fixed instructions (and the tools' descriptions) carry nothing of the install.
  expect(system[0]?.text).toMatch(/^You are C4visual's department interview assistant/);
  expect(system.length).toBeLessThanOrEqual(3);
  for (const block of system.slice(1)) {
    // How to work from documents: fixed instructions too, only beside some.
    if (block.text.startsWith("Interview from documents:")) continue;
    // Parts of a lead line and one JSON line each: what people of the company wrote, then a
    // process interview's process.
    const lines = block.text.split("\n");
    expect(lines.length % 2).toBe(0);
    for (let index = 0; index < lines.length; index += 2) {
      const lead = lines[index] ?? "";
      const value = JSON.parse(lines[index + 1] ?? "") as Record<string, unknown>;
      if (lead.startsWith("INTERVIEW PROCESS")) {
        expect(value.key).toBe("process:order");
        fields.add("process-context");
        continue;
      }
      if (lead.startsWith("INTERVIEW DOCUMENTS")) {
        expect(value).toEqual([
          {
            document: "document:sales.anlegen",
            name: "Anlegen",
            kind: "work_instruction",
            text: "# Auftrag anlegen\n",
          },
        ]);
        fields.add("chosen-documents");
        continue;
      }
      expect(lead).toMatch(/^INTERVIEW CONTEXT/);
      expect(["projectBriefing", "orgNotes", "focus"]).toEqual(
        expect.arrayContaining(Object.keys(value)),
      );
      fields.add("project-briefing");
    }
  }
  expect(body.messages).toHaveLength(1);
  const [message] = body.messages;
  expect(message?.role).toBe("user");
  const sent = JSON.parse(String(message?.content)) as Record<string, unknown>;
  // No answer and no notes: the opening carries `interviewStart`, never `participantAnswer`.
  expect(Object.keys(sent).sort()).toEqual(["currentDepartment", "interviewStart", "locale"]);
  const department = sent.currentDepartment as Record<string, unknown>;
  expect(
    Object.keys(department)
      .filter((key) => key !== "documents")
      .sort(),
  ).toEqual([...EXCERPT, "catalog"].sort());
  if (department.documents !== undefined)
    expect(department.documents).toEqual([
      { document: "document:sales.anlegen", name: "Anlegen", describes: [] },
    ]);
  const elements = department.elements as { key: string; provenance: { file: string } }[];
  for (const element of elements)
    expect(
      element.key === "org:sales" || element.provenance.file.startsWith("departments/sales/"),
      element.key,
    ).toBe(true);
  fields.add("department-excerpt");
  const catalog = department.catalog as {
    key: string;
    kind: string;
    name: string;
    aliases?: string[];
    stages?: string[];
  }[];
  for (const entry of catalog) {
    expect(Object.keys(entry).filter((key) => !["key", "kind", "name"].includes(key))).toEqual(
      entry.kind === "measure" && entry.aliases
        ? ["aliases"]
        : entry.kind === "process" && entry.stages
          ? ["stages"]
          : [],
    );
    if (entry.kind === "field") fields.add("department-data-fields");
    else if (entry.kind === "valueStream" || entry.kind === "stage") fields.add("value-streams");
    else if (entry.kind === "process") fields.add("other-department-processes");
    else if (entry.kind === "department") fields.add("other-department-names");
    else if (entry.kind === "role") fields.add("other-department-role-names");
    else if (entry.kind === "measure") fields.add("other-department-kpi-names");
    else {
      // An unknown kind is a new slice of the request: it needs a decision about the notice.
      expect(
        ["system", "masterData", "attributeGroup", "company"],
        `catalog kind ${entry.kind}`,
      ).toContain(entry.kind);
      fields.add("catalog-summary");
    }
  }
  return fields;
}

test("the opening call sends exactly the notice's fields but answers and notes, and the notice names them for Begin", async () => {
  const saved = await s.server.app.inject({
    method: "PUT",
    url: "/api/v1/admin/ai/briefing",
    headers: { cookie: s.admin.cookie },
    payload: {
      briefing: "# Projekt Kompass",
      departmentNotes: [{ department: "org:sales", note: "Auftragserfassung" }],
    },
  });
  expect(saved.statusCode, saved.body).toBe(200);
  await s.server.db
    .update(interviews)
    .set({
      focusAreas: ["kpis-and-reports"],
      focusNote: "Berichte",
      process: "process:order",
      // The contract takes a process or documents; here one request shows every field.
      documents: ["document:sales.anlegen"],
    })
    .where(eq(interviews.id, s.id));
  await s.server.db
    .update(aiSettings)
    .set({ settings: { ...s.settings, processFromDocumentsEnabled: true } });
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const generation = s.provider.requests.filter((request) => request.path === "/v1/messages");
  expect(generation).toHaveLength(1);
  const body = generation[0]?.body as MessageCreateParamsStreaming;
  const opening = [...sentFields(body)].sort();
  const notice = AI_DATA_NOTICE_FIELDS.filter(
    (field) => field !== "answers" && field !== "pasted-notes",
  );
  expect(opening).toEqual([...notice].sort());
  // Of the other department its names only: no description and no KPI definition.
  const request = JSON.stringify(body);
  expect(request).not.toContain("OTHER_PRIVATE_DETAIL");
  expect(request).not.toContain("OTHER_KPI_DEFINITION");
  // Of its process the key, name and stage only: no description, step or diagram (also beside
  // the interview's own process, whose steps reach the provider in full).
  expect(request).not.toContain("OTHER_PROCESS_DETAIL");
  expect(request).not.toContain("OTHER_STEP_NAME");
  // The token count before the call carries the same content.
  const counted = s.provider.requests.find((request) => request.path.endsWith("count_tokens"))
    ?.body as MessageCreateParamsStreaming;
  expect(counted.system).toEqual(body.system);
  expect(counted.messages).toEqual(body.messages);
  // The participant's sentence on Begin names every field the opening sends, in both languages.
  const [en, de] = (["en", "de"] as const).map(
    (locale) => resources[locale].ui.interview.dataNotice.counting,
  );
  for (const field of notice) {
    const [english, german] = NAMED[field as keyof typeof NAMED];
    expect(en, field).toContain(english);
    expect(de, field).toContain(german);
  }
  expect(en).toContain("no answers or notes yet");
  expect(de).toContain("noch keine Antworten oder Notizen");
});

test("without a briefing or focus the opening sends no interview context", async () => {
  expect((await s.turn({ opening: true })).kind).toBe("complete");
  const body = s.provider.requests.find((request) => request.path === "/v1/messages")
    ?.body as MessageCreateParamsStreaming;
  expect(sentFields(body).has("project-briefing")).toBe(false);
  expect(body.system).toHaveLength(1);
});

test("the notice has no participant text the app no longer renders", () => {
  // `interview.dataNotice` holds the sentence on Begin only; the lists are
  // `interview.participant.notice*` and `admin.aiSettings.dataFields`.
  for (const locale of ["en", "de"] as const)
    expect(Object.keys(resources[locale].ui.interview.dataNotice)).toEqual(["counting"]);
  expect(Object.keys(resources.en.ui.admin.aiSettings.dataFields).sort()).toEqual(
    [...AI_DATA_NOTICE_FIELDS].sort(),
  );
});
