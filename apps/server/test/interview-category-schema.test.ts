import { readFileSync } from "node:fs";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { SYSTEM_CATEGORY_DESCRIPTION } from "@c4visual/api-contract";
import { KNOWN_SYSTEM_CATEGORIES } from "@c4visual/model";
import { expect, test } from "vitest";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// An agent may write `category Tabellenkalkulation` where the model knows `category spreadsheet`;
// an unknown value would lose its icon and default level, so the operation schema describes the
// spec's known values.

/** The known values of the system `category` bullet of spec §7, read from the spec. */
function specCategories(): string[] {
  const spec = readFileSync(
    new URL("../../../docs/reference/language-specification.md", import.meta.url),
    "utf8",
  );
  const bullet = spec.match(/^- \*\*`category`\*\*: open set\. Known values \(([^)]*)\)/m)?.[1];
  if (bullet === undefined)
    throw new Error("language-specification.md lacks the system category bullet");
  return [...bullet.matchAll(/`([a-z_]+)`/g)].map((match) => match[1] ?? "");
}

test("the tool schemas sent to the provider describe every known category of the spec", async () => {
  const s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
    } else sendAnthropicEvents(response, anthropicEvents());
  });
  expect((await s.turn()).kind).toBe("complete");
  const request = s.provider.requests.find((entry) => entry.path === "/v1/messages");
  if (!request) throw new Error("Missing actual generation request");
  const tools = ((request.body as MessageCreateParamsStreaming).tools ?? []) as {
    name: string;
  }[];
  const draft = tools.find((tool) => tool.name === "draft_operations");
  if (!draft) throw new Error("Provider request lacks draft_operations");
  // addLocalSystem.category carries the description once; the set stays open (a string field).
  const sent = JSON.stringify(draft);
  expect(sent.split(JSON.stringify(SYSTEM_CATEGORY_DESCRIPTION)).length - 1).toBe(1);
  // The description lists exactly the spec's known values, in the spec's order.
  const spec = specCategories();
  expect(spec).toContain("spreadsheet");
  expect(spec).toEqual([...KNOWN_SYSTEM_CATEGORIES]);
  expect(SYSTEM_CATEGORY_DESCRIPTION).toContain(`Known values: ${spec.join(", ")}.`);
  expect(SYSTEM_CATEGORY_DESCRIPTION).toContain("Tabellenkalkulation → spreadsheet");
  expect(SYSTEM_CATEGORY_DESCRIPTION).toContain("Datenbank → database");
  expect(SYSTEM_CATEGORY_DESCRIPTION).toContain(
    "use another identifier only when no known value fits",
  );
});
