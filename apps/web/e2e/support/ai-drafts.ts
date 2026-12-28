/**
 * What the stand-in AI answers in the purchasing case of the demo company (#581): a revision of the instruction and of the test case
 * at „Bestellung anlegen“ (process `p2p`) for the scenario's new ERP, and a further test case. They hold what the model says about
 * the new ERP, and leave open what no source says, as the AI is told to. The picture of today's ERP is left out: it is no longer right.
 * Shared by the case (`demo-case/ai-drafts.spec.ts`) and the guides' pictures, so both show the same texts.
 */

/** The open points of the revised instruction, and what the Key-User writes instead. */
export const INSTRUCTION_POINTS = [
  {
    open: "Heißt der Menüpunkt im neuen ERP auch Bestellung anlegen?",
    settled: "Im neuen ERP heißt der Menüpunkt Neue Bestellung.",
  },
  {
    open: "Welche Meldung zeigt das neue ERP, wenn der Lieferant nicht freigegeben ist?",
    settled:
      "Ist der Lieferant nicht freigegeben, meldet das neue ERP, dass er für dieses Werk gesperrt ist.",
  },
] as const;

/** The one open result of the revised test case. */
export const TEST_POINT = {
  open: "Welche Meldung erscheint im neuen ERP?",
  settled:
    "Das neue ERP meldet, dass der Lieferant für dieses Werk gesperrt ist, und speichert nichts",
} as const;

export const HANDED_ON =
  "Das neue ERP vergibt die Bestellnummer und gibt die Bestellung sofort an das heutige ERP weiter.";

const INSTRUCTION = `## Wofür

Aus einem Bedarf wird eine Bestellung, die der Lieferant erhält und gegen die der Wareneingang bucht.

## Voraussetzungen

- Der Lieferant ist im heutigen ERP angelegt und für das Lieferwerk freigegeben. Von dort kommt er ins neue ERP.
- Das Material hat Einkaufsdaten: Preis, Bezugsquelle, Lieferzeit.

## Schritte

**Offen:** ${INSTRUCTION_POINTS[0].open}

1. Im neuen ERP die Bestellung anlegen und den **Lieferanten** wählen.
2. **Lieferwerk** wählen: Stammwerk oder Montagewerk.
3. Je Position **Material**, **Menge** und **Liefertermin** eintragen. Weicht der Preis vom Angebot ab, erst mit dem Lieferanten klären.
4. Speichern. ${HANDED_ON}
5. Ab 5.000 EUR Nettowert im heutigen ERP das Freigabeblatt drucken und zur Unterschrift geben. Darunter geht die Bestellung von dort sofort per EDI an den Lieferanten.

## Wenn etwas nicht klappt

**Offen:** ${INSTRUCTION_POINTS[1].open}

- Der vorgeschlagene Termin liegt in der Vergangenheit: Die Lieferzeit in den Einkaufsdaten fehlt. Termin von Hand eintragen und die Einkaufsdaten ergänzen.
`;

const TEST = `## Ausgangslage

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
| Zweite Bestellung: Lieferant 70288, Lieferwerk Montagewerk, speichern | Offen: ${TEST_POINT.open} |
`;

/** An answer of the stand-in AI to a request for a document. */
const answer = (markdown: string, contradictions: readonly object[] = []) => ({
  text: JSON.stringify({ name: "", markdown, contradictions }),
});

export const revisedInstruction = answer(INSTRUCTION, [
  {
    source: "",
    says: "Die Bestellung entsteht im heutigen ERP.",
    model: "Der Schritt läuft im System „Neues ERP“.",
  },
]);
export const revisedTest = answer(TEST);

export const EXCEPTION = {
  name: "Testfall: Übergabe an das heutige ERP ist gestört",
  question: "Woran erkennt der Einkauf, dass die Übergabe nicht geklappt hat?",
  settled: "Sie fehlt dort, und im neuen ERP steht bei ihr „nicht übertragen“",
} as const;
/** The further test case; its first result comes from the revised instruction. */
export const furtherTestCases = {
  text: JSON.stringify({
    cases: [
      {
        name: EXCEPTION.name,
        kind: "exception",
        steps: ["bestellen"],
        branches: [],
        initial:
          "Testsystem des neuen ERP, angemeldet als Einkäufer/in. Die Schnittstelle zum heutigen ERP ist abgeschaltet.",
        data: "Lieferant 70125, Lieferwerk Stammwerk, eine Position LA-6208",
        rows: [
          {
            action: "Bestellung im neuen ERP speichern",
            expected: "Das neue ERP vergibt die Bestellnummer",
            source: "document:einkauf.bestellung_anlegen",
          },
          {
            action: "Die Bestellung im heutigen ERP suchen",
            expected: EXCEPTION.question,
            source: "",
          },
        ],
      },
    ],
  }),
};
