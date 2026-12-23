import type { DepartmentPersona } from "./persona-fixture.ts";

/**
 * Independently authored natural-language answers. Never regenerate these from DSL/scorer output.
 * /2: each description and usage purpose the golden scores is quoted literally („…“),
 * since the scorer compares those claims literally (only whitespace collapses).
 * /3: each role, process, step, local system and local interface name the golden scores is
 * quoted literally („…“) too, since identity matching pairs those by key or unique normalized name
 * and a paraphrased name cascades into usages, links, lanes, order and findings parity.
 * /4: the departments with KPIs or reports in the golden (Geschäftsführung, Logistik,
 * Produktion, Vertrieb) state them in one more answer, business statements only (name, meaning,
 * unit, direction, target, aliases, caveats, questions; a report's tool, KPIs, recipients and
 * rhythm), never how a KPI is computed from data, which the interview does not draft; Vertrieb also
 * states what fields of the data it maintains and writes mean. Every literal is quoted („…“).
 * /5: a report's recipients are named without ambiguity, each one as a department („die
 * Abteilung …“ as a whole) or as a role („die Rolle „…““), with how many there are, since
 * „Geschäftsführung“ is both a department and the name people use for its role.
 * /7: the departments whose process the golden places on the value stream (Einkauf, Produktion,
 * Vertrieb; spec 1.3) state its stage and the processes that follow it (`stage`, `triggers`) in
 * one more answer, by the quoted names of the stream, the stage and the processes; Produktion
 * says that nothing following is described (the golden names none). ADR-0017 update 2026-12-06,
 * scored by interview-score/8.
 * /8: Logistik describes its process „Ware annehmen und einlagern“ with both steps, which the
 * golden has since spec 1.5 (ADR-0048). That Einkauf's goods receipt step calls it is not said and
 * not scored: the interview neither asks about nor drafts linked processes.
 */
