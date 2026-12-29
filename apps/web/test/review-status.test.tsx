// A process's review status on the web (#402, ADR-0046): who may set it (pure), the process page's
// chip through to the direct commit and „Rückgängig“, read-only for others and on an archived
// process, „Statusverlauf“, the process list's status tag, filter and count, and the process
// map's „Einfärben nach“, remembered per browser.
import type {
  ProcessReviewHistory,
  SetProcessReviewStatusRequest,
  SetProcessReviewStatusResponse,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { OrgKey, Process } from "@c4visual/model";
import type { ViewGraph } from "@c4visual/views";
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import { parseProcessMapSearch } from "../src/features/process-journey/process-map-search";
import { approvedOnMap, initialColorBy } from "../src/features/process-journey/process-map-section";
import {
  matchesReviewStatus,
  mayReviewStatus,
} from "../src/features/process-journey/review-status";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { holds, shown, viewsSettled } from "./settle";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order-to-Cash" {\n  stage auftrag "Auftrag"\n}\n',
  ],
  [
    VERTRIEB,
    [
      'department vertrieb "Vertrieb" {',
      '  process angebot "Angebot" {',
      "    category core",
      "    stage o2c.auftrag",
      '    properties { review_status "draft" }',
      "  }",
      '  process auftrag "Auftrag erfassen" {',
      "    category core",
      "    stage o2c.auftrag",
      '    properties { review_status "approved" }',
      "  }",
      '  process alt "Alter Auftrag" {',
      '    properties { lifecycle "end_of_life" }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/logistik/logistik.c4v",
    'department logistik "Logistik" {\n  process versand "Versand" { category core }\n}\n',
  ],
]);
const COMMIT = "2222222222222222222222222222222222222222";
const NEW = "3333333333333333333333333333333333333333";

let small: CompileResult;
beforeAll(async () => {
  small = await compile(FILES);
});

const processOf = (key: string) => small.model.elements[key as Process["key"]] as Process;

describe("who may set the status (pure)", () => {
  const input = (overrides: Partial<Parameters<typeof mayReviewStatus>[0]> = {}) =>
    mayReviewStatus({
      role: "keyuser",
      scope: ["org:vertrieb"],
      ref: "main",
      audience: "keyuser",
      model: small.model,
      process: processOf("process:angebot"),
      ...overrides,
    });

  test("Experts, admins and the department's KeyUsers on main or a scenario", () => {
    expect(input()).toBe(true);
    expect(input({ ref: "scenario/soll" })).toBe(true);
    expect(input({ role: "expert", scope: [], audience: "expert" })).toBe(true);
    expect(input({ role: "admin", scope: [], audience: "expert" })).toBe(true);
  });

  test("never another department's KeyUser, a viewer, Management mode, a proposal or snapshot, an archived process", () => {
    expect(input({ scope: ["org:logistik"] })).toBe(false);
    expect(input({ role: "viewer" })).toBe(false);
    expect(input({ audience: "management" })).toBe(false);
    expect(input({ ref: "proposal/7" })).toBe(false);
    expect(input({ ref: "snapshot/2026-q4" })).toBe(false);
    expect(input({ role: "expert", process: processOf("process:alt") })).toBe(false);
  });

  test("the list's filter and the address", () => {
    const model = small.model;
    expect(matchesReviewStatus(model, processOf("process:auftrag"), "approved")).toBe(true);
    expect(matchesReviewStatus(model, processOf("process:angebot"), "approved")).toBe(false);
    expect(matchesReviewStatus(model, processOf("process:versand"), "none")).toBe(true);
    expect(matchesReviewStatus(model, processOf("process:versand"), undefined)).toBe(true);
    expect(parseProcessMapSearch({ status: "approved" })).toEqual({ status: "approved" });
    expect(parseProcessMapSearch({ status: "none" })).toEqual({ status: "none" });
    expect(parseProcessMapSearch({ status: "done" })).toEqual({});
  });

  test("the map's count of approved processes leaves the bands out", () => {
    const node = (id: string, parent: string) =>
      ({ id, kind: "process", parent }) as ViewGraph["nodes"][number];
    const graph = {
      nodes: [
        node("process:a", "group:org:vertrieb"),
        node("process:b", "group:unplaced"),
        node("process:c", "group:managementBand"),
        node("process:d", "group:org:vertrieb"),
      ],
      processMap: {
        reviewStatuses: {
          "process:a": "approved",
          "process:b": "approved",
          "process:c": "approved",
          "process:d": "draft",
        },
      },
    } as unknown as ViewGraph;
    expect(approvedOnMap(graph)).toBe(2);
    expect(approvedOnMap(undefined)).toBe(0);
  });

  test("„Einfärben nach“ starts at Standard and keeps this browser's choice", () => {
    expect(initialColorBy()).toBe("standard");
    localStorage.setItem("c4v.processMap.colorBy", "reviewStatus");
    expect(initialColorBy()).toBe("reviewStatus");
    localStorage.setItem("c4v.processMap.colorBy", "magic");
    expect(initialColorBy()).toBe("standard");
  });
});

