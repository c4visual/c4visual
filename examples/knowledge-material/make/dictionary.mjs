// Writes erp-dictionary/erp-dictionary.csv: all tables and columns of the invented ERP, as an export
// of a database's INFORMATION_SCHEMA. The tables the demo company's model describes
// (examples/demo-company/catalog/schemas/erp.c4v) are read from there and taken over column by
// column; DIFFERENCE is the one place where the two do not agree, on purpose. The other tables come
// from the lists below. No clock, no randomness: the same lists give the same file.
// Run: node examples/knowledge-material/make/dictionary.mjs

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const TABLES = 300;
/** The model says NCHAR(2). */
const DIFFERENCE = { table: "RUECKMELDUNG", column: "AUSSCHUSSGRUND", type: "NCHAR(4)" };

const here = (file) => new URL(file, import.meta.url);

/** The physical tables of the demo company's model: name, columns, types and keys. */
export function modelTables(source) {
  const tables = [];
  let holds = "";
  let column;
  const plain = source.replace(/\/\/[^\n]*/g, "").replace(/"""[\s\S]*?"""/g, '""');
  const token =
    /\btable \w+ "([^"]+)"|\bholds (\w+)|\bcolumn (\w+) "([^"]+)"|\b(key)\b|\bdatatype "([^"]+)"/g;
  for (const [, table, held, id, name, key, type] of plain.matchAll(token)) {
    if (table) tables.push({ name: table, columns: [] });
    else if (held) holds = held;
    else if (id) {
      column = { name, key: false, type: "", text: `${words(id)} (${words(holds)})` };
      tables.at(-1).columns.push(column);
    } else if (key) column.key = true;
    else if (type) column.type = type;
  }
  return tables;
}

const words = (id) =>
  id
    .split("_")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ")
    .replace(/ae/g, "ä")
    .replace(/oe/g, "ö")
    .replace(/(?<![aeq])ue/g, "ü");

