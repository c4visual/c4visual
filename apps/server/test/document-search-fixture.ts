/** The search in documents (#566) on twelve short texts, and twenty things people type. */
export const DOCUMENTS: Readonly<Record<string, { readonly name: string; readonly text: string }>> =
  {
    bestellung_anlegen: {
      name: "Bestellung im ERP anlegen",
      text: `# Bestellung im ERP anlegen

Diese Anleitung beschreibt, wie der Einkauf eine Normalbestellung erfasst.

1. Transaktion **ME21N** aufrufen.
2. Lieferant und Einkaufsorganisation eintragen.
3. Je Position Material, Menge und Lieferdatum erfassen. Die Mengeneinheit kommt aus dem Materialstamm.
4. Auf „Prüfen“ klicken, dann speichern.

Fehlt der Preis, zuerst den Infosatz pflegen.
`,
    },
    bestellung_freigeben: {
      name: "Bestellung freigeben",
      text: `# Bestellung freigeben

Ab 5.000 Euro braucht jede Bestellung eine Unterschrift der Einkaufsleitung.

## Bestellfreigabe erteilen

1. Transaktion ME29N öffnen.
2. Beleg prüfen: Lieferant, Preis und Kostenstelle.
3. Den Freigabecode setzen und sichern. Danach ist die Bestellung freigegeben und wird gedruckt.
`,
    },
    wareneingang: {
      name: "Wareneingang zur Bestellung",
      text: `# Wareneingang zur Bestellung

## Ware annehmen

Lieferschein mit der Bestellung vergleichen. Beschädigte Ware auf den Sperrplatz stellen.

## Eingang buchen

1. MIGO starten, Bewegungsart \`101\` wählen.
2. Bestellnummer vom Lieferschein scannen.
3. Mengen prüfen und die Buchung sichern. Das Etikett druckt der Drucker am Tor.
`,
    },
    rechnung_pruefen: {
      name: "Eingangsrechnungen bearbeiten",
      text: `# Eingangsrechnungen bearbeiten

Die Buchhaltung gleicht jede Rechnung mit Bestellung und Wareneingang ab.

- Abweichungen über 2 % werden gesperrt.
- Gesperrte Rechnungen klärt der Einkauf mit dem Lieferanten.
- Skonto beachten.
`,
    },
    neuteil: {
      name: "Neuteil anlegen",
      text: `# Neuteil anlegen

Pflichtfelder im Materialstamm, wenn die Konstruktion ein neues Teil braucht:

| Feld | Bedeutung |
| --- | --- |
| Werkstoff | Kurzbezeichnung nach Norm |
| Warengruppe | wird im Einkauf ausgewertet |
| Prüfplan | nur bei Teilen mit Erstmusterprüfung |
`,
    },
    stueckliste: {
      name: "Stückliste ändern",
      text: `# Stückliste ändern

Änderungen an Stücklisten nur mit Änderungsnummer. Die Arbeitsvorbereitung wird benachrichtigt.
Alte Positionen nicht löschen, sondern ein Gültigkeitsende setzen.
`,
    },
    inventur: {
      name: "Inventur im Hochregallager",
      text: `# Inventur im Hochregallager

Gezählt wird mit dem Handscanner. Differenzen über drei Stück zählt eine zweite Person nach.
Während der Zählung sind die Lagerplätze gesperrt; es gibt keine Umlagerungen.
`,
    },
    versand: {
      name: "Lieferung versenden",
      text: `# Lieferung versenden

1. Kommissionierte Paletten wiegen und Frachtpapiere drucken.
2. Spedition anrufen.
3. Warenausgang buchen (VL02N). Der Kunde erhält die Versandanzeige.
`,
    },
    maschine_stoerung: {
      name: "Störung an der Fräsmaschine melden",
      text: `# Störung an der Fräsmaschine melden

Maschine anhalten, Not-Halt nur bei Gefahr. Störmeldung am Terminal erfassen und die Instandhaltung rufen.
Ersatzteile lagern im Schrank neben Halle 3.
`,
    },
    passwort: {
      name: "Am ERP anmelden",
      text: `# Am ERP anmelden

Benutzername ist die Personalnummer. Nach fünf falschen Versuchen ist das Kennwort gesperrt; der IT-Service setzt es zurück.
`,
    },
    erp_fehler: {
      name: "Bekannte Fehler im ERP",
      text: `# Bekannte Fehler im ERP

## ORA-00942: table or view does not exist

Der Auswertung fehlt ein Leserecht. Der IT-Service vergibt es für die Tabelle mit der Spalte \`C_ORDER_ID\`.

## Beleg wird von einem anderen Benutzer bearbeitet

Zehn Minuten warten, dann die Sperre in SM12 löschen lassen.
`,
    },
    edi: {
      name: "Schnittstelle zum Lieferantenportal",
      text: `# Schnittstelle zum Lieferantenportal

Aufträge gehen als ORDERS-Nachricht hinaus. Bleibt eine Auftragsbestätigung aus, das Protokoll des Konverters lesen und die Übertragung wiederholen.
`,
    },
  };

