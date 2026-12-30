import { readFileSync } from "node:fs";

// Old texts and what a revision made of them (#837), all invented. `wanted` was written before the rule ran on them: the sentences a careful person wants to look at again.

const demo = (path: string) =>
  readFileSync(
    new URL(`../../../examples/demo-company/departments/${path}`, import.meta.url),
    "utf8",
  );

export const ORDER = demo("einkauf/anleitungen/bestellung-anlegen.md");
export const RELEASE = demo("einkauf/anleitungen/bestellung-freigeben.md");
const ORDER_TEST = demo("einkauf/testfaelle/bestellung-anlegen.md");

type Kind = "missing" | "number" | "wording";
export interface Revision {
  readonly name: string;
  readonly before: string;
  readonly after: string;
  /** Entries nobody would miss, which the rule shows all the same. */
  readonly extra?: readonly string[];
  /** How the old sentence begins. */
  readonly wanted: readonly (readonly [Kind, string])[];
}

const change = (text: string, ...changes: readonly (readonly [string, string])[]) =>
  changes.reduce((all, [from, to]) => {
    if (!all.includes(from)) throw new Error(`not in the text: ${from}`);
    return all.replace(from, to);
  }, text);

/** What the AI answered on 2026-12-28 and 2026-12-29 (`revision-without-a-file` of `pnpm eval-drafts`), as the difference to the text it revised. */
const SIGNED = [
  "drucken und zur Unterschrift geben.",
  "drucken und der Einkaufsleitung zur Unterschrift geben.",
] as const;
const END = "sofort per EDI an den Lieferanten.";

const INSPECTION = `## Wofür

Jede Lieferung von Kugellagern wird geprüft, bevor sie ins Lager geht.

## Schritte

1. Lieferschein scannen und die Menge vergleichen. Abweichungen bis 2 % werden angenommen.
2. Aus jeder Palette mindestens 5 Teile entnehmen. Bei Lieferungen über 1.000 Stück sind es 20 Teile.
3. Durchmesser messen: erlaubt sind 62 mm ± 0,02 mm.
4. Härte prüfen. Unter 58 HRC wird die Palette gesperrt.
5. Das Protokoll innerhalb von 2 Arbeitstagen im DMS ablegen.
6. Gesperrte Ware spätestens nach 14 Tagen an den Lieferanten zurückschicken. Darüber entscheidet die Qualitätsleitung.
7. Bei mehr als drei gesperrten Lieferungen im Jahr den Einkauf informieren.

## Hinweise

- Das Messgerät wird alle 12 Monate kalibriert.
- Fragen beantwortet die Qualitätssicherung.
- Den Prüfplan 4711 nicht verwenden, er gilt seit dem 01.03.2025 nicht mehr.
`;

const INVOICE = `## Steps

1. Open the invoice in the ERP and compare it with the order.
2. Approve differences of up to 50 EUR yourself. Above that, ask the buyer.
3. From EUR 10,000 a second person has to approve. Never approve your own order.
4. Post the invoice within 3 days, or the discount of 2% is lost.
5. File the invoice in the DMS. It is kept for ten years.

## If something goes wrong

- **FI-0815**: the period is closed. Post on the first day of the next one.
- No goods receipt after 5 days: call the warehouse, extension 214.
`;

const SHIPPING = `## Schritte

| Gewicht | Versandart | Frist |
|---|---|---|
| bis 30 kg | Paketdienst | 16 Uhr |
| 30 bis 500 kg | Spedition | 12 Uhr |
| über 500 kg | Eigener Lkw | am Vortag |

Sendungen ab 2.500 EUR werden versichert. Die Versicherung kostet 0,3 % des Werts.

Gefahrgut geht nie mit dem Paketdienst. Für Gefahrgut unterschreiben zwei Personen.

Ab 5 Paletten den Versand einen Tag vorher anmelden.
`;

