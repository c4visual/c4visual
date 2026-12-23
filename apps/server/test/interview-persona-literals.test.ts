import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "@c4visual/engine";
import { allElements, isArchivedProcess, type OrgKey } from "@c4visual/model";
import { beforeAll, expect, test } from "vitest";
import { DEPARTMENT_PERSONAS, PERSONA_SET_VERSION } from "../src/ai/eval/department-personas.ts";
import {
  KPI_SCORE_CATEGORIES,
  scoredLiterals,
  scoreInterview,
} from "../src/ai/eval/interview-score.ts";
import { controlledPersonaBase, readPersonaFixture } from "../src/ai/eval/persona-fixture.ts";
import { literalText } from "../src/ai/eval/score-matching.ts";

// The scorer compares descriptions and usage purposes literally (only whitespace collapses,
// interview-score/4), so each persona quotes every one its golden department scores; since
// interview-score/6 also the business statements of its KPIs and reports and of the fields of the
// data it maintains or writes. The golden is not edited to fit the personas.
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
let compiled: Awaited<ReturnType<typeof compile>>, golden: Map<string, string>;
beforeAll(async () => {
  golden = await readPersonaFixture(join(ROOT, "examples/muster-fertigung"));
  compiled = await compile(golden);
});

test("every scored description and purpose of the seven personas appears literally in its persona", () => {
  expect(DEPARTMENT_PERSONAS).toHaveLength(7);
  const literals = Object.fromEntries(
    DEPARTMENT_PERSONAS.map((p) => [p.department, scoredLiterals(compiled, p.department)]),
  );
  // Pinned, so a scorer or golden change that drops a literal cannot pass this test vacuously.
  expect(literals).toEqual({
    "org:geschaeftsfuehrung": [
      "%",
      "+5 % gegenüber dem Vorjahr",
      "Anteil der Gutschriften am Umsatz.",
      "EUR",
      "Fakturierter Nettowert nach Gutschriften.",
      "Gutschriften mindern den Monat, in dem sie gebucht werden.",
      "Net sales",
      "Umsatz",
      "Umsatz des Vormonats für die Geschäftsführung und den Vertrieb.",
      "Wie hoch war der Nettoumsatz im letzten Quartal?",
      "monatlich, 3. Werktag",
    ],
    "org:it": [],
    "org:konstruktion": [],
    "org:logistik": ["Bestandsmenge aller Artikel am Monatsende.", "Stück"],
    "org:einkauf": [
      "Jährliche Bewertung nach Qualität, Termintreue und Preis",
      "Quartalsweiser Export aus dem ERP, manuell in Excel eingefügt",
    ],
    "org:produktion": [
      "Schichtplanung je Halle, gepflegt von der Fertigungsplanung",
      "wöchentlich",
    ],
    "org:vertrieb": [
      "Angebote und Auftragsbestätigungen ablegen",
      "Automotive",
      "Bei Sammelrechnungen das Datum der letzten Lieferung.",
      "Debitorennummer",
      "Eindeutige Nummer des Kunden, vom CRM vergeben.",
      "Maschinenbau",
      "Von der Kundenanfrage bis zur Rechnung. Die Fakturierung übernimmt der Vertriebsinnendienst.",
    ],
  });
  for (const persona of DEPARTMENT_PERSONAS)
    for (const literal of literals[persona.department] ?? [])
      expect(
        persona.answers.some((answer) => literalText(answer).includes(literal)),
        `${persona.name}: ${literal}`,
      ).toBe(true);
});

// The display names identity matching pairs by key or unique normalized name (interview-score
// scopedElements): roles, processes, KPIs and reports of the department (KPIs and reports since
// interview-score/6), their steps, and the department's local systems and interfaces. A paraphrased
// name cascades into usages, links, lanes, order and findings parity, so each persona quotes every
// one literally in „…“.
function scoredNames(result: typeof compiled, department: OrgKey): string[] {
  const names: string[] = [];
  for (const e of allElements(result.model)) {
    if (e.kind === "role" && e.department === department) names.push(`role:${e.name}`);
    if ((e.kind === "measure" || e.kind === "report") && e.department === department)
      names.push(`${e.kind}:${e.name}`);
    // An archived process (#272) is out of the scorer's scope: no persona names it.
    if (
      e.kind === "process" &&
      e.department === department &&
      !isArchivedProcess(result.model, e)
    ) {
      names.push(`process:${e.name}`);
      for (const step of e.steps) if (step.name) names.push(`step:${step.name}`);
    }
    if (
      (e.kind === "system" || e.kind === "interface") &&
      e.provenance.local &&
      e.provenance.department === department
    )
      names.push(`${e.kind}:${e.name}`);
  }
  return names.sort();
}

