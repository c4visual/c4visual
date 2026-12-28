// Makes the large material for the measurement on demand; nothing of it is committed.
//
//   node make/large.mjs columns <tables> <file.csv>    the list of a large ERP's database, 20 columns per table on
//        average, in the form of an INFORMATION_SCHEMA export. Measured sizes: 5000, 30000 and 150000 tables
//        (100,000, 600,000 and 3,000,000 columns).
//   node make/large.mjs objects <file.csv>             the objects of a large CRM: 1,500, a tenth of them with 500 to
//        800 fields of the company's own (`…__c`)
//   node make/large.mjs passages <number> <file.jsonl> passages of about 200 to 350 tokens, half German, half
//        English: { id, title, language, text }
//
// The names are invented; only their shape follows real systems: short German abbreviations, prefixes with
// slashes, `Z…` and `Y…` for a company's own tables beside vendor names that differ in one letter, and a few
// fields that stand in very many tables. The names the questions ask for (names/) are among them, so the
// page that explains a name has hundreds of rivals that only mention it. Same call, same file.

import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";

/** A small generator with a fixed start (mulberry32), so that no run differs from another. */
function chanceFrom(start) {
  let state = start >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
const random = chanceFrom(658);
const pick = (list) => list[Math.floor(random() * list.length)];
const whole = (from, to) => from + Math.floor(random() * (to - from + 1));

const STEMS =
  "AB AD AF AG AK AL AN AR AU BA BD BE BK BL BR BS BU BW CH DI DK DS EB EK EM ER FA FB FE FG FK FR FT GB GE GR GW HB HE HK IB IN JB KA KB KD KE KF KO KP KS KT KU LA LB LF LG LI LO LP LS LZ MA MB ME MG MK MN MS MW NK NR OB OP OR PA PB PE PG PL PO PR PS QB QS RA RB RE RG RK RS RT SA SB SD SK SL SP ST SU TA TB TE TK TP TR UB UM US VA VB VE VG VK VL VP VS WA WB WE WG WK WS ZA ZB ZE ZK ZL ZU".split(
    " ",
  );
const ENDINGS = "KZ NR TX DT BT MG ST AR GR ID KO PO HD IT SL VS ZL WT EH".split(" ");
/** Fields that stand in very many tables, with the share of the tables that have them. */
const COMMON = [
  ["MANDANT", "NCHAR(3)", "Mandant", 0.93],
  ["GEAEN", "DATE", "Geändert am", 0.55],
  ["ERSTV", "NVARCHAR(12)", "Angelegt von", 0.5],
  ["WERK", "NCHAR(4)", "Werk", 0.3],
  ["DPKZN", "NCHAR(1)", "Dispokennzeichen", 0.09],
  ["ABGDN", "NCHAR(2)", "Abgangsgrund", 0.06],
  ["LZEIN", "NCHAR(1)", "Einheit der Lieferzeit", 0.06],
  ["VRSTS", "NCHAR(2)", "Versandstatus", 0.05],
  ["PVKZN", "NCHAR(1)", "Kennzeichen Preisabsprache", 0.05],
  ["STAT_KZ", "NCHAR(1)", "Status", 0.12],
];
const TYPES = [
  "NCHAR(1)",
  "NCHAR(2)",
  "NCHAR(4)",
  "NVARCHAR(10)",
  "NVARCHAR(18)",
  "NVARCHAR(40)",
  "DATE",
  "INT",
  "DECIMAL(13,3)",
  "DECIMAL(15,2)",
];
const NOUNS =
  "Auftrag Bestellung Lieferung Rechnung Material Lieferant Kunde Lagerplatz Charge Arbeitsplan Stückliste Kostenstelle Konto Buchung Maschine Werkzeug Prüflos Vertrag Preis Rabatt Palette Schicht Anlage Projekt Angebot Mahnung Zahlung Reservierung Umlagerung Seriennummer".split(
    " ",
  );
const QUALITIES =
  "Nummer|Status|Menge|Datum|Text|Kennzeichen|Betrag|Gruppe|Art|Einheit|Grund|Priorität|Version|Sperre|Wert".split(
    "|",
  );
/** Tables the questions and pages name, and their near neighbours. */
const NAMED = [
  "/BEI/LAGPL",
  "/BEI/LAGZO",
  "/BEI/LAGPR",
  "FAUF",
  "FAUFP",
  "YMATEX",
  "YMATEV",
  "ZBSTFRG",
  "ZBSTFRB",
  "LAGERPLATZ",
];

const abbreviation = (parts) =>
  Array.from({ length: parts }, () => pick(STEMS)).join("") + (random() < 0.5 ? pick(ENDINGS) : "");

async function writer(file) {
  const stream = createWriteStream(file);
  let held = [];
  let size = 0;
  return {
    async line(text) {
      held.push(text);
      size += text.length;
      if (size < 1 << 20) return;
      const block = `${held.join("\n")}\n`;
      held = [];
      size = 0;
      if (!stream.write(block)) await once(stream, "drain");
    },
    async end() {
      stream.end(held.length > 0 ? `${held.join("\n")}\n` : "");
      await finished(stream);
      console.log(`${file}  ${(stream.bytesWritten / 1e6).toFixed(1)} MB`);
    },
  };
}

const HEAD =
  "TABLE_CATALOG,TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,ORDINAL_POSITION,DATA_TYPE,IS_NULLABLE,IS_KEY,COLUMN_COMMENT";
const cell = (text) => (/[",]/.test(text) ? `"${text}"` : text);

async function columns(tables, file) {
  const out = await writer(file);
  await out.line(HEAD);
  const seen = new Set();
  const wanted = tables * 20;
  let written = 0;
  for (let index = 0; index < tables; index++) {
    let name = NAMED[index];
    while (name === undefined || seen.has(name)) {
      const way = random();
      const base = abbreviation(whole(2, 3));
      if (way < 0.12) name = `Z${base}`;
      else if (way < 0.17) name = `Y${base}`;
      else if (way < 0.27) name = `/${pick(["BEI", "BLG", "BQS", "BTR"])}/${base}`;
      else if (way < 0.35) name = `${base}_${pick(["ARC", "TMP", "LOG", "H", "V2"])}`;
      else name = base + (way > 0.8 ? whole(1, 99) : "");
    }
    seen.add(name);
    const about = `${pick(NOUNS)} ${pick(NOUNS)}`;
    const left = tables - index;
    const count =
      left === 1 ? wanted - written : whole(6, 2 * Math.round((wanted - written) / left) - 6);
    const own = new Set();
    const rows = [[`${pick(STEMS)}${pick(STEMS)}NR`, "NVARCHAR(12)", `${pick(NOUNS)} Nummer`]];
    for (const [field, type, text, share] of COMMON)
      if (random() < share || (field === "STAT_KZ" && name.startsWith("FAUF")))
        rows.push([field, type, text]);
    if (name === "LFRSTM" || random() < 0.004) rows.push(["ZZ_LIEFPR", "DATE", "Letzte Prüfung"]);
    for (const [field] of rows) own.add(field);
    while (rows.length < count) {
      const field = abbreviation(whole(1, 2)) + (random() < 0.2 ? whole(1, 9) : "");
      if (own.has(field)) continue;
      own.add(field);
      rows.push([field, pick(TYPES), `${pick(NOUNS)} ${pick(QUALITIES)}`]);
    }
    for (const [at, [field, type, text]] of rows.slice(0, Math.max(count, 1)).entries()) {
      const key = at === 0 || field === "MANDANT";
      await out.line(
        [
          "ERPDB",
          "dbo",
          name,
          field,
          at + 1,
          cell(type),
          key ? "NO" : "YES",
          key ? "YES" : "NO",
          `${text} (${about})`,
        ].join(","),
      );
      written++;
    }
  }
  await out.end();
  console.log(`${tables} tables, ${written} columns`);
}

const ENGLISH =
  "Account Contact Lead Order Quote Case Asset Contract Visit Campaign Product Price Region Team Task Event Survey Partner Machine Warranty".split(
    " ",
  );
async function objects(file) {
  const out = await writer(file);
  await out.line(HEAD);
  let written = 0;
  const names = new Set(["Reklamation__c"]);
  while (names.size < 1500)
    names.add(
      `${random() < 0.15 ? "BEI__" : ""}${pick(random() < 0.5 ? ENGLISH : NOUNS)}_${pick(ENGLISH)}${whole(1, 60)}${random() < 0.8 ? "__c" : ""}`,
    );
  for (const [index, name] of [...names].entries()) {
    const fields = new Set(["Id", "Name", "OwnerId", "CreatedDate"]);
    if (index === 0) fields.add("Reklamation_Grund__c");
    const count = random() < 0.1 ? whole(500, 800) : whole(8, 60);
    if (random() < 0.05) fields.add("BEI__Score__c").add("Score__c");
    while (fields.size < count)
      fields.add(
        `${random() < 0.1 ? "BEI__" : ""}${pick(random() < 0.5 ? NOUNS : ENGLISH)}_${pick(random() < 0.5 ? QUALITIES : ENGLISH)}${random() < 0.5 ? whole(1, 40) : ""}__c`,
      );
    for (const [at, field] of [...fields].entries()) {
      await out.line(
        [
          "CRM",
          "crm",
          name,
          field,
          at + 1,
          cell(pick(TYPES)),
          at === 0 ? "NO" : "YES",
          at === 0 ? "YES" : "NO",
          field.replace(/__c$/, "").replaceAll("_", " "),
        ].join(","),
      );
      written++;
    }
  }
  await out.end();
  console.log(`1500 objects, ${written} fields`);
}

const GERMAN = {
  who: "Der Einkauf|Die Buchhaltung|Das Lager|Die Schichtleitung|Der Vertrieb|Die Arbeitsvorbereitung|Der Versand|Das System|Die Qualitätssicherung|Der Administrator".split(
    "|",
  ),
  does: "prüft|sichert|ändert|öffnet|verschiebt|bucht|druckt|meldet|vergleicht|schließt|übernimmt|ergänzt".split(
    "|",
  ),
  what: "die Bestellung|den Beleg|die Position|den Wareneingang|die Rechnung|den Auftrag|die Stückliste|den Lagerplatz|die Kostenstelle|das Angebot|die Lieferung|den Arbeitsplan|die Reklamation|den Preis|die Charge".split(
    "|",
  ),
  when: "vor der Freigabe|nach dem Sichern|am Monatsende|bei jeder Änderung|im Hintergrund|je Werk|ohne Rückfrage|mit einem Grund|am nächsten Werktag|für alle Positionen".split(
    "|",
  ),
  title: (a, b) => `${a} ${b} bearbeiten`,
  name: (name) => `Das Feld ${name} wird dabei nur mitgeschrieben.`,
  table: (name) => `Die Werte stehen in der Tabelle ${name}.`,
};
const OTHER = {
  who: "The buyer|Accounting|The warehouse|The shift leader|Sales|Production planning|Shipping|The system|Quality|An administrator".split(
    "|",
  ),
  does: "checks|saves|changes|opens|moves|posts|prints|reports|compares|closes|copies|completes".split(
    "|",
  ),
  what: "the purchase order|the document|the line item|the goods receipt|the invoice|the sales order|the bill of materials|the storage bin|the cost center|the quotation|the delivery|the routing|the complaint|the price|the batch".split(
    "|",
  ),
  when: "before the release|after saving|at the end of the month|with every change|in the background|per plant|without a message|with a reason|on the next working day|for all lines".split(
    "|",
  ),
  title: (a, b) => `Working with ${a} ${b}`,
  name: (name) => `The field ${name} is only copied along here.`,
  table: (name) => `The values are kept in table ${name}.`,
};
const MENTIONED = COMMON.slice(4).map(([field]) => field);

async function passages(number, file) {
  const out = await writer(file);
  for (let id = 1; id <= number; id++) {
    const german = id % 2 === 0;
    const words = german ? GERMAN : OTHER;
    const sentences = Array.from(
      { length: whole(11, 19) },
      () => `${pick(words.who)} ${pick(words.does)} ${pick(words.what)} ${pick(words.when)}.`,
    );
    if (random() < 0.02) sentences.splice(whole(1, 9), 0, words.name(pick(MENTIONED)));
    if (random() < 0.15) sentences.splice(whole(1, 9), 0, words.table(abbreviation(whole(2, 3))));
    if (random() < 0.1)
      sentences.push(
        `${pick(["EK", "FB", "PP", "WE", "LA", "SY", "VK", "KR"])}-${whole(6000, 9899)}: ${pick(words.what)}.`,
      );
    const title = words.title(pick(german ? NOUNS : ENGLISH), pick(german ? QUALITIES : ENGLISH));
    await out.line(
      JSON.stringify({ id, title, language: german ? "de" : "en", text: sentences.join(" ") }),
    );
  }
  await out.end();
}

const [kind, first, second] = process.argv.slice(2);
if (kind === "columns") await columns(Number(first), second);
else if (kind === "objects") await objects(first);
else if (kind === "passages") await passages(Number(first), second);
else throw new Error("columns <tables> <file>, objects <file> or passages <number> <file>");
