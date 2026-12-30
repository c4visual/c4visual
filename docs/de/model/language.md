# Die Sprache .c4v

<p class="lead">Wie Sie ein Unternehmen in Textdateien beschreiben: die Form einer Deklaration, der Katalog, eine Abteilung und ihre Prozesse, mit einem kleinen Beispiel von Anfang bis Ende.</p>

Ein Arbeitsbereich ist ein Ordner mit `.c4v`-Dateien und BPMN-Diagrammen. C4visual liest sie alle
zusammen als ein Modell, die Aufteilung des Texts auf Dateien ändert das Ergebnis also nie. Diese
Seite geht die Sprache mit dem Beispielunternehmen des [Tutorials](tutorial.md) durch,
der Example Valves GmbH. Die [Sprachspezifikation](../../reference/language-specification.md) nennt
jede Regel.

## Ein erster Blick

```c4v
// The ERP, kept by IT.
system erp "ERP" {
  category erp
  vendor "Sample ERP Inc."
  owner it

  module sales "Sales and distribution"
}
```

Jede **Deklaration** hat dieselbe Form:

| Teil | Hier | Bedeutet |
|---|---|---|
| Schlüsselwort | `system` | Was sie ist |
| Kennung | `erp` | Ihr stabiler Schlüssel: worauf alles andere verweist |
| Anzeigename | `"ERP"` | Was Menschen lesen: freier Text in Anführungszeichen, Umlaute erlaubt |
| Block | `{ … }` | Ihre Anweisungen und ihre Teile, optional |

Innerhalb des Blocks beginnt jede Anweisung mit einem Schlüsselwort (`category`, `vendor`, `owner`)
und steht auf einer eigenen Zeile oder nach einem Leerzeichen. Ein Teil wie `module sales` ist eine
eigene Deklaration, innerhalb seines Systems.

## Kennungen, Text und Kommentare

- **Kennungen** bestehen aus ASCII-Buchstaben, Ziffern und Unterstrichen und unterscheiden Groß- und
  Kleinschreibung. Nach Konvention sind sie `lower_snake_case`. Schreiben Sie Umlaute aus:
  *Stückliste* wird zu `stueckliste`.
- **Eine Kennung ist ein Schlüssel.** Kommentare, Berechtigungen und Vergleiche zwischen Ständen
  hängen an ihr. Um eine umzubenennen, nutzen Sie die Umbenennung des Editors (F2), die jeden Verweis
  umschreibt.
- **Text** steht in geraden doppelten Anführungszeichen: `"Customer master"`. Eine längere
  Beschreibung kann sich in dreifachen Anführungszeichen über mehrere Zeilen erstrecken: `"""…"""`.
- **Listen** sind durch Kommas getrennt: `consumers erp, webshop`.
- **Kommentare** sind `// to the end of the line` oder `/* a block */`.
- **Keine Semikolons.** Ein `;` am Ende einer Anweisung ist ein Fehler.

