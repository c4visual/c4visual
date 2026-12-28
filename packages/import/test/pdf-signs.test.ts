import { expect, test } from "vitest";
import { line } from "./pdf-fixtures";
import { only } from "./pdf-reading";

// Codes and signs come as they are printed: a changed one is worse than a missing one.

test("a minus in front of a number is no bullet, and a code of digits no number of a list", async () => {
  const { text } = await only(
    line("- 20 Grad C, sonst Bruchgefahr.", 20, 170, 8) +
      line("- Klappe schliessen", 20, 140, 8) +
      line("007. Agent", 20, 110, 8),
  );
  expect(text).toBe("\\- 20 Grad C, sonst Bruchgefahr.\n\n- Klappe schliessen\n\n007\\. Agent");
});

test("letters set wide apart are still words", async () => {
  const { text } = await only("BT /F1 10 Tf 1.5 Tc 20 150 Td (Fehler E-401 bei 230 V) Tj ET");
  expect(text).toBe("Fehler E-401 bei 230 V");
});

test("a name of a machine or a file keeps the hyphen it is parted at", async () => {
  const { text } = await only(
    line("Der Rechner heisst immer noch db-", 20, 150, 8) +
      line("prod01 und nicht anders als die Lauf-", 20, 141, 8) +
      line("karte. Die Datei heisst C:\\\\mes-", 20, 132, 8) +
      line("config.ini", 20, 123, 8),
  );
  expect(text).toBe(
    "Der Rechner heisst immer noch db-prod01 und nicht anders als die Laufkarte. Die Datei heisst C:\\\\mes-config.ini",
  );
});