function recording(history: ProcessReviewHistory["entries"] = []) {
  const sets: SetProcessReviewStatusRequest[] = [];
  let current: string | null = "draft";
  const routes = (request: ApiRequest): Response | undefined => {
    if (request.method === "POST" && request.url.endsWith("/review-status")) {
      const body = request.body as SetProcessReviewStatusRequest;
      sets.push(body);
      const answer: SetProcessReviewStatusResponse = {
        ref: "main",
        commit: NEW,
        parent: COMMIT,
        old: current,
        new: body.status,
      };
      current = body.status;
      return json(200, answer);
    }
    // No open comments unless a test says otherwise: „Abgestimmt“ reads them afresh (#424).
    if (request.method === "GET" && request.url.endsWith("/process-comments/open-counts"))
      return json(200, { open: {} });
    if (request.method === "GET" && request.url.endsWith("/review-history")) {
      const answer: ProcessReviewHistory = {
        process: "process:angebot",
        entries: history,
        complete: true,
      };
      return json(200, answer);
    }
    return undefined;
  };
  return { sets, routes };
}

function render(options: {
  readonly url: string;
  readonly role: "viewer" | "keyuser" | "expert";
  readonly department?: OrgKey;
  readonly routes?: (request: ApiRequest) => Response | undefined;
  readonly areasOff?: string[];
}) {
  return renderApp({
    url: options.url,
    session: session({
      role: options.role,
      departments: [options.department ?? "org:vertrieb"],
      ...(options.areasOff === undefined ? {} : { areasOff: options.areasOff }),
    }),
    workspace: { result: small, files: FILES, commit: COMMIT },
    ...(options.routes === undefined ? {} : { routes: options.routes }),
  });
}

