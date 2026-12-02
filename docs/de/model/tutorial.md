# Tutorial: Ihr erster Arbeitsbereich

<p class="lead">Von einem leeren Ordner zu einer kleinen Unternehmensarchitektur mit einem Katalog, einer Abteilung, einem Prozess mit seinem BPMN-Diagramm und seinen ersten Befunden, in etwa 30 Minuten.</p>

Dieses Tutorial führt Sie von einem leeren Ordner zu einer kleinen Unternehmensarchitektur mit einem
Katalog, einer Abteilung, einem Prozess mit BPMN-Diagramm und seinen ersten Befunden, in etwa 30
Minuten. Sie brauchen keine Kenntnis der DSL; jeder Schritt verweist auf den Abschnitt der
[Sprachspezifikation](../../reference/language-specification.md), der ihn vollständig erklärt. Wie
ein echter Arbeitsbereich aufgebaut ist und wem welche Datei gehört, lesen Sie danach in
[Konzepte](concepts.md).

Sie modellieren die Example Valves GmbH, einen fiktiven Ventilhersteller mit einem Werk: Die IT
betreibt ein ERP und ein CRM, und der Vertrieb macht aus Kundenanfragen Kundenaufträge. Der fertige
Arbeitsbereich liegt in [examples/tutorial](../../../examples/tutorial/README.md); ein Test spielt
jeden Befehl und jede Datei der englischen Fassung dieser Seite nach und vergleicht die Ausgabe, was
Sie hier sehen, ist also das, was Sie erhalten. Das Beispiel und seine Ausgaben sind englisch.

## 1. Die Kommandozeile besorgen

