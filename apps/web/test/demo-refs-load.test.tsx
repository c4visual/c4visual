// The demo beside real data (ADR-0035): the ref switcher's admin action "Beispielunternehmen
// daneben laden", its 520px confirm dialog, the load and the refusal, and the read-only demo refs
// under "Demo". The server side (`POST /api/v1/admin/demo-refs`) is apps/server/test/demo-refs.test.ts.

import type { RefInfo } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { demoRefsProblem, offersDemoRefs } from "../src/features/demo/demo-refs-load";
import { editorAccess } from "../src/features/editor/access";
import { ApiRequestError } from "../src/lib/api";
import {
  apiCalls,
  currentPath,
  json,
  REFS,
  type RenderAppOptions,
  refInfo,
  renderApp,
  session,
} from "./helpers";

const DEMO: RefInfo[] = [
  refInfo("demo/ist-2026-q3", "demo"),
  refInfo("demo/main", "demo"),
  refInfo("demo/soll-2027", "demo"),
];

const ADMIN = session({ role: "admin" });

/**
 * The company's refs; `POST /api/v1/admin/demo-refs` answers `answer`, and after a 201 the ref
 * list holds the demo too. `refs` is a getter: pass the object itself to `renderApp`.
 */
function install(
  answer: () => Response,
  options: Omit<RenderAppOptions, "refs" | "routes"> = {},
): RenderAppOptions {
  let done = false;
  return {
    session: ADMIN,
    workspace: "ref_not_found",
    ...options,
    get refs(): readonly RefInfo[] {
      return done ? [...REFS, ...DEMO] : REFS;
    },
    routes: (request: { readonly method: string; readonly url: string }) => {
      if (request.method !== "POST" || request.url !== "/api/v1/admin/demo-refs") return undefined;
      const response = answer();
      done = response.status === 201;
      return response;
    },
  };
}

async function openSwitcher(user: Awaited<ReturnType<typeof renderApp>>["user"]) {
  const trigger = await screen.findByRole("button", { name: /^Stand: / });
  await user.click(trigger);
  return screen.findByRole("dialog", { name: "Stand wählen" });
}

describe("the rules", () => {
  test("offered to admins while the ref list is known, not empty and without a demo ref", () => {
    expect(offersDemoRefs("admin", REFS)).toBe(true);
    expect(offersDemoRefs("admin", [])).toBe(false);
    expect(offersDemoRefs("admin", undefined)).toBe(false);
    expect(offersDemoRefs("admin", [...REFS, ...DEMO])).toBe(false);
    for (const role of ["viewer", "keyuser", "expert", null, undefined] as const) {
      expect(offersDemoRefs(role, REFS), String(role)).toBe(false);
    }
  });

  test("the error note: the refusal, the role, else failed", () => {
    expect(
      demoRefsProblem(new ApiRequestError("conflict", 409, "x", { reason: "demo-present" })),
    ).toBe("explore.demo.beside.errors.present");
    expect(demoRefsProblem(new ApiRequestError("conflict", 409, "x", { reason: "empty" }))).toBe(
      "explore.demo.beside.errors.empty",
    );
    expect(demoRefsProblem(new ApiRequestError("forbidden", 403, "no"))).toBe(
      "explore.demo.beside.errors.forbidden",
    );
    expect(demoRefsProblem(new ApiRequestError("conflict", 409, "x"))).toBe(
      "explore.demo.beside.errors.failed",
    );
    expect(demoRefsProblem(new ApiRequestError("picture_store_full", 409, "x"))).toBe(
      "explore.demo.errors.picturesFull",
    );
    expect(demoRefsProblem(new Error("boom"))).toBe("explore.demo.beside.errors.failed");
  });

  test("the editor opens a demo ref read-only, with its own reason", () => {
    expect(editorAccess("admin", "demo/main")).toEqual({ writable: false, reason: "demo" });
    expect(editorAccess("admin", "snapshot/ist-2026-q4")).toEqual({
      writable: false,
      reason: "snapshot",
    });
  });
});