test("every scored role, process, step and local element name appears quoted in its persona", () => {
  const names = Object.fromEntries(
    DEPARTMENT_PERSONAS.map((p) => [p.department, scoredNames(compiled, p.department)]),
  );
  // Pinned, so a golden change that drops a name cannot pass this test vacuously.
  expect(names).toEqual({
    "org:geschaeftsfuehrung": [
      "measure:Gutschriftenquote",
      "measure:Nettoumsatz",
      "report:Monatsbericht Geschäftsführung",
      "role:Geschäftsführer/in",
    ],
    "org:it": ["role:IT-Administrator/in"],
    "org:konstruktion": ["role:Konstrukteur/in"],
    "org:logistik": [
      "measure:Lagerbestand",
      "process:Ware annehmen und einlagern",
      "role:Lagermitarbeiter/in",
      "role:Versandmitarbeiter/in",
      "step:Lieferung annehmen",
      "step:Ware einlagern",
    ],
    "org:einkauf": [
      "interface:Umsätze je Lieferant",
      "process:Procure-to-Pay",
      "role:Einkäufer/in",
      "step:Bedarf ermitteln",
      "step:Bestellung an Lieferanten senden",
      "step:Bestellung anlegen",
      "step:Bestellung freigeben (Unterschrift)",
      "step:Rechnung prüfen und buchen",
      "step:Wareneingang buchen",
      "system:Lieferantenbewertung.xlsx",
    ],
    "org:produktion": [
      "process:Plan-to-Produce",
      "report:Schichtbericht",
      "role:Fertigungsplaner/in",
      "role:Maschinenbediener/in",
      "step:Auftrag im ERP abschließen",
      "step:Feinplanung und Reihenfolge",
      "step:Fertigen und Rückmelden",
      "step:Fertigungsauftrag einplanen",
      "system:Schichtplan.xlsx",
    ],
    "org:vertrieb": [
      "measure:Umsatz",
      "process:Order-to-Cash",
      "role:Außendienst",
      "role:Vertriebsinnendienst",
      "step:Angebot erstellen",
      "step:Auftrag erfassen",
      "step:Auftragsbestätigung senden",
      "step:Kommissionieren",
      "step:Rechnung stellen",
      "step:Versand an Spediteur übergeben",
    ],
  });
  for (const persona of DEPARTMENT_PERSONAS)
    for (const entry of names[persona.department] ?? []) {
      const quoted = `„${literalText(entry.slice(entry.indexOf(":") + 1))}“`;
      expect(
        persona.answers.some((answer) => literalText(answer).includes(quoted)),
        `${persona.name}: ${quoted}`,
      ).toBe(true);
    }
});

// A report's recipients are scored as the golden names them: a department as the department, a
// role as the role, every one of them. „Geschäftsführung“ is both a department and the
// name people use for its role, so each persona says which one it means, and how many there are.
const COUNT_WORDS: Readonly<Record<number, string>> = { 1: "einen Empfänger", 2: "zwei Empfänger" };
function recipientPhrases(result: typeof compiled, department: OrgKey): string[] {
  const phrases: string[] = [];
  for (const e of allElements(result.model)) {
    if (e.kind !== "report" || e.department !== department) continue;
    phrases.push(`report:${e.name}`, `count:${COUNT_WORDS[e.recipients.length] ?? "?"}`);
    for (const key of e.recipients) {
      const recipient = result.model.elements[key];
      if (recipient?.kind === "role") phrases.push(`Rolle „${recipient.name}“`);
      else if (recipient?.kind === "department")
        phrases.push(`Abteilung ${recipient.name} als Ganzes`);
      else phrases.push(`unexpected:${key}`);
    }
  }
  return phrases;
}

test("every report recipient is named as the department or the role it is, with how many there are", () => {
  const phrases = Object.fromEntries(
    DEPARTMENT_PERSONAS.map((p) => [p.department, recipientPhrases(compiled, p.department)]),
  );
  // Pinned, so a golden change that moves a recipient cannot pass this test vacuously.
  expect(phrases).toEqual({
    "org:geschaeftsfuehrung": [
      "report:Monatsbericht Geschäftsführung",
      "count:zwei Empfänger",
      "Rolle „Geschäftsführer/in“",
      "Abteilung Vertrieb als Ganzes",
    ],
    "org:it": [],
    "org:konstruktion": [],
    "org:logistik": [],
    "org:einkauf": [],
    "org:produktion": [
      "report:Schichtbericht",
      "count:zwei Empfänger",
      "Rolle „Fertigungsplaner/in“",
      "Abteilung Geschäftsführung als Ganzes",
    ],
    "org:vertrieb": [],
  });
  for (const persona of DEPARTMENT_PERSONAS) {
    const [report, count, ...recipients] = phrases[persona.department] ?? [];
    if (report === undefined) continue;
    // The report's name, its count of recipients and each recipient stand in one answer.
    const answer = persona.answers.find((a) =>
      literalText(a).includes(`„${report.slice("report:".length)}“`),
    );
    expect(answer, `${persona.name}: ${report}`).toBeDefined();
    for (const phrase of [`an ${count?.slice("count:".length)}`, ...recipients])
      expect(literalText(answer ?? ""), `${persona.name}: ${phrase}`).toContain(phrase);
  }
});

