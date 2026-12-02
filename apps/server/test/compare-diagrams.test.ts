import { CompareResponse } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { beforeEach, expect, test } from "vitest";
import { CompilePoolError } from "../src/model/compile-pool.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

const PATH = "departments/vertrieb/flow.bpmn";
const DSL = "departments/vertrieb/vertrieb.c4v";
const department = (linked = false, file = "flow.bpmn") => `department vertrieb "Vertrieb" {
  process order "Bestellung" {
    bpmn "${file}"
${linked ? "    step Base { system erp }\n" : ""}  }
}
`;
const xml = ({
  extra = false,
  removed = false,
  bypass = false,
  name = "Prüfen",
  x = 10,
  flowName = "",
  timer = "",
} = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" targetNamespace="urn:compare">
  <bpmn:process id="Order">
    ${timer ? `<bpmn:startEvent id="Start"><bpmn:timerEventDefinition id="Timer"><bpmn:timeDuration>${timer}</bpmn:timeDuration></bpmn:timerEventDefinition></bpmn:startEvent>` : '<bpmn:startEvent id="Start"/>'}
    ${removed ? "" : `<bpmn:task id="Base" name="${name}"/>`}
    ${extra ? '<bpmn:task id="Extra" name="Zusätzliche Prüfung"/>' : ""}
    <bpmn:endEvent id="End"/>
    <bpmn:sequenceFlow id="first" ${flowName ? `name="${flowName}"` : ""} sourceRef="Start" targetRef="${removed || bypass ? "End" : "Base"}"/>
    ${removed ? "" : `<bpmn:sequenceFlow id="last" sourceRef="Base" targetRef="${extra ? "Extra" : "End"}"/>`}
    ${extra ? '<bpmn:sequenceFlow id="extra" sourceRef="Extra" targetRef="End"/>' : ""}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Order">
    ${removed ? "" : `<bpmndi:BPMNShape id="Base_di" bpmnElement="Base"><dc:Bounds x="${x}" y="20" width="100" height="80"/></bpmndi:BPMNShape>`}
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
const files = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/systems.c4v": 'system erp "ERP" { category erp }\n',
  [DSL]: department(),
  [PATH]: xml(),
};
const seed = useSeededRepository(
  [
    { ref: "main", parent: null, files },
    { ref: "scenario/add", parent: 0, files: { [PATH]: xml({ extra: true }) } },
    { ref: "scenario/layout", parent: 0, files: { [PATH]: xml({ x: 200 }) } },
    { ref: "scenario/reroute", parent: 0, files: { [PATH]: xml({ bypass: true }) } },
    { ref: "scenario/remove", parent: 0, files: { [PATH]: xml({ removed: true }) } },
    {
      ref: "scenario/linked",
      parent: 0,
      files: { [DSL]: department(true), [PATH]: xml({ name: "Endprüfung" }) },
    },
    { ref: "scenario/invalid", parent: 0, files: { [PATH]: "<invalid" } },
    {
      ref: "scenario/moved",
      parent: 0,
      files: {
        [DSL]: department(false, "moved.bpmn"),
        "departments/vertrieb/moved.bpmn": xml({ extra: true }),
      },
      delete: [PATH],
    },
    { ref: "scenario/flow-name", parent: 0, files: { [PATH]: xml({ flowName: "Sonderprüfung" }) } },
    {
      ref: "scenario/xml-order",
      parent: 0,
      files: {
        [PATH]: xml().replace(
          '<bpmn:startEvent id="Start"/>\n    <bpmn:task id="Base" name="Prüfen"/>',
          '<bpmn:task name="Prüfen" id="Base"/>\n    <bpmn:startEvent id="Start"/>',
        ),
      },
    },
    {
      ref: "scenario/unsafe",
      parent: 0,
      files: { [DSL]: department(false, "../../../outside.bpmn") },
    },
    // 11 and its children: a timer whose value alone changes, with and without a shape moved.
    { ref: "scenario/timer", parent: 0, files: { [PATH]: xml({ timer: "PT1H" }) } },
    { ref: "scenario/timer-week", parent: 11, files: { [PATH]: xml({ timer: "P7D" }) } },
    { ref: "scenario/timer-moved", parent: 11, files: { [PATH]: xml({ timer: "P7D", x: 200 }) } },
    {
      ref: "scenario/timer-layout",
      parent: 11,
      files: {
        [PATH]: xml({ timer: "PT1H", x: 200 })
          .replace(">PT1H<", ">  PT1H  <")
          .replace('id="Timer"', "id='Timer'")
          .replace(
            '<bpmn:task id="Base" name="Prüfen"/>',
            '<bpmn:task name="Prüfen" id="Base"></bpmn:task>',
          ),
      },
    },
    { ref: "main", parent: 0, files: { "catalog/plm.c4v": 'system plm "PLM" { category plm }\n' } },
  ],
  { answerRepeats: true, followRefs: true },
);
const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });
let app: FastifyInstance;
let cookie: string;
beforeEach(async () => {
  const { repoPath, workspace } = seed().shared;
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  app = server.app;
  cookie = (await sessionFor(server, [{ role: "viewer" }])).cookie;
});
async function compare(head: string, mode = "fork", base = "main") {
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/compare",
    query: { base, head, mode },
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return CompareResponse.parse(response.json());
}