describe("the ref switcher", () => {
  test("lists the demo refs last, under Demo, without row actions", async () => {
    const { user } = await renderApp({
      session: session({ role: "expert" }),
      workspace: "ref_not_found",
      refs: [...REFS, ...DEMO],
      url: "/r/demo%2Fmain/landscape",
    });
    expect(
      await screen.findByRole("button", { name: "Stand: demo/main · Demo (schreibgeschützt)" }),
    ).toBeTruthy();
    const popover = await openSwitcher(user);
    await within(popover).findByText("Demo");
    expect([...popover.querySelectorAll(".uppercase")].map((label) => label.textContent)).toEqual([
      "Ist-Stand",
      "Szenarien",
      "Snapshots",
      "Demo",
    ]);
    for (const ref of DEMO) {
      const row = within(popover).getByRole("button", { name: new RegExp(`^${ref.name} `) });
      // Only the row's own button: no "Archivieren", no "Als Vorschlag für main".
      expect(within(row.parentElement as HTMLElement).getAllByRole("button")).toHaveLength(1);
    }
    // An expert gets no load action; no snapshot of a demo ref.
    expect(
      within(popover).queryByRole("button", { name: "Beispielunternehmen daneben laden" }),
    ).toBeNull();
    expect(within(popover).queryByRole("button", { name: "Snapshot anlegen" })).toBeNull();
  });

  test("an admin loads the demo beside the company's refs and lands on demo/main", async () => {
    const { user, fetchMock, router } = await renderApp(
      install(() => json(201, { refs: [...REFS, ...DEMO] })),
    );
    const popover = await openSwitcher(user);
    await user.click(
      within(popover).getByRole("button", { name: "Beispielunternehmen daneben laden" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Beispielunternehmen daneben laden?",
    });
    expect(dialog.className).toContain("w-[520px]");
    expect(
      within(dialog).getByText(
        "Lädt Muster Antriebstechnik schreibgeschützt neben Ihre Daten: demo/main, demo/ist-2026-q3 und demo/soll-2027.",
      ),
    ).toBeTruthy();
    const load = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Laden" });
    await waitFor(() => expect(load.disabled).toBe(false));
    await user.click(load);
    await waitFor(() => expect(currentPath(router)).toBe("/r/demo%2Fmain/landscape"));
    expect(
      apiCalls(fetchMock).filter((call) => call === "POST /api/v1/admin/demo-refs"),
    ).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "Beispielunternehmen daneben laden?" })).toBeNull();
    // Loaded once: the action is gone.
    const again = await openSwitcher(user);
    await within(again).findByText("Demo");
    expect(
      within(again).queryByRole("button", { name: "Beispielunternehmen daneben laden" }),
    ).toBeNull();
  });

  test("a comparison picked on the ref shown stays behind: demo/main opens without it", async () => {
    const { user, router } = await renderApp(
      install(() => json(201, { refs: [...REFS, ...DEMO] }), {
        url: "/r/main/landscape?compare=snapshot%2Fist-2026-q4",
      }),
    );
    const popover = await openSwitcher(user);
    await user.click(
      within(popover).getByRole("button", { name: "Beispielunternehmen daneben laden" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Beispielunternehmen daneben laden?",
    });
    const load = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Laden" });
    await waitFor(() => expect(load.disabled).toBe(false));
    await user.click(load);
    await waitFor(() => expect(currentPath(router)).toBe("/r/demo%2Fmain/landscape"));
    expect(router.state.location.search).toEqual({});
  });

  test("a refusal is the dialog's error note; the dialog stays", async () => {
    const { user } = await renderApp(
      install(
        () =>
          json(409, { code: "conflict", message: "loaded", details: { reason: "demo-present" } }),
        { locale: "en" },
      ),
    );
    const trigger = await screen.findByRole("button", { name: /^Version: / });
    await user.click(trigger);
    const popover = await screen.findByRole("dialog", { name: "Choose a ref" });
    await user.click(
      within(popover).getByRole("button", { name: "Load the demo company alongside" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Load the demo company alongside?" });
    await user.click(within(dialog).getByRole("button", { name: "Load" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "The demo company is loaded already: find it under “Demo” in the ref switcher.",
    );
  });

  test("it asks for the language, too, and sends the chosen one (#1027)", async () => {
    const bodies: unknown[] = [];
    const { user } = await renderApp({
      session: ADMIN,
      refs: REFS,
      workspace: "ref_not_found",
      routes: (request) => {
        if (request.url === "/api/v1/admin/demo") return json(200, { languages: ["de", "en"] });
        if (request.url !== "/api/v1/admin/demo-refs") return undefined;
        bodies.push(request.body);
        return json(409, { code: "conflict", message: "no", details: { reason: "language" } });
      },
    });
    const popover = await openSwitcher(user);
    await user.click(
      within(popover).getByRole("button", { name: "Beispielunternehmen daneben laden" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Beispielunternehmen daneben laden?",
    });
    await user.click(await within(dialog).findByRole("radio", { name: "Englisch" }));
    await user.click(within(dialog).getByRole("button", { name: "Laden" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Dieses Beispielunternehmen gibt es in der gewählten Sprache nicht oder nicht vollständig. Es wurde nichts geladen.",
    );
    expect(bodies).toEqual([{ language: "en" }]);
  });
});