// name | what it is | its own columns: NAME:type:text
const OBJECTS = `
LIEFERANT_FREIGABE|Freigabe eines Lieferanten je Werk|LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;WERK*:NCHAR(4):Werk, für das die Freigabe gilt;FREIGABE_STATUS:NCHAR(2):10 in Prüfung, 20 freigegeben, 90 gesperrt;GUELTIG_BIS:DATE:Ende der Freigabe, leer ohne Ende;FREIGEGEBEN_VON:NVARCHAR(12):Benutzer, der freigegeben hat
LIEFERANT_BANK|Bankverbindungen der Lieferanten|LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;BANK_LFD*:INT:Laufende Nummer;IBAN:NVARCHAR(34):Internationale Kontonummer;BIC:NVARCHAR(11):Bankkennung
LIEFERANT_ANSPRECH|Ansprechpartner bei Lieferanten|LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;LFD_NR*:INT:Laufende Nummer;FUNKTION:NCHAR(2):Aufgabe der Person;TELEFON:NVARCHAR(30):Telefonnummer
EINKAUFSDATEN|Einkaufsdaten: Material je Lieferant|MATNR*:NVARCHAR(18):Materialnummer;LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;PREIS:DECIMAL(13,4):Einkaufspreis je Preiseinheit;PREISEINHEIT:INT:Preis gilt für so viele Einheiten;MINDESTMENGE:DECIMAL(13,3):Kleinste Bestellmenge;PLANLIEFERZEIT:INT:Wiederbeschaffung in Kalendertagen;BEVORZUGT:BIT:Wird von der Disposition vorgeschlagen
QUOTIERUNG|Aufteilung des Bedarfs auf Lieferanten|MATNR*:NVARCHAR(18):Materialnummer;LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;ANTEIL:DECIMAL(5,2):Anteil in Prozent
RAHMENVERTRAG|Rahmenverträge mit Lieferanten|RAHMEN_NR*:NVARCHAR(10):Nummer des Vertrags;LIEFERANT_NR:NVARCHAR(10):Nummer des Lieferanten;ZIELMENGE:DECIMAL(13,3):Vereinbarte Gesamtmenge;ABRUFMENGE:DECIMAL(13,3):Bisher abgerufen;LAUFZEIT_BIS:DATE:Ende der Laufzeit
BANF|Bestellanforderungen der Abteilungen|BANF_NR*:NVARCHAR(10):Nummer der Anforderung;MATNR:NVARCHAR(18):Materialnummer;MENGE:DECIMAL(13,3):Angeforderte Menge;BEDARFSDATUM:DATE:Benötigt am;BESTELL_NR:NVARCHAR(10):Daraus entstandene Bestellung
BESTELLSTRATEGIE|Regeln für die Freigabe von Bestellungen|STRATEGIE*:NCHAR(2):Kürzel der Strategie;AB_WERT:DECIMAL(15,2):Gilt ab diesem Nettowert;STUFE:INT:Reihenfolge der Freigabe;ROLLE:NVARCHAR(20):Rolle, die freigibt
LIEFERERINNERUNG|Erinnerungen an verspätete Lieferungen|BESTELL_NR*:NVARCHAR(10):Nummer der Bestellung;POS_NR*:INT:Position;STUFE*:INT:Stufe der Erinnerung;VERSANDT_AM:DATETIME2:Zeitpunkt der E-Mail
LOHNBEISTELLUNG|Beigestellte Teile beim Lohnbearbeiter|LIEFERANT_NR*:NVARCHAR(10):Nummer des Lieferanten;MATNR*:NVARCHAR(18):Materialnummer;BESTAND_LIEFERANT:DECIMAL(13,3):Menge, die dort liegt
LAGERPLATZ|Lagerplätze je Lagerort|LAGERORT*:NCHAR(4):Lagerort;PLATZ*:NVARCHAR(10):Kennzeichen des Platzes;MAX_GEWICHT:DECIMAL(9,2):Tragfähigkeit in Kilogramm;GESPERRT:BIT:Platz darf nicht benutzt werden
LAGERBEWEGUNG|Zu- und Abgänge im Lager|BEWEGUNG_NR*:NVARCHAR(12):Nummer der Bewegung;MATNR:NVARCHAR(18):Materialnummer;BEWEGUNGSART:NCHAR(3):Art, z. B. 101 Zugang, 201 Verbrauch;MENGE:DECIMAL(13,3):Bewegte Menge;STORNO_ZU:NVARCHAR(12):Nummer der stornierten Bewegung
RESERVIERUNG|Reservierte Mengen|RESERVIERUNG_NR*:NVARCHAR(10):Nummer der Reservierung;MATNR:NVARCHAR(18):Materialnummer;MENGE:DECIMAL(13,3):Reservierte Menge;BEDARFSDATUM:DATE:Benötigt am;FA_NR:NVARCHAR(12):Fertigungsauftrag, der das Material braucht
INVENTUR|Zähllisten der Inventur|INVENTUR_NR*:NVARCHAR(10):Nummer der Zählliste;LAGERORT:NCHAR(4):Lagerort;BUCHBESTAND_FIX:BIT:Buchbestand ist eingefroren;GEZAEHLT_AM:DATE:Tag der Zählung
CHARGE|Chargen je Material|MATNR*:NVARCHAR(18):Materialnummer;CHARGE_NR*:NVARCHAR(10):Nummer der Charge;HERSTELLDATUM:DATE:Hergestellt am;VERFALLDATUM:DATE:Verwendbar bis;EINGESCHRAENKT:BIT:Charge ist gesperrt
SERIENNUMMER|Seriennummern der ausgelieferten Geräte|SERIEN_NR*:NVARCHAR(18):Seriennummer;MATNR:NVARCHAR(18):Materialnummer;LIEFERSCHEIN_NR:NVARCHAR(10):Ausgeliefert mit;GARANTIE_BIS:DATE:Ende der Garantie
UMLAGERUNG|Umlagerungen zwischen Werken|UMLAGERUNG_NR*:NVARCHAR(10):Nummer der Umlagerung;VON_WERK:NCHAR(4):Abgebendes Werk;NACH_WERK:NCHAR(4):Empfangendes Werk;UNTERWEGS_SEIT:DATE:Seit wann im Transit
MATERIAL_WERK|Werksdaten des Materials|MATNR*:NVARCHAR(18):Materialnummer;WERK*:NCHAR(4):Werk;DISPOSITIONSART:NCHAR(2):ND keine Planung, PD plangesteuert, VB verbrauchsgesteuert;SICHERHEITSBESTAND:DECIMAL(13,3):Eiserne Reserve;LOSGROESSE:DECIMAL(13,3):Feste Losgröße
MATERIAL_EINHEIT|Umrechnung der Mengeneinheiten|MATNR*:NVARCHAR(18):Materialnummer;ME*:NCHAR(3):Alternative Einheit;FAKTOR:DECIMAL(11,5):Umrechnung in die Basiseinheit
STUECKLISTE|Stücklisten|STUECKLISTE_NR*:NVARCHAR(10):Nummer der Stückliste;MATNR:NVARCHAR(18):Baugruppe;GUELTIG_AB:DATE:Gültig ab;AENDERUNG_NR:NVARCHAR(12):Änderungsnummer
ARBEITSPLAN|Arbeitspläne|PLAN_NR*:NVARCHAR(10):Nummer des Plans;MATNR:NVARCHAR(18):Materialnummer;LOS_VON:DECIMAL(13,3):Gilt ab Losgröße;LOS_BIS:DECIMAL(13,3):Gilt bis Losgröße
ARBEITSGANG|Arbeitsgänge eines Plans|PLAN_NR*:NVARCHAR(10):Nummer des Plans;AG_NR*:INT:Nummer des Arbeitsgangs;ARBEITSPLATZ:NVARCHAR(8):Arbeitsplatz;RUESTZEIT:DECIMAL(9,3):Rüstzeit in Minuten;STUECKZEIT:DECIMAL(9,3):Zeit je Stück in Minuten
ARBEITSPLATZ|Arbeitsplätze und Maschinen|ARBEITSPLATZ*:NVARCHAR(8):Kennzeichen;KAPAZITAET_TAG:DECIMAL(9,2):Stunden je Tag;KOSTENSTELLE:NVARCHAR(10):Belastete Kostenstelle
FERTIGUNGSAUFTRAG|Fertigungsaufträge|FA_NR*:NVARCHAR(12):Nummer des Auftrags;MATNR:NVARCHAR(18):Zu fertigendes Material;SOLLMENGE:DECIMAL(13,3):Geplante Menge;STARTTERMIN:DATE:Geplanter Beginn;ENDTERMIN:DATE:Geplantes Ende;FEHLTEIL_KZ:BIT:Freigegeben trotz fehlender Teile
FEHLTEIL|Fehlende Teile je Fertigungsauftrag|FA_NR*:NVARCHAR(12):Fertigungsauftrag;MATNR*:NVARCHAR(18):Fehlendes Material;FEHLMENGE:DECIMAL(13,3):Fehlende Menge;NAECHSTER_ZUGANG:DATE:Nächster geplanter Zugang
PLANAUFTRAG|Vorschläge des Planungslaufs|PLANAUFTRAG_NR*:NVARCHAR(10):Nummer;MATNR:NVARCHAR(18):Materialnummer;MENGE:DECIMAL(13,3):Vorgeschlagene Menge;AUSNAHME:NCHAR(2):Ausnahmemeldung
PROGNOSE|Prognosen des Absatzes|MATNR*:NVARCHAR(18):Materialnummer;MONAT*:NCHAR(6):Jahr und Monat;PROGNOSEMENGE:DECIMAL(13,3):Erwartete Menge
KUNDE|Kundenstamm|KUNDEN_NR*:NVARCHAR(10):Nummer des Kunden;NAME1:NVARCHAR(60):Name;KOMPLETTLIEFERUNG:BIT:Nur in einer Lieferung versenden;RISIKOKLASSE:NCHAR(1):0 ohne Kreditprüfung
KREDITLIMIT|Kreditlimits der Kunden|KUNDEN_NR*:NVARCHAR(10):Nummer des Kunden;LIMIT_BETRAG:DECIMAL(15,2):Eingeräumter Kredit;OBLIGO:DECIMAL(15,2):Offene Rechnungen und Aufträge;GEPRUEFT_AM:DATE:Letzte Prüfung
KUNDE_LIEFERADRESSE|Abweichende Lieferadressen|KUNDEN_NR*:NVARCHAR(10):Nummer des Kunden;ADRESSE_NR*:INT:Laufende Nummer;STRASSE:NVARCHAR(60):Straße und Hausnummer;PLZ:NVARCHAR(10):Postleitzahl;ORT:NVARCHAR(40):Ort
ANGEBOT|Angebote an Kunden|ANGEBOT_NR*:NVARCHAR(10):Nummer des Angebots;KUNDEN_NR:NVARCHAR(10):Nummer des Kunden;BINDEFRIST:DATE:Gültig bis;WAHRSCHEINLICHKEIT:INT:Aussicht in Prozent
PREIS|Verkaufspreise|MATNR*:NVARCHAR(18):Materialnummer;PREISLISTE*:NCHAR(4):Preisliste;GUELTIG_AB*:DATE:Gültig ab;BETRAG:DECIMAL(13,2):Preis je Einheit;GUELTIG_BIS:DATE:Gültig bis
RABATT|Rabatte|RABATT_NR*:NVARCHAR(10):Nummer;KUNDEN_NR:NVARCHAR(10):Nummer des Kunden;PROZENT:DECIMAL(5,2):Rabatt in Prozent;GUELTIG_BIS:DATE:Gültig bis
ZAHLUNGSPLAN|Teilzahlungen eines Auftrags|AUFTRAG_NR*:NVARCHAR(10):Nummer des Auftrags;TEIL_NR*:INT:Laufende Nummer;PROZENT:DECIMAL(5,2):Anteil am Auftragswert;ANLASS:NCHAR(2):Wodurch die Zahlung fällig wird
RETOURE|Rücksendungen von Kunden|RETOURE_NR*:NVARCHAR(10):Nummer der Rücksendung;LIEFERSCHEIN_NR:NVARCHAR(10):Ursprünglicher Lieferschein;ENTSCHEIDUNG:NCHAR(2):Bestand, Nacharbeit oder Ausschuss
GUTSCHRIFT|Gutschriften an Kunden|GUTSCHRIFT_NR*:NVARCHAR(10):Nummer der Gutschrift;RECHNUNG_NR:NVARCHAR(10):Bezug auf die Rechnung;BETRAG:DECIMAL(15,2):Gutgeschriebener Betrag
EINGANGSRECHNUNG|Rechnungen der Lieferanten|ER_NR*:NVARCHAR(10):Eigene Belegnummer;LIEFERANT_NR:NVARCHAR(10):Nummer des Lieferanten;FREMDBELEG:NVARCHAR(20):Rechnungsnummer des Lieferanten;ZAHLSPERRE:NCHAR(1):M Menge, P Preis, T Termin
ZAHLUNGSLAUF|Zahlungsläufe an Lieferanten|LAUFDATUM*:DATE:Datum des Laufs;KENNUNG*:NCHAR(5):Kennung des Laufs;NAECHSTER_LAUF:DATE:Tag des nächsten Laufs;STATUS_LAUF:NCHAR(2):Vorschlag oder gezahlt
MAHNUNG|Mahnungen an Kunden|KUNDEN_NR*:NVARCHAR(10):Nummer des Kunden;RECHNUNG_NR*:NVARCHAR(10):Angemahnte Rechnung;MAHNSTUFE:INT:Erreichte Stufe;MAHNSPERRE_BIS:DATE:Bis dahin nicht mahnen
SACHKONTO|Konten des Hauptbuchs|KONTO*:NVARCHAR(10):Kontonummer;KONTOART:NCHAR(1):B Bilanz, G Gewinn und Verlust;STEUER_KZ:NCHAR(2):Vorgeschlagenes Steuerkennzeichen
BUCHUNG|Buchungen im Hauptbuch|BELEG_NR*:NVARCHAR(10):Belegnummer;ZEILE*:INT:Zeile des Belegs;KONTO:NVARCHAR(10):Kontonummer;SOLL_HABEN:NCHAR(1):S Soll, H Haben;BETRAG:DECIMAL(15,2):Betrag in Hauswährung
PERIODE|Offene und geschlossene Buchungsperioden|GESCHAEFTSJAHR*:NCHAR(4):Geschäftsjahr;PERIODE*:NCHAR(2):Periode;OFFEN_ALLE:BIT:Offen für alle;OFFEN_BERECHTIGTE:BIT:Offen für Berechtigte
WECHSELKURS|Wechselkurse|WAEHRUNG*:NCHAR(3):Währung;KURSDATUM*:DATE:Gültig ab;KURSTYP*:NCHAR(1):M Mittelkurs, B Geldkurs, P Plankurs;KURS:DECIMAL(13,5):Kurs zur Hauswährung
KOSTENSTELLE|Kostenstellen|KOSTENSTELLE*:NVARCHAR(10):Nummer;VERANTWORTLICH:NVARCHAR(12):Verantwortliche Person;GESPERRT_IST:BIT:Gesperrt für Istkosten;NACHFOLGER:NVARCHAR(10):Nachfolgende Kostenstelle
KOSTENTRAEGER|Kostenträger|KOSTENTRAEGER*:NVARCHAR(12):Nummer;PLANKOSTEN:DECIMAL(15,2):Geplante Kosten;ISTKOSTEN:DECIMAL(15,2):Angefallene Kosten
KALKULATION|Kalkulationen|MATNR*:NVARCHAR(18):Materialnummer;STICHTAG*:DATE:Stichtag;MATERIALKOSTEN:DECIMAL(15,2):Anteil Material;FERTIGUNGSKOSTEN:DECIMAL(15,2):Anteil Fertigung
ANLAGE|Anlagen des Betriebs|ANLAGE_NR*:NVARCHAR(12):Nummer der Anlage;ANSCHAFFUNG:DATE:Angeschafft am;NUTZUNGSDAUER:INT:Jahre;RESTWERT:DECIMAL(15,2):Buchwert
PROJEKT|Projekte|PROJEKT_NR*:NVARCHAR(12):Nummer des Projekts;LEITUNG:NVARCHAR(12):Projektleitung;BUDGET:DECIMAL(15,2):Genehmigtes Budget
PRUEFLOS|Prüflose der Qualität|PRUEFLOS_NR*:NVARCHAR(12):Nummer des Prüfloses;MATNR:NVARCHAR(18):Materialnummer;ERGEBNIS:NCHAR(1):A angenommen, R zurückgewiesen
REKLAMATION|Reklamationen|REKLAMATION_NR*:NVARCHAR(10):Nummer;KUNDEN_NR:NVARCHAR(10):Nummer des Kunden;FEHLERART:NCHAR(3):Art des Fehlers
VERSANDAUFTRAG|Aufträge an Spediteure|VERSAND_NR*:NVARCHAR(10):Nummer;SPEDITEUR:NVARCHAR(10):Spediteur;PACKSTUECKE:INT:Zahl der Packstücke;GEWICHT_BRUTTO:DECIMAL(11,3):Gewicht in Kilogramm
ZOLLDATEN|Daten für den Export|MATNR*:NVARCHAR(18):Materialnummer;WARENNUMMER:NVARCHAR(11):Statistische Warennummer;URSPRUNGSLAND:NCHAR(2):Ursprungsland
BENUTZER|Benutzer des ERP|BENUTZER*:NVARCHAR(12):Anmeldename;GESPERRT:BIT:Benutzer ist gesperrt;LETZTE_ANMELDUNG:DATETIME2:Letzte Anmeldung
ROLLE|Rollen mit Rechten|ROLLE*:NVARCHAR(20):Name der Rolle;KRITISCH:BIT:Nicht mit anderen kombinieren
VERTRETUNG|Vertretungen für Genehmigungen|BENUTZER*:NVARCHAR(12):Vertretene Person;VERTRETER*:NVARCHAR(12):Vertretende Person;VON_DATUM:DATE:Beginn;BIS_DATUM:DATE:Ende
SPERRE|Gesperrte Datensätze|OBJEKT*:NVARCHAR(30):Gesperrtes Objekt;SCHLUESSEL*:NVARCHAR(40):Schlüssel des Datensatzes;SITZUNG:NVARCHAR(32):Sitzung, die sperrt
DRUCKAUFTRAG|Ausgaben an Drucker|DRUCK_NR*:NVARCHAR(12):Nummer der Ausgabe;GERAET:NVARCHAR(12):Ausgabegerät;KOPIEN:INT:Zahl der Kopien
JOB|Geplante Hintergrundjobs|JOB_NAME*:NVARCHAR(32):Name;LAUF_NR*:INT:Nummer des Laufs;ENDE_CODE:INT:0 ohne Fehler;NEUSTART:NCHAR(1):J, N oder B nach Bereinigung
WARTESCHLANGE|Nachrichten an andere Systeme|SCHLANGE*:NVARCHAR(20):Name der Schlange;NACHRICHT_NR*:BIGINT:Laufende Nummer;PARTNER:NVARCHAR(20):Partnersystem;FEHLERTEXT:NVARCHAR(200):Grund des Fehlers
NUMMERNKREIS|Nummernkreise|KREIS*:NVARCHAR(10):Nummernkreis;VON_NR:NVARCHAR(18):Erste Nummer;BIS_NR:NVARCHAR(18):Letzte Nummer;STAND:NVARCHAR(18):Zuletzt vergeben
`;