Die Kommandozeile `c4visual` prüft einen Arbeitsbereichsordner offline, ohne Server. Sie ist eine
Datei, die mit Node 24 oder neuer läuft. Mit Lesezugriff auf das C4visual-Repository laden Sie sie
aus einem CI-Lauf herunter, statt sie zu bauen, wie der
[Leitfaden zu den Expertenwerkzeugen](expert-tools.md#die-kommandozeile-beschaffen) zeigt, und
machen mit der Abkürzung unten weiter. Andernfalls bauen Sie sie aus einem Checkout des
C4visual-Repositorys. Verwenden Sie die Repository-Adresse, die Sie für Ihre Installation erhalten
haben, und ersetzen Sie damit `<repository-url>` unten. Aus einem passenden Quell-Checkout:

```sh
git clone <repository-url> c4visual
cd c4visual
corepack enable
pnpm install
pnpm --filter @c4visual/cli build
```

Das schreibt `apps/cli/dist/c4visual.mjs`, das überall mit Node läuft; kopieren Sie es, wohin Sie
möchten. `THIRD-PARTY-NOTICES.txt` daneben listet die Lizenzen der npm-Pakete, die es enthält. Diese
Seite schreibt `c4visual` für `node <path>/c4visual.mjs`. Um es so einzugeben, legen Sie eine
Abkürzung an:

```sh
alias c4visual="node /path/to/c4visual.mjs"                # bash, zsh
function c4visual { node C:\path\to\c4visual.mjs @args }   # PowerShell
```

## 2. Den Arbeitsbereich anlegen

`c4visual init` schreibt einen neuen Arbeitsbereich in einen Ordner. `--name` ist der Anzeigename des
Unternehmens, und `--lang en` schreibt englische Kommentare und macht Englisch zur Sprache des
Arbeitsbereichs (`defaultLocale` in `c4visual.json`), sodass die Befunde unten englisch sind. Ohne
`--lang` folgt es der Sprache Ihres Systems.

<!-- tutorial: run -->

```sh
c4visual init valves --name "Example Valves GmbH" --lang en
```

<!-- tutorial: output -->

```text
Created a workspace in “valves”:
  c4visual.json
  catalog/organization.c4v
  catalog/systems.c4v
  departments/it/it.c4v
Check it with: c4visual validate valves
```

| Datei | Was sie ist |
|---|---|
| `c4visual.json` | Die Einstellungen des Arbeitsbereichs: die DSL-Version und die Standardsprache |
| `catalog/organization.c4v` | Das Unternehmen; der Katalog enthält alles, was die Abteilungen gemeinsam nutzen |
| `catalog/systems.c4v` | Ein kommentiertes Beispiel für ein System |
| `departments/it/it.c4v` | Die IT-Abteilung, der die Systeme des Katalogs gehören |

`validate` kompiliert jede Datei des Ordners und gibt die Befunde aus. Ein neuer Arbeitsbereich hat
keine:

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
0 errors, 0 warnings, 0 infos
```

## 3. Das Unternehmen und seine Systeme beschreiben

Der Katalog (`catalog/`) deklariert, was das ganze Unternehmen gemeinsam nutzt: das Unternehmen mit
seinen Standorten, die Systeme, die Stammdaten und die Schnittstellen zwischen Systemen. Die IT und
die Experten pflegen ihn; Abteilungen verweisen nur auf ihn. Wie die Dateien innerhalb von
`catalog/` aufgeteilt sind, entscheiden Sie.

Geben Sie dem Unternehmen seine Gesellschaft und sein Werk
([Spezifikation §6](../../reference/language-specification.md#6-organization-and-actors)). Ersetzen
Sie `valves/catalog/organization.c4v` durch:

<!-- tutorial: write valves/catalog/organization.c4v -->

```c4v
// The company with its legal entities and sites. Departments declare themselves in departments/<id>/.

company example_valves_gmbh "Example Valves GmbH" {
  legalEntity ev_gmbh "Example Valves GmbH"
  site kassel "Kassel plant" {
    city "Kassel"
    legalEntity ev_gmbh
  }
}
```

Jede Deklaration hat eine **Kennung** und einen **Anzeigenamen**: `site kassel "Kassel plant"`. Die
Kennung ist der stabile Schlüssel, auf den alles andere verweist; schreiben Sie sie in
ASCII-`lower_snake_case` (`Stückliste` wird zu `stueckliste`). Der Anzeigename ist freier Text.

Nun die Systeme ([Spezifikation §7](../../reference/language-specification.md#7-systems)). Das ERP hat
ein Modul für den Vertrieb; ein Modul ist ein fachlicher Teil eines Systems, so, wie seine Anwender es
sich denken. `owner it` nennt die Abteilung, die für das System verantwortlich ist. Ersetzen Sie
`valves/catalog/systems.c4v` durch:

<!-- tutorial: write valves/catalog/systems.c4v -->

```c4v
// The IT systems and their modules, maintained by IT.

system erp "ERP" {
  category erp
  vendor "Sample ERP Inc."
  owner it
  sites kassel

  module sales "Sales and distribution"
}

system crm "CRM" {
  category crm
  owner it
}
```

Stammdaten haben je Attributgruppe genau ein **führendes System**: das System, in dem die Daten
angelegt und gepflegt werden
([Spezifikation §8](../../reference/language-specification.md#8-stammdaten-and-transaction-data)). Der
Kundenstamm wird im CRM gepflegt und vom ERP genutzt. Bewegungsdaten, etwa Angebote und Aufträge,
haben stattdessen eine Herkunft (`origin`). Legen Sie `valves/catalog/masterdata.c4v` an:

<!-- tutorial: write valves/catalog/masterdata.c4v -->

```c4v
// Stammdaten (master data) with their leading systems, and transaction data.

masterData customer "Customer master" {
  key "Customer number"
  leading crm
  consumers erp
}

transactionData quote "Quote" {
  origin crm
}

transactionData sales_order "Sales order" {
  origin erp.sales
}
```

`erp.sales` ist ein **Punktpfad**: das Modul `sales` des Systems `erp`. Ein Konsument sollte die Daten
über eine Schnittstelle erhalten
([Spezifikation §9](../../reference/language-specification.md#9-interfaces)), ergänzen Sie also eine,
die den Kundenstamm vom CRM ins ERP trägt. Legen Sie `valves/catalog/interfaces.c4v` an:

<!-- tutorial: write valves/catalog/interfaces.c4v -->

```c4v
// How data moves between systems.

interface crm_erp_customers crm -> erp "Customer master data" {
  protocol rest
  format json
  trigger event
  carries customer
}
```

Prüfen Sie erneut:

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
valves/catalog/systems.c4v:3:8  Info  C4V-SYS-002  The system “erp” is not used by any role, actor, department or process.
valves/catalog/systems.c4v:12:8  Info  C4V-SYS-002  The system “crm” is not used by any role, actor, department or process.

0 errors, 0 warnings, 2 infos
```

Das sind Ihre ersten Befunde. Jede Zeile lautet `file:line:column  Severity  Code  Message`:

- **Error** (Fehler): Der Arbeitsbereich ist falsch, etwa ein Verweis auf etwas, das es nicht gibt.
  `validate` endet dann mit dem Code 1, und die App lehnt eine Änderung ab, die einen Fehler
  hinzufügt.
- **Warning** (Warnung): Die Architektur hat eine Lücke, die sich zu schließen lohnt, etwa Daten, die
  von Hand eingetippt werden.
- **Info**: ein Hinweis. Hier sagt C4V-SYS-002, dass die beiden Systeme noch niemand nutzt. Das stimmt:
  Keine Abteilung hat es gesagt. Der nächste Schritt ändert das.

Der Code (`C4V-SYS-002`) ist stabil; [Diagnosen](../../reference/diagnostics.md) erklärt jeden
einzelnen.

## 4. Eine Abteilung ergänzen

Jede Abteilung hat ihren eigenen Ordner, `departments/<id>/`, und die Kennung in ihrer Datei muss dem
Ordnernamen gleichen
([Spezifikation §12](../../reference/language-specification.md#12-departments)). Die Abteilung
beschreibt ihre Rollen, die Systeme, die diese nutzen, und ihre Prozesse. Sie verweist über Kennungen
auf den Katalog und ändert ihn nie. Ein Werkzeug, das der Katalog nicht kennt, etwa eine Excel-Liste,
deklariert die Abteilung als `local`: Es bleibt als Schatten-IT sichtbar, bis ein Experte es prüft.
Legen Sie `valves/departments/sales/sales.c4v` an:

<!-- tutorial: write valves/departments/sales/sales.c4v -->

```c4v
// The sales department: its roles, the systems they use, its own tools and its processes.

department sales "Sales" {
  sites kassel

  role inside_sales "Inside sales" {
    count 4
    uses crm, erp.sales, discounts
  }

  // An Excel list that IT does not run: declared local, so an Expert can review it.
  local system discounts "Discounts.xlsx" {
    category spreadsheet
  }
}
```

Eine Rolle nennt eine Tätigkeit, nie eine Person; `count` sagt, wie viele Menschen sie ausüben.
Innerhalb seiner Abteilung wird das lokale System über seine bloße Kennung angesprochen
(`discounts`); von überall sonst ist sein Pfad `sales.discounts`.

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
valves/departments/sales/sales.c4v:12:16  Warning  C4V-LOC-001  “sales.discounts” is a local element of the department “sales” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.

0 errors, 1 warning, 0 infos
```

Beide Systeme werden jetzt genutzt, C4V-SYS-002 ist also verschwunden. C4V-LOC-001 setzt die
Excel-Liste auf die Prüfliste; [Konzepte](concepts.md#lokale-elemente-übernehmen-oder-zuordnen)
erklärt, was ein Experte damit tut.

## 5. Einen Prozess ergänzen

Ein Prozess listet seine Schritte, und jeder Schritt sagt, in welchem System er läuft und welche
Daten er liest und schreibt
([Spezifikation §13](../../reference/language-specification.md#13-processes-and-bpmn-linking)). Mit
einem BPMN-Diagramm sind die Schritte die Aufgaben des Diagramms, benannt über ihre BPMN-IDs: Die
Zeichnung bleibt einfaches BPMN 2.0, und die Verknüpfungen zu Systemen und Daten stehen in der
`.c4v`-Datei. Ergänzen Sie den Prozess in der Abteilung, vor ihrer schließenden Klammer:

<!-- tutorial: edit valves/departments/sales/sales.c4v -->

```diff
   local system discounts "Discounts.xlsx" {
     category spreadsheet
   }
+
+  // A process with BPMN: steps name BPMN task ids, the names come from the diagram.
+  process q2o "Quote-to-Order" {
+    category core
+    bpmn "processes/quote-to-order.bpmn"
+
+    step Task_Quote {
+      system crm
+      reads customer
+      writes quote
+      role inside_sales
+    }
+    step Task_Order {
+      system erp.sales
+      reads quote, customer
+      writes sales_order
+      role inside_sales
+    }
+  }
 }
```

Das Diagramm existiert noch nicht, daher schlägt diese Prüfung fehl:

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output exit=1 -->

```text
valves/departments/sales/sales.c4v:12:16  Warning  C4V-LOC-001  “sales.discounts” is a local element of the department “sales” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.
valves/departments/sales/sales.c4v:17:11  Error  C4V-PR-001  The BPMN file “departments/sales/processes/quote-to-order.bpmn” of the process “q2o” was not found.
valves/departments/sales/sales.c4v:27:10  Warning  C4V-PR-003  Manual handover (Medienbruch) in the process “q2o”: “quote” passes from “crm” (step “Task_Quote”) to “erp” (step “Task_Order”), but no interface carries it. The data is handed over by hand.

1 error, 2 warnings, 0 infos
```

C4V-PR-001 ist ein Fehler, daher endet `validate` mit dem Code 1. Der Pfad nach `bpmn` ist relativ
zur `.c4v`-Datei, das Diagramm gehört also nach `valves/departments/sales/processes/`. C4V-PR-003 ist
die erste echte Erkenntnis des Modells; Schritt 7 kommt darauf zurück.

## 6. Das BPMN-Diagramm ergänzen

Zeichnen Sie den Prozess in einem BPMN-2.0-Modeler wie dem Camunda Modeler oder bpmn.io und speichern
Sie ihn als `valves/departments/sales/processes/quote-to-order.bpmn`, oder kopieren Sie die Datei
unten. Sie hat drei Aufgaben: das Angebot anlegen, das Kreditlimit prüfen, den Kundenauftrag erfassen.
(In der App zeichnet der Prozess-Editor das Diagramm und verknüpft seine Aufgaben an einer Stelle.)

<details>
<summary>quote-to-order.bpmn</summary>

<!-- tutorial: write valves/departments/sales/processes/quote-to-order.bpmn -->

```xml
<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
                  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
                  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
                  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"
                  id="Definitions_Q2O"
                  targetNamespace="urn:c4visual:tutorial">
  <bpmn:process id="Process_Q2O" name="Quote-to-Order" isExecutable="false">
    <bpmn:startEvent id="Start_Inquiry" name="Inquiry received">
      <bpmn:outgoing>Flow_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:userTask id="Task_Quote" name="Create quote">
      <bpmn:incoming>Flow_1</bpmn:incoming>
      <bpmn:outgoing>Flow_2</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Credit" name="Check credit limit">
      <bpmn:incoming>Flow_2</bpmn:incoming>
      <bpmn:outgoing>Flow_3</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:userTask id="Task_Order" name="Enter sales order">
      <bpmn:incoming>Flow_3</bpmn:incoming>
      <bpmn:outgoing>Flow_4</bpmn:outgoing>
    </bpmn:userTask>
    <bpmn:endEvent id="End_Ordered" name="Order entered">
      <bpmn:incoming>Flow_4</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_Inquiry" targetRef="Task_Quote" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_Quote" targetRef="Task_Credit" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_Credit" targetRef="Task_Order" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Task_Order" targetRef="End_Ordered" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_Q2O">
    <bpmndi:BPMNPlane id="Plane_Q2O" bpmnElement="Process_Q2O">
      <bpmndi:BPMNShape id="Start_Inquiry_di" bpmnElement="Start_Inquiry">
        <dc:Bounds x="152" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Quote_di" bpmnElement="Task_Quote">
        <dc:Bounds x="240" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Credit_di" bpmnElement="Task_Credit">
        <dc:Bounds x="390" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Order_di" bpmnElement="Task_Order">
        <dc:Bounds x="540" y="80" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Ordered_di" bpmnElement="End_Ordered">
        <dc:Bounds x="692" y="102" width="36" height="36" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_1_di" bpmnElement="Flow_1">
        <di:waypoint x="188" y="120" />
        <di:waypoint x="240" y="120" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_2_di" bpmnElement="Flow_2">
        <di:waypoint x="340" y="120" />
        <di:waypoint x="390" y="120" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_3_di" bpmnElement="Flow_3">
        <di:waypoint x="490" y="120" />
        <di:waypoint x="540" y="120" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_4_di" bpmnElement="Flow_4">
        <di:waypoint x="640" y="120" />
        <di:waypoint x="692" y="120" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
```

</details>

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
valves/departments/sales/sales.c4v:12:16  Warning  C4V-LOC-001  “sales.discounts” is a local element of the department “sales” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.
valves/departments/sales/sales.c4v:17:11  Info  C4V-PR-004  Not all BPMN tasks of the process “q2o” are mapped to a step (unmapped: 1 of 3).
valves/departments/sales/sales.c4v:27:10  Warning  C4V-PR-003  Manual handover (Medienbruch) in the process “q2o”: “quote” passes from “crm” (step “Task_Quote”) to “erp” (step “Task_Order”), but no interface carries it. The data is handed over by hand.

0 errors, 2 warnings, 1 info
```

Der Fehler ist verschwunden. Die Reihenfolge der Schritte ergibt sich jetzt aus den Sequenzflüssen des
Diagramms, und auch die Namen der Aufgaben kommen aus dem Diagramm, sodass die Schritte in der
`.c4v`-Datei keine Namen brauchen. C4V-PR-004 sagt, dass eine der drei Aufgaben noch keinen Schritt
hat: die Kreditprüfung. Ordnen Sie sie dem Vertriebsmodul des ERP zu:

<!-- tutorial: edit valves/departments/sales/sales.c4v -->

```diff
       writes quote
       role inside_sales
     }
+    step Task_Credit {
+      system erp.sales
+      reads customer
+      role inside_sales
+    }
     step Task_Order {
```

## 7. Die Befunde lesen

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
valves/departments/sales/sales.c4v:12:16  Warning  C4V-LOC-001  “sales.discounts” is a local element of the department “sales” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.
valves/departments/sales/sales.c4v:32:10  Warning  C4V-PR-003  Manual handover (Medienbruch) in the process “q2o”: “quote” passes from “crm” (step “Task_Quote”) to “erp” (step “Task_Order”), but no interface carries it. The data is handed over by hand.

0 errors, 2 warnings, 0 infos
```

Jede Aufgabe ist zugeordnet. Zwei Warnungen bleiben, und beide sind Befunde über das Unternehmen,
keine Fehler in den Dateien:

| Schweregrad | Code | Ziel | Was er sagt | Was zu tun ist |
|---|---|---|---|---|
| Warnung | C4V-PR-003 | `process:q2o` | Ein **Medienbruch**: Das Angebot wird im CRM geschrieben und im ERP gelesen, und keine Schnittstelle trägt es, also tippt es jemand erneut ein | Automatisieren: eine Schnittstelle `crm -> erp`, die `carries quote` trägt, mit einem anderen Protokoll als `manual`. Eine manuelle Schnittstelle dokumentiert die Übergabe, behält aber die Warnung |
| Warnung | C4V-LOC-001 | `element:sales.discounts` | Schatten-IT: Die Excel-Liste der Abteilung steht nicht im Katalog | Ein Experte prüft sie: in den Katalog übernehmen oder einem vorhandenen System zuordnen ([Konzepte](concepts.md#lokale-elemente-übernehmen-oder-zuordnen)) |

Das ist der Stand von [examples/tutorial](../../../examples/tutorial/README.md). Prüfen Sie ihn vom
Wurzelverzeichnis eines C4visual-Checkouts aus mit `c4visual validate examples/tutorial`: Er gibt
dieselben zwei Befunde aus.

## Nächste Schritte

- **Die Einführung abstimmen:** Die [Etappen der Einführung](../getting-started/rollout.md)
  verbinden Importe, Abteilungsinterviews und -formulare, die Prüfung durch Experten und den ersten
  gemeinsamen Snapshot. Eine neue Installation kann auch direkt eine Systemtabelle importieren; dieses
  Tutorial ist ein alternativer Weg.
- **Die Sprache und die Konzepte** eines echten Arbeitsbereichs lernen:
  [Die Sprache .c4v](language.md) und [Konzepte](concepts.md).
- **Ein ganzes Unternehmen erkunden:** `c4visual init muster --example` schreibt Muster Fertigung, den
  Referenz-Arbeitsbereich mit jedem Konstrukt der Sprache und seinen Befunden, erklärt in seinem
  [README](../../../examples/muster-fertigung/README.md).
- **Nachschlagen** in der [Sprachspezifikation](../../reference/language-specification.md) und im
  [Glossar](../../reference/glossary.md) (Deutsch ↔ Englisch ↔ DSL-Begriffe).
- **Den Arbeitsbereich in C4visual bringen:** Ein Experte lädt die Dateien in der App hoch oder pusht
  sie mit Git ([Git: klonen und pushen](expert-tools.md#2-git-klonen-und-pushen)); die
  [VS-Code-Erweiterung](expert-tools.md#3-vs-code) prüft die Dateien beim Tippen.
- **Einen Arbeitsbereich in der CI prüfen:** `c4visual validate <dir>` endet bei einem Fehler mit dem
  Code 1, und `--max-warnings 0` macht auch Warnungen zu einem Fehlschlag. `--json` gibt die Befunde
  als ein JSON-Dokument aus. Eine Pipeline, die `main` und jedes Szenario prüft:
  [Die Kommandozeile in der CI](expert-tools.md#4-die-kommandozeile-in-der-ci).
