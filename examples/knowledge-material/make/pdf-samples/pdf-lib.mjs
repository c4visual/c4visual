// Writes 07-pdf-lib.pdf with pdf-lib 1.17.1 (MIT). Like many reports out of business software it sets
// every word at a place of its own, and it writes the box at the bottom and the right column first.
// Install pdf-lib in a folder of its own and name that folder:
// node examples/knowledge-material/make/pdf-samples/pdf-lib.mjs <folder with node_modules>

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { PDFDocument, StandardFonts } = createRequire(path.resolve(process.argv[2], "package.json"))(
  "pdf-lib",
);
const file = fileURLToPath(new URL("../../pdf-samples/07-pdf-lib.pdf", import.meta.url));
const doc = await PDFDocument.create();
doc.setTitle("CPQ: Regeln im Konfigurator");
doc.setCreationDate(new Date("2026-02-02T08:00:00Z"));
doc.setModificationDate(new Date("2026-02-02T08:00:00Z"));
const plain = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const page = doc.addPage([595, 842]);

/** Sets the words of a text one by one, broken at `width`; answers where the next line would be. */
function words(text, x, y, width, size = 10, font = plain) {
  let at = x;
  let line = y;
  for (const word of text.split(" ")) {
    const wide = font.widthOfTextAtSize(word, size);
    if (at + wide > x + width) {
      at = x;
      line -= size * 1.35;
    }
    page.drawText(word, { x: at, y: line, size, font });
    at += wide + size * 0.28;
  }
  return line - size * 1.9;
}

words("Fragen zu Regeln beantwortet der Innendienst. Stand: Februar 2026.", 56, 70, 480, 8.5);

let y = words("Verboten und verlangt", 312, 740, 230, 13, bold);
y = words("Eine Regel verbietet eine Kombination oder verlangt etwas dazu.", 312, y, 230);
y = words("Beispiel: Schutzart IP66 verlangt die Dichtung D-66.", 312, y, 230);
y = words("Meldungen", 312, y - 6, 230, 13, bold);
for (const [code, text] of [
  ["CPQ-310", "Kombination nicht erlaubt"],
  ["CPQ-318", "Preis fehlt für die Variante"],
  ["CPQ-325", "Regel ist abgelaufen"],
]) {
  words(code, 312, y, 60, 10, bold);
  y = words(text, 372, y, 170);
}

words("CPQ: Regeln im Konfigurator", 56, 782, 480, 18, bold);
y = words("Variante auswählen", 56, 740, 230, 13, bold);
y = words(
  "Der Konfigurator führt durch die Merkmale: Baugröße, Übersetzung, Motor und Schutzart.",
  56,
  y,
  230,
);
y = words("Merkmale ohne Auswahl sind grau, weil eine frühere Antwort sie festlegt.", 56, y, 230);
y = words("Angebot erzeugen", 56, y - 6, 230, 13, bold);
y = words(
  "Sind alle Merkmale beantwortet, wird die Schaltfläche Angebot grün. Der Typenschlüssel, zum Beispiel GM-100-i28/IE4, steht im Kopf.",
  56,
  y,
  230,
);

mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, await doc.save({ useObjectStreams: false }));
