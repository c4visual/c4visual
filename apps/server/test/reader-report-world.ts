import {
  OpenReaderReportsResponse,
  ProposalSummary,
  type ReaderReport,
  ReaderReportsResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { sessions, users } from "../src/db/schema.ts";
import type { AppDependencies, Config } from "../src/index.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The company the tests of the readers' reports (ADR-0052) share: the department Lager with a KeyUser, a drawn process and an
// instruction, the department Zoll without anybody, a catalog with a system, and a scenario with a text of its own.

export const LAGER = "departments/lager/lager.c4v";
export const SCAN = "departments/lager/scan.md";
export const SCENARIO = "scenario/neues-erp";

export const lager = `department lager "Lager" {
  role lagerist "Lagerist"

  process annehmen "Ware annehmen" {
    bpmn "annehmen.bpmn"
    step scannen "Scannen" { manual }
  }

  document scan "Ware scannen" {
    kind work_instruction
    file "scan.md"
    describes annehmen step "scannen"
  }

  local system liste "Lagerliste" { category spreadsheet }
}
`;
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="p" isExecutable="false">
    <bpmn:task id="scannen" name="Scannen" />
    <bpmn:task id="buchen" name="Buchen" />
  </bpmn:process>
</bpmn:definitions>
`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systeme.c4v":
    'system erp "ERP" {\n  category erp\n  module wm "Lagerverwaltung" {\n  }\n}\nmasterData artikel "Artikel" {\n  owner lager\n}\n',
  [LAGER]: lager,
  "departments/lager/annehmen.bpmn": BPMN,
  [SCAN]: "# Scannen\n",
  "departments/zoll/zoll.c4v":
    'department zoll "Zoll" {\n  document merkblatt "Merkblatt" { kind work_instruction url "https://dms.example/1" }\n}\n',
};

export interface Person {
  readonly cookie: string;
  readonly userId: string;
}

export interface Place {
  readonly element: string;
  readonly step?: string;
}

export const DOCUMENT: Place = { element: "document:lager.scan" };
export const STEP: Place = { element: "process:annehmen", step: "scannen" };

export function useReportWorld() {
  const startServer = useTestServer({ warm: true, compiles: true });
  const seeded = useSeededRepository(
    [
      { ref: "main", parent: null, files: BASE },
      { ref: SCENARIO, parent: 0, files: { [SCAN]: "# Scannen im neuen ERP\n" } },
    ],
    { answerRepeats: true, followRefs: true },
  );
  return async (
    options: {
      readonly deps?: Omit<Partial<AppDependencies>, "db" | "logStream" | "scryptParams">;
      readonly config?: Partial<Config>;
    } = {},
  ) => {
    const { copy } = seeded();
    const { repoPath, workspace } = await copy();
    const server: TestServer = await startServer({
      config: { ...options.config, repoPath },
      deps: { ...options.deps, workspace },
    });
    const person = async (
      name: string,
      grants: Parameters<typeof sessionFor>[1],
    ): Promise<Person> => {
      const made = await sessionFor(server, grants);
      // A test may set the clock to any day.
      await server.db.update(sessions).set({ expiresAt: new Date("2099-01-01T00:00:00Z") });
      await server.db.update(users).set({ displayName: name }).where(eq(users.id, made.userId));
      return made;
    };
    const call = async (
      who: Person | { readonly token: string },
      method: "GET" | "POST" | "PUT" | "DELETE",
      url: string,
      payload?: object,
    ) => {
      const answer = await server.app.inject({
        method,
        url,
        headers: "token" in who ? { authorization: `Bearer ${who.token}` } : { cookie: who.cookie },
        ...(payload === undefined ? {} : { payload }),
      });
      return {
        status: answer.statusCode,
        headers: answer.headers,
        body: answer.body === "" ? undefined : answer.json(),
      };
    };
    const head = async (ref = "main") => (await workspace.resolve(ref)) as string;
    const sent = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}/reader-reports`;
    const send = async (
      who: Person | { readonly token: string },
      place: Place,
      options: { ref?: string; text?: string; kind?: string; commit?: string } = {},
    ) => {
      const { ref = "main", text = "Der Knopf heißt anders.", kind = "wrong" } = options;
      return call(who, "POST", sent(ref), {
        kind,
        text,
        ...place,
        commit: options.commit ?? (await head(ref)),
      });
    };
    const ok = async (answer: Promise<{ status: number; body: unknown }>, status = 204) => {
      const { status: is, body } = await answer;
      expect(is, JSON.stringify(body)).toBe(status);
      return body;
    };
    const report = async (...input: Parameters<typeof send>) => ok(send(...input));
    const list = async (who: Person, ref?: string): Promise<ReaderReport[]> =>
      ReaderReportsResponse.parse(
        await ok(
          call(
            who,
            "GET",
            `/api/v1/reader-reports${ref === undefined ? "" : `?ref=${encodeURIComponent(ref)}`}`,
          ),
          200,
        ),
      ).reports;
    const open = async (who: Person, ref = "main") =>
      OpenReaderReportsResponse.parse(await ok(call(who, "GET", `${sent(ref)}/open`), 200));
    const commit = async (
      who: Person,
      files: Readonly<Record<string, string>>,
      options: { ref?: string; renamedKeys?: object; delete?: string[] } = {},
    ) => {
      const { ref = "main", renamedKeys } = options;
      return ok(
        call(who, "POST", `/api/v1/refs/${encodeURIComponent(ref)}/commits`, {
          expectedParent: await head(ref),
          changes: {
            upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
            delete: options.delete ?? [],
          },
          origin: "editor",
          ...(renamedKeys === undefined ? {} : { renamedKeys }),
        }),
        201,
      );
    };
    const propose = async (
      who: Person,
      files: Readonly<Record<string, string>>,
      options: { target?: string; renamedKeys?: object } = {},
    ) => {
      const { target = "main", renamedKeys } = options;
      return ProposalSummary.parse(
        await ok(
          call(who, "POST", "/api/v1/proposals", {
            title: "Anleitung",
            target,
            baseCommit: await head(target),
            changes: {
              upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
            },
            origin: "editor",
            ...(renamedKeys === undefined ? {} : { renamedKeys }),
          }),
          201,
        ),
      );
    };
    const merge = async (who: Person, proposal: ProposalSummary) =>
      ok(
        call(who, "POST", `/api/v1/proposals/${proposal.number}/merge`, {
          expectedHead: proposal.head,
          expectedTargetHead: await head(proposal.target),
        }),
        200,
      );
    /** The change that renames the department Lager to Logistik: its folder goes along, and with it everything in it. */
    const renamedDepartment = async (ref = "main") => ({
      files: {
        ...Object.fromEntries(
          [...(await workspace.readFiles(ref))].flatMap(([path, text]) =>
            path === "c4visual.json"
              ? []
              : [
                  [
                    path.replace("/lager/", "/logistik/").replace("/lager.c4v", "/logistik.c4v"),
                    text
                      .replace("department lager", "department logistik")
                      .replace("owner lager", "owner logistik"),
                  ],
                ],
          ),
        ),
        "departments/logistik/scan.md": "# Scannen\n",
      },
      options: {
        renamedKeys: {
          "org:lager": "org:logistik",
          "document:lager.scan": "document:logistik.scan",
        },
        delete: [LAGER, SCAN, "departments/lager/annehmen.bpmn"],
      },
    });
    /** A second server on the same database and repository. */
    const restarted = async (deps: Pick<AppDependencies, "now">) => {
      const again = await startServer({
        database: server,
        config: { ...options.config, repoPath },
        deps: { ...options.deps, ...deps, workspace },
      });
      await again.app.ready();
      return again;
    };
    return {
      renamedDepartment,
      restarted,
      server,
      workspace,
      repoPath,
      person,
      call,
      head,
      send,
      report,
      ok,
      list,
      open,
      commit,
      propose,
      merge,
      viewer: await person("Vera Viewer", [{ role: "viewer" }]),
      keyuser: await person("Lena Lager", [{ role: "keyuser", department: "lager" }]),
      expert: await person("Emil Expert", [{ role: "expert" }]),
      admin: await person("Ada Admin", [{ role: "admin" }]),
    };
  };
}
