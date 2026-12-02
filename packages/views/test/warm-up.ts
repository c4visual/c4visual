/**
 * Warms ELK up once per test file, in a `beforeAll`. The first layout of a file pays for
 * loading ELK's bundle and for the JIT compiling the code it runs: on this machine, idle, a small
 * banded landscape took about 600 ms as the first layout of a file and about 100 ms as the second;
 * on a CI runner that other jobs share, the first layout of a tiny view took 1.6 s and a first
 * case that also laid its view out a second time came close to the default 5 s.
 *
 * This lays out a two-band ISA-95 landscape: the ERP (level 4) above the MES (level 3), with an
 * interface from the MES up to the ERP. That runs what the first view of a file needs warm:
 * compounds across group boundaries, partitions, orthogonal routes, an edge label and the further
 * run that turns an upward edge. The hook holds that one-off cost, so a test case pays for
 * its own layouts only.
 */

import { deriveView, layoutView } from "@c4visual/views";
import { iface, model, system } from "./builders";
import { landscape } from "./request";

export async function warmUpLayout(): Promise<void> {
  const graph = deriveView(
    model(
      system("erp", { category: "erp" }),
      system("mes", { category: "mes" }),
      iface("mes_erp", "mes", "erp"),
    ),
    landscape({ grouping: "isa95" }),
  );
  await layoutView(graph);
}