describe("the process page's status chip", () => {
  test("a KeyUser of the department sets it directly, then undoes it", async () => {
    const { sets, routes } = recording();
    const { user } = await render({ url: "/r/main/process/angebot", role: "keyuser", routes });
    const chip = await shown(() =>
      screen.queryByRole("button", { name: "Status ändern, jetzt: Entwurf" }),
    );
    expect(chip.textContent).toContain("Status: Entwurf");
    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await holds(() => sets.length === 1);
    expect(sets[0]).toEqual({ status: "approved" });
    const line = await shown(() =>
      screen.queryByText((_, element) =>
        element?.getAttribute("data-review-status-line") === ""
          ? (element.textContent ?? "").includes("Status auf „Abgestimmt“ gesetzt.")
          : false,
      ),
    );
    await user.click(within(line).getByRole("button", { name: "Rückgängig" }));
    await holds(() => sets.length === 2);
    expect(sets[1]).toEqual({ status: "draft" });
  });

  test("a status set on main marks the value streams' AI reviews „veraltet“ (#422)", async () => {
    const { sets, routes } = recording();
    const { user, queryClient } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes,
    });
    queryClient.setQueryData(["valueStreamReports", "valueStream:o2c"], { probe: true });
    const chip = await shown(() =>
      screen.queryByRole("button", { name: "Status ändern, jetzt: Entwurf" }),
    );
    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await holds(() => sets.length === 1);
    await holds(
      () =>
        queryClient.getQueryState(["valueStreamReports", "valueStream:o2c"])?.isInvalidated ===
        true,
    );
  });

  test("„Abgestimmt“ asks nothing while comments are switched off (ADR-0055)", async () => {
    const { sets, routes } = recording();
    const asked: string[] = [];
    const { user } = await render({
      ...{ url: "/r/main/process/angebot", role: "keyuser", areasOff: ["processComments"] },
      routes: (request) => {
        asked.push(request.url);
        return request.url.endsWith("/process-comments/open-counts")
          ? json(200, { open: { "process:angebot": 3 } })
          : routes(request);
      },
    });
    const chip = await shown(() =>
      screen.queryByRole("button", { name: "Status ändern, jetzt: Entwurf" }),
    );
    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await holds(() => sets.length === 1);
    expect(asked.filter((url) => url.includes("process-comments"))).toEqual([]);
  });

  test("„Abgestimmt“ with open comments asks first (#401)", async () => {
    const { sets, routes } = recording();
    const withComments = (request: ApiRequest): Response | undefined =>
      request.method === "GET" && request.url.endsWith("/process-comments/open-counts")
        ? json(200, { open: { "process:angebot": 3 } })
        : routes(request);
    const { user } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes: withComments,
    });
    const chip = await shown(() =>
      screen.queryByRole("button", { name: "Status ändern, jetzt: Entwurf" }),
    );
    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    const question = await screen.findByRole("alert");
    expect(question.textContent).toContain("3 offene Kommentare – trotzdem abstimmen?");
    expect(sets).toEqual([]);
    await user.click(within(question).getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByText(/trotzdem abstimmen\?/)).toBeNull();
    expect(sets).toEqual([]);

    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await user.click(
      within(await screen.findByRole("alert")).getByRole("button", { name: "Trotzdem abstimmen" }),
    );
    await holds(() => sets.length === 1);
    expect(sets[0]).toEqual({ status: "approved" });
    // Another status needs no answer.
    await user.click(chip);
    await user.click(await screen.findByRole("menuitemradio", { name: "In Abstimmung" }));
    await holds(() => sets.length === 2);
  });

  test("„Status entfernen“ removes it; the menu is reachable by keyboard", async () => {
    const { sets, routes } = recording();
    const { user } = await render({ url: "/r/main/process/angebot", role: "expert", routes });
    const chip = await shown(() =>
      screen.queryByRole("button", { name: "Status ändern, jetzt: Entwurf" }),
    );
    chip.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Status entfernen" }));
    await holds(() => sets.length === 1);
    expect(sets[0]).toEqual({ status: null });
  });

  test("read-only for another department's KeyUser, a viewer and on an archived process", async () => {
    for (const [role, department, url] of [
      ["keyuser", "org:logistik", "/r/main/process/angebot"],
      ["viewer", "org:vertrieb", "/r/main/process/angebot"],
      ["expert", "org:vertrieb", "/r/main/process/alt"],
    ] as const) {
      const app = await render({ url, role, department });
      await shown(() => screen.queryByRole("heading", { level: 1 }));
      const chip = await shown(() => document.querySelector("[data-review-status]"));
      expect(chip.tagName, `${role} ${url}`).toBe("SPAN");
      expect(screen.queryByRole("button", { name: /Status ändern/ })).toBeNull();
      app.unmount();
    }
  });

  test("„Statusverlauf“ lists the changes with person, values and commit", async () => {
    const { routes } = recording([
      {
        commit: NEW,
        at: "2026-12-12T09:30:00.000Z",
        old: "draft",
        new: "approved",
        person: "Anna Weber",
        channel: "rest",
        source: "log",
      },
      {
        commit: COMMIT,
        at: "2026-12-10T09:30:00.000Z",
        old: null,
        new: "draft",
        person: "Ben Krause",
        channel: null,
        source: "git",
      },
    ]);
    await render({ url: "/r/main/process/angebot", role: "viewer", routes });
    const section = await shown(() => document.querySelector("[data-review-history]"));
    await shown(() => (section.textContent?.includes("Anna Weber") ? section : null));
    const items = within(section as HTMLElement).getAllByRole("listitem");
    expect(items[0]?.textContent).toContain("Entwurf → Abgestimmt");
    expect(items[0]?.textContent).toContain("im Web");
    expect(items[1]?.textContent).toContain("ohne Status → Entwurf");
    expect(within(items[0] as HTMLElement).getByRole("link").textContent).toBe("3333333");
  });
});