// What a table of the ERP has beside it: suffix | what it is | its columns.
const COMPANIONS = `
_TEXT|Texte in mehreren Sprachen|SPRACHE*:NCHAR(2):Sprache;KURZTEXT:NVARCHAR(40):Bezeichnung;LANGTEXT:NVARCHAR(1000):Beschreibung
_AENDERUNG|Protokoll der Änderungen|AENDERUNG_LFD*:BIGINT:Laufende Nummer;FELD:NVARCHAR(30):Geändertes Feld;WERT_ALT:NVARCHAR(200):Alter Wert;WERT_NEU:NVARCHAR(200):Neuer Wert
_ANLAGE|Angehängte Dateien|DATEI_NR*:INT:Laufende Nummer;DATEINAME:NVARCHAR(120):Name der Datei;UNGUELTIG:BIT:Als ungültig markiert
_ARCHIV|Archivierte Sätze früherer Jahre|ARCHIV_JAHR*:NCHAR(4):Jahr der Archivierung;ARCHIV_LAUF:NVARCHAR(12):Nummer des Laufs
_STATUS|Verlauf der Status|STATUS_LFD*:INT:Laufende Nummer;STATUS_ALT:NCHAR(2):Bisheriger Status;STATUS_NEU:NCHAR(2):Neuer Status
`;

