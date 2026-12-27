import {
  CreateSnapshotRequest,
  RefInfo,
  RefsResponse,
  ROUTES,
  type RouteDescriptor,
  SNAPSHOT_NOTE_MAX,
  snapshotNoteOf,
  snapshotRef,
  snapshotTagMessage,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import type { z } from "zod";

// Snapshots (ADR-0004): `POST /api/v1/snapshots` tags main or a scenario, and the ref list
// carries each snapshot's date, author and note.

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const routes: readonly (readonly [string, RouteDescriptor])[] = Object.entries(ROUTES);

describe("CreateSnapshotRequest", () => {
  test("takes a slug, main or a scenario, and an optional trimmed note", () => {
    expect(CreateSnapshotRequest.parse({ name: "ist-2026-q4", ref: "main" })).toEqual({
      name: "ist-2026-q4",
      ref: "main",
    });
    expect(
      CreateSnapshotRequest.parse({
        name: "soll-2027",
        ref: "scenario/erp-2027",
        note: "  Stand vor der Migration\nzweite Zeile  ",
      }),
    ).toEqual({
      name: "soll-2027",
      ref: "scenario/erp-2027",
      note: "Stand vor der Migration\nzweite Zeile",
    });
    expect(snapshotRef("ist-2026-q4")).toBe("snapshot/ist-2026-q4");
  });

  test("refuses a proposal, a snapshot or a commit id as the source", () => {
    for (const ref of ["proposal/7", "snapshot/ist-2026", COMMIT, "refs/heads/main", "feature"]) {
      expect(CreateSnapshotRequest.safeParse({ name: "x", ref }).success, ref).toBe(false);
    }
  });

  test("refuses names outside the slug rule and the full ref name", () => {
    for (const name of [
      "",
      "Ist-2026",
      "snapshot/ist-2026",
      "ist_2026",
      "-ist",
      "ist-",
      "ist--2026",
      "ist 2026",
      "a".repeat(65),
    ]) {
      expect(CreateSnapshotRequest.safeParse({ name, ref: "main" }).success, name).toBe(false);
    }
    expect(CreateSnapshotRequest.safeParse({ name: "a".repeat(64), ref: "main" }).success).toBe(
      true,
    );
  });

  test("bounds the note, refuses NUL and unknown fields", () => {
    const note = (text: string) =>
      CreateSnapshotRequest.safeParse({ name: "x", ref: "main", note: text }).success;
    expect(note("n".repeat(SNAPSHOT_NOTE_MAX))).toBe(true);
    expect(note("n".repeat(SNAPSHOT_NOTE_MAX + 1))).toBe(false);
    expect(note("a\0b")).toBe(false);
    expect(
      CreateSnapshotRequest.safeParse({ name: "x", ref: "main", tagger: "someone" }).success,
    ).toBe(false);
  });
});

describe("RefInfo of a snapshot", () => {
  const snapshot = {
    name: "snapshot/ist-2026-q4",
    kind: "snapshot",
    commit: COMMIT,
    committedAt: "2026-11-04T11:00:00.000Z",
    author: "Anna Weiß",
    snapshot: { createdAt: "2026-11-04T11:30:00.000Z", createdBy: "Anna Weiß", note: null },
  } as const;

  test("carries date, author and note", () => {
    expect(RefInfo.parse(snapshot)).toEqual(snapshot);
    const noted = { ...snapshot, snapshot: { ...snapshot.snapshot, note: "Q4" } };
    expect(RefsResponse.parse({ refs: [noted] })).toEqual({ refs: [noted] });
    // A lightweight tag has no tagger: no details.
    const { snapshot: _, ...light } = snapshot;
    expect(RefInfo.parse(light)).toEqual(light);
  });

  test("only snapshot refs carry snapshot details", () => {
    expect(RefInfo.safeParse({ ...snapshot, name: "main", kind: "main" }).success).toBe(false);
  });
});

describe("the snapshot routes", () => {
  test("createSnapshot: Experts and admins, the commit scope, 201 with the new ref", () => {
    const route: RouteDescriptor = ROUTES.createSnapshot;
    expect([route.method, route.path, route.role, route.tokenScope, route.status]).toEqual([
      "POST",
      "/api/v1/snapshots",
      "expert",
      "commit",
      201,
    ]);
    expect(route.response).toBe(RefInfo);
    expect(route.errors).toEqual(["ref_not_found", "conflict"]);
    expect(route.grantAware).toBeUndefined();
  });

  // ADR-0004: snapshots are frozen. No route but the create names them, and no writing route
  // takes a snapshot as its `:ref`; only reads do.
  test("no route moves or deletes a snapshot", () => {
    const snapshotRoutes = routes
      .filter(([, route]) => route.path.includes("snapshot"))
      .map(([name, route]) => `${name} ${route.method} ${route.path}`);
    expect(snapshotRoutes).toEqual(["createSnapshot POST /api/v1/snapshots"]);
    for (const [name, route] of routes) {
      // The search in documents only reads: a `POST` so that its words stand in no address (#566).
      if (name === "searchDocuments") continue;
      if (route.method === "GET" || !route.path.includes(":ref")) continue;
      const params = route.request?.params as z.ZodObject | undefined;
      const ref = params?.shape.ref as z.ZodType | undefined;
      if (ref === undefined) throw new Error(`${name} has :ref but no ref param`);
      expect(ref.safeParse("snapshot/ist-2026-q4").success, name).toBe(false);
      expect(ref.safeParse(COMMIT).success, name).toBe(false);
    }
  });
});

// The tag message: the server writes it, and the server's ref list and
// the CLI's `mcp --ref` read the note back from it.
describe("the snapshot tag message", () => {
  test("is the subject and the note, and gives the note back", () => {
    const name = "snapshot/ist-2026-q4";
    expect(snapshotTagMessage(name, undefined)).toBe("Snapshot snapshot/ist-2026-q4\n");
    expect(snapshotTagMessage(name, "  ")).toBe("Snapshot snapshot/ist-2026-q4\n");
    expect(snapshotTagMessage(name, " Q4\nfreigegeben ")).toBe(
      "Snapshot snapshot/ist-2026-q4\n\nQ4\nfreigegeben\n",
    );
    for (const note of [undefined, "Q4\nfreigegeben"]) {
      expect(snapshotNoteOf(name, snapshotTagMessage(name, note))).toBe(note ?? null);
    }
    // A tag the app did not write: its message, without a signature.
    expect(snapshotNoteOf(name, "Ist-Stand\n")).toBe("Ist-Stand");
    expect(
      snapshotNoteOf(
        name,
        "Ist-Stand\n-----BEGIN PGP SIGNATURE-----\nabc\n-----END PGP SIGNATURE-----\n",
      ),
    ).toBe("Ist-Stand");
    // A message written with CRLF reads with LF.
    expect(snapshotNoteOf(name, "Ist-Stand\r\nzweite Zeile\r\n")).toBe("Ist-Stand\nzweite Zeile");
    expect(snapshotNoteOf(name, "\n")).toBeNull();
    // Another snapshot's subject is a note here.
    expect(snapshotNoteOf(name, "Snapshot snapshot/other\n")).toBe("Snapshot snapshot/other");
  });
});
