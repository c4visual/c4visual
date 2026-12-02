import { z } from "zod";
import type { McpRefKind, McpSnapshotInfo } from "../context";
import { defineTool } from "./tool";

const REF_KINDS = [
  "main",
  "scenario",
  "proposal",
  "snapshot",
  "demo",
  "folder",
] as const satisfies readonly McpRefKind[];

/** The successful list_refs result, also registered as its MCP output schema. */
export const ListRefsOutputSchema = z.strictObject({
  defaultRef: z.string().describe("The ref the other tools read without `ref`."),
  refs: z.array(
    z.strictObject({
      name: z.string().describe("Pass it as `ref`, e.g. 'main' or 'scenario/erp-2027'."),
      kind: z.enum(REF_KINDS),
      commit: z.string().optional(),
      committedAt: z.string().optional().describe("Committer date of `commit`, ISO 8601."),
      snapshot: z
        .strictObject({
          createdAt: z.string().describe("When the snapshot was taken, ISO 8601."),
          createdBy: z.string().describe("Who took it."),
          note: z.string().optional().describe("Why: the note given when it was taken."),
        })
        .optional()
        .describe("Snapshot refs only: when, by whom and why it was taken (#1249)."),
    }),
  ),
});

export type ListRefsOutput = z.infer<typeof ListRefsOutputSchema>;

export const listRefsTool = defineTool({
  name: "list_refs",
  title: "List refs",
  description: [
    "Lists the versions of the company architecture you can read: the main branch, Ist/Soll scenarios (scenario/*), change proposals (proposal/*), snapshots (snapshot/*, tags) and, when an admin loaded it, the read-only demo company (demo/*), which no tool writes to.",
    "Returns { defaultRef, refs: [{ name, kind, commit?, committedAt?, snapshot? }] }: snapshot = { createdAt, createdBy, note? } of a snapshot ref, when, by whom and why it was taken. Pass a name as `ref` to the other tools; without `ref` they read defaultRef.",
    'Example: list_refs {} -> {"defaultRef":"main","refs":[{"name":"main","kind":"main","commit":"4f2a…"},{"name":"scenario/erp-2027","kind":"scenario","commit":"9c1e…"},{"name":"snapshot/2026-q4","kind":"snapshot","commit":"b7d0…","snapshot":{"createdAt":"2026-11-12T16:00:00Z","createdBy":"Jonas Weber","note":"Stand vor dem ERP-Wechsel"}}]}',
  ].join("\n"),
  input: {},
  output: ListRefsOutputSchema,
  permission: "read",
  readsRef: false,
  async run(_args, { ctx }) {
    const refs = await ctx.listRefs();
    return {
      defaultRef: ctx.defaultRef,
      refs: refs.map((ref) => ({
        name: ref.name,
        kind: ref.kind,
        ...(ref.commit === undefined ? {} : { commit: ref.commit }),
        ...(ref.committedAt === undefined ? {} : { committedAt: ref.committedAt }),
        ...(ref.kind === "snapshot" && ref.snapshot !== undefined
          ? { snapshot: snapshotOf(ref.snapshot) }
          : {}),
      })),
    };
  },
});

/** The host's snapshot details, copied field by field: an extra host field never reaches the client. */
function snapshotOf(
  snapshot: McpSnapshotInfo,
): NonNullable<ListRefsOutput["refs"][number]["snapshot"]> {
  return {
    createdAt: snapshot.createdAt,
    createdBy: snapshot.createdBy,
    ...(snapshot.note === undefined ? {} : { note: snapshot.note }),
  };
}