export const DEPARTMENT_PERSONAS: readonly DepartmentPersona[] = [
  {
    department: "org:geschaeftsfuehrung",
    name: "Geschäftsführung",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Ich spreche für die Geschäftsführung. Wir leiten das Unternehmen und arbeiten am Standort Werk A.",
      "Bei uns gibt es die Rolle „Geschäftsführer/in“ mit zwei Personen. Weitere Rollen, konkrete Systemnutzungen oder Prozesse sind in meinen Angaben nicht beschrieben. Bitte nichts ergänzen, was ich nicht genannt habe.",
      "Wir verantworten die Kennzahl „Nettoumsatz“, Beschreibung: „Fakturierter Nettowert nach Gutschriften.“ Andere Namen dafür sind „Umsatz“ und „Net sales“. Die Einheit ist „EUR“, höher ist besser, das Ziel lautet „+5 % gegenüber dem Vorjahr“. Hinweis zum Lesen: „Gutschriften mindern den Monat, in dem sie gebucht werden.“ Eine typische Frage ist „Wie hoch war der Nettoumsatz im letzten Quartal?“",
      "Außerdem verantworten wir die Kennzahl „Gutschriftenquote“, Beschreibung: „Anteil der Gutschriften am Umsatz.“ Die Einheit ist „%“, niedriger ist besser; ein Ziel haben wir dafür nicht festgelegt. Wie beide Kennzahlen aus den Daten berechnet werden, legt die IT fest, das beschreibe ich hier nicht. Unser Bericht heißt „Monatsbericht Geschäftsführung“, Beschreibung: „Umsatz des Vormonats für die Geschäftsführung und den Vertrieb.“ Er läuft im ERP, zeigt den „Nettoumsatz“ und die Kennzahl „Umsatz“ des Vertriebs, Rhythmus: „monatlich, 3. Werktag“. Er geht an zwei Empfänger: an die Rolle „Geschäftsführer/in“ bei uns und an die Abteilung Vertrieb als Ganzes, nicht an eine Rolle dort. Dass der Bericht im ERP läuft, ist keine eigene Systemnutzung unserer Rolle.",
    ],
  },
  {
    department: "org:it",
    name: "IT",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Die IT betreibt die IT und entwickelt sie weiter; außerdem pflegen wir den Katalog. Wir gehören zur Geschäftsführung und arbeiten am Standort Werk A.",
      "Wir haben die Rolle „IT-Administrator/in“ mit drei Personen. Weitere konkrete Nutzungen oder Prozesse kann ich hier nicht benennen; unbekannte Angaben bitte offen lassen.",
    ],
  },
  {
    department: "org:konstruktion",
    name: "Konstruktion",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Die Konstruktion umfasst die Mechanik- und Elektrokonstruktion. Sie gehört zur Geschäftsführung und arbeitet am Standort Werk A.",
      "Unsere Rolle heißt „Konstrukteur/in“, davon gibt es 12 Personen. Sie verwenden CAD und PLM. Weitere Rollen oder Prozesse habe ich nicht beschrieben.",
    ],
  },
  {
    department: "org:logistik",
    name: "Logistik",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Die Logistik übernimmt Wareneingang, Lager und Versand im Werk A. Sie gehört zur Geschäftsführung und zum Standort Werk A.",
      "Wir haben die Rolle „Lagermitarbeiter/in“ mit neun Personen; sie nutzen WMS. Außerdem gibt es die Rolle „Versandmitarbeiter/in“ mit fünf Personen, die WMS und das Speditionsportal verwenden.",
      "Unser Kernprozess heißt „Ware annehmen und einlagern“. Im ersten Schritt „Lieferung annehmen“ nimmt die Rolle „Lagermitarbeiter/in“ die Lieferung im WMS an und liest die Bestellung. Im zweiten Schritt „Ware einlagern“ lagert sie die Ware im WMS ein und schreibt den Wareneingang. Der Prozess steht in keinem Wertstrom, und danach folgt bei uns kein weiterer Prozess; bitte keinen ergänzen.",
      "Wir verantworten die Kennzahl „Lagerbestand“, Beschreibung: „Bestandsmenge aller Artikel am Monatsende.“ Die Einheit ist „Stück“. Eine Richtung, ein Ziel oder andere Namen haben wir dafür nicht festgelegt, und einen eigenen Bericht gibt es nicht. Woraus die Zahl berechnet wird, legt die IT fest.",
    ],
  },
  {
    department: "org:einkauf",
    name: "Einkauf",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Der Einkauf ist für den strategischen und operativen Einkauf beider Werke zuständig. Wir gehören zur Geschäftsführung und arbeiten an den Standorten Werk A und Werk B.",
      "Es gibt die Rolle „Einkäufer/in“ mit vier Personen. Sie nutzen das Einkaufsmodul des ERP, DMS und „Lieferantenbewertung.xlsx“.",
      "„Lieferantenbewertung.xlsx“ ist eine lokale Excel-Tabelle, Beschreibung: „Jährliche Bewertung nach Qualität, Termintreue und Preis“. Die lokale Schnittstelle „Umsätze je Lieferant“ exportiert quartalsweise Umsätze aus ERP und überträgt Daten zu Lieferanten, Beschreibung: „Quartalsweiser Export aus dem ERP, manuell in Excel eingefügt“. Protokoll und Auslöser sind manuell, Format ist xlsx.",
      "Unser Kernprozess heißt „Procure-to-Pay“. Er unterstützt Beschaffung. Im ersten Schritt „Bedarf ermitteln“ ermittelt die Rolle „Einkäufer/in“ den Bedarf in ERP PPS und liest Material. Im Schritt „Bestellung anlegen“ legt sie eine Bestellung in ERP Einkauf an, liest Lieferant und Material und schreibt die Bestellung.",
      "Im Schritt „Bestellung freigeben (Unterschrift)“ gibt die Rolle „Einkäufer/in“ die Bestellung durch eine manuelle Unterschrift frei. Anschließend wird der Schritt „Bestellung an Lieferanten senden“ über EDI ausgeführt: er liest Bestellung und nutzt die Schnittstellen ERP–EDI Bestellung und EDI–Lieferant Bestellung. Den Ausführenden dieses EDI-Schritts habe ich nicht festgelegt, bitte nicht erfinden.",
      "Im Schritt „Wareneingang buchen“ bucht die Rolle „Lagermitarbeiter/in“ aus der Logistik den Wareneingang im WMS: sie liest Bestellung und schreibt Wareneingang. Im letzten Schritt „Rechnung prüfen und buchen“ prüft und bucht die Rolle „Einkäufer/in“ die Rechnung in ERP Finanzbuchhaltung, liest Wareneingang und Bestellung und schreibt Eingangsrechnung. Diese Reihenfolge ist maßgeblich; Grenzen bei fremden Rollen oder unbekannten Ausführenden bitte offen benennen.",
      "Im Wertstrom „Auftragsabwicklung“ steht unser „Procure-to-Pay“ im Abschnitt „Beschaffung“. Danach geht es in der Produktion mit „Plan-to-Produce“ weiter.",
    ],
  },
  {
    department: "org:produktion",
    name: "Produktion",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Die Produktion fertigt Teile im Werk B und montiert im Werk A. Sie gehört zur Geschäftsführung und arbeitet an beiden Standorten.",
      "Die Rolle „Fertigungsplaner/in“ hat drei Personen und verwendet ERP PPS, MES und „Schichtplan.xlsx“. Die Rolle „Maschinenbediener/in“ hat 85 Personen und verwendet MES und die BDE-Terminals der Montage. „Schichtplan.xlsx“ ist eine lokale Tabelle, Beschreibung: „Schichtplanung je Halle, gepflegt von der Fertigungsplanung“; Kategorie Tabellenkalkulation.",
      "Unser Kernprozess „Plan-to-Produce“ unterstützt Produktionsplanung, Fertigungssteuerung sowie BDE/MDE. Im ersten Schritt „Fertigungsauftrag einplanen“ plant die Rolle „Fertigungsplaner/in“ den Fertigungsauftrag in ERP PPS ein; sie liest Material, Arbeitsplan und Stückliste und schreibt Fertigungsauftrag.",
      "Im Schritt „Feinplanung und Reihenfolge“ arbeitet die Rolle „Fertigungsplaner/in“ im MES und liest Fertigungsauftrag. Im Schritt „Fertigen und Rückmelden“ fertigt die Rolle „Maschinenbediener/in“ und meldet im MES zurück; sie schreibt Rückmeldung und nutzt Edge–MES und BDE–MES.",
      "Im letzten Schritt „Auftrag im ERP abschließen“ schließt die Rolle „Fertigungsplaner/in“ den Auftrag ab: System ERP PPS, gelesen wird Rückmeldung. Keine zusätzlichen Schritte, Schleifen oder Verantwortlichen hinzuerfinden.",
      "Wir erstellen den Bericht „Schichtbericht“ in „Schichtplan.xlsx“, Rhythmus: „wöchentlich“. Er geht an zwei Empfänger: an unsere Rolle „Fertigungsplaner/in“ und an die Abteilung Geschäftsführung als Ganzes, nicht an eine Rolle dort. Eine eigene Kennzahl, eine Beschreibung oder andere Namen hat er nicht.",
      "Im Wertstrom „Auftragsabwicklung“ steht unser „Plan-to-Produce“ im Abschnitt „Fertigung“. Welcher Prozess danach folgt, ist in meinen Angaben nicht beschrieben; bitte keinen ergänzen.",
    ],
  },
  {
    department: "org:vertrieb",
    name: "Vertrieb",
    locale: "de",
    version: "muster-persona/8",
    answers: [
      "Der Vertrieb verkauft Komponenten und Ersatzteile. Er gehört zur Geschäftsführung und arbeitet am Standort Werk A.",
      "Die Rolle „Außendienst“ hat fünf Personen und nutzt CRM. Die Rolle „Vertriebsinnendienst“ hat sieben Personen und nutzt CRM, ERP Vertrieb, ERP Finanzbuchhaltung und DMS. Die Abteilung als Ganzes nutzt DMS mit dem Zweck „Angebote und Auftragsbestätigungen ablegen“.",
      "Unser Kernprozess heißt „Order-to-Cash“, Beschreibung: „Von der Kundenanfrage bis zur Rechnung. Die Fakturierung übernimmt der Vertriebsinnendienst.“ Er unterstützt Angebotserstellung, Auftragsabwicklung und Versandabwicklung. Die Ausführenden sind die Rolle „Vertriebsinnendienst“ und die Rolle „Versandmitarbeiter/in“ der Logistik; deren Abteilungsgrenze nicht einfach verschwinden lassen.",
      "Im ersten Schritt „Angebot erstellen“ arbeitet der Innendienst im CRM, liest Kunde und schreibt Angebot. Danach führt er „Auftrag erfassen“ im ERP Vertrieb aus, liest Angebot und Kunde und schreibt Kundenauftrag. Das Angebot wird dabei erneut eingetippt; es gibt keine Schnittstelle, die Angebot aus CRM in ERP überträgt.",
      "Danach führt der Innendienst „Auftragsbestätigung senden“ im ERP Vertrieb aus und liest Kundenauftrag. Anschließend führt der Versand „Kommissionieren“ im WMS aus, liest Kundenauftrag und schreibt Lieferschein. Danach führt er „Versand an Spediteur übergeben“ über WMS aus, liest Lieferschein und nutzt WMS–Spedition.",
      "Zuletzt führt der Innendienst „Rechnung stellen“ in ERP Finanzbuchhaltung aus, liest Lieferschein und Kundenauftrag, schreibt Ausgangsrechnung und nutzt ERP–DMS Belege. Das sind die beschriebenen Schritte in dieser Reihenfolge; keine neuen Prozessdetails ergänzen.",
      "Wir führen die Kennzahl „Umsatz“. Eine Beschreibung, Einheit, Richtung oder ein Ziel haben wir dafür noch nicht festgelegt, bitte nichts davon ergänzen; sie heißt bei uns trotzdem „Umsatz“, auch wenn die Geschäftsführung ihren Nettoumsatz auch so nennt. Einen eigenen Bericht hat der Vertrieb nicht.",
      "Im Kundenstamm pflegen wir die Kontakt- und Vertriebsdaten. Das Feld „Kundennummer“ bedeutet: „Eindeutige Nummer des Kunden, vom CRM vergeben.“ Es heißt bei uns auch „Debitorennummer“. Das Feld „Branche“ hat die Codes „MB“ für „Maschinenbau“, „AU“ für „Automotive“ und „SO“ ohne Bezeichnung. In der Ausgangsrechnung, die wir im Schritt „Rechnung stellen“ schreiben, gilt für das Feld „Rechnungsdatum“ der Hinweis: „Bei Sammelrechnungen das Datum der letzten Lieferung.“ Weitere Felder oder Bedeutungen kann ich nicht benennen.",
      "Im Wertstrom „Auftragsabwicklung“ steht unser „Order-to-Cash“ im Abschnitt „Auftrag“. Danach geht es an zwei Stellen weiter: beim Einkauf mit „Procure-to-Pay“ und in der Produktion mit „Plan-to-Produce“.",
    ],
  },
];
/** The persona set's version for a report's sourceVersions: the sorted distinct persona versions. */
export const PERSONA_SET_VERSION = [...new Set(DEPARTMENT_PERSONAS.map((p) => p.version))]
  .sort()
  .join(",");
export function nextPersonaAnswer(persona: DepartmentPersona, index: number): string | null {
  return persona.answers[index] ?? null;
}