test("the persona set records one version, derived from the personas themselves", () => {
  // persona-cli records PERSONA_SET_VERSION in sourceVersions, so a persona bump cannot leave a
  // stale set version behind.
  expect(PERSONA_SET_VERSION).toBe("muster-persona/8");
  for (const persona of DEPARTMENT_PERSONAS) expect(persona.version).toBe(PERSONA_SET_VERSION);
});

test("the golden's KPI, report and field populations per persona, and what the base retains", async () => {
  // Pinned, so a golden or scorer change that empties a population cannot pass the quality
  // gates vacuously: the sizes the gates are measured on.
  const sizes = Object.fromEntries(
    DEPARTMENT_PERSONAS.map((p) => {
      const r = scoreInterview({
        department: p.department,
        expected: { compiled },
        actual: { compiled },
        activeOperations: [],
      });
      return [p.department, KPI_SCORE_CATEGORIES.map((c) => r.categories[c].expected)];
    }),
  );
  expect(sizes).toEqual({
    "org:geschaeftsfuehrung": [2, 1, 0],
    "org:it": [0, 0, 0],
    "org:konstruktion": [0, 0, 0],
    "org:logistik": [1, 0, 0],
    "org:einkauf": [0, 0, 0],
    "org:produktion": [0, 1, 0],
    "org:vertrieb": [1, 0, 15],
  });
  // The fields live in the retained catalog: the controlled base already holds every one, so on
  // this fixture the field population measures what a draft changes, not what it elicits.
  const vertrieb = DEPARTMENT_PERSONAS.find((p) => p.department === "org:vertrieb");
  if (!vertrieb) throw new Error("Missing Vertrieb persona");
  const base = await compile(controlledPersonaBase(golden, vertrieb).files);
  const baseline = scoreInterview({
    department: "org:vertrieb",
    expected: { compiled },
    actual: { compiled: base },
    activeOperations: [],
  });
  expect(baseline.categories.fields).toMatchObject({ tp: 15, fp: 0, fn: 0 });
  expect(baseline.categories.measures).toMatchObject({ tp: 0, fn: 1 });
});

test("each persona whose golden process sits on a stage names the stream, the stage and its follow-ups (since muster-persona/7)", () => {
  // interview-score/8 scores a process's stages and follow-ups (ADR-0017 update 2026-12-06): a
  // persona must state each one the golden declares, by its quoted name, or no interview can draft
  // it. Pinned, so a golden change that adds a placement cannot pass vacuously.
  const elements = allElements(compiled.model);
  const name = (key: string) => elements.find((element) => element.key === key)?.name;
  const placed: Record<string, string[]> = {};
  for (const persona of DEPARTMENT_PERSONAS) {
    const processes = elements.filter(
      (element) =>
        element.kind === "process" &&
        element.department === persona.department &&
        !isArchivedProcess(compiled.model, element),
    );
    const names: string[] = [];
    for (const process of processes)
      if (process.kind === "process")
        for (const key of [...process.stages, ...process.triggers]) {
          const stream = key.startsWith("stage:")
            ? `valueStream:${key.slice(6).split(".")[0]}`
            : null;
          names.push(...(stream === null ? [] : [name(stream) ?? stream]), name(key) ?? key);
        }
    if (!names.length) continue;
    placed[persona.department] = [...new Set(names)];
    const text = literalText(persona.answers.join(" "));
    for (const entry of placed[persona.department] ?? [])
      expect(text, `${persona.name}: ${entry}`).toContain(`„${entry}“`);
  }
  expect(placed).toEqual({
    "org:einkauf": ["Auftragsabwicklung", "Beschaffung", "Plan-to-Produce"],
    "org:produktion": ["Auftragsabwicklung", "Fertigung"],
    "org:vertrieb": ["Auftragsabwicklung", "Auftrag", "Procure-to-Pay", "Plan-to-Produce"],
  });
});
