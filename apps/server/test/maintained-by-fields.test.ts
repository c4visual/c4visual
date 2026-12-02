import { EditPreview } from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { type Grant, principalFromAuth } from "../src/auth/permissions.ts";
import { proposeOperations } from "../src/write/edits.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The key-user field exception (ADR-0041) on real git and PGlite, over `inject`: a
// KeyUser's operation proposal may add and describe the fields of the data its department
// maintains (an attribute group's `maintainedBy`) or writes (a record its own process steps
// `writes`, a line through its header), and nothing more: another department's group, a record it
// only reads, the attributes that stay with IT (type, key, references, unit, an existing field's
// name), the leading system, a viewer, the editor and MCP's files are refused. KPIs live in the
// department's own folder and need no exception. Every test copies one repository seeded per
// file.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const MASTERDATA = "catalog/masterdata.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const MASTERDATA_TEXT = `masterData kunde "Kundenstamm" {
  group allgemein "Allgemeine Daten" {
    leading erp
    maintainedBy vertrieb
    field nummer "Kundennummer" {
      key
      type text
    }
    field branche "Branche"
  }
  group buchhaltung "Buchhaltungsdaten" {
    leading erp
    maintainedBy einkauf
    field zahlungsziel "Zahlungsziel"
  }
  group kontakt "Kontaktdaten" {
    leading erp
    maintainedBy vertrieb, einkauf
    field telefon "Telefon"
  }
}

transactionData auftrag "Kundenauftrag" {
  origin erp
  field nummer "Auftragsnummer" { key }
}

transactionData auftragsposition "Auftragsposition" {
  origin erp
  partOf auftrag
  field menge "Menge"
}

transactionData bestellung "Bestellung" {
  origin erp
  field nummer "Bestellnummer" { key }
}
`;

const VERTRIEB_TEXT = `department vertrieb "Vertrieb" {
  uses erp

  process o2c "Order-to-Cash" {
    step anlegen "Auftrag anlegen" {
      system erp
      reads kunde
      writes auftrag
    }
  }
}
`;

const EINKAUF_TEXT = `department einkauf "Einkauf" {
  uses erp

  process p2p "Procure-to-Pay" {
    step bestellen "Bestellung anlegen" {
      system erp
      reads auftrag
      writes bestellung
    }
  }
}
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v":
    'system erp "ERP" {\n  category erp\n}\nsystem crm "CRM" {\n  category crm\n}\n',
  [MASTERDATA]: MASTERDATA_TEXT,
  [VERTRIEB]: VERTRIEB_TEXT,
  [EINKAUF]: EINKAUF_TEXT,
};

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

/** A new field with a key user's attributes in Vertrieb's group. */
const addKundengruppe: EditOperation = {
  op: "addField",
  data: "data:kunde.allgemein",
  name: "Kundengruppe",
  description: "Wie der Vertrieb den Kunden betreut.",
  values: [{ code: "A", label: "Schlüsselkunde" }, { code: "B" }],
  aliases: ["Kundenklasse"],
};

/** The meaning of an existing field of Vertrieb's group (`setElementField` sets one field). */
const describeBranche: EditOperation = {
  op: "setElementField",
  element: "field:kunde.branche",
  description: "Die Branche des Kunden, für die Vertriebsplanung.",
};

/** Its other names. */
const aliasBranche: EditOperation = {
  op: "setElementField",
  element: "field:kunde.branche",
  aliases: ["Industrie"],
};

/** A caveat on a line Vertrieb writes through its header (`auftrag`). */
const cautionMenge: EditOperation = {
  op: "setElementField",
  element: "field:auftragsposition.menge",
  caveats: ["In Verkaufseinheiten, nicht in Stück."],
};

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

const previewOf = (app: FastifyInstance, cookie: string, operations: readonly EditOperation[]) =>
  post(app, cookie, "/api/v1/refs/main/edits/preview", { operations });

const proposeOf = (
  app: FastifyInstance,
  cookie: string,
  base: string,
  operations: readonly EditOperation[],
) =>
  post(app, cookie, "/api/v1/proposals", {
    source: "operations",
    title: "Felder beschreiben",
    target: "main",
    base,
    operations,
  });

