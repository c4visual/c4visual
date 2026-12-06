import { type EditOperation, STARTER_VALUE_STREAM, starterValueStream } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { expect, test, vi } from "vitest";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The starter value stream (#234): on a workspace without a value stream, an Expert adds
// Order-to-Cash with its eight stages as one `addValueStream` operation on the guided forms'
// write path (preview, then `commitEdits`), the way the empty process map's "Order-to-Cash als
// Vorlage übernehmen" sends it; a KeyUser is refused (a catalog operation). Afterwards it is an
// ordinary value stream: a stage and a further value stream are added to it.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const STREAMS = "catalog/value-streams.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "departments/vertrieb/vertrieb.c4v":
    'department vertrieb "Vertrieb" {\n  process auftrag "Auftrag erfassen" {\n    step erfassen "Erfassen"\n  }\n}\n',
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const NAMES = {
  anfrage: "Anfrage",
  angebot: "Angebot",
  auftrag: "Auftrag",
  planung: "Planung",
  fertigung: "Fertigung",
  versand: "Versand",
  faktura: "Faktura",
  zahlung: "Zahlung",
} as const;

/** What the web sends (`starterStreamOperation`): the stream with its stages, ids and names. */
const STARTER: EditOperation = (() => {
  const stream = starterValueStream({ name: "Order-to-Cash", stage: NAMES });
  return {
    op: "addValueStream",
    id: stream.id,
    name: stream.name,
    stages: stream.stages.map((stage) => ({ id: stage.id, name: stage.name })),
  };
})();

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> & { code?: string } }> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

async function commit(
  server: TestServer,
  cookie: string,
  operations: readonly EditOperation[],
): Promise<string> {
  const preview = await post(server.app, cookie, "/api/v1/refs/main/edits/preview", {
    operations,
  });
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body.canSubmit).toBe(true);
  const committed = await post(server.app, cookie, "/api/v1/refs/main/edits", {
    operations,
    expectedHead: preview.body.baseCommit,
    planHash: preview.body.planHash,
  });
  expect(committed.status, JSON.stringify(committed.body)).toBe(200);
  return committed.body.commit as string;
}

test(
  "an Expert adds Order-to-Cash in one commit; it stays editable; a KeyUser is refused",
  async () => {
    const { copy } = seeded();
    const { repoPath, workspace } = await copy();
    const server = await startServer({ config: { repoPath }, deps: { workspace } });

    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const refused = await post(server.app, keyuser.cookie, "/api/v1/refs/main/edits/preview", {
      operations: [STARTER],
    });
    expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);

    const expert = await sessionFor(server, [{ role: "expert" }]);
    const head = await commit(server, expert.cookie, [STARTER]);
    expect(await server.app.models.readFile(head, STREAMS)).toBe(
      [
        'valueStream order_to_cash "Order-to-Cash" {',
        ...STARTER_VALUE_STREAM.stages.map((id) => `  stage ${id} "${NAMES[id]}"`),
        "}",
        "",
      ].join("\n"),
    );

    // An ordinary value stream now: one more stage, a further value stream beside it.
    const later = await commit(server, expert.cookie, [
      {
        op: "addStage",
        valueStream: "valueStream:order_to_cash",
        name: "Reklamation",
        before: "stage:order_to_cash.zahlung",
      },
      { op: "addValueStream", name: "Procure-to-Pay", stages: [{ name: "Bestellung" }] },
    ]);
    const text = await server.app.models.readFile(later, STREAMS);
    expect(text).toContain('  stage faktura "Faktura"\n  stage reklamation "Reklamation"\n');
    expect(text).toContain('valueStream procure_to_pay "Procure-to-Pay" {');
  },
  UPLOAD_TIMEOUT,
);