describe("the status chip after review (#424)", () => {
  const counts =
    (answer: () => Response, routes: (request: ApiRequest) => Response | undefined) =>
    (request: ApiRequest): Response | undefined =>
      request.method === "GET" && request.url.endsWith("/process-comments/open-counts")
        ? answer()
        : routes(request);
  const chipOf = (status: string) =>
    shown(() => screen.queryByRole("button", { name: `Status ändern, jetzt: ${status}` }));

  test("another process starts afresh: no line, no „Rückgängig“ of the last one", async () => {
    const { sets, routes } = recording();
    const { user, router, queryClient } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes,
    });
    await user.click(await chipOf("Entwurf"));
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await shown(() => document.querySelector("[data-review-status-line] button"));
    // The commit's refresh is done: the page keeps its header while it moves.
    await holds(() => queryClient.isFetching() === 0);
    await router.navigate({ href: "/r/main/process/auftrag" });
    await chipOf("Abgestimmt");
    expect(document.querySelector("[data-review-status-line]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
    expect(sets).toEqual([{ status: "approved" }]);
  });

  test("on a scenario „Abgestimmt“ asks nothing about main's comments", async () => {
    const { sets, routes } = recording();
    const { user } = await render({
      url: "/r/scenario%2Ferp-2027/process/angebot",
      role: "keyuser",
      routes: counts(() => json(200, { open: { "process:angebot": 3 } }), routes),
    });
    await user.click(await chipOf("Entwurf"));
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    await holds(() => sets.length === 1);
    expect(document.querySelector("[data-review-status-confirm]")).toBeNull();
  });

  test("comments written since the page loaded count, and unread counts ask too", async () => {
    let reads = 0;
    const { sets, routes } = recording();
    const { user } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes: counts(() => {
        reads += 1;
        return json(200, { open: reads === 1 ? {} : { "process:angebot": 2 } });
      }, routes),
    });
    await user.click(await chipOf("Entwurf"));
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    const question = await screen.findByRole("alert");
    expect(question.textContent).toContain("2 offene Kommentare – trotzdem abstimmen?");
    expect(sets).toEqual([]);
  });

  test("counts that cannot be read ask before „Abgestimmt“", async () => {
    const { sets, routes } = recording();
    const { user } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes: counts(() => json(500, { code: "internal" }), routes),
    });
    await user.click(await chipOf("Entwurf"));
    await user.click(await screen.findByRole("menuitemradio", { name: "Abgestimmt" }));
    const question = await screen.findByRole("alert");
    expect(question.textContent).toContain("Offene Kommentare konnten nicht gelesen werden");
    expect(sets).toEqual([]);
  });

  test("an answer that nothing changed refreshes the ref and offers no „Rückgängig“", async () => {
    const { routes } = recording();
    const unchanged = (request: ApiRequest): Response | undefined =>
      request.method === "POST" && request.url.endsWith("/review-status")
        ? json(200, {
            ref: "main",
            commit: null,
            parent: NEW,
            old: "in_review",
            new: "in_review",
          } satisfies SetProcessReviewStatusResponse)
        : routes(request);
    const { user, queryClient } = await render({
      url: "/r/main/process/angebot",
      role: "keyuser",
      routes: unchanged,
    });
    const invalidated: unknown[] = [];
    const invalidate = queryClient.invalidateQueries.bind(queryClient);
    queryClient.invalidateQueries = ((filters) => {
      invalidated.push(filters?.queryKey);
      return invalidate(filters);
    }) as typeof queryClient.invalidateQueries;
    await user.click(await chipOf("Entwurf"));
    await user.click(await screen.findByRole("menuitemradio", { name: "In Abstimmung" }));
    const line = await shown(() =>
      document.querySelector("[data-review-status-line]")?.textContent?.includes("gesetzt")
        ? document.querySelector("[data-review-status-line]")
        : null,
    );
    expect(line.textContent).toContain("Status auf „In Abstimmung“ gesetzt.");
    expect(within(line as HTMLElement).queryByRole("button", { name: "Rückgängig" })).toBeNull();
    expect(invalidated).toContainEqual(["refs"]);
  });

  test("an own propertyScale review_status leaves the chip read-only", async () => {
    const scaled = new Map(FILES);
    scaled.set("catalog/scales.c4v", 'propertyScale review_status "neu", "draft", "geprueft"\n');
    const result = await compile(scaled);
    const app = await renderApp({
      url: "/r/main/process/angebot",
      session: session({ role: "expert", departments: [] }),
      workspace: { result, files: scaled, commit: COMMIT },
    });
    await shown(() => screen.queryByRole("heading", { level: 1 }));
    const chip = await shown(() => document.querySelector("[data-review-status]"));
    expect(chip.tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: /Status ändern/ })).toBeNull();
    app.unmount();
  });
});

