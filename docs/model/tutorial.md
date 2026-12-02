# Tutorial: your first workspace

<p class="lead">From an empty folder to a small company architecture with a catalog, a department, a process with its BPMN diagram and its first findings, in about 30 minutes.</p>

This tutorial takes you from an empty folder to a small company architecture with a catalog, one
department, one process with a BPMN diagram and its first findings, in about 30 minutes. You need
no knowledge of the DSL; each step links the section of the
[language specification](../reference/language-specification.md) that explains it in full. For how a real workspace is laid
out and who owns which file, read [Concepts](concepts.md) next.

You will model Example Valves GmbH, a fictional valve maker with one plant: IT runs an ERP and a
CRM, and the sales department turns customer inquiries into sales orders. The finished workspace
is in [examples/tutorial](../../examples/tutorial/README.md); a test replays every command and file
on this page and compares the output, so what you see here is what you get.

## 1. Get the command line

The `c4visual` command line checks a workspace folder offline, without a server. It is one file
that runs with Node 24 or later. With read access to the C4visual repository, download it from a
CI run instead of building it, as the
[Expert tools guide](expert-tools.md#get-the-command-line) shows, and go on with the
shortcut below. Otherwise build it from a checkout of the C4visual repository. Use the repository
address supplied for your installation and replace `<repository-url>` below. From a matching
source checkout:

```sh
git clone <repository-url> c4visual
cd c4visual
corepack enable
pnpm install
pnpm --filter @c4visual/cli build
```

That writes `apps/cli/dist/c4visual.mjs`, which runs anywhere with Node; copy it wherever you like.
`THIRD-PARTY-NOTICES.txt` beside it lists the licenses of the npm packages it contains.
This page writes `c4visual` for `node <path>/c4visual.mjs`. To type it like that, define a
shortcut:

```sh
alias c4visual="node /path/to/c4visual.mjs"                # bash, zsh
function c4visual { node C:\path\to\c4visual.mjs @args }   # PowerShell
```

## 2. Create the workspace

`c4visual init` writes a new workspace into a folder. `--name` is the company's display name and
`--lang en` writes English comments and makes English the workspace's language (`defaultLocale`
in `c4visual.json`), so the findings below are in English. Without `--lang`, it follows your
system's language.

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

| File | What it is |
|---|---|
| `c4visual.json` | The workspace settings: the DSL version and the default language |
| `catalog/organization.c4v` | The company; the catalog holds everything the departments share |
| `catalog/systems.c4v` | A commented example of a system |
| `departments/it/it.c4v` | The IT department, which owns the catalog's systems |

`validate` compiles every file of the folder and prints the findings. A new workspace has none:

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
0 errors, 0 warnings, 0 infos
```

## 3. Describe the company and its systems

The catalog (`catalog/`) declares what the whole company shares: the company with its sites, the
systems, the Stammdaten (master data) and the interfaces between systems. IT and the Experts keep
it; departments only refer to it. How the files are split inside `catalog/` is up to you.

Give the company its legal entity and its plant ([spec §6](../reference/language-specification.md#6-organization-and-actors)).
Replace `valves/catalog/organization.c4v` with:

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

Every declaration has an **identifier** and a **display name**: `site kassel "Kassel plant"`.
The identifier is the stable key that everything else refers to; write it in ASCII
`lower_snake_case` (`Stückliste` becomes `stueckliste`). The display name is free text.

Now the systems ([spec §7](../reference/language-specification.md#7-systems)). The ERP has a module for sales; a
module is a functional part of a system, the way its users think of it. `owner it` names the
department accountable for the system. Replace `valves/catalog/systems.c4v` with:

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

Stammdaten have exactly one **leading system** per attribute group: the system where the data is
created and kept ([spec §8](../reference/language-specification.md#8-stammdaten-and-transaction-data)). The customer
master is kept in the CRM and used by the ERP. Transaction data, such as quotes and orders, has an
`origin` instead. Create `valves/catalog/masterdata.c4v`:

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

`erp.sales` is a **dot path**: the module `sales` of the system `erp`. A consumer should receive
the data through an interface ([spec §9](../reference/language-specification.md#9-interfaces)), so add one that
carries the customer master from the CRM to the ERP. Create `valves/catalog/interfaces.c4v`:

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

Validate again:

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

These are your first findings. Each line reads `file:line:column  Severity  Code  Message`:

- **Error**: the workspace is wrong, for example a reference to something that does not exist.
  `validate` then exits with code 1, and the app refuses a change that adds an error.
- **Warning**: the architecture has a gap worth fixing, such as data typed in by hand.
- **Info**: a hint. Here C4V-SYS-002 says that nobody uses the two systems yet. That is true: no
  department has said so. The next step changes it.

The code (`C4V-SYS-002`) is stable; [Diagnostics](../reference/diagnostics.md) explains each
one.

## 4. Add a department

Each department has its own folder, `departments/<id>/`, and the id in its file must equal the
folder name ([spec §12](../reference/language-specification.md#12-departments)). The department describes its roles,
the systems they use and its processes. It refers to the catalog by identifier and never changes
it. A tool the catalog does not know, such as an Excel list, the department declares as `local`:
it stays visible as shadow IT until an Expert reviews it. Create
`valves/departments/sales/sales.c4v`:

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

A role names a job, never a person; `count` is how many people do it. Inside its department, the
local system is referred to by its bare id (`discounts`); from anywhere else its path is
`sales.discounts`.

<!-- tutorial: run -->

```sh
c4visual validate valves
```

<!-- tutorial: output -->

```text
valves/departments/sales/sales.c4v:12:16  Warning  C4V-LOC-001  “sales.discounts” is a local element of the department “sales” (shadow IT) awaiting review: promote it to the catalog or map it to a catalog element.

