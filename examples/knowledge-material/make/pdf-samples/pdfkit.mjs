// Writes pdf-samples/04-pdfkit.pdf with PDFKit 0.21.0 (MIT): an English page with code, a table
// drawn with lines only below its header, and a second page in landscape.
// PDFKit is no dependency of this repository. Install it in a folder of its own and name that folder:
// node examples/knowledge-material/make/pdf-samples/pdfkit.mjs <folder with node_modules>

import { createWriteStream, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PDFDocument = createRequire(path.resolve(process.argv[2], "package.json"))("pdfkit");
const file = fileURLToPath(new URL("../../pdf-samples/04-pdfkit.pdf", import.meta.url));
const date = new Date("2026-02-02T08:00:00Z");
const doc = new PDFDocument({
  size: "A4",
  margin: 56,
  info: { Title: "ERP REST API: Quick Start", CreationDate: date, ModDate: date },
});
mkdirSync(path.dirname(file), { recursive: true });
doc.pipe(createWriteStream(file));

const h1 = (text) => doc.font("Helvetica-Bold").fontSize(20).text(text).moveDown(0.6);
const h2 = (text) => doc.moveDown(0.6).font("Helvetica-Bold").fontSize(13).text(text).moveDown(0.3);
const p = (text) => doc.font("Helvetica").fontSize(10.5).text(text, { lineGap: 2 }).moveDown(0.4);
const code = (text) => doc.font("Courier").fontSize(9.5).text(text).moveDown(0.4);
function table(widths, rows) {
  const left = 56;
  for (const [index, row] of rows.entries()) {
    const top = doc.y;
    let x = left;
    doc.font(index === 0 ? "Helvetica-Bold" : "Helvetica").fontSize(9.5);
    let bottom = top;
    for (const [column, cell] of row.entries()) {
      doc.text(cell, x, top, { width: widths[column] - 8 });
      bottom = Math.max(bottom, doc.y);
      x += widths[column];
    }
    if (index === 0)
      doc
        .moveTo(left, bottom + 1)
        .lineTo(x, bottom + 1)
        .lineWidth(0.7)
        .stroke();
    doc.x = left;
    doc.y = bottom + 5;
  }
}

h1("ERP REST API: Quick Start");
p("The interface answers in JSON over HTTPS. Every request carries a key in its header.");
h2("Read open orders");
code("GET /api/v1/orders?status=OPEN&from=2026-01-01\nX-Api-Key: <your key>");
p("The answer holds at most 200 orders. If there are more, it names the next page in next_cursor.");
h2("Error codes");
table(
  [90, 130, 260],
  [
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
  ],
);
h2("Create an order");
code(
  'POST /api/v1/orders\n{ "customer": "0000104711", "type": "NO", "lines": [ { "item": "GM-080-B5", "qty": 4 } ] }',
);
p(
  "Send the header Idempotency-Key with a value of your own. When the connection breaks, repeat the request with the same value; the order is created only once.",
);
doc.addPage({ size: "A4", layout: "landscape", margin: 56 });
h2("Limits per key");
table(
  [150, 150, 150, 220],
  [
    ["Resource", "Requests per minute", "Rows per answer", "Remark"],
    ["/orders", "60", "200", "Reading and writing"],
    ["/stock", "120", "1,000", "Reading only"],
    ["/customers", "30", "100", "Without bank details"],
  ],
);
doc.end();