Die Schlüsselwörter von Spezifikation 1.0, etwa `owner` oder `site`, können keine Kennungen sein.
C4visual sagt es und schlägt eine andere vor (`owner_id`). Die später für Kennzahlen, die Datenschicht,
Wertströme und Dokumente hinzugekommenen Wörter (`measure`, `field`, `schema`, `valueStream`,
`stage`, `triggers`, `calls`, `document`, ...) bleiben gültige Kennungen
([Spezifikation §2](../../reference/language-specification.md#2-lexical-structure)).

## Auf andere Elemente verweisen

Sie verweisen auf ein Element über seine Kennung: `owner it`, `consumers erp`. Ein Teil wird über
einen **Punktpfad** erreicht: `erp.sales` ist das Modul `sales` des Systems `erp`.

Jede Art von Element hat ihren eigenen Namensraum, und jeder Verweis weiß, welchen er meint. So können
der Akteur `customer` (eine Person außerhalb des Unternehmens) und die Stammdaten `customer` beide
existieren.

## Der Katalog

Der Katalog, der Ordner `catalog/`, deklariert, was das ganze Unternehmen gemeinsam nutzt. Die IT und
die Experten pflegen ihn; Abteilungen verweisen nur auf ihn. Teilen Sie ihn auf Dateien auf, wie Sie
möchten, zum Beispiel eine je Art:

```
catalog/organization.c4v
catalog/systems.c4v
catalog/masterdata.c4v
catalog/interfaces.c4v
catalog/capabilities.c4v
catalog/value-streams.c4v
```

### Das Unternehmen und seine Standorte

```c4v
company example_valves_gmbh "Example Valves GmbH" {
  legalEntity ev_gmbh "Example Valves GmbH"
  site kassel "Kassel plant" {
    city "Kassel"
    legalEntity ev_gmbh
  }
}
```

Ein Arbeitsbereich hat genau ein `company`. Seine Gesellschaften und Standorte stehen darin;
Abteilungen deklarieren sich in ihren eigenen Ordnern.

### Systeme und ihre Teile

```c4v
system erp "ERP" {
  description "Sales, purchasing, production planning and finance"
  category erp
  vendor "Sample ERP Inc."
  owner it
  sites kassel
  level 4
  properties {
    lifecycle "active"
    criticality "high"
    cost_per_year "85000"
  }

  module sales "Sales and distribution" {
    supports order_handling
  }
  container app "ERP application server" {
    technology "Java"
  }
}
```

| Anweisung | Sagt |
|---|---|
| `category` | Die Art des Systems: `erp`, `crm`, `mes`, `plm`, `spreadsheet` … Sie bestimmt das Symbol. |
| `owner` | Die Abteilung, die dafür verantwortlich ist. Jedes interne System sollte eine haben. |
| `level` | Seine ISA-95-Ebene, 0 bis 4: 4 für betriebswirtschaftliche Systeme, 3 für das MES, darunter der Shopfloor |
| `properties` | Portfolio-Fakten. Eine Reihe von Schlüsseln ist bekannt und wird geprüft: `lifecycle` (auch bei Prozessen), `review_status` (nur bei Prozessen), `criticality`, `hosting`, `business_owner` (auch bei Prozessen: eine Rolle oder Funktion, keine Person), `it_owner`, `vendor_support_until`, `contract_end`, `notice_period_months`, `cost_per_year`, `users`, `disposition`. Daten haben die Form `YYYY-MM-DD`. |
| `module` | Ein fachlicher Teil, so, wie Anwender ihn sich denken. `supports` nennt die Fähigkeiten, die er trägt. |
| `container`, `component` | Technische Teile, für Experten |

### Stammdaten und ihr führendes System

Jede Attributgruppe von Stammdaten hat **genau ein führendes System**: das System, in dem die Daten
angelegt und gepflegt werden. Die anderen sind Konsumenten.

```c4v
masterData customer "Customer master" {
  key "Customer number"
  owner sales
  group general "General data" {
    leading crm
    maintainedBy sales
    consumers erp
  }
  group credit "Credit data" {
    leading erp
    maintainedBy finance
  }
}
```

Ein kleines Objekt ohne Gruppen nennt `leading` und `consumers` direkt, wie im Tutorial. `owner` ist
die Abteilung, die für die Daten verantwortlich ist, `maintainedBy` die Abteilungen, die sie erfassen.
Kein führendes System oder zwei sind ein Fehler.

### Bewegungsdaten

Bewegungsdaten, etwa Angebote, Aufträge und Rechnungen, haben eine Herkunft (`origin`): das System,
das die Datensätze erzeugt.

```c4v
transactionData quote "Quote" {
  origin crm
}
transactionData sales_order "Sales order" {
  origin erp.sales
}
```

### Schnittstellen

Eine Schnittstelle bewegt Daten von einem System in ein anderes und nennt, was sie trägt (`carries`):

```c4v
interface crm_erp_customers crm -> erp "Customer master data" {
  protocol rest
  format json
  trigger event
  carries customer
}
```

| Anweisung | Sagt |
|---|---|
| `crm -> erp` | Quelle und Ziel: Systeme, ihre Teile, Anlagen oder Akteure. `<->` läuft in beide Richtungen. |
| `protocol` | `rest`, `soap`, `odata`, `rfc`, `idoc`, `file`, `sftp`, `opcua`, … `manual` bedeutet, dass eine Person die Daten bewegt: ein Kandidat für Automatisierung. |
| `format` | `json`, `xml`, `csv`, `xlsx`, `edifact`, … |
| `trigger` | `event`, `manual`, `ondemand` oder `schedule "every 15 minutes"` |
| `carries` | Die Stammdaten, Gruppen und Bewegungsdaten, die sie bewegt |

Ein Konsument, den keine Schnittstelle versorgt, ist ein Befund.

### Fähigkeiten

Fähigkeiten sagen, was das Unternehmen können muss, in einem Baum. Systeme und Module unterstützen
sie (`support`).

```c4v
capability sales_service "Sales & Service" {
  capability order_handling "Order handling"
  capability quoting "Quoting"
}
```

Eine Fähigkeit, die kein System unterstützt, ist eine Lücke auf der Fähigkeitenlandkarte.

### Der Shopfloor

Netze des Shopfloors sind `zone`s, die Geräte darin `asset`s, jeweils mit ihrer ISA-95-Ebene:

```c4v
zone ot_kassel "Production network Kassel" {
  site kassel
  level 2
}
asset plc_assembly "PLC assembly line" {
  kind plc
  zone ot_kassel
  level 1
}
```

Eine Schnittstelle von einer Anlage direkt zu einem System der Ebene 4, am MES vorbei, ist ein Befund.

### Externe Akteure

Personen und Unternehmen außerhalb, und die Systeme, die sie nutzen:

```c4v
actor customer "Customer" {
  description "Industrial customer (B2B)"
  uses webshop
}
```

## Eine Abteilung

Jede Abteilung hat ihren eigenen Ordner, `departments/<id>/`, und die Kennung ihres Blocks ist gleich
dem Namen des Ordners. Sie beschreibt ihre Rollen, die Systeme, die diese nutzen, ihre eigenen
Werkzeuge und ihre Prozesse:

```c4v
department sales "Sales" {
  sites kassel

  role inside_sales "Inside sales" {
    count 4
    uses crm, erp.sales, discounts
  }

  local system discounts "Discounts.xlsx" {
    category spreadsheet
  }
}
```

- **Eine Rolle** ist eine Tätigkeit, nie eine Person; `count` sagt, wie viele Menschen sie ausüben.
- **`local`** deklariert ein Werkzeug, das der Katalog nicht kennt, etwa eine Excel-Liste. Es bleibt
  als Schatten-IT sichtbar, bis ein Experte es in den Katalog übernimmt oder einem Katalogelement
  zuordnet. Von außerhalb der Abteilung ist sein Pfad `sales.discounts`.
- **Eine große Abteilung** darf sich über mehrere Dateien ihres Ordners verteilen. Ein Block trägt den
  Anzeigenamen; die anderen schreiben `department sales { … }` ohne ihn und ergänzen nur.

## Prozesse und BPMN

Ein Prozess listet seine Schritte. Jeder Schritt nennt das System, in dem er läuft, die Daten, die er
liest und schreibt, und die Rolle, die ihn ausführt:

```c4v
process q2o "Quote-to-Order" {
  category core
  bpmn "processes/quote-to-order.bpmn"

  step Task_Quote {
    system crm
    reads customer
    writes quote
    role inside_sales
  }
  step Task_Order {
    system erp.sales
    reads quote, customer
    writes sales_order
    role inside_sales
  }
}
```

Mit einer `bpmn`-Datei sind die Schritte die Aufgaben des Diagramms, benannt über ihre BPMN-IDs, und
die Reihenfolge ergibt sich aus dem Ablauf. Das Diagramm bleibt einfaches BPMN 2.0; die Verknüpfungen
zu Systemen und Daten stehen hier. Ein Prozess ohne Diagramm schreibt seine Schritte mit Namen,
`step quote "Create quote" { … }`, in ihrer Reihenfolge.

Entlang des Ablaufs verfolgt C4visual die Daten: Wird `quote` im CRM geschrieben und im ERP gelesen,
und keine Schnittstelle trägt es, ist das eine **manuelle Übergabe** (Medienbruch), der Befund, den
Abteilungen zuerst ansehen.

Ein Prozess kann auf einem **Abschnitt** eines Wertstroms stehen, den der Katalog deklariert, und die
Prozesse nennen, die ihm folgen, in jeder Abteilung. `notTriggers` lehnt einen Übergabehinweis ab,
den C4visual aus den Datenflüssen ableitet. Aus diesen Zeilen entsteht die Prozesslandkarte
([Wertströme und Übergaben](value-streams.md)):

```c4v
process q2o "Quote-to-Order" {
  category core
  stage o2c.order
  triggers delivery
  notTriggers order_change
}
```

Ein Schritt, den ein eigener Prozess beschreibt, nennt ihn mit `calls`. Dieser Prozess läuft
innerhalb des Schritts, danach geht der erste weiter; der Schritt behält sein eigenes System, seine
Daten und seine Rolle ([Verknüpfte Prozesse](linked-processes.md)):

```c4v
process goods_receipt "Goods receipt" {
  step inspect "Have the goods inspected" {
    system wms
    reads inspection_result
    calls incoming_inspection
  }
}
```

Einen Prozess, den die Abteilung nicht mehr ausführt, können Sie **archivieren**, statt ihn zu
löschen: Sein `lifecycle` ist `end_of_life`. Er behält seine Dateien und seine Geschichte und bleibt
in der Suche, im Editor und im Vergleich, verlässt aber die Prozessliste, die Prozesslandkarte, die
Übergaben und die Befunde zu Wertströmen und Medienbrüchen. Die Systeme seiner Schritte gelten durch
ihn nicht mehr als genutzt. Entfernen Sie den Schlüssel oder setzen
Sie einen anderen Wert, ist er wiederhergestellt:

```c4v
process quote_by_fax "Angebot per Fax" {
  properties {
    lifecycle "end_of_life"
  }
  step type_in "Fax abtippen" { manual }
}
```

`lifecycle_until` nennt wie bei einem System das Datum, an dem die aktuelle Phase endet. Ein
Prozess, der einen archivierten noch als Nachfolger (`triggers`) oder in einem Schritt (`calls`)
nennt, bekommt eine Warnung ([Wertströme und Übergaben](value-streams.md),
[Verknüpfte Prozesse](linked-processes.md)).

Wie weit die Modellierung eines Prozesses ist, sagt sein **Status**, `review_status`: `draft`
(Entwurf), `in_review` (In Abstimmung), `approved` (Abgestimmt) oder `rework` (Überarbeitung
nötig). Ein anderer Wert ist eine Warnung. Ein Prozess ohne ihn hat keinen Status und gilt nie als
abgestimmt. Key-User der Abteilung setzen ihn auf der Prozessseite ohne Vorschlag
([Den eigenen Bereich pflegen](../use/keep-your-department-current.md#festhalten-wie-weit-ein-prozess-abgestimmt-ist)):

```c4v
process q2o "Quote-to-Order" {
  category core
  properties { review_status "approved" }
}
```

Wer für einen Prozess verantwortlich ist, sagt `business_owner`, eine Rolle oder Funktion, nie eine Person:
`properties { business_owner "Leitung Vertrieb" }`. Auf der Prozessseite schlagen Key-User sie vor
([Den eigenen Bereich pflegen](../use/keep-your-department-current.md#angeben-wer-für-einen-prozess-verantwortlich-ist)).

## Dokumente

Ein **Dokument** ist eine Arbeitsanweisung, ein Testfall oder eine Anleitung zu einem System. Sein Text ist eine Markdown-Datei (`.md`) neben den
`.c4v`-Dateien, oder er bleibt in einem anderen System und wird verlinkt. Die Deklaration sagt, worum es in dem Text geht.

Eine Abteilung deklariert ihre Dokumente in ihrem Block. `describes` nennt einen Prozess oder einen Schritt daraus, den Schritt mit seiner
Kennung in Anführungszeichen:

```c4v
department sales {
  document create_quote "Angebot anlegen" {
    kind work_instruction
    file "anleitungen/angebot-anlegen.md"
    describes q2o step "Task_Quote"
  }

  document complaints "Reklamation bearbeiten" {
    kind work_instruction
    url "https://documents.example/wi/05-02"
  }
}
```

Eine Anleitung zu einem System steht im Katalog:

```c4v
document erp_errors "ERP: bekannte Fehlermeldungen" {
  kind system_guide
  file "anleitungen/erp-fehler.md"
  describes erp
}
```

- **`kind`** ist `work_instruction` oder `test_case` in einer Abteilung, `system_guide` im Katalog.
- **`file`** ist relativ zur `.c4v`-Datei, im Ordner der Abteilung oder in `catalog/`. An seiner Stelle steht **`url`**, wenn der Text
  woanders bleibt.
- **Ohne `describes`** gehört das Dokument zur ganzen Abteilung. Die Zeile darf mehrmals stehen. Eine Anleitung im Katalog nennt ein System oder
  Modul, oder mit `describes interface <id>` eine Schnittstelle.
- **Bilder und Freigaben** stehen nicht in den Dateien: C4visual bewahrt sie in seiner Datenbank auf.

Die meisten schreiben Dokumente in der App, und die legt diese Zeilen für sie an
([Eine Anleitung schreiben oder korrigieren](../use/keep-your-department-current.md#eine-anleitung-schreiben-oder-korrigieren)). Jede Regel steht in
[Spezifikation §13](../../reference/language-specification.md#documents-spec-16).

## Kennzahlen, Felder und physische Quellen

Drei weitere Teile beschreiben die Zahlen des Unternehmens und woher sie kommen. Jeder ist optional:

| Teil | Wo | Anweisungen |
|---|---|---|
| Kennzahlen und Berichte | Der Block der zuständigen Abteilung | `measure`, `report` |
| Felder und Struktur der Datensätze | Stamm- und Bewegungsdaten im Katalog | `field`, `grain`, `partOf`, `snapshot` |
| Quelltabellen und das Data Warehouse | `catalog/schemas/<system>.c4v` | `schema`, `table`, `column` |

```c4v
department sales {
  measure order_intake "Order intake" {
    description "Net value of the sales orders entered in a period."
    unit "EUR"
    direction up
  }
}
```

[Konzepte](concepts.md#kennzahlen-berichte-und-felder) erklärt sie mit Beispielen, und
[Spezifikation §17 und §18](../../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11)
zeigen vollständige Arbeitsbereiche.

## Beim Schreiben prüfen

```sh
c4visual validate .
```

gibt jeden Befund mit Datei, Zeile, Code und Meldung aus. Im Editor der App und in VS Code erscheinen
die Befunde schon beim Tippen unter dem Text, mit Vervollständigung und Hover für jedes Schlüsselwort
und jeden Verweis. Eine Änderung, die einen Fehler hinzufügt, wird nie in das Modell des Unternehmens
gespeichert, auf welchem Weg sie auch hereinkommt.

## Wie es weitergeht

- [Ihr erster Arbeitsbereich](tutorial.md): dasselbe Beispiel, Schritt für Schritt, mit der
  Kommandozeile.
- [Konzepte](concepts.md): wem welche Dateien gehören, lokale Elemente, Szenarien und die
  Datenschicht.
- [Diagnosen](../reference/diagnostics.md): jeder Befund und was er bedeutet.
- [Sprachspezifikation](../../reference/language-specification.md): jede Anweisung und Regel.
