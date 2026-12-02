import { expect, test } from "vitest";
import { fixture, parseFixture } from "./helpers";
import { scanXml } from "./xml-scan";

/** The pinned bpmn-js lane header is 30 DI units wide; keep the example label away from it. */
test("the example start label clears the lane header and first task", async () => {
  const document = await parseFixture("order-to-cash.bpmn");
  const lane = document.lanes.find(({ id }) => id === "Lane_Innendienst")?.bounds;
  const first = document.flowNodes.find(({ id }) => id === "Task_Angebot")?.bounds;
  const labels = scanXml(fixture("order-to-cash.bpmn")).elements.filter(
    (element) => element.local === "Bounds" && element.owner === "StartEvent_Anfrage_di",
  );
  const label = labels[1];
  if (!lane || !first || !label) throw new Error("Example geometry is missing");
  const number = (key: string) =>
    Number(label.attributes.find(({ local }) => local === key)?.value);
  expect(number("width")).toBeGreaterThanOrEqual(100);
  expect(number("x")).toBeGreaterThanOrEqual(lane.x + 30 + 16);
  expect(number("x") + number("width")).toBeLessThanOrEqual(first.x - 4);
});

test("the example end label has room above the event beyond the invoice", async () => {
  const document = await parseFixture("order-to-cash.bpmn");
  const end = document.flowNodes.find(({ id }) => id === "EndEvent_Abgeschlossen")?.bounds;
  const invoice = document.flowNodes.find(({ id }) => id === "Task_Rechnung")?.bounds;
  const label = scanXml(fixture("order-to-cash.bpmn")).elements.filter(
    (element) => element.local === "Bounds" && element.owner === "EndEvent_Abgeschlossen_di",
  )[1];
  if (!end || !invoice || !label) throw new Error("Missing example end geometry");
  const number = (key: string) =>
    Number(label.attributes.find(({ local }) => local === key)?.value);
  expect(number("width")).toBeGreaterThanOrEqual(100);
  expect(number("x")).toBeGreaterThanOrEqual(invoice.x + invoice.width + 4);
  expect(number("y") + number("height")).toBeLessThan(end.y);
});

test("the example keeps every sequence route orthogonal and attached to its actual nodes", async () => {
  const document = await parseFixture("order-to-cash.bpmn");
  const scanned = scanXml(fixture("order-to-cash.bpmn"));
  const point = (element: (typeof scanned.elements)[number]) => ({
    x: Number(element.attributes.find(({ local }) => local === "x")?.value),
    y: Number(element.attributes.find(({ local }) => local === "y")?.value),
  });
  const onBoundary = (p: { x: number; y: number }, id: string) => {
    const box = document.flowNodes.find((node) => node.id === id)?.bounds;
    if (!box) throw new Error(`No example bounds for ${id}`);
    return (
      p.x >= box.x &&
      p.x <= box.x + box.width &&
      p.y >= box.y &&
      p.y <= box.y + box.height &&
      (p.x === box.x || p.x === box.x + box.width || p.y === box.y || p.y === box.y + box.height)
    );
  };
  expect(document.sequenceFlows).toHaveLength(7);
  for (const flow of document.sequenceFlows) {
    const points = scanned.elements
      .filter((element) => element.local === "waypoint" && element.owner === `${flow.id}_di`)
      .map(point);
    expect(points.length, flow.id).toBeGreaterThanOrEqual(2);
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) throw new Error(`No route endpoints for ${flow.id}`);
    expect(onBoundary(first, flow.source), flow.id).toBe(true);
    expect(onBoundary(last, flow.target), flow.id).toBe(true);
    for (let i = 1; i < points.length; i++) {
      const current = points[i];
      const previous = points[i - 1];
      if (!current || !previous) throw new Error(`Incomplete route for ${flow.id}`);
      expect(current.x === previous.x || current.y === previous.y, flow.id).toBe(true);
    }
  }
});
