/**
 * The KPIs of `examples/muster-fertigung` rebuilt by hand, as the compile leaves them (the
 * stock's `time` is the default `withMeasureTimes` gives it). Keep it in sync when the example
 * changes; the engine's golden test compares their MetricFlow shapes with the real files'.
 */

import type { Measure } from "@c4visual/model";
import { measure } from "../builders";

export function musterKpis(): Measure[] {
  return [
    measure("nettoumsatz", {
      department: "geschaeftsfuehrung",
      name: "Nettoumsatz",
      description: "Fakturierter Nettowert nach Gutschriften.",
      aliases: ["Umsatz", "Net sales"],
      unit: "EUR",
      direction: "up",
      targetValue: "+5 % gegenüber dem Vorjahr",
      caveats: ["Gutschriften mindern den Monat, in dem sie gebucht werden."],
      questions: ["Wie hoch war der Nettoumsatz im letzten Quartal?"],
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: "rechnung.datum",
      by: [["rechnung.kunde", "kunde.branche"], "rechnungsposition.material", "rechnung.waehrung"],
      where: [{ path: ["rechnung.kunde", "kunde.branche"], operator: "notIn", values: ["SO"] }],
    }),
    measure("gutschriftenquote", {
      department: "geschaeftsfuehrung",
      name: "Gutschriftenquote",
      description: "Anteil der Gutschriften am Umsatz.",
      unit: "%",
      direction: "down",
      formula: {
        operands: [
          {
            operands: [{ measure: "measure:umsatz" }, { measure: "measure:nettoumsatz" }],
            operators: ["-"],
          },
          { measure: "measure:umsatz" },
          { number: "100" },
        ],
        operators: ["/", "*"],
      },
    }),
    measure("umsatz", { department: "vertrieb", name: "Umsatz" }),
    measure("bestandsmenge", {
      department: "logistik",
      name: "Lagerbestand",
      description: "Bestandsmenge aller Artikel am Monatsende.",
      unit: "Stück",
      from: "field:lagerbestand.menge",
      aggregation: "sum",
      time: "lagerbestand.stichtag",
      overTime: "last",
    }),
  ];
}
