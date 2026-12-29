// Value streams switched off (ADR-0055): „Prozesse“ is the list of processes, a process keeps what is entered about others, and nothing leads to the map.
import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { AiDescription } from "../src/features/proposals/description-text";
import { sessionQuery } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { json, type RenderAppOptions, renderApp, session } from "./helpers";
import { queriesSettled, viewsSettled } from "./settle";

const OFF = ["valueStreams"];

async function open(areasOff: readonly string[], options: RenderAppOptions = {}) {
  const app = await renderApp({
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    preferences: { audience: "expert" },
    ...options,
    session: session({ role: "admin", areasOff: [...areasOff] }),
  });
  // Without the map „Prozesse“ derives no view to wait for.
  if (areasOff.length === 0 || !/\/process(?:\?|$)/.test(options.url ?? ""))
    await viewsSettled(app.queryClient);
  await queriesSettled(app.queryClient);
  return app;
}

const title = () => document.querySelector("main h1")?.textContent;
const mapLinks = () =>
  [...document.querySelectorAll("a[href]")]
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => /\/process\?/.test(href));

test("„Prozesse“ is the list of processes, whatever an old link says", async () => {
  await open([], { url: "/r/main/process" });
  expect(title()).toBe("Wertströme");
  const cards = () =>
    [...document.querySelectorAll("main h2")].map((heading) => heading.textContent);
  const departments = cards().filter((name) => name !== "");
  expect(document.querySelector("[data-maturity-badge]")).toBeTruthy();
  cleanup();

  await open(OFF, { url: "/r/main/process?area=vertrieb&stream=order_to_cash&goal=people" });
  expect(title()).toBe("Alle Prozesse");
  expect(document.querySelectorAll("main h1")).toHaveLength(1);
  expect(document.querySelector("[data-maturity-badge], [data-next-steps]")).toBeNull();
  // The address was made for the map: it says why there is none, and who can change that.
  expect(screen.getByRole("note").textContent).toMatch(/„Wertströme“ ist ausgeschaltet.*Admin/);
  // Nobody could undo the area of the address, so it filters nothing.
  for (const name of cards()) expect(departments).toContain(name);
  expect(cards().length).toBeGreaterThan(2);
});

test.each(["", "?status=draft", "?area=vertrieb", "?list=archived"])(
  "the plain page says nothing about value streams (/process%s)",
  async (search) => {
    await open(OFF, { url: `/r/main/process${search}` });
    expect(title()).toBe("Alle Prozesse");
    expect(screen.queryByRole("note")).toBeNull();
    expect(document.querySelector("main")?.textContent).not.toMatch(
      /Wertstr|landkarte|ausgeschaltet/i,
    );
  },
);

test("„Als Nachfolger eintragen“ stays open while an admin switches them off", async () => {
  const files: FileSet = new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    [
      "catalog/base.c4v",
      `company muster "Muster" { }
system erp "ERP" { category erp }
transactionData auftrag "Auftrag" { }
valueStream o2c "Order-to-Cash" { stage a "A" { } stage b "B" { } }
`,
    ],
    [
      "departments/vertrieb/vertrieb.c4v",
      `department vertrieb "Vertrieb" {
  process erfassen "Erfassen" { stage o2c.a step eins "Eins" { system erp
    writes auftrag } }
  process liefern "Liefern" { stage o2c.b step zwei "Zwei" { system erp
    reads auftrag } }
}
`,
    ],
  ]);
  const { user, queryClient } = await open([], {
    url: "/r/main/process/erfassen",
    workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
  });
  const hint = document.querySelector<HTMLElement>("[data-hand-off-hint]");
  await user.click(
    within(hint as HTMLElement).getByRole("button", { name: "Als Nachfolger eintragen" }),
  );
  const dialog = await screen.findByRole("dialog");
  await act(async () => {
    queryClient.setQueryData(sessionQuery.queryKey, session({ role: "admin", areasOff: OFF }));
  });
  expect(screen.getByRole("dialog")).toBe(dialog);
});

test("a map somebody has open stays until they leave it", async () => {
  const { queryClient, router } = await open([], { url: "/r/main/process" });
  await act(async () => {
    queryClient.setQueryData(sessionQuery.queryKey, session({ role: "admin", areasOff: OFF }));
  });
  expect(title()).toBe("Wertströme");
  await act(() => router.navigate({ to: "/r/$ref/landscape", params: { ref: "main" } }));
  await act(() => router.navigate({ to: "/r/$ref/process", params: { ref: "main" } }));
  await waitFor(() => expect(title()).toBe("Alle Prozesse"));
});

