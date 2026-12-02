# Tutorial workspace: Example Valves GmbH

The finished workspace of the [tutorial](../../docs/model/tutorial.md): a fictional valve maker
with one plant, an ERP and a CRM in the catalog, and a sales department with a local Excel list
and the process Quote-to-Order with a BPMN diagram. All companies, vendors and names are
fictional. Unlike the reference workspace [Muster Fertigung](../muster-fertigung/README.md),
its content is English, like the tutorial.

## Expected diagnostics

`c4visual validate examples/tutorial` prints exactly these findings, as the tutorial's last step
does (0 errors, 2 warnings, 0 infos):

| Severity | Code | Target | Why it is there |
|---|---|---|---|
| warning | C4V-PR-003 | `process:q2o`, `Task_Quote` (crm) → `Task_Order` (erp), data `quote` | Medienbruch: the quote is typed into the ERP again |
| warning | C4V-LOC-001 | `element:sales.discounts` | Shadow IT: the discount list in Excel |

`apps/cli/test/tutorial.test.ts` replays the tutorial from `c4visual init` and checks that its
last state is this folder, file by file. Change the tutorial and this folder together.
