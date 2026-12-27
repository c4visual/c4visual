/**
 * The search in documents (#566) on twelve short texts, and twenty things people type. The queries name a document by
 * its id, so the list can move to other texts: give each id its new one.
 */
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