test("an unlinked new task counts once and supplies a named process even without any ModelDiff change", async () => {
  const answer = await compare("scenario/add");
  expect(answer.diff).toEqual({ added: [], removed: [], changed: [] });
  expect(answer.changeCount).toBe(1);
  expect(answer.diagrams).toEqual([
    { process: "process:order", bpmnFile: PATH, file: "modified", comparison: "available" },
  ]);
  expect(answer.names["process:order"]).toBe("Bestellung");
});
test("DI movement is not an architecture change", async () => {
  const answer = await compare("scenario/layout");
  expect(answer.changeCount).toBe(0);
  expect(answer.diagrams).toEqual([]);
});
test.each(["scenario/reroute", "scenario/remove"])(
  "%s counts drawing-only flow/removal changes",
  async (head) => {
    const answer = await compare(head);
    expect(answer.diff.changed).toEqual([]);
    expect(answer.changeCount).toBe(1);
    expect(answer.diagrams).toHaveLength(1);
  },
);
test("a process with model links and drawing changes counts only once", async () => {
  const answer = await compare("scenario/linked");
  expect(answer.diff.changed.map((entry) => entry.key)).toEqual(["process:order"]);
  expect(answer.changeCount).toBe(1);
  expect(answer.diagrams).toHaveLength(1);
});
test("direct comparison includes main's independent changes while the drawing process still counts once", async () => {
  const answer = await compare("scenario/add", "direct");
  expect(answer.changeCount).toBe(2);
  expect(answer.diff.removed.map((entry) => entry.key)).toEqual(["element:plm"]);
  expect(answer.diagrams).toHaveLength(1);
});
test("unreadable changed XML remains explicit instead of becoming a false layout-only zero", async () => {
  const answer = await compare("scenario/invalid");
  expect(answer.diagrams).toEqual([
    { process: "process:order", bpmnFile: PATH, file: "modified", comparison: "unavailable" },
  ]);
  expect(answer.changeCount).toBe(1);
});
test("a changed BPMN path compares the actual old diagram rather than a nonexistent same-path base", async () => {
  const answer = await compare("scenario/moved");
  expect(answer.changeCount).toBe(1);
  expect(answer.diagrams).toEqual([
    {
      process: "process:order",
      bpmnFile: "departments/vertrieb/moved.bpmn",
      beforeBpmnFile: PATH,
      file: "modified",
      comparison: "available",
    },
  ]);
});

test("an invalid declared drawing reference remains an unavailable process rather than invalidating the whole response", async () => {
  const answer = await compare("scenario/unsafe");
  expect(answer.changeCount).toBe(1);
  expect(answer.diagrams).toEqual([
    { process: "process:order", beforeBpmnFile: PATH, file: "deleted", comparison: "unavailable" },
  ]);
});

test("flow-name metadata outside diffBpmn coverage is explicitly unavailable, never a false layout-only zero", async () => {
  const answer = await compare("scenario/flow-name");
  expect(answer.changeCount).toBe(1);
  expect(answer.diagrams).toEqual([
    { process: "process:order", bpmnFile: PATH, file: "modified", comparison: "unavailable" },
  ]);
});
test.each(["scenario/timer-week", "scenario/timer-moved"])(
  "%s: a timer value outside the parsed document is explicitly unavailable, never a false zero",
  async (head) => {
    const answer = await compare(head, "fork", "scenario/timer");
    expect(answer.changeCount).toBe(1);
    expect(answer.diagrams).toEqual([
      { process: "process:order", bpmnFile: PATH, file: "modified", comparison: "unavailable" },
    ]);
  },
);
test("a shape moved beside a reformatted, unchanged timer is no drawing change", async () => {
  const answer = await compare("scenario/timer-layout", "fork", "scenario/timer");
  expect(answer.changeCount).toBe(0);
  expect(answer.diagrams).toEqual([]);
});
test("incidental XML attribute and child ordering is not a structural drawing change", async () => {
  const answer = await compare("scenario/xml-order");
  expect(answer.changeCount).toBe(0);
  expect(answer.diagrams).toEqual([]);
});

test("worker admission/deadline refusal stays a retryable service refusal, not an unavailable diagram or false zero", async () => {
  const { repoPath, workspace } = seed().shared;
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace,
      compareDiagrams: async () => {
        throw new CompilePoolError("queue_timeout");
      },
    },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/compare?base=main&head=scenario/add&mode=fork",
    headers: { cookie },
  });
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({
    code: "service_unavailable",
    message: "Compiler temporarily unavailable",
    details: { dependency: "compile_pool", reason: "queue_timeout", retryable: true },
  });
});

test("worker resource failure stays the existing safe server failure, never a successful empty comparison", async () => {
  const { repoPath, workspace } = seed().shared;
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace,
      compareDiagrams: async () => {
        throw Object.assign(new Error("worker resource failure"), {
          code: "ERR_WORKER_OUT_OF_MEMORY",
        });
      },
    },
  });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/compare?base=main&head=scenario/add&mode=fork",
    headers: { cookie },
  });
  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({ code: "internal_error", message: "Internal server error" });
});