test("a process keeps its predecessors and successors, without the map, its places and its hints", async () => {
  const url = "/r/main/process/o2c";
  await open([], { url });
  expect(document.querySelectorAll("[data-process-place]").length).toBeGreaterThan(0);
  expect(mapLinks().length).toBeGreaterThan(0);
  const section = () => document.querySelector<HTMLElement>("[data-hand-offs]");
  const related = () =>
    section() === null
      ? []
      : within(section() as HTMLElement)
          .queryAllByRole("link")
          .map((link) => link.getAttribute("href"))
          .filter((href) => href?.includes("/process/"));
  const entered = related().filter((href) => {
    const link = section()?.querySelector(`[data-hand-off-hint] a[href="${href}"]`);
    return link === null;
  });
  cleanup();
  await open(OFF, { url });
  expect(document.querySelectorAll("[data-process-place], [data-hand-off-hint]")).toHaveLength(0);
  expect(mapLinks()).toEqual([]);
  expect(related()).toEqual(entered);
  expect(section()?.textContent ?? "").not.toMatch(/Wertstrom/);
});

test("the maturity score is the same without KPIs, and says why nobody can raise it", async () => {
  const score = () =>
    document.querySelector("[data-maturity-badge]")?.getAttribute("data-maturity-badge");
  const line = async (off: readonly string[]) => {
    const { user } = await open(off, { url: "/r/main/process" });
    const before = score();
    if (document.querySelector("[data-maturity-panel]") === null)
      await user.click(document.querySelector("[data-maturity-badge]") as HTMLElement);
    const text = document.querySelector('[data-maturity-criterion="dataWithMeasure"]')?.textContent;
    cleanup();
    return [before, text] as const;
  };
  const [on, plain] = await line([]);
  const [off, said] = await line(["kpis"]);
  expect(off).toBe(on);
  expect(said).toBe(`${plain} (Kennzahlen sind ausgeschaltet)`);
});

test("a new company starts without a value stream nobody sees", async () => {
  const start = async (off: readonly string[]) => {
    const { user } = await renderApp({
      ...{ workspace: "ref_not_found", refs: [] },
      session: session({ role: "admin", areasOff: [...off] }),
    });
    await user.click(await screen.findByRole("button", { name: "Eigenes Unternehmen anlegen" }));
    const box = document.querySelector("[data-start-value-stream]");
    const text = screen.getByRole("dialog").textContent;
    cleanup();
    return [box !== null, text?.includes("Wertstrom")];
  };
  expect(await start([])).toEqual([true, true]);
  expect(await start(OFF)).toEqual([false, false]);
});

test("neither the AI settings nor the notifications speak of its reviews", async () => {
  const mail = { url: "/account/notifications" };
  const withMail = (off: string[]) =>
    renderApp({
      ...mail,
      session: session({ role: "admin", mail: true, areasOff: off }),
      routes: ({ url }) =>
        url === "/api/v1/me/mail"
          ? json(200, { configured: true, address: "a@example.invalid", interviewConsent: false })
          : undefined,
    });
  await withMail([]);
  await waitFor(() => expect(document.body.textContent).toContain("Wertstrom-Bewertungen"));
  cleanup();
  await withMail(OFF);
  await waitFor(() =>
    expect(document.body.textContent).toContain("Aktualisierung Ihres Vorschlags."),
  );
  expect(document.body.textContent).not.toContain("Wertstrom");
});

test("the address of a report in an old proposal stands as text", async () => {
  const line =
    "Aus dem Bericht /r/main/process?stream=o2c&report=7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const { container } = await renderDescription(line, []);
  expect(container.querySelector("[data-ai-report-link]")).toBeTruthy();
  cleanup();
  const { container: off } = await renderDescription(line, OFF);
  expect(off.querySelector("a")).toBeNull();
  expect(off.textContent).toBe(line);
});

async function renderDescription(description: string, areasOff: readonly string[]) {
  const { QueryClientProvider } = await import("@tanstack/react-query");
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = await import(
    "@tanstack/react-router"
  );
  const { render } = await import("@testing-library/react");
  const { createQueryClient } = await import("../src/lib/query-client");
  const client = createQueryClient();
  client.setQueryData(sessionQuery.queryKey, session({ areasOff: [...areasOff] }));
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <AiDescription description={description} /> }),
    history: createMemoryHistory(),
  });
  await act(() => router.load());
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}
