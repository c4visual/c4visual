// Comments on processes and steps (ADR-0044) on the process page: the „Kommentare“ rail beside
// the Flow panel with its open count, a collapsed strip until this browser opens it (#450), the open comments per step on the BPMN markers, „Kommentar zum Schritt“ in the step
// details, „Kommentar“ in the presentation bar, the quick entry (one field, kind „Hinweis“ by
// default), the actions the answer allows, `main` only and never the public demo's visitor; and
// the overview „Kommentare“ with its filters and download. BpmnView is a stub that records its
// props (bpmn-js needs SVG layout jsdom lacks; diagram-ui tests the markers).
import type { ProcessComment } from "@c4visual/api-contract";
import type { BpmnViewHandle, BpmnViewProps } from "@c4visual/diagram-ui";
import type { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sessionQuery } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { queriesSettled, viewsSettled } from "./settle";

const bpmn = vi.hoisted(() => ({
  props: undefined as BpmnViewProps | undefined,
  handle: undefined as BpmnViewHandle | undefined,
}));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  const { useImperativeHandle } = await import("react");
  return {
    ...actual,
    BpmnView: (props: BpmnViewProps) => {
      bpmn.props = props;
      useImperativeHandle(props.ref, () => bpmn.handle ?? (null as unknown as BpmnViewHandle));
      return <div data-testid="bpmn-view" />;
    },
  };
});

afterEach(() => {
  bpmn.handle = undefined;
  Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  Reflect.deleteProperty(document, "exitFullscreen");
  Reflect.deleteProperty(document, "fullscreenEnabled");
  Reflect.deleteProperty(document, "fullscreenElement");
  vi.restoreAllMocks();
});

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

async function shown(queryClient: QueryClient): Promise<void> {
  await viewsSettled(queryClient);
  await queriesSettled(queryClient);
}

function comment(id: string, fields: Partial<ProcessComment> = {}): ProcessComment {
  return {
    id,
    process: "process:o2c",
    kind: "note",
    state: "open",
    body: `Kommentar ${id}`,
    author: { id: "u-anna", displayName: "Anna Huber" },
    createdAt: "2026-12-01T09:00:00.000Z",
    commit: EXAMPLE_COMMIT,
    changedSince: false,
    stateChangedBy: null,
    stateChangedAt: null,
    replies: [],
    canResolve: false,
    canDelete: false,
    ...fields,
  };
}

const COMMENTS: readonly ProcessComment[] = [
  comment("1", { body: "Freigabe läuft hier eigentlich per Mail" }),
  comment("2", {
    step: "Task_Angebot",
    kind: "change_request",
    body: "Lieferantenportal soll das ablösen",
    canResolve: true,
    canDelete: true,
  }),
  comment("3", { step: "Task_Angebot", state: "done", body: "Erledigt" }),
  comment("4", {
    process: "process:p2p",
    kind: "problem",
    body: "Bestellung per Fax",
    changedSince: true,
  }),
];

/** A comment server: lists, creates, sets states; records every write. */
function commentRoutes(stored: ProcessComment[] = [...COMMENTS]) {
  const writes: ApiRequest[] = [];
  const routes = async (request: ApiRequest): Promise<Response | undefined> => {
    const { method, url, body } = request;
    if (!url.startsWith("/api/v1/process-comments")) return undefined;
    if (method === "GET" && url.startsWith("/api/v1/process-comments/open-counts")) {
      const open: Record<string, number> = {};
      for (const entry of stored)
        if (entry.state === "open") open[entry.process] = (open[entry.process] ?? 0) + 1;
      return json(200, { open });
    }
    if (method === "GET") {
      const process = new URL(url, "http://x").searchParams.get("process");
      return json(200, {
        commit: EXAMPLE_COMMIT,
        comments: stored.filter((entry) => process === null || entry.process === process),
      });
    }
    writes.push(request);
    if (method === "POST" && url === "/api/v1/process-comments") {
      const input = body as { process: string; step?: string; kind: string; body: string };
      const created = comment(String(stored.length + 10), {
        process: input.process as ProcessComment["process"],
        ...(input.step === undefined ? {} : { step: input.step }),
        kind: input.kind as ProcessComment["kind"],
        body: input.body,
        author: { id: "u-dirk", displayName: "Dirk Mertens" },
      });
      stored.push(created);
      return json(201, created);
    }
    const state = /^\/api\/v1\/process-comments\/(\d+)\/state$/.exec(url);
    if (method === "PUT" && state !== null) {
      const index = stored.findIndex((entry) => entry.id === state[1]);
      const next = {
        ...(stored[index] as ProcessComment),
        state: (body as { state: ProcessComment["state"] }).state,
      };
      stored[index] = next;
      return json(200, next);
    }
    return json(404, { code: "not_found", message: "no" });
  };
  return { routes, writes };
}

