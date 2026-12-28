// What a reader should get out of each PDF file: read from the sources the files are made from, or
// written down by hand where the source is a program. `rows` are the cells of a table's row in
// order; a merged cell is left out. `order` are beginnings of texts in the order a person reads them.

import { readFileSync } from "node:fs";

const source = (name) => readFileSync(new URL(`../make/${name}`, import.meta.url), "utf8");
const plain = (html) =>
  html
    .replaceAll("<br>", " ")
    // The texts between the tags of our own pages.
    .split(/<[^>]*>/)
    .join("")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => plain(match[1]));
const beginning = (text) => text.split(" ").slice(0, 5).join(" ");

function fromHtml(html, codes) {
  const body = html
    .replace(/^[\s\S]*?<body>/, "")
    .replace(/<section class="cover">.*?<\/section>/s, "");
  const found = plain(body.replace(/<\/(?:td|th|p|li|h\d)>/g, " ")).match(codes);
  return {
    headings: all(body, /<h[12]>(.*?)<\/h[12]>/gs),
    rows: [...body.matchAll(/<tr>(.*?)<\/tr>/gs)].map((row) =>
      all(row[1].replace(/<td rowspan[^>]*>.*?<\/td>/gs, ""), /<t[hd][^>]*>(.*?)<\/t[hd]>/gs),
    ),
    codes: [...new Set(found)],
    /** How often each code stands there. */
    times: Object.fromEntries(
      [...new Set(found)].map((code) => [code, found.filter((one) => one === code).length]),
    ),
    order: [...body.matchAll(/<(h[12]|p|li)>(.*?)<\/\1>/gs)].map((one) => beginning(plain(one[2]))),
  };
}

