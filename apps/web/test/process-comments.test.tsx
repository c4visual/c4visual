// Comments on processes and steps (ADR-0044) on the process page: the „Kommentare“ panel with its
// open count, the open comments per step on the BPMN markers, „Kommentar zum Schritt“ in the step
// details, „Kommentar“ in the presentation bar, the quick entry (one field, kind „Hinweis“ by
// default), the actions the answer allows, `main` only and never the public demo's visitor; and
// the overview „Kommentare“ with its filters and download. BpmnView is a stub that records its
// props (bpmn-js needs SVG layout jsdom lacks; diagram-ui tests the markers).
import type { ProcessComment } from "@c4visual/api-contract";
import type { BpmnViewHandle, BpmnViewProps } from "@c4visual/diagram-ui";
import type { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, renderApp, session } from "./helpers";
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

describe("comments on the process page", () => {
  test("the panel lists the open comments with their count; markers per step; „Alle“ shows the rest", async () => {
    const { routes } = commentRoutes();
    const { queryClient, user } = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare" });
    await waitFor(() => expect(within(panel).getByText("2 offen")).toBeTruthy());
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
    const panel = await screen.findByRole("region", { name: "Kommentare" });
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

  test("on another ref, and for the public demo's visitor, nothing is written", async () => {
    const { routes } = commentRoutes();
    const first = await renderApp({
      url: "/r/scenario%2Ferp-2027/process/o2c",
      workspace: await workspace(),
      routes,
    });
    await shown(first.queryClient);
    expect(screen.queryByRole("region", { name: "Kommentare" })).toBeNull();
    first.unmount();

    const visitor = await renderApp({
      url: "/r/main/process/o2c",
      workspace: await workspace(),
      routes,
      session: session({ role: "viewer", visitor: true }),
    });
    await shown(visitor.queryClient);
    const panel = await screen.findByRole("region", { name: "Kommentare" });
    await waitFor(() => expect(panel.querySelectorAll("[data-comment]")).toHaveLength(2));
    expect(within(panel).queryByLabelText("Kommentar zum Prozess")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Antworten" })).toBeNull();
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