0 errors, 1 warning, 0 infos
```

Both systems are used now, so C4V-SYS-002 is gone. C4V-LOC-001 puts the Excel list on the review
list; the [Concepts](concepts.md#local-elements-promote-or-map) explains what an Expert
does with it.

## 5. Add a process

A process lists its steps, and each step says which system it runs in and which data it reads
and writes ([spec §13](../reference/language-specification.md#13-processes-and-bpmn-linking)). With a BPMN diagram,
the steps are the diagram's tasks, named by their BPMN ids: the drawing stays plain BPMN 2.0, and
the links to systems and data live in the `.c4v` file. Add the process to the department, before
its closing brace:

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

The diagram does not exist yet, so this check fails:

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

C4V-PR-001 is an error, so `validate` exits with code 1. The path after `bpmn` is relative to the
`.c4v` file, so the diagram belongs in `valves/departments/sales/processes/`. C4V-PR-003 is the
first real insight of the model; step 7 comes back to it.

## 6. Add the BPMN diagram

Draw the process in a BPMN 2.0 modeler such as the Camunda Modeler or bpmn.io and save it as
`valves/departments/sales/processes/quote-to-order.bpmn`, or copy the file below. It has three
tasks: create the quote, check the credit limit, enter the sales order. (In the app, the process
editor draws the diagram and links its tasks in one place.)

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

The error is gone. The step order now comes from the diagram's sequence flows, and the task names
come from the diagram too, so the steps need no names in the `.c4v` file. C4V-PR-004 says one of
the three tasks has no step yet: the credit check. Map it to the ERP's sales module:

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

## 7. Read the findings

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

Every task is mapped. Two warnings remain, and both are findings about the company, not mistakes
in the files:

| Severity | Code | Target | What it says | What to do |
|---|---|---|---|---|
| warning | C4V-PR-003 | `process:q2o` | A **Medienbruch**: the quote is written in the CRM and read in the ERP, and no interface carries it, so someone types it in again | Automate it: an interface `crm -> erp` that `carries quote`, with a protocol other than `manual`. A manual interface documents the handover but keeps the warning |
| warning | C4V-LOC-001 | `element:sales.discounts` | Shadow IT: the department's Excel list is not in the catalog | An Expert reviews it: promote it to the catalog or map it to an existing system ([Concepts](concepts.md#local-elements-promote-or-map)) |

This is the state of [examples/tutorial](../../examples/tutorial/README.md). Check it from the root
of a C4visual checkout with `c4visual validate examples/tutorial`: it prints the same two
findings.

## Next steps

- **Coordinate the introduction:** the [rollout checkpoints](../getting-started/rollout.md) connect
  imports, department interviews/forms, Expert review and the first shared snapshot. A new
  installation can also import a systems sheet directly; this tutorial is an alternative path.
- **Learn the language and the concepts** of a real workspace: [The .c4v language](language.md)
  and [Concepts](concepts.md).
- **Explore a full company:** `c4visual init muster --example` writes Muster Fertigung, the
  reference workspace with every construct of the language and its findings explained in its
  [README](../../examples/muster-fertigung/README.md).
- **Look things up** in the [language specification](../reference/language-specification.md) and the
  [glossary](../reference/glossary.md) (German ↔ English ↔ DSL terms).
- **Bring the workspace into C4visual:** an Expert uploads the files in the app or pushes them
  with git ([Git: clone and push](expert-tools.md#2-git-clone-and-push)); the
  [VS Code extension](expert-tools.md#3-vs-code) checks the files as you type.
- **Check a workspace in CI:** `c4visual validate <dir>` exits with code 1 on an error, and
  `--max-warnings 0` turns warnings into a failure as well. `--json` prints the findings as one
  JSON document. A pipeline that checks `main` and every scenario:
  [The command line in CI](expert-tools.md#4-the-command-line-in-ci).