export const REVISIONS: readonly Revision[] = [
  {
    name: "the AI on 2026-12-28",
    before: ORDER,
    after: change(ORDER, SIGNED, [
      END,
      `${END}\n\n**Offen:** Gilt die Wertgrenze von 5.000 EUR noch? Das Architekturmodell zeigt die Freigabe durch die Einkaufsleitung vor jedem Versand, ohne Wertgrenze.\n\n**Offen:** Es fehlt, wie die Bestellung nach der Unterschrift zum Versand per EDI freigegeben wird und wer das tut.`,
    ]),
    wanted: [["wording", "Ab 5.000 EUR Nettowert"]],
  },
  {
    name: "the AI on 2026-12-29",
    before: ORDER,
    after: change(ORDER, SIGNED, [
      END,
      `${END}\n\n**Offen:** Es fehlt, wie eine Bestellung ab 5.000 EUR Nettowert nach der Unterschrift an den Lieferanten geht und wer das Senden auslöst.`,
    ]),
    wanted: [["wording", "Ab 5.000 EUR Nettowert"]],
  },
  {
    name: "the instruction of the demo company for its new ERP",
    before: ORDER,
    after: change(
      ORDER,
      ["Nettowert das Freigabeblatt", "Nettowert im heutigen ERP das Freigabeblatt"],
      ["geht die Bestellung sofort", "geht die Bestellung von dort sofort"],
      ["Im ERP **Einkauf → Bestellung anlegen** öffnen", "Im neuen ERP die Bestellung anlegen"],
      ["- **EK-2140** beim Sichern: Der Lieferant ist für das Lieferwerk nicht freigegeben.", "-"],
    ),
    wanted: [
      ["wording", "Ab 5.000 EUR Nettowert"],
      ["wording", "Darunter geht"],
    ],
  },
  {
    name: "the test case of the demo company for its new ERP",
    before: ORDER_TEST,
    after: `## Ausgangslage

Testsystem des neuen ERP, angemeldet als Einkäufer/in. Der Lieferant 70125 ist für das Stammwerk freigegeben, der Lieferant 70288 nicht für das Montagewerk.

## Testdaten

| Feld | Wert |
|---|---|
| Lieferant | 70125 Musterlager GmbH |
| Lieferwerk | Stammwerk |
| Position 10 | LA-6208, 200 Stück |
| Position 20 | LA-6310, 80 Stück |

## Schritte

| Schritt | Erwartetes Ergebnis |
|---|---|
| Bestellung mit den Testdaten im neuen ERP erfassen | Der Nettowert ist 1.882,00 EUR |
| Speichern | Eine Bestellnummer wird vergeben |
| Bestellung im heutigen ERP öffnen | Sie ist da, mit derselben Nummer und beiden Positionen |
| Zweite Bestellung: Lieferant 70288, Lieferwerk Montagewerk, speichern | Offen: Welche Meldung erscheint im neuen ERP? |
`,
    wanted: [
      ["missing", "Menge der Position 10"],
      ["wording", "Bestellung mit den Testdaten"],
      ["wording", "Zweite Bestellung"],
    ],
  },
  {
    name: "the release without the second signature",
    before: RELEASE,
    after: change(RELEASE, [
      "4. Ab 50.000 EUR unterschreibt zusätzlich die **Geschäftsführung**.\n",
      "",
    ]),
    wanted: [["missing", "Ab 50.000 EUR"]],
  },
  {
    name: "an inspection, revised at many places",
    before: INSPECTION,
    after: `## Wofür

Jede Lieferung von Kugellagern wird geprüft, bevor sie ins Lager geht.

## Schritte

1. Lieferschein mit dem Handscanner scannen und die Menge vergleichen. Abweichungen bis zu 2 Prozent werden angenommen.
2. Aus jeder Palette 5 Teile entnehmen. Bei Lieferungen ab 1000 Stück sind es 20 Teile.
3. Den Durchmesser messen: Erlaubt sind 62 mm ± 0,2 mm.
4. Härte prüfen. Unter 58 HRC wird die Palette im LVS gesperrt.
5. Protokoll innerhalb von zwei Arbeitstagen im DMS ablegen.
6. Gesperrte Ware an den Lieferanten zurückschicken. Darüber entscheidet die Qualitätsleitung.

## Hinweise

- Das Messgerät wird alle 12 Monate **kalibriert**.
- Fragen beantwortet das Team der Qualitätssicherung.
`,
    wanted: [
      ["missing", "Bei mehr als drei"],
      ["missing", "Den Prüfplan 4711"],
      ["number", "Aus jeder Palette"],
      ["number", "Bei Lieferungen über 1.000"],
      ["number", "Durchmesser messen"],
      ["number", "Gesperrte Ware"],
      ["wording", "Unter 58 HRC"],
    ],
  },
  {
    name: "an English instruction",
    before: INVOICE,
    after: `## Steps

1. Open the invoice in the new ERP and compare it with the order.
2. Approve differences up to 50 EUR yourself. Above that, ask the buyer.
3. A second person has to approve from 10,000 EUR. Never approve your own order.
4. Post the invoice within 3 days. Otherwise the discount of 2 % is lost.
5. File the invoice in the DMS.

## If something goes wrong

- The period is closed: post on the first day of the next one.
- No goods receipt after 5 days: call the warehouse.
`,
    wanted: [
      ["missing", "It is kept for ten years"],
      ["number", "No goods receipt after 5 days"],
    ],
    extra: ["Approve differences of up to 50 EUR", "Post the invoice within 3 days"],
  },
  {
    name: "rules in a table",
    before: SHIPPING,
    after: change(
      SHIPPING,
      ["| über 500 kg | Eigener Lkw | am Vortag |", "| über 500 kg | Spedition | am Vortag |"],
      ["| 16 Uhr |", "| 15 Uhr |"],
      ["ab 2.500 EUR werden versichert", "ab 2.500 EUR werden immer versichert"],
      ["Für Gefahrgut unterschreiben zwei Personen.", "Gefahrgut wird unterschrieben."],
      [
        "Ab 5 Paletten den Versand einen Tag vorher anmelden.",
        "Den Versand ab 5 Paletten einen Tag vorher anmelden.",
      ],
    ),
    wanted: [
      ["missing", "Für Gefahrgut unterschreiben zwei Personen"],
      ["number", "bis 30 kg"],
      ["wording", "über 500 kg"],
      ["wording", "Sendungen ab 2.500 EUR"],
    ],
  },
];
