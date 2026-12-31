// The page of a document off its first path (#633): a text no page can draw, a key nobody has, the demo company's sheet, a
// second „Gilt weiterhin“ after a refusal, and how deep a text may nest.
import type { DocumentTextResponse, RefInfo } from "@c4visual/api-contract";
import type { Block, Inline } from "@c4visual/markdown";
import { parseMarkdown } from "@c4visual/markdown/parse";
import { screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { BESTELLEN, DOCUMENT_WORKSPACE, documentRoutes, textAnswer } from "./document-fixtures";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
import { holds, shown } from "./settle";

async function open(
  options: {
    ref?: string;
    key?: string;
    /** What the text's answer says now. */
    text?: () => Partial<DocumentTextResponse>;
    routes?: (request: ApiRequest) => Response | undefined;
  } = {},
) {
  const { ref = "main", key = BESTELLEN } = options;
  const asked: string[] = [];
  const documents = documentRoutes({
    asked,
    text: (_, document) => json(200, textAnswer(document, options.text?.())),
  });
  const refs: RefInfo[] = [...REFS, refInfo("demo/main", "demo")];
  const app = await renderApp({
    url: `/r/${encodeURIComponent(ref)}/e/documents/${encodeURIComponent(key)}`,
    session: session({ role: "keyuser", departments: ["org:einkauf"] }),
    refs,
    workspace: DOCUMENT_WORKSPACE,
    routes: (request) => options.routes?.(request) ?? documents(request),
  });
  return { ...app, asked };
}
const code = () => document.querySelector("[data-print-head] [data-address]");
const page = () => document.querySelector<HTMLElement>("[data-document-page]");

test("a text no page can draw is shown as it is written, with a word on why", async () => {
  // More cells than a page draws at once.
  const row = `${"|a".repeat(1000)}|\n`;
  const text = `# Vorbereiten\n\n${row}${"|-".repeat(1000)}|\n${row.repeat(30)}`;
  await open({ text: () => ({ text }) });
  // Reading it takes a while on a busy machine: no wait with a deadline of its own.
  const written = await shown(() => page()?.querySelector("pre"));
  expect(written.textContent).toBe(text);
  expect(screen.getByText(/Der Text ließ sich nicht aufbereiten/)).toBeDefined();
  expect(page()?.querySelector("table")).toBeNull();
});

test("a key that no document has says so, and no text is asked for", async () => {
  const { asked } = await open({ key: "document:einkauf.gibtesnicht" });
  expect(await screen.findByText("Dieses Element gibt es in diesem Stand nicht.")).toBeDefined();
  expect(page()).toBeNull();
  expect(asked).toEqual([]);
});

test("the demo company's sheet has no code, since a code opens the company's own data", async () => {
  const demo = await open({ ref: "demo/main" });
  await screen.findByText("Maske öffnen.");
  expect(document.querySelector("[data-print-head]")?.textContent).toContain("Bestellen im ERP");
  expect(code()).toBeNull();
  demo.unmount();
  await open();
  await screen.findByText("Maske öffnen.");
  expect(code()).not.toBeNull();
});

test("after a refusal „Gilt weiterhin“ sends the state the page shows by then, not the old one", async () => {
  const sent: unknown[] = [];
  const { user } = await open({
    text: () => ({
      standing: {
        ...textAnswer(BESTELLEN).standing,
        changes: [
          {
            target: "process:p2p",
            step: "bestellen",
            gone: false,
            parts: [{ step: "bestellen", name: "Bestellung anlegen", state: "added", facts: [] }],
          },
        ],
        confirm: sent.length === 0 ? "seal" : "newer seal",
      },
    }),
    routes: ({ method, url, body }) => {
      if (method !== "POST" || !url.endsWith("/confirmation")) return undefined;
      sent.push(body);
      return json(409, { code: "conflict", message: "", details: { reason: "changed" } });
    },
  });
  await user.click(await screen.findByRole("button", { name: "Gilt weiterhin" }));
  await screen.findByText(/haben sich geändert, während die Seite offen war/);
  // Another text than the one that was seen: first it is read (#1046).
  await user.click(await screen.findByRole("button", { name: "Neuen Stand gelesen" }));
  await user.click(await screen.findByRole("button", { name: "Gilt weiterhin" }));
  await holds(() => sent.length === 2);
  expect(sent).toEqual([{ confirm: "seal" }, { confirm: "newer seal" }]);
});

/** The texts of a tree, each with how many lists, quotes and marks lie around it. */
function textsOf(nodes: readonly (Block | Inline)[], depth = 0): [number, string][] {
  return nodes.flatMap((node): [number, string][] => {
    if (node.kind === "text") return [[depth, node.text]];
    if (node.kind === "list") return textsOf(node.items[0]?.blocks ?? [], depth + 1);
    if (node.kind === "quote") return textsOf(node.blocks, depth + 1);
    if (!("children" in node)) return [];
    return textsOf(node.children, node.kind === "paragraph" ? depth : depth + 1);
  });
}

test.each([
  ["lists", `${"- ".repeat(60)}tief`, "- - "],
  ["marks", `${"*a **b ".repeat(30)}tief${" b** a*".repeat(30)}`, "*a **b "],
  ["lists and quotes together", `${"- > ".repeat(30)}tief`, "- > "],
])("%s nest up to twenty deep; what lies deeper stays as it is written", (_, source, signs) => {
  const [depth, rest] =
    textsOf(parseMarkdown(source)).find(([, text]) => text.includes("tief")) ?? [];
  expect(depth).toBe(20);
  // Nothing of the rest is lost, its signs included.
  expect(rest?.split("tief")[0]).toBe(signs.repeat(20));
});