describe("„Statusverlauf“ cut by the server (#424)", () => {
  test("no entry of a cut history never reads „noch nicht geändert“", async () => {
    const cut = (request: ApiRequest): Response | undefined =>
      request.method === "GET" && request.url.endsWith("/review-history")
        ? json(200, { process: "process:angebot", entries: [], complete: false })
        : undefined;
    await render({ url: "/r/main/process/angebot", role: "viewer", routes: cut });
    const section = await shown(() => document.querySelector("[data-review-history]"));
    await shown(() => (section.textContent?.includes("nicht aufgeführt") ? section : null));
    expect(section.textContent).not.toContain("wurde noch nicht geändert");
  });
});

describe("the process list", () => {
  test("each card names its status; the filter lists one status, kept in the address", async () => {
    const { user, router } = await render({ url: "/r/main/process", role: "viewer" });
    const vertrieb = await screen.findByRole("region", { name: "Vertrieb" });
    expect(within(vertrieb).getByRole("link", { name: /Angebot/ }).textContent).toContain(
      "Entwurf",
    );
    const logistik = screen.getByRole("region", { name: "Logistik" });
    expect(within(logistik).getByRole("link", { name: /Versand/ }).textContent).toContain(
      "ohne Status",
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Abgestimmt");
    await holds(() => router.state.location.search.status === "approved");
    const filtered = await screen.findByRole("region", { name: "Vertrieb" });
    expect(within(filtered).queryByRole("link", { name: /Angebot/ })).toBeNull();
    expect(within(filtered).getByRole("link", { name: /Auftrag erfassen/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Logistik" })).toBeNull();
  });
});

describe("the process map's toolbar (#463)", () => {
  test("row 1: badge, then hints, „Einfärben nach“ and „Legende“ at the right; row 2: the chips", async () => {
    const { user, queryClient } = await render({ url: "/r/main/process", role: "keyuser" });
    const select = await shown(() =>
      document.querySelector<HTMLSelectElement>("[data-process-map-color] select"),
    );
    // A colouring gives the map a legend, and with it „Legende“.
    await user.selectOptions(select, "Status");
    await viewsSettled(queryClient);
    const map = screen.getByRole("region", { name: "Prozesslandkarte" });
    const end = map.querySelector<HTMLElement>("[data-toolbar-end]");
    const below = map.querySelector<HTMLElement>("[data-toolbar-below]");
    if (end === null || below === null) throw new Error("toolbar rows missing");
    // The display options and „Legende“ in one right-aligned group, in this order.
    const parts = [
      end.querySelector("[data-process-map-hints]"),
      end.querySelector("[data-process-map-color]"),
      await within(end).findByRole("button", { name: "Legende" }),
    ];
    expect(parts.every((part) => part !== null)).toBe(true);
    for (const [index, part] of parts.slice(1).entries())
      expect(
        (parts[index] as Element).compareDocumentPosition(part as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    // The badge starts row 1, before the group; the chips have row 2 to themselves.
    const badge = map.querySelector("[data-maturity-badge]");
    expect(badge).not.toBeNull();
    expect(
      (badge as Element).compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(below).getByRole("button", { name: "Alle" })).toBeTruthy();
    expect(below.querySelector("[data-process-map-hints], [data-process-map-color]")).toBeNull();
    expect(end.querySelector("[data-process-map-filters]")).toBeNull();
  });
});

describe("the process map's „Einfärben nach“", () => {
  test("Status colours the cards, the legend names the values, the choice is remembered", async () => {
    const { user, queryClient } = await render({ url: "/r/main/process", role: "viewer" });
    const select = await shown(() =>
      document.querySelector<HTMLSelectElement>("[data-process-map-color] select"),
    );
    expect(select.value).toBe("standard");
    await user.selectOptions(select, "Status");
    expect(localStorage.getItem("c4v.processMap.colorBy")).toBe("reviewStatus");
    await viewsSettled(queryClient);
    const approved = await shown(() =>
      document.querySelector<HTMLElement>('[data-process-card][data-palette="green"]'),
    );
    expect(approved.textContent).toContain("Auftrag erfassen");
    expect(document.querySelector('[data-process-card][data-palette="blue"]')).not.toBeNull();
    // The header's facts name the approved processes.
    expect(document.body.textContent).toContain("davon 1 abgestimmt");
  });
});
