// The process journey over MCP: over the deployment's MCP endpoint (Streamable HTTP,
// `POST /mcp`), with the admin's signed-in session, `get_process_journey("o2c")` returns the
// ordered systems and interfaces of Order-to-Cash and the gap, the CRM → ERP Medienbruch, as text
// and as structuredContent checked against the tool's outputSchema. The client is the MCP
// SDK's, as Claude and other MCP clients use it.
import type { BrowserContext } from "@playwright/test";
import { connectMcp, toolJson } from "./support/mcp";
import { expect, test } from "./support/test";

/** The browser's session cookie as a request header. */
async function sessionCookie(context: BrowserContext, baseURL: string): Promise<string> {
  const cookies = await context.cookies(baseURL);
  expect(cookies.length, "the setup's session cookie").toBeGreaterThan(0);
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

test('get_process_journey("o2c") returns the ordered systems, interfaces and the Medienbruch', async ({
  context,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const client = await connectMcp(baseURL, { cookie: await sessionCookie(context, baseURL) });
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("get_process_journey");
    // The typed result: the tool lists its output schema, and the SDK client checks the
    // answer's structuredContent against it (it caches the schemas from listTools).
    const tool = tools.find((candidate) => candidate.name === "get_process_journey");
    expect(tool?.outputSchema).toMatchObject({ type: "object" });

    const result = await client.callTool({
      name: "get_process_journey",
      arguments: { process: "o2c" },
    });
    const journey = toolJson(result);
    // structuredContent survives the deployment and its proxies: the same JSON as the text block.
    expect(result.structuredContent).toEqual(journey);
    expect(journey).toMatchObject({
      ref: "main",
      process: { key: "process:o2c", department: "org:vertrieb", order: "bpmn" },
    });
    expect(journey.commit).toMatch(/^[0-9a-f]{40}$/);
    // The examples README: CRM → ERP (Medienbruch) → ERP → WMS (erp_wms) → carrier portal
    // (wms_spedition) → ERP FiBu (wms_erp) → DMS (erp_dms_belege).
    expect(journey.systems).toEqual([
      "element:crm",
      "element:erp",
      "element:wms",
      "element:speditionsportal",
      "element:dms",
    ]);
    expect(journey.interfaces).toEqual([
      "interface:erp_wms",
      "interface:wms_spedition",
      "interface:wms_erp",
      "interface:erp_dms_belege",
    ]);
    // The gap: the quote passes from the CRM into the ERP without an interface.
    const flows = journey.flows as Record<string, unknown>[];
    expect(flows.filter((flow) => flow.medienbruch === true)).toEqual([
      {
        type: "handover",
        step: "Task_Auftrag",
        fromStep: "Task_Angebot",
        from: "element:crm",
        to: "element:erp",
        data: ["data:angebot"],
        interfaces: [],
        medienbruch: true,
      },
    ]);
    // No work instruction (spec 1.6), the quote in the CRM outside the Auftrag stage's target (spec 1.4),
    // then the Medienbruch.
    expect(journey.diagnostics).toEqual([
      expect.objectContaining({
        code: "C4V-DOC-006",
        severity: "warning",
        target: "process:o2c",
        params: { process: "process:o2c", stage: "stage:auftragsabwicklung.auftrag" },
      }),
      expect.objectContaining({
        code: "C4V-VS-010",
        severity: "info",
        target: "process:o2c",
        params: expect.objectContaining({ step: "Task_Angebot", system: "element:crm" }),
      }),
      expect.objectContaining({
        code: "C4V-PR-003",
        severity: "warning",
        target: "process:o2c",
        message: expect.stringMatching(
          /^Manual handover \(Medienbruch\) in the process “Order-to-Cash”/,
        ),
        params: expect.objectContaining({ fromSystem: "element:crm", toSystem: "element:erp" }),
      }),
    ]);
  } finally {
    await client.close();
  }
});

test("the MCP endpoint refuses a client without a session", async ({ playwright, baseURL }) => {
  // The test runner hands its `use` options to new request contexts, the signed-in state too.
  const anonymous = await playwright.request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const response = await anonymous.post("/mcp", {
      headers: { accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(response.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
});