/** This browser opened the comments rail before: the process page shows it open (#450). */
function railOpened(): void {
  localStorage.setItem("c4v.processComments.rail", "open");
}

describe("comments on the process page", () => {
  beforeEach(railOpened);
  test("the rail lists the open comments with their count; markers per step; „Alle“ shows the rest", async () => {
    const { routes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    // „Kommentare (2)“: the open ones, „2 offen“ for a screen reader.
    await waitFor(() =>
      expect(within(panel).getByRole("tab", { selected: true }).textContent).toBe(
        "Kommentare (2), 2 offen",
      ),
    );
    // Beside the Flow panel, in one row with it.
    const row = panel.closest("[data-rail-row]") as HTMLElement;
    expect(within(row).getByRole("region", { name: "Ablauf" })).toBeTruthy();
    const listed = () =>
      [...panel.querySelectorAll<HTMLElement>("[data-comment]")].map(
        (item) => item.dataset.comment,
      );
    expect(listed()).toEqual(["1", "2"]);
    expect(within(panel).getByText("Freigabe läuft hier eigentlich per Mail")).toBeTruthy();
    expect(within(panel).getByText("Zum Prozess")).toBeTruthy();
    // The step comment names its step; its marker on the diagram counts the open ones.
    expect(within(panel).getByRole("button", { name: "Schritt „Angebot erstellen“" })).toBeTruthy();
    expect(bpmn.props?.tasks?.Task_Angebot?.comments).toBe(1);
    expect(bpmn.props?.tasks?.Task_Auftrag?.comments).toBeUndefined();
    // A viewer neither resolves nor deletes another's comment: no state select, no delete.
    const first = panel.querySelector<HTMLElement>('[data-comment="1"]');
    expect(within(first as HTMLElement).queryByRole("combobox")).toBeNull();
    expect(within(first as HTMLElement).queryByRole("button", { name: "Löschen" })).toBeNull();
    await user.click(within(panel).getByRole("button", { name: "Alle" }));
    expect(listed()).toEqual(["1", "2", "3"]);
  });

  test("the quick entry writes a „Hinweis“ on the process; a state change where the answer allows it", async () => {
    const { routes, writes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    const field = await within(panel).findByLabelText("Kommentar zum Prozess");
    expect((within(panel).getByLabelText("Art") as HTMLSelectElement).value).toBe("note");
    await user.click(field);
    await user.paste("Schritt 4 fällt bei Rahmenverträgen weg");
    await user.click(within(panel).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      method: "POST",
      url: "/api/v1/process-comments",
      body: {
        process: "process:o2c",
        kind: "note",
        body: "Schritt 4 fällt bei Rahmenverträgen weg",
      },
    });
    expect(await within(panel).findByText("Kommentar gespeichert.")).toBeTruthy();

    const resolvable = panel.querySelector<HTMLElement>('[data-comment="2"]') as HTMLElement;
    await user.selectOptions(within(resolvable).getByLabelText("Status"), "done");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({
      method: "PUT",
      url: "/api/v1/process-comments/2/state",
      body: { state: "done" },
    });
  });

  test("the rail's entry writes on the step clicked, „Bezug“ turns it to the process (#450)", async () => {
    const { routes, writes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    // No step clicked yet: the process, and no „Bezug“.
    expect(await within(panel).findByLabelText("Kommentar zum Prozess")).toBeTruthy();
    expect(within(panel).queryByLabelText("Bezug")).toBeNull();
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Auftrag"));
    const field = within(panel).getByLabelText("Kommentar zu „Auftrag erfassen“");
    await user.click(field);
    await user.paste("Freigabe per Mail");
    await user.click(within(panel).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toEqual({
      process: "process:o2c",
      step: "Task_Auftrag",
      kind: "note",
      body: "Freigabe per Mail",
    });
    await user.selectOptions(within(panel).getByLabelText("Bezug"), "process");
    await user.click(within(panel).getByLabelText("Kommentar zum Prozess"));
    await user.paste("Gilt für alle Werke");
    await user.click(within(panel).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.body).toEqual({
      process: "process:o2c",
      kind: "note",
      body: "Gilt für alle Werke",
    });
    // Another step clicked starts on that step again.
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Versand"));
    expect(
      within(panel).getByLabelText("Kommentar zu „Versand an Spediteur übergeben“"),
    ).toBeTruthy();
  });

  test("the rail starts as a strip with the open count; opened, it stays open in this browser (#450)", async () => {
    localStorage.removeItem("c4v.processComments.rail");
    const fit = vi.fn();
    bpmn.handle = { saveSVG: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fit };
    const { routes } = commentRoutes();
    const first = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(first.queryClient);
    // Never chosen: collapsed, so the diagram has the Flow panel's whole width.
    const strip = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    expect(strip.dataset.processRail).toBe("collapsed");
    expect(within(strip).queryByLabelText("Kommentar zum Prozess")).toBeNull();
    expect(strip.querySelector("[data-comment]")).toBeNull();
    const expand = await within(strip).findByRole("button", {
      name: "Kommentare und Anleitungen aufklappen, 2 offene Kommentare, 0 Anleitungen",
    });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    // The keyboard opens it; the focus moves to the collapse button, the diagram is fitted again.
    expand.focus();
    await first.user.keyboard("{Enter}");
    const panel = screen.getByRole("region", { name: "Kommentare und Anleitungen" });
    expect(panel.dataset.processRail).toBe("open");
    const collapse = within(panel).getByRole("button", {
      name: "Kommentare und Anleitungen einklappen",
    });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(collapse);
    expect(within(panel).getByLabelText("Kommentar zum Prozess")).toBeTruthy();
    expect(localStorage.getItem("c4v.processComments.rail")).toBe("open");
    await waitFor(() => expect(fit).toHaveBeenCalledTimes(1));
    first.unmount();

    // The next process page starts open; collapsed again, it is a strip and stays one.
    const second = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(second.queryClient);
    const again = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    expect(again.dataset.processRail).toBe("open");
    await second.user.click(
      within(again).getByRole("button", { name: "Kommentare und Anleitungen einklappen" }),
    );
    const collapsed = screen.getByRole("region", { name: "Kommentare und Anleitungen" });
    expect(collapsed.dataset.processRail).toBe("collapsed");
    expect(document.activeElement).toBe(
      within(collapsed).getByRole("button", {
        name: "Kommentare und Anleitungen aufklappen, 2 offene Kommentare, 0 Anleitungen",
      }),
    );
    expect(localStorage.getItem("c4v.processComments.rail")).toBe("collapsed");
  });

  test("„Kommentar zum Schritt“ in the step details writes on the shown step", async () => {
    const { routes, writes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Auftrag"));
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    await user.click(await within(details).findByRole("button", { name: "Kommentar zum Schritt" }));
    const field = within(details).getByLabelText("Kommentar zu „Auftrag erfassen“");
    expect(document.activeElement).toBe(field);
    await user.paste("Freigabe per Mail");
    await user.selectOptions(within(details).getByLabelText("Art"), "question");
    await user.click(within(details).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toEqual({
      process: "process:o2c",
      step: "Task_Auftrag",
      kind: "question",
      body: "Freigabe per Mail",
    });
  });

  test("„Kommentar“ in the presentation bar notes a remark on the chosen step or the process", async () => {
    let shownElement: Element | null = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => shownElement,
    });
    HTMLElement.prototype.requestFullscreen = vi.fn(function (this: Element) {
      shownElement = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    document.exitFullscreen = vi.fn(() => {
      shownElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    bpmn.handle = { saveSVG: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fit: vi.fn() };
    const { routes, writes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    await user.click(screen.getByRole("button", { name: "Präsentieren" }));
    // A task chosen on the diagram while presenting.
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Versand"));
    await user.click(await screen.findByRole("button", { name: "Kommentar" }));
    const popover = await screen.findByRole("dialog", { name: "Kommentar" });
    expect((within(popover).getByLabelText("Bezug") as HTMLSelectElement).value).toBe("step");
    const field = within(popover).getByLabelText("Kommentar zu „Versand an Spediteur übergeben“");
    expect(document.activeElement).toBe(field);
    await user.paste("Versand macht jetzt die Logistik");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toEqual({
      process: "process:o2c",
      step: "Task_Versand",
      kind: "note",
      body: "Versand macht jetzt die Logistik",
    });
    // „Zum Prozess“ instead.
    await user.selectOptions(within(popover).getByLabelText("Bezug"), "process");
    await user.click(within(popover).getByLabelText("Kommentar zum Prozess"));
    await user.paste("Ganz allgemein");
    await user.click(within(popover).getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.body).toEqual({
      process: "process:o2c",
      kind: "note",
      body: "Ganz allgemein",
    });
  });

  /** Full screen as jsdom lacks it, and the presentation started on the process page. */
  async function present(routes: (request: ApiRequest) => Promise<Response | undefined>) {
    let shownElement: Element | null = null;
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => shownElement,
    });
    HTMLElement.prototype.requestFullscreen = vi.fn(function (this: Element) {
      shownElement = this;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    document.exitFullscreen = vi.fn(() => {
      shownElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    bpmn.handle = { saveSVG: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fit: vi.fn() };
    const rendered = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(rendered.queryClient);
    await rendered.user.click(screen.getByRole("button", { name: "Präsentieren" }));
    return rendered;
  }

  test("presenting, the step shown first is a comment's target once clicked (#425)", async () => {
    const { routes, writes } = commentRoutes();
    const { user } = await present(routes);
    const first = bpmn.props?.highlighted?.[0];
    expect(first).toBeDefined();
    await act(async () => bpmn.props?.onTaskSelect?.(first as string));
    await user.click(await screen.findByRole("button", { name: "Kommentar" }));
    const popover = await screen.findByRole("dialog", { name: "Kommentar" });
    expect((within(popover).getByLabelText("Bezug") as HTMLSelectElement).value).toBe("step");
    await user.paste("Hier fängt es an");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toMatchObject({ step: first });
  });

  test("changing „Bezug“ keeps the typed text and kind (#425)", async () => {
    const { routes } = commentRoutes();
    const { user } = await present(routes);
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Versand"));
    await user.click(await screen.findByRole("button", { name: "Kommentar" }));
    const popover = await screen.findByRole("dialog", { name: "Kommentar" });
    await user.paste("Versand macht jetzt die Logistik");
    await user.selectOptions(within(popover).getByLabelText("Art"), "problem");
    await user.selectOptions(within(popover).getByLabelText("Bezug"), "process");
    const field = within(popover).getByLabelText("Kommentar zum Prozess") as HTMLTextAreaElement;
    expect(field.value).toBe("Versand macht jetzt die Logistik");
    expect((within(popover).getByLabelText("Art") as HTMLSelectElement).value).toBe("problem");
  });

  test("text typed while a comment is saved stays in the field (#425)", async () => {
    const server = commentRoutes();
    let release = (): void => {};
    let held: Promise<void> | undefined;
    const routes = async (request: ApiRequest) => {
      // The list's refresh after the save waits, as on a slow link.
      if (request.method === "GET" && held !== undefined && request.url.includes("?process=")) {
        await held;
      }
      const answer = await server.routes(request);
      if (request.method === "POST") {
        held = new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return answer;
    };
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    const field = (await within(panel).findByLabelText(
      "Kommentar zum Prozess",
    )) as HTMLTextAreaElement;
    await user.click(field);
    await user.paste("Erste Bemerkung");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(server.writes).toHaveLength(1));
    await user.paste(" Zweite");
    release();
    await waitFor(() => expect(within(panel).getByText("Kommentar gespeichert.")).toBeTruthy());
    expect(field.value).toBe("Zweite");
  });

  test("a step comment being typed is not dropped unasked when another step is shown (#425)", async () => {
    const { routes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Auftrag"));
    const details = screen.getByRole("region", { name: "Schritt-Details" });
    await user.click(await within(details).findByRole("button", { name: "Kommentar zum Schritt" }));
    await user.paste("Freigabe per Mail");
    await act(async () => bpmn.props?.onTaskSelect?.("Task_Versand"));
    const asked = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    await user.click(within(asked).getByRole("button", { name: "Weiter bearbeiten" }));
    const field = within(details).getByLabelText(
      "Kommentar zu „Auftrag erfassen“",
    ) as HTMLTextAreaElement;
    expect(field.value).toBe("Freigabe per Mail");
  });

  test("on another ref, and for the public demo's visitor, nothing is written", async () => {
    const { routes } = commentRoutes();
    const first = await renderApp({
      url: "/r/scenario%2Ferp-2027/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(first.queryClient);
    expect(screen.queryByRole("region", { name: "Kommentare und Anleitungen" })).toBeNull();
    first.unmount();

    const visitor = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
      session: session({ role: "viewer", visitor: true }),
    });
    await shown(visitor.queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    await waitFor(() => expect(panel.querySelectorAll("[data-comment]")).toHaveLength(2));
    expect(within(panel).queryByLabelText("Kommentar zum Prozess")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Antworten" })).toBeNull();
  });
});

describe("a comment's thread (#425)", () => {
  beforeEach(railOpened);
  /** The process page with `stored`, the writes answered by `answer` first (else the server). */
  async function thread(
    stored: ProcessComment[],
    answer: (request: ApiRequest) => Promise<Response | undefined> | Response | undefined,
  ) {
    const server = commentRoutes(stored);
    const requests: ApiRequest[] = [];
    const routes = async (request: ApiRequest) => {
      if (request.url.startsWith("/api/v1/process-comments")) requests.push(request);
      return (await answer(request)) ?? server.routes(request);
    };
    const rendered = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(rendered.queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare und Anleitungen" });
    return { ...rendered, panel, requests };
  }

  test("one failed write's error line clears with the next write", async () => {
    const stored = [comment("2", { step: "Task_Angebot", canResolve: true })];
    let failures = 1;
    const { panel, user } = await thread(stored, (request) => {
      if (request.method === "PUT" && failures > 0) {
        failures -= 1;
        return json(500, { code: "internal_error", message: "no" });
      }
      const replied = /\/process-comments\/(\d+)\/replies$/.exec(request.url);
      if (request.method === "POST" && replied !== null) {
        const next = {
          ...(stored[0] as ProcessComment),
          replies: [
            {
              id: "7",
              author: { id: "u-dirk", displayName: "Dirk Mertens" },
              body: (request.body as { body: string }).body,
              createdAt: "2026-12-02T09:00:00.000Z",
              canDelete: true,
            },
          ],
        };
        stored[0] = next;
        return json(201, next);
      }
      return undefined;
    });
    const item = await waitFor(() => {
      const found = panel.querySelector<HTMLElement>('[data-comment="2"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    await user.selectOptions(within(item).getByLabelText("Status"), "done");
    expect(await within(item).findByRole("alert")).toBeTruthy();
    await user.click(within(item).getByRole("button", { name: "Antworten" }));
    await user.paste("Doch noch offen");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(within(item).getByText("Doch noch offen")).toBeTruthy());
    expect(within(item).queryByRole("alert")).toBeNull();
  });

  test("„Antwort löschen“ sends one delete however often it is clicked", async () => {
    const stored = [
      comment("1", {
        replies: [
          {
            id: "7",
            author: { id: "u-dirk", displayName: "Dirk Mertens" },
            body: "Meine Antwort",
            createdAt: "2026-12-02T09:00:00.000Z",
            canDelete: true,
          },
        ],
      }),
    ];
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let deletes = 0;
    const { panel, user, requests } = await thread(stored, async (request) => {
      if (request.method !== "DELETE") return undefined;
      deletes += 1;
      if (deletes > 1) return json(404, { code: "comment_not_found", message: "no" });
      await held;
      stored[0] = { ...(stored[0] as ProcessComment), replies: [] };
      return new Response(null, { status: 204 });
    });
    const remove = await within(panel).findByRole("button", { name: "Antwort löschen" });
    await user.click(remove);
    await user.click(remove);
    release();
    await waitFor(() => expect(within(panel).queryByText("Meine Antwort")).toBeNull());
    expect(requests.filter((request) => request.method === "DELETE")).toHaveLength(1);
    expect(within(panel).queryByRole("alert")).toBeNull();
  });

  test("a write refused because the thread is stale refreshes it", async () => {
    const stored = [comment("1", { canDelete: true })];
    const { panel, user } = await thread(stored, (request) => {
      if (request.method !== "DELETE") return undefined;
      // Meanwhile someone replied: the author may no longer delete it.
      stored[0] = {
        ...(stored[0] as ProcessComment),
        canDelete: false,
        replies: [
          {
            id: "8",
            author: { id: "u-jonas", displayName: "Jonas Weber" },
            body: "Antwort von Jonas",
            createdAt: "2026-12-02T09:00:00.000Z",
            canDelete: false,
          },
        ],
      };
      return json(409, { code: "conflict", message: "replied" });
    });
    await user.click(await within(panel).findByRole("button", { name: "Löschen" }));
    expect(await within(panel).findByText("Antwort von Jonas")).toBeTruthy();
  });

  /** A reply POST that stores the reply on `stored[0]`, once `gate` (if any) lets it through. */
  function replies(stored: ProcessComment[], gate?: () => Promise<void>) {
    return async (request: ApiRequest): Promise<Response | undefined> => {
      if (request.method !== "POST" || !/\/replies$/.test(request.url)) return undefined;
      await gate?.();
      const before = stored[0] as ProcessComment;
      const next = {
        ...before,
        replies: [
          ...before.replies,
          {
            id: String(20 + before.replies.length),
            author: { id: "u-dirk", displayName: "Dirk Mertens" },
            body: (request.body as { body: string }).body,
            createdAt: "2026-12-02T09:00:00.000Z",
            canDelete: true,
          },
        ],
      };
      stored[0] = next;
      return json(201, next);
    };
  }

  function held() {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate: () => gate, release };
  }

  async function openReply(panel: HTMLElement, user: { click(e: Element): Promise<void> }) {
    const item = await waitFor(() => {
      const found = panel.querySelector<HTMLElement>('[data-comment="1"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    await user.click(within(item).getByRole("button", { name: "Antworten" }));
    return item;
  }

  test("an unchanged reply closes its field once sent (#437)", async () => {
    const stored = [comment("1")];
    const { panel, user } = await thread(stored, replies(stored));
    const item = await openReply(panel, user);
    await user.paste("Erledigt im Q1");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(within(item).getByText("Erledigt im Q1")).toBeTruthy());
    expect(within(item).queryByLabelText("Ihre Antwort")).toBeNull();
  });

  test("a reply typed while the last one is sent stays, with the focus (#437)", async () => {
    const stored = [comment("1")];
    const hold = held();
    const { panel, user } = await thread(stored, replies(stored, hold.gate));
    const item = await openReply(panel, user);
    await user.paste("Erste");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    const field = within(item).getByLabelText("Ihre Antwort") as HTMLTextAreaElement;
    await user.clear(field);
    await user.paste("Neuer Entwurf");
    hold.release();
    await waitFor(() => expect(within(item).getByText("Erste")).toBeTruthy());
    const kept = within(item).getByLabelText("Ihre Antwort") as HTMLTextAreaElement;
    expect(kept.value).toBe("Neuer Entwurf");
    expect(document.activeElement).toBe(kept);
  });

  test("a failed reply keeps its text (#437)", async () => {
    const stored = [comment("1")];
    const { panel, user } = await thread(stored, (request) =>
      request.method === "POST" && request.url.endsWith("/replies")
        ? json(500, { code: "internal_error", message: "no" })
        : undefined,
    );
    const item = await openReply(panel, user);
    await user.paste("Bleibt stehen");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    expect(await within(item).findByRole("alert")).toBeTruthy();
    expect((within(item).getByLabelText("Ihre Antwort") as HTMLTextAreaElement).value).toBe(
      "Bleibt stehen",
    );
  });

  test("nobody knows whether a reply came in: it says so and keeps the text (#961)", async () => {
    const stored = [comment("1")];
    let sent = 0;
    const { panel, user } = await thread(stored, (request) => {
      if (request.url.startsWith("/api/v1/requests/")) return apiErrorResponse(404, "not_found");
      if (request.method !== "POST" || !request.url.endsWith("/replies")) return undefined;
      sent++;
      return new Response("<h1>504</h1>", { status: 504 });
    });
    const item = await openReply(panel, user);
    await user.paste("Bleibt stehen");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    expect((await within(item).findByRole("alert")).textContent).toBe(
      "Ob der Kommentar angekommen ist, ist nicht bekannt: Die Verbindung zum Server ist abgebrochen. Ihr Text bleibt stehen. Sehen Sie nach, ob er bei den Kommentaren steht, bevor Sie ihn noch einmal senden.",
    );
    expect(within(item).getByLabelText<HTMLTextAreaElement>("Ihre Antwort").value).toBe(
      "Bleibt stehen",
    );
    expect(sent).toBe(1);
  });

  test("a reply being sent stays one, also when the status changes or another reply goes (#438)", async () => {
    const stored = [
      comment("1", {
        canResolve: true,
        replies: [
          {
            id: "7",
            author: { id: "u-dirk", displayName: "Dirk Mertens" },
            body: "Alte Antwort",
            createdAt: "2026-12-02T09:00:00.000Z",
            canDelete: true,
          },
        ],
      }),
    ];
    const hold = held();
    const answer = replies(stored, hold.gate);
    const { panel, user, requests } = await thread(stored, (request) =>
      request.method === "DELETE" ? new Response(null, { status: 204 }) : answer(request),
    );
    const item = await openReply(panel, user);
    await user.paste("Nur einmal");
    const send = within(item).getByRole("button", { name: "Antwort senden" });
    await user.click(send);
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(true));
    await user.selectOptions(within(item).getByLabelText("Status"), "done");
    await user.click(within(item).getByRole("button", { name: "Antwort löschen" }));
    await waitFor(() =>
      expect(requests.filter((request) => request.method !== "GET").length).toBe(3),
    );
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await user.click(send);
    hold.release();
    await waitFor(() => expect(within(item).getByText("Nur einmal")).toBeTruthy());
    const posts = requests.filter(
      (request) => request.method === "POST" && request.url.endsWith("/replies"),
    );
    expect(posts).toHaveLength(1);
  });

  test("after a failed reply, sending again goes out again (#438)", async () => {
    const stored = [comment("1")];
    let failures = 1;
    const answer = replies(stored);
    const { panel, user, requests } = await thread(stored, (request) => {
      if (request.method === "POST" && request.url.endsWith("/replies") && failures > 0) {
        failures -= 1;
        return json(500, { code: "internal_error", message: "no" });
      }
      return answer(request);
    });
    const item = await openReply(panel, user);
    await user.paste("Zweiter Versuch");
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    expect(await within(item).findByRole("alert")).toBeTruthy();
    await user.click(within(item).getByRole("button", { name: "Antwort senden" }));
    await waitFor(() => expect(within(item).getByText("Zweiter Versuch")).toBeTruthy());
    expect(
      requests.filter((request) => request.method === "POST" && request.url.endsWith("/replies")),
    ).toHaveLength(2);
    expect(within(item).queryByRole("alert")).toBeNull();
  });
});

describe("the overview „Kommentare“", () => {
  test("Experts see every comment with its place, filter it and count per process and stage", async () => {
    const { routes } = commentRoutes();
    const { queryClient, user, router } = await renderApp({
      url: "/r/main/e/comments",
      workspace: await workspace(),
      routes,
      session: session({ role: "expert" }),
    });
    await queriesSettled(queryClient);
    const rows = () =>
      [...document.querySelectorAll<HTMLElement>("[data-comment-row]")].map(
        (row) => row.dataset.commentRow,
      );
    await waitFor(() => expect(rows()).toEqual(["1", "2", "3", "4"]));
    const changed = document.querySelector('[data-comment-row="4"]') as HTMLElement;
    expect(within(changed).getByText("geändert")).toBeTruthy();
    expect(within(changed).getByRole("link", { name: "Öffnen" }).getAttribute("href")).toBe(
      "/r/main/process/p2p",
    );
    const perProcess = screen.getByRole("region", { name: "Je Prozess" });
    expect(perProcess.textContent).toContain("2 offen von 3");

    await act(() =>
      router.navigate({
        to: "/r/$ref/e/comments",
        params: { ref: "main" },
        search: { state: "open", changed: true },
      }),
    );
    await waitFor(() => expect(rows()).toEqual(["4"]));
    await user.click(screen.getByRole("button", { name: "Filter · 2" }));
    expect(screen.getByRole("checkbox", { name: "Nur seither geänderte Prozesse" })).toBeTruthy();
  });

  test("the date column and filter use the viewer's local day (#425)", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "Europe/Berlin";
    try {
      // 00:30 on 12.12. in Berlin: still the 11th in UTC.
      const { routes } = commentRoutes([comment("1", { createdAt: "2026-12-11T23:30:00.000Z" })]);
      const { queryClient } = await renderApp({
        url: "/r/main/e/comments?from=2026-12-12",
        workspace: await workspace(),
        routes,
        session: session({ role: "expert" }),
      });
      await queriesSettled(queryClient);
      await waitFor(() => expect(document.querySelector('[data-comment-row="1"]')).toBeTruthy());
      const row = document.querySelector('[data-comment-row="1"]') as HTMLElement;
      expect(within(row).getByText("2026-12-12")).toBeTruthy();
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  test("a comment on a removed process is resolved and deleted in its row (#425)", async () => {
    const { routes, writes } = commentRoutes([
      comment("9", { process: "process:entfernt", canResolve: true, canDelete: true }),
    ]);
    const { queryClient, user } = await renderApp({
      url: "/r/main/e/comments",
      workspace: await workspace(),
      routes,
      session: session({ role: "expert" }),
    });
    await queriesSettled(queryClient);
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-comment-row="9"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });
    expect(within(row).queryByRole("link", { name: "Öffnen" })).toBeNull();
    await user.selectOptions(within(row).getByLabelText("Status"), "done");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({
      method: "PUT",
      url: "/api/v1/process-comments/9/state",
      body: { state: "done" },
    });
    expect(within(row).getByRole("button", { name: "Löschen" })).toBeTruthy();
  });

  test.each([
    ["keyuser", "expert", false],
    ["viewer", "expert", false],
    ["expert", "expert", true],
    ["admin", "management", true],
  ] as const)(
    "the palette offers „Kommentare“ to a %s in %s mode: %s (#425)",
    async (role, audience, offered) => {
      const { routes } = commentRoutes();
      const { user } = await renderApp({
        url: "/r/main/landscape",
        workspace: await workspace(),
        routes,
        session: session({ role }),
        preferences: { audience },
      });
      await user.keyboard("{Control>}k{/Control}");
      const palette = await screen.findByRole("dialog", { name: "Befehlspalette" });
      await within(palette).findByRole("option", { name: /Architektur/ });
      expect(within(palette).queryAllByRole("option", { name: /^Kommentare/ }).length > 0).toBe(
        offered,
      );
    },
  );

  test("other roles are told it is for Experts and admins", async () => {
    const { routes } = commentRoutes();
    const { queryClient } = await renderApp({
      url: "/r/main/e/comments",
      workspace: await workspace(),
      routes,
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    });
    await queriesSettled(queryClient);
    expect(
      await screen.findByText("Die Auswertung der Kommentare ist für Experten und Admins."),
    ).toBeTruthy();
    expect(document.querySelectorAll("[data-comment-row]")).toHaveLength(0);
  });
});

describe("comments switched off (ADR-0055)", () => {
  const open = async (
    url: string,
    areasOff: string[],
    role: "expert" | "viewer" = "expert",
    audience: "expert" | "keyuser" = "expert",
  ) => {
    const { routes, writes } = commentRoutes();
    const app = await renderApp({
      ...{ url, routes, workspace: await workspace(), preferences: { audience } },
      session: session({ role, areasOff }),
    });
    if (/\/process/.test(url)) await viewsSettled(app.queryClient);
    await queriesSettled(app.queryClient);
    const asked = () =>
      app.fetchMock.mock.calls.filter(([to]) => String(to).includes("/process-comments"));
    return { ...app, asked, writes };
  };
  const OFF = ["processComments"];

  test("the process, its diagram and the map show none and ask for none", async () => {
    const on = await open("/r/main/process/o2c", []);
    await waitFor(() => expect(bpmn.props?.tasks?.Task_Angebot?.comments).toBe(1));
    expect(on.asked().length).toBeGreaterThan(0);
    cleanup();
    for (const url of ["/r/main/process/o2c", "/r/main/process", "/r/main/e"]) {
      const { asked } = await open(url, OFF);
      expect(asked(), url).toEqual([]);
      expect(document.querySelector("main")?.textContent, url).not.toContain("Kommentar");
      cleanup();
    }
    expect(bpmn.props?.tasks?.Task_Angebot?.comments).toBeUndefined();
  });

  test("a comment being written stays when an admin switches them off meanwhile", async () => {
    railOpened();
    const { user, queryClient, writes } = await open("/r/main/process/o2c", []);
    const field = await screen.findByRole("textbox", { name: /Kommentar/ });
    await user.type(field, "Halb");
    await act(async () => {
      queryClient.setQueryData(sessionQuery.queryKey, session({ role: "expert", areasOff: OFF }));
    });
    expect((screen.getByRole("textbox", { name: /Kommentar/ }) as HTMLTextAreaElement).value).toBe(
      "Halb",
    );
    await user.click(screen.getByRole("button", { name: "Kommentieren" }));
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  test("without value streams the overview has neither their filters, their column nor their count", async () => {
    const texts = () => document.querySelector("main")?.textContent ?? "";
    await open("/r/main/e/comments", []);
    await waitFor(() => expect(document.querySelectorAll("[data-comment-row]")).toHaveLength(4));
    expect(texts()).toContain("Je Abschnitt");
    cleanup();
    const { user } = await open("/r/main/e/comments?valueStream=valueStream%3Agibt_es_nicht", [
      "valueStreams",
    ]);
    // The old link's filter would show nothing, and nobody could undo it.
    await waitFor(() => expect(document.querySelectorAll("[data-comment-row]")).toHaveLength(4));
    expect(texts()).not.toMatch(/Abschnitt|Wertstrom/);
    // The file has what the table shows.
    const files: Blob[] = [];
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: (file: Blob) => `blob:${files.push(file)}`,
        revokeObjectURL: () => {},
      }),
    );
    await user.click(screen.getByRole("button", { name: /^Export/ }));
    await user.click(await screen.findByRole("menuitem", { name: /CSV/ }));
    await waitFor(() => expect(files).toHaveLength(1));
    const [head = ""] = (await (files[0] as Blob).text()).split("\n");
    expect(head).toContain("Abteilung");
    expect(head).not.toContain("Abschnitt");
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    expect(screen.queryByRole("combobox", { name: /Wertstrom|Abschnitt/ })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Abteilung" })).toBeTruthy();
  });
});