/** A 403 `forbidden` with `reason` and the refused paths. */
function refused(answer: Answer, reason: string, paths: readonly string[] = [MASTERDATA]) {
  expect([answer.status, answer.body.code, answer.body.details]).toEqual([
    403,
    "forbidden",
    { reason, paths },
  ]);
}

async function setup(): Promise<{ server: TestServer; main: string }> {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  return { server, main: commits[0] as string };
}

describe("key-user field operations (ADR-0041)", () => {
  test(
    "a Vertrieb KeyUser proposes a new field and describes existing ones of its data",
    async () => {
      const { server, main } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      // Its group (`maintainedBy vertrieb`) and a line of the record its own step writes.
      for (const operation of [addKundengruppe, describeBranche, aliasBranche, cautionMenge]) {
        const preview = await previewOf(server.app, vertrieb.cookie, [operation]);
        expect(preview.status, operation.op).toBe(200);
        expect(EditPreview.parse(preview.body)).toMatchObject({
          baseCommit: main,
          files: [{ path: MASTERDATA, change: "modified" }],
          canSubmit: true,
        });
      }

      const created = await proposeOf(server.app, vertrieb.cookie, main, [
        addKundengruppe,
        describeBranche,
        aliasBranche,
      ]);
      expect(created.status).toBe(201);
      // Listed under the department the exception counted for it.
      expect(created.body).toMatchObject({ touchesCatalog: true, departments: ["org:vertrieb"] });
      const head = created.body.head as string;
      const text = await server.app.models.readFile(head, MASTERDATA);
      expect(text).toContain('field kundengruppe "Kundengruppe"');
      expect(text).toContain('description "Die Branche des Kunden, für die Vertriebsplanung."');
      expect(text).toContain('aliases "Industrie"');

      // "Zum Vorschlag hinzufügen": the proposal's own field change stays in scope (the replay of
      // its stored operations on the merge base), and the new one is Vertrieb's too.
      const number = created.body.number as number;
      const added = await post(server.app, vertrieb.cookie, `/api/v1/proposals/${number}/commits`, {
        source: "operations",
        expectedHead: head,
        operations: [cautionMenge],
      });
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      expect(added.body).toMatchObject({ departments: ["org:vertrieb"] });
      expect(await server.app.models.readFile(added.body.head as string, MASTERDATA)).toContain(
        'caveat "In Verkaufseinheiten, nicht in Stück."',
      );

      // A commit of files to the proposal never reaches the catalog file (path-limited).
      const files = await post(server.app, vertrieb.cookie, `/api/v1/proposals/${number}/commits`, {
        expectedHead: added.body.head,
        origin: "editor",
        changes: {
          upsert: [{ path: MASTERDATA, content: `${text}// Notiz\n` }],
          delete: [],
        },
      });
      expect([files.status, files.body.code]).toEqual([403, "forbidden"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a group two departments maintain: listed under the author's department only, appends pass",
    async () => {
      const { server, main } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const describeTelefon: EditOperation = {
        op: "setElementField",
        element: "field:kunde.telefon",
        description: "Die Durchwahl.",
      };
      const created = await proposeOf(server.app, vertrieb.cookie, main, [describeTelefon]);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body).toMatchObject({ departments: ["org:vertrieb"] });
      const added = await post(
        server.app,
        vertrieb.cookie,
        `/api/v1/proposals/${created.body.number as number}/commits`,
        { source: "operations", expectedHead: created.body.head, operations: [cautionMenge] },
      );
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      expect(added.body).toMatchObject({ departments: ["org:vertrieb"] });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "on a proposal the relation is read at its merge base: an earlier save opens no field",
    async () => {
      const { server, main } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const proposalRef = (number: number) =>
        `/api/v1/refs/${encodeURIComponent(`proposal/${number}`)}/edits/preview`;

      // A first save in Vertrieb's own folder, which needs no exception: a step that writes
      // Einkauf's Bestellung, or (ADR-0026) Vertrieb added to Einkauf's group.
      const writesBestellung: EditOperation = {
        op: "linkStep",
        process: "process:o2c",
        step: "nachbestellen",
        name: "Nachbestellung erfassen",
        system: "element:erp",
        writes: ["data:bestellung"],
      };
      const joinsBuchhaltung: EditOperation = {
        op: "setMaintainedBy",
        group: "data:kunde.buchhaltung",
        department: "org:vertrieb",
        maintains: true,
      };
      const later: readonly [EditOperation, EditOperation][] = [
        [
          writesBestellung,
          { op: "setElementField", element: "field:bestellung.nummer", description: "Die Nummer" },
        ],
        [joinsBuchhaltung, { op: "addField", data: "data:kunde.buchhaltung", name: "Skonto" }],
      ];
      for (const [first, second] of later) {
        const created = await proposeOf(server.app, vertrieb.cookie, main, [first]);
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        const number = created.body.number as number;

        // The second save reads the relation where the replay of later saves reads it: at the
        // merge base, where the data is still Einkauf's alone (ADR-0041 "Once an Expert merged
        // it"). The preview on the proposal's ref answers as the save does.
        refused(
          await post(server.app, vertrieb.cookie, proposalRef(number), { operations: [second] }),
          "department",
        );
        refused(
          await post(server.app, vertrieb.cookie, `/api/v1/proposals/${number}/commits`, {
            source: "operations",
            expectedHead: created.body.head,
            operations: [second],
          }),
          "department",
        );
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a field an earlier save added: its group is read on the proposal, its maintainers at the merge base",
    async () => {
      const { server, main } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const preview = (number: number, operations: readonly EditOperation[]) =>
        post(
          server.app,
          vertrieb.cookie,
          `/api/v1/refs/${encodeURIComponent(`proposal/${number}`)}/edits/preview`,
          { operations },
        );
      const append = (cookie: string, number: number, head: unknown, ops: EditOperation[]) =>
        post(server.app, cookie, `/api/v1/proposals/${number}/commits`, {
          source: "operations",
          expectedHead: head,
          operations: ops,
        });

      // Save 1 adds a field to Vertrieb's own group; saves 2 and 3 describe it.
      const created = await proposeOf(server.app, vertrieb.cookie, main, [
        { op: "addField", data: "data:kunde.allgemein", name: "Kundengruppe" },
      ]);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const number = created.body.number as number;
      const describeGruppe: EditOperation = {
        op: "setElementField",
        element: "field:kunde.kundengruppe",
        description: "Wie der Vertrieb den Kunden betreut.",
      };
      expect((await preview(number, [describeGruppe])).status).toBe(200);
      const second = await append(vertrieb.cookie, number, created.body.head, [describeGruppe]);
      expect(second.status, JSON.stringify(second.body)).toBe(200);
      // The replay of both stored operations on the merge base gives the head's file.
      const third = await append(vertrieb.cookie, number, second.body.head, [
        { op: "setElementField", element: "field:kunde.kundengruppe", aliases: ["Klasse"] },
      ]);
      expect(third.status, JSON.stringify(third.body)).toBe(200);
      expect(third.body).toMatchObject({ departments: ["org:vertrieb"] });

      // A field of a group Vertrieb maintains only in the proposal: Vertrieb added itself to
      // Einkauf's group, an Expert added the field there. At the merge base the group is
      // Einkauf's alone, so describing the field is refused (already by the proposal's own
      // change, which the replay of Vertrieb's stored operations does not give).
      const joined = await proposeOf(server.app, vertrieb.cookie, main, [
        {
          op: "setMaintainedBy",
          group: "data:kunde.buchhaltung",
          department: "org:vertrieb",
          maintains: true,
        },
      ]);
      expect(joined.status, JSON.stringify(joined.body)).toBe(201);
      const joinedNumber = joined.body.number as number;
      const byExpert = await append(expert.cookie, joinedNumber, joined.body.head, [
        { op: "addField", data: "data:kunde.buchhaltung", name: "Skonto" },
      ]);
      expect(byExpert.status, JSON.stringify(byExpert.body)).toBe(200);
      const describeSkonto: EditOperation = {
        op: "setElementField",
        element: "field:kunde.skonto",
        description: "Prozent bei Zahlung in 10 Tagen",
      };
      for (const answer of [
        await preview(joinedNumber, [describeSkonto]),
        await append(vertrieb.cookie, joinedNumber, byExpert.body.head, [describeSkonto]),
      ]) {
        expect([answer.status, answer.body.code, answer.body.details]).toMatchObject([
          403,
          "forbidden",
          { reason: "department" },
        ]);
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a preview on a proposal's ref checks the append's rights: only its author or a reviewer",
    async () => {
      const { server, main } = await setup();
      const author = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const colleague = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const created = await proposeOf(server.app, author.cookie, main, [describeBranche]);
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const number = created.body.number as number;
      const url = `/api/v1/refs/${encodeURIComponent(`proposal/${number}`)}/edits/preview`;
      const preview = (cookie: string) =>
        post(server.app, cookie, url, { operations: [aliasBranche] });

      expect((await preview(author.cookie)).status).toBe(200);
      expect((await preview(expert.cookie)).status).toBe(200);
      const byColleague = await preview(colleague.cookie);
      expect([byColleague.status, byColleague.body.code, byColleague.body.details]).toMatchObject([
        403,
        "forbidden",
        { reason: "role" },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "another department's data, IT's attributes, the leading system and an own opening are refused",
    async () => {
      const { server } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const einkauf = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
      const preview = (cookie: string, operations: readonly EditOperation[]) =>
        previewOf(server.app, cookie, operations);

      // Another department's group, its field, and a record Vertrieb's steps do not write.
      refused(
        await preview(vertrieb.cookie, [
          { op: "addField", data: "data:kunde.buchhaltung", name: "Skonto" },
        ]),
        "department",
      );
      refused(
        await preview(vertrieb.cookie, [
          { op: "setElementField", element: "field:kunde.zahlungsziel", description: "Tage" },
        ]),
        "department",
      );
      refused(
        await preview(vertrieb.cookie, [
          { op: "addField", data: "data:bestellung", name: "Lieferdatum" },
        ]),
        "department",
      );
      // Einkauf's step only reads the Kundenauftrag.
      refused(
        await preview(einkauf.cookie, [
          { op: "setElementField", element: "field:auftrag.nummer", description: "Die Nummer" },
        ]),
        "department",
      );

      // The attributes that stay with IT, on Vertrieb's own group: type, key, references, unit
      // and an existing field's display name.
      const forbidden: EditOperation[] = [
        { ...addKundengruppe, type: "code" },
        { op: "addField", data: "data:kunde.allgemein", name: "Umsatz", unit: "EUR" },
        { op: "setElementField", element: "field:kunde.branche", type: "code" },
        { op: "setElementField", element: "field:kunde.branche", keyField: true },
        { op: "setElementField", element: "field:kunde.branche", references: "data:auftrag" },
        { op: "setElementField", element: "field:kunde.branche", name: "Branchenschlüssel" },
        // A described field beside an attribute of IT's refuses the whole batch.
        describeBranche,
        { op: "setElementField", element: "field:auftrag.nummer", keyField: false },
      ];
      for (const operation of forbidden.slice(0, 6)) {
        refused(await preview(vertrieb.cookie, [operation]), "department");
      }
      refused(await preview(vertrieb.cookie, forbidden.slice(6)), "department");

      // The leading system of a record Vertrieb writes stays with IT.
      refused(
        await preview(vertrieb.cookie, [
          { op: "setOrigin", data: "data:auftrag", origin: "element:crm" },
        ]),
        "department",
      );

      // Read before the batch: adding Vertrieb to Einkauf's group does not open its fields in the
      // same batch.
      refused(
        await preview(vertrieb.cookie, [
          {
            op: "setMaintainedBy",
            group: "data:kunde.buchhaltung",
            department: "org:vertrieb",
            maintains: true,
          },
          { op: "addField", data: "data:kunde.buchhaltung", name: "Skonto" },
        ]),
        "department",
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a viewer, the editor's change set and MCP's files get 403; the interview's operations pass",
    async () => {
      const { server, main } = await setup();
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      // A viewer has no propose right.
      const byViewer = await previewOf(server.app, viewer.cookie, [describeBranche]);
      expect([byViewer.status, byViewer.body.code]).toEqual([403, "forbidden"]);
      const proposedByViewer = await proposeOf(server.app, viewer.cookie, main, [describeBranche]);
      expect([proposedByViewer.status, proposedByViewer.body.code]).toEqual([403, "forbidden"]);

      // The same description typed into the catalog in the editor stays path-limited.
      const described = MASTERDATA_TEXT.replace(
        '    field branche "Branche"\n',
        '    field branche "Branche" {\n      description "Die Branche des Kunden."\n    }\n',
      );
      const byEditor = await post(server.app, vertrieb.cookie, "/api/v1/proposals", {
        title: "Branche beschreiben",
        target: "main",
        baseCommit: main,
        origin: "editor",
        changes: { upsert: [{ path: MASTERDATA, content: described }], delete: [] },
      });
      expect([byEditor.status, byEditor.body.code, byEditor.body.details]).toMatchObject([
        403,
        "forbidden",
        { reason: "department" },
      ]);

      // MCP `propose_change` sends files: a Vertrieb KeyUser's token over MCP is refused too.
      const userId = await userWith(server, [{ role: "keyuser", department: "vertrieb" }]);
      const overMcp = principalFromAuth(
        {
          userId,
          role: "keyuser",
          departments: ["vertrieb"],
          scopes: ["read", "propose"],
          tokenId: "00000000-0000-4000-8000-000000000001",
        },
        "mcp",
      );
      await expect(
        server.app.proposals.create({
          principal: overMcp,
          transport: "mcp",
          author: { name: "Key User", email: "key@example.invalid" },
          target: "main",
          baseCommit: main,
          title: "Branche beschreiben",
          origin: "mcp",
          changes: { upsert: [{ path: MASTERDATA, content: described }], delete: [] },
        }),
      ).rejects.toMatchObject({ code: "forbidden", details: { reason: "department" } });

      // The interview (ADR-0017): a grant-only principal of Vertrieb proposes the same operations;
      // Einkauf's group stays outside.
      await server.app.ready();
      const deps = {
        models: server.app.models,
        proposals: server.app.proposals,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
      };
      const invitee = await userWith(server, []);
      const grants: Grant[] = [
        { actions: ["read", "propose"], department: "vertrieb", transport: "interview" },
      ];
      const interview = {
        author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
        target: "main",
        base: main,
        title: "Interview Vertrieb",
        origin: "interview" as const,
        transport: "interview" as const,
        principal: principalFromAuth(
          { userId: invitee, role: null, departments: [], grants },
          "interview",
        ),
      };
      const drafted = await proposeOperations(deps, {
        ...interview,
        operations: [addKundengruppe, cautionMenge],
      });
      expect(drafted).toMatchObject({ origin: "interview", departments: ["org:vertrieb"] });
      await expect(
        proposeOperations(deps, {
          ...interview,
          operations: [{ op: "addField", data: "data:kunde.buchhaltung", name: "Skonto" }],
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a KeyUser proposes a KPI in its own department; one in another department is refused",
    async () => {
      const { server, main } = await setup();
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const own = await proposeOf(server.app, vertrieb.cookie, main, [
        {
          op: "addMeasure",
          department: "org:vertrieb",
          name: "Auftragseingang",
          description: "Summe der Nettowerte der angenommenen Kundenaufträge.",
          unit: "EUR",
        },
      ]);
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      expect(own.body).toMatchObject({ touchesCatalog: false, departments: ["org:vertrieb"] });
      expect(await server.app.models.readFile(own.body.head as string, VERTRIEB)).toContain(
        'measure auftragseingang "Auftragseingang"',
      );

      // Another department's KPI is refused by its path.
      refused(
        await proposeOf(server.app, vertrieb.cookie, main, [
          { op: "addMeasure", department: "org:einkauf", name: "Bestellvolumen" },
        ]),
        "department",
        [EINKAUF],
      );
    },
    UPLOAD_TIMEOUT,
  );
});