/** What somebody types, and the document they look for: among the first five hits. */
export const QUERIES: readonly (readonly [query: string, document: string])[] = [
  ["Wareneingang buchen", "wareneingang"],
  ["Wareneingänge", "wareneingang"],
  ["gebuchte Ware", "wareneingang"],
  ["ME21N", "bestellung_anlegen"],
  ["me29n", "bestellung_freigeben"],
  ["VL02N", "versand"],
  ["freigabe", "bestellung_freigeben"],
  ["Wie gebe ich eine Bestellung frei?", "bestellung_freigeben"],
  ["Bestellungen anlegen", "bestellung_anlegen"],
  ["Bestellung erfassen", "bestellung_anlegen"],
  ["ORA-00942", "erp_fehler"],
  ["ORA-00942: Tabelle oder View nicht vorhanden", "erp_fehler"],
  ["order_id", "erp_fehler"],
  ["Stueckliste", "stueckliste"],
  ["Stücklisten geändert", "stueckliste"],
  ["Pflichtfeld Warengruppe", "neuteil"],
  ["Prüfpläne", "neuteil"],
  ["Rechnung gesperrt", "rechnung_pruefen"],
  ["Kennwort zurücksetzen", "passwort"],
  ["Auftragsbestätigungen fehlen", "edi"],
];

/**
 * The same on the demo company (`examples/demo-company`): word forms, umlauts, codes, whole questions and pasted messages,
 * written down before the first run. A document there is `document:<department>.<id>`, in the catalog `document:<id>`.
 */
export const DEMO_QUERIES: readonly (readonly [query: string, document: string])[] = [
  ["Wareneingang buchen", "logistik.lieferung_annehmen"],
  ["Lieferscheine gescannt", "logistik.lieferung_annehmen"],
  ["beschädigte Ware", "logistik.lieferung_annehmen"],
  ["Teillieferungen", "logistik.teillieferung_testen"],
  ["Etiketten drucken", "logistik.lieferung_annehmen"],
  ["EK-2140", "erp_fehlermeldungen"],
  ["we-1120", "erp_fehlermeldungen"],
  ["VK-0410: Kreditlimit überschritten", "erp_fehlermeldungen"],
  ["3075", "arbeitsvorbereitung.neuteil_anlegen"],
  ["Pflichtfelder Neuteile", "arbeitsvorbereitung.neuteil_anlegen"],
  ["Losgroesse", "arbeitsvorbereitung.neuteil_anlegen"],
  ["Wer muss die Bestellung unterschreiben?", "einkauf.bestellung_freigeben"],
  ["Freigabeblatt", "einkauf.bestellung_freigeben"],
  ["freigabe ab 50.000 Euro", "einkauf.bestellung_freigeben"],
  ["Bestellungen anlegen", "einkauf.bestellung_anlegen"],
  ["Lieferwerk ändern", "einkauf.bestellung_anlegen"],
  ["Wunschtermin eintragen", "auftragsabwicklung.kundenauftrag_anlegen"],
  ["Kundenaufträge erfassen", "auftragsabwicklung.kundenauftrag_anlegen"],
  ["Nothalt Prüfstand", "qualitaet.endpruefung_am_pruefstand"],
  ["Motor nicht bestanden", "qualitaet.endpruefung_am_pruefstand"],
];

/**
 * How German words change, and codes: how well the text has the least of the words (`levelOf`). The SQL of the search
 * must say the same of each (`document-search.test.ts`).
 */
export const WORD_FORMS: readonly (readonly [
  query: string,
  text: string,
  level: 0 | 1 | 2 | 3 | 4 | 5,
])[] = [
  ["Abschluss", "Den Auftrag abschließen.", 2],
  ["abschließen", "Nach dem Abschluss drucken.", 2],
  ["schließen", "Das Tor ist geschlossen.", 1],
  ["angeschlossen", "Den Scanner anschließen.", 2],
  ["Freigabe", "Die Bestellung freigeben.", 2],
  ["Freigabe", "Ohne Bestellfreigabe.", 3],
  ["Bestellung", "Bestellungen prüfen.", 4],
  ["Konto", "Konten abstimmen.", 2],
  ["Firma", "Zwei Firmen.", 2],
  ["Storno", "Den Beleg stornieren.", 2],
  ["Email", "Eine E-Mail senden.", 5],
  ["Nothalt", "Den Not-Halt drücken.", 5],
  ["SAP-System", "Im SAP System.", 5],
  ["5000", "Ab 5.000 Euro.", 5],
  ["5.000", "Ab 5000 Euro.", 5],
  ["ME21N", "Transaktion ME21N aufrufen.", 5],
  ["21n", "Transaktion ME21N aufrufen.", 3],
  ["00942", "Fehler ORA-00942 im Dialog.", 3],
  ["ORDER", "Die Spalte C_ORDER_ID.", 3],
  ["Halle 3", "In Halle 5, Regal 13.", 0],
  // A digit is searched with the spaces around it, so it never counts as a whole word.
  ["Halle 3", "In Halle 3.", 3],
  ["Müller", "Bei Mueller anrufen.", 5],
  // An abbreviation only for itself; alone it is a word like others, which may be a beginning.
  ["MES starten", "Am MES anmelden und starten.", 5],
  ["MES starten", "Das MES-Terminal starten.", 4],
  ["MES starten", "Unter mes.example.com starten.", 4],
  ["MES starten", "Den erp-mes-abgleich starten.", 4],
  ["MES starten", "Unter portal.mes starten.", 4],
  ["MES starten", "Unter games.example.com starten.", 1],
  ["ÖL prüfen", "Das alt-oel prüfen.", 4],
  ["EDI lesen", "EDIFACT lesen.", 4],
  ["EDI lesen", "Den Editor lesen.", 1],
  ["ID suchen", "Die Spalte C_ORDER_ID suchen.", 4],
  ["LKW beladen", "Zwei LKWs beladen.", 4],
  ["MES starten", "Die Messe starten.", 1],
  ["MES", "Auf der Messe.", 4],
  ["Mes starten", "Die Messe starten.", 4],
  ["100%_", "Zu 100 Prozent.", 5],
  ["Inventur", "Die Bestellung freigeben.", 0],
];