function manual(locale) {
  const rows = source("mes-manual/messages.txt")
    .trim()
    .split("\n")
    .map((line) => line.split("|"))
    .map(([number, ...texts]) => {
      const cells = locale === "de" ? texts.slice(0, 3) : texts.slice(3);
      return `<tr>${[number, ...cells].map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
    });
  const html = source(`mes-manual/manual-${locale}.html`).replace("<!--ERRORS-->", rows.join("\n"));
  const codes = /MES-\d{3}|\bS\d\d\b|PP-4120|erp\.[a-z.]+/g;
  return { ...fromHtml(html, codes), scanned: [9], sheet: scannedSheet(locale) };
}

/** What text recognition should find on the scanned page. */
function scannedSheet(locale) {
  const html = `<body>${source(`mes-manual/sheet-${locale}.html`)}`;
  return fromHtml(html, /NB-07|FA-1080561|WZL-08|\bS10\b|MES-731|B8-O0I1/g);
}

const list = source("pdf-samples/interfaces.csv")
  .trim()
  .split("\n")
  .map((line) => line.split(";"));

export const EXPECTED = {
  "mes-manual-de.pdf": manual("de"),
  "mes-manual-en.pdf": manual("en"),
  "01-libreoffice-tagged.pdf": fromHtml(
    source("pdf-samples/warehouse.html"),
    /LVS-\d{4}|H2-07-14-C/g,
  ),
  "02-chromium.pdf": {
    headings: ["Schnittstellen des ERP"],
    rows: list,
    codes: list.slice(1).flatMap((row) => [row[0].split(" ")[0], row[5]]),
    order: list.map((row) => row[0]),
  },
  "03-groff.pdf": {
    headings: [
      "BI-Portal: Kurzanleitung",
      "Monatsbericht öffnen",
      "Wann werden Zahlen geladen?",
      "Eine Zahl weicht vom ERP ab",
      "Bericht weitergeben",
    ],
    rows: [
      ["Ladelauf", "Uhrzeit", "Inhalt"],
      ["BIL-10", "02:30", "Aufträge und Rechnungen"],
      ["BIL-20", "03:15", "Bestände"],
      ["BIL-30", "04:00", "Rückmeldungen der Fertigung"],
    ],
    codes: ["BIL-10", "BIL-20", "BIL-30", "BI-0404"],
    order: [
      "Monatsbericht öffnen",
      "Im Portal auf Berichte",
      "Wann werden Zahlen",
      "BIL-10",
      "Eine Zahl weicht",
      "Unten rechts im",
      "Filter auf Werk",
      "Bericht weitergeben",
      "Teilen verschickt",
    ],
  },
  "04-pdfkit.pdf": {
    headings: [
      "ERP REST API: Quick Start",
      "Read open orders",
      "Error codes",
      "Create an order",
      "Limits per key",
    ],
    rows: [
      ["Code", "HTTP status", "Meaning"],
      ["API-1001", "401", "The key is missing or has been withdrawn"],
      [
        "API-1007",
        "403",
        "The key may not read this company code. Ask the owner of the key to extend it.",
      ],
      [
        "API-1020",
        "409",
        "The order was changed in the meantime. Read it again, then repeat the change.",
      ],
      ["API-1029", "429", "More than 60 requests in one minute"],
      ["Resource", "Requests per minute", "Rows per answer", "Remark"],
      ["/orders", "60", "200", "Reading and writing"],
      ["/stock", "120", "1,000", "Reading only"],
      ["/customers", "30", "100", "Without bank details"],
    ],
    codes: [
      "API-1001",
      "API-1007",
      "API-1020",
      "API-1029",
      "GET /api/v1/orders?status=OPEN&from=2026-01-01",
      "POST /api/v1/orders",
      "next_cursor",
      "Idempotency-Key",
      "0000104711",
      "GM-080-B5",
    ],
    order: [
      "The interface answers",
      "Read open orders",
      "GET /api",
      "The answer holds",
      "Error codes",
      "API-1001",
      "API-1029",
      "Create an order",
      "POST /api",
      "Send the header",
      "Limits per key",
      "/customers",
    ],
  },
  "05-reportlab.pdf": {
    headings: [
      "Prüfstand PS-4: Bedienung",
      "Vor dem Prüflauf",
      "Typenschild scannen",
      "Prüflauf",
      "Ergebnis",
      "Grenzwerte und Fehlercodes",
      "Nach einem roten Ergebnis",
      "Kalibrierung der Sensoren",
    ],
    rows: [
      ["Code", "Messwert", "Grenze"],
      ["PST-201", "Geräusch", "72 dB(A)"],
      ["PST-202", "Temperatur", "80 °C"],
      ["PST-203", "Drehmoment", "± 4 %"],
      ["PST-210", "Leckstrom", "3,5 mA"],
    ],
    codes: ["PST-201", "PST-202", "PST-203", "PST-210", "PST-299", "GM-080-B5/112"],
    order: [
      "Vor dem Prüflauf",
      "Der Getriebemotor muss",
      "Typenschild scannen",
      "Der Scanner liest",
      "Der Lauf dauert",
      "Grün: Das Prüfprotokoll",
      "Grenzwerte und Fehlercodes",
      "PST-201",
      "Nach einem roten Ergebnis",
      "Dasselbe Gerät darf",
      "Kalibrierung der Sensoren",
      "Der Drehmomentsensor wird",
    ],
    hidden: ["WEISS-AUF-WEISS", "UNSICHTBAR"],
  },
  "06-ghostscript.pdf": {
    headings: [
      "EDI Gateway: Operating Notes",
      "1. Purpose",
      "2. Folders",
      "3. Acknowledgements",
      "4. Alarms",
      "5. Certificates",
      "6. Restart",
    ],
    rows: [
      ["Alarm", "Meaning"],
      ["EDI-7001", "Certificate expires in 30 days"],
      ["EDI-7004", "No confirmation received"],
      ["EDI-7010", "Unknown partner number"],
      ["EDI-7015", "File larger than 20 MB"],
    ],
    codes: [
      "EDI-7001",
      "EDI-7004",
      "EDI-7010",
      "EDI-7015",
      "/edi/in",
      "/edi/out",
      "/edi/error",
      "edi-gateway stop",
      "efficient configuration",
      "cannot be converted",
    ],
    order: [
      "The gateway exchanges",
      "Incoming files arrive",
      "Every partner confirms",
      "EDI-7001",
      "Certificates are valid",
      "Stop the service",
    ],
  },
  "07-pdf-lib.pdf": {
    headings: [
      "CPQ: Regeln im Konfigurator",
      "Variante auswählen",
      "Angebot erzeugen",
      "Verboten und verlangt",
      "Meldungen",
    ],
    rows: [
      ["CPQ-310", "Kombination nicht erlaubt"],
      ["CPQ-318", "Preis fehlt für die Variante"],
      ["CPQ-325", "Regel ist abgelaufen"],
    ],
    codes: ["CPQ-310", "CPQ-318", "CPQ-325", "GM-100-i28/IE4", "IP66", "D-66"],
    order: [
      "CPQ: Regeln im",
      "Variante auswählen",
      "Der Konfigurator führt",
      "Angebot erzeugen",
      "Sind alle Merkmale",
      "Verboten und verlangt",
      "Eine Regel verbietet",
      "Meldungen",
      "CPQ-310",
      "Fragen zu Regeln",
    ],
  },
  "08-scan-with-text-layer.pdf": {
    ...fromHtml(source("pdf-samples/archive.html"), /DMS-\d{4}|ARC-2026-000317/g),
    scanned: [1],
  },
};