const parse = (list) =>
  list
    .trim()
    .split("\n")
    .map((line) => {
      const [name, about, columns] = line.split("|");
      return {
        name,
        about,
        columns: columns.split(";").map((column) => {
          const [, id, key, type, text] = /^([A-Z0-9_]+)(\*?):([^:]+):(.+)$/.exec(column);
          return { name: id, key: key === "*", type, text };
        }),
      };
    });

const COMMON = [
  ["MANDANT", "NCHAR(3)", "Mandant"],
  ["ANGELEGT_AM", "DATETIME2", "Angelegt am"],
  ["ANGELEGT_VON", "NVARCHAR(12)", "Angelegt von"],
  ["GEAENDERT_AM", "DATETIME2", "Zuletzt geändert am"],
  ["GEAENDERT_VON", "NVARCHAR(12)", "Zuletzt geändert von"],
  ["LOESCH_KZ", "BIT", "Zum Löschen vorgemerkt"],
].map(([name, type, text]) => ({ name, key: false, type, text }));

export function dictionary() {
  const model = modelTables(
    readFileSync(here("../../demo-company/catalog/schemas/erp.c4v"), "utf8"),
  );
  for (const table of model)
    for (const column of table.columns)
      if (table.name === DIFFERENCE.table && column.name === DIFFERENCE.column)
        column.type = DIFFERENCE.type;
  const objects = parse(OBJECTS);
  const invented = objects.map((table) => ({
    ...table,
    columns: [
      ...table.columns.map((column) => ({ ...column, text: `${column.text} (${table.about})` })),
      ...COMMON,
    ],
  }));
  for (const companion of parse(COMPANIONS))
    for (const table of objects)
      invented.push({
        name: table.name + companion.name,
        columns: [
          ...table.columns.filter((column) => column.key),
          ...companion.columns.map((column) => ({
            ...column,
            text: `${column.text} (${companion.about} zu: ${table.about})`,
          })),
          ...COMMON,
        ],
      });
  const names = new Set(model.map((table) => table.name));
  const rest = invented.filter((table) => !names.has(table.name));
  return [...model, ...rest.slice(0, TABLES - model.length)].sort((a, b) =>
    a.name < b.name ? -1 : 1,
  );
}

const quoted = (text) => (/[",]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

const HEAD =
  "TABLE_CATALOG,TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,ORDINAL_POSITION,DATA_TYPE,IS_NULLABLE,IS_KEY,COLUMN_COMMENT";

/** The file's text. */
export function dictionaryCsv(tables = dictionary()) {
  const rows = tables.flatMap((table) =>
    table.columns.map(({ name, type, key, text }, index) =>
      [
        "ERPDB",
        "dbo",
        table.name,
        name,
        index + 1,
        type,
        key ? "NO" : "YES",
        key ? "YES" : "NO",
        text,
      ]
        .map((cell) => quoted(String(cell)))
        .join(","),
    ),
  );
  return `${[HEAD, ...rows].join("\n")}\n`;
}

if (process.argv[1]?.endsWith("dictionary.mjs")) {
  const text = dictionaryCsv();
  mkdirSync(here("../erp-dictionary/"), { recursive: true });
  writeFileSync(here("../erp-dictionary/erp-dictionary.csv"), text);
  console.log(`${text.split("\n").length - 2} columns`);
}
