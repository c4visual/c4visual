// "Beispielunternehmen laden": the empty
// landscape's action for admins of a repository without refs, its 520px confirm dialog, the load
// and the refusals as the dialog's error note. The server side (`POST /api/v1/admin/demo`) is
// in apps/server/test/demo.test.ts; the load against compose.yaml is the E2E
// (apps/web/e2e/demo/demo-load.spec.ts).

import type { RefInfo } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { demoMayHaveWritten, demoProblem, offersDemo } from "../src/features/demo/demo-load";
import { ApiRequestError } from "../src/lib/api";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import {
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  type MockWorkspace,
  REFS,
  type RenderAppOptions,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { viewsSettled } from "./settle";

const EMPTY = "Für diesen Stand gibt es noch kein Modell. Ein Experte kann die Architekturdateien";

/** The refs after the load, as the route answers them. */
const LOADED: RefInfo[] = [
  refInfo("main", "main"),
  refInfo("scenario/soll-2027", "scenario"),
  refInfo("snapshot/ist-2026-q3", "snapshot"),
];

const ADMIN = session({ role: "admin" });

/**
 * An empty install whose `POST /api/v1/admin/demo` answers `answer`; after a 201 the ref list and
 * every ref's model are the loaded ones. The fixture reads `refs` and `workspace` per request, so
 * they are getters: pass the object itself to `renderApp`, never a spread copy.
 */
function emptyInstall(
  answer: () => Response,
  options: Omit<RenderAppOptions, "refs" | "workspace" | "routes"> & {
    readonly loaded?: MockWorkspace;
  } = {},
): RenderAppOptions {
  const { loaded, ...rest } = options;
  let done = false;
  return {
    session: ADMIN,
    ...rest,
    get refs(): readonly RefInfo[] {
      return done ? LOADED : [];
    },
    get workspace(): MockWorkspace | "ref_not_found" {
      return done && loaded !== undefined ? loaded : "ref_not_found";
    },
    routes: (request: { readonly method: string; readonly url: string }) => {
      if (request.method !== "POST" || request.url !== "/api/v1/admin/demo") return undefined;
      const response = answer();
      done = response.status === 201;
      return response;
    },
  };
}

function refused(reason: string): Response {
  return json(409, { code: "conflict", message: "refused", details: { reason } });
}

/** Clicks the dialog's button, which waits until the languages to choose from are known. */
async function confirm(
  user: { click(of: Element): Promise<void> },
  dialog: HTMLElement,
  name: string,
) {
  const button = within(dialog).getByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(button.disabled).toBe(false));
  await user.click(button);
}

const demoButton = () => screen.queryByRole("button", { name: "Beispielunternehmen laden" });

describe("the rules", () => {
  test("offered to admins while the ref list is known and empty", () => {
    expect(offersDemo("admin", [])).toBe(true);
    expect(offersDemo("admin", REFS)).toBe(false);
    expect(offersDemo("admin", undefined)).toBe(false);
    for (const role of ["viewer", "keyuser", "expert", null, undefined] as const) {
      expect(offersDemo(role, []), String(role)).toBe(false);
    }
  });

  test("the error note: the two refusals, the role, else a failed step", () => {
    const conflict = (reason: string) =>
      new ApiRequestError("conflict", 409, "refused", { reason });
    expect(demoProblem(conflict("not-empty"))).toBe("explore.demo.errors.notEmpty");
    expect(demoProblem(conflict("mirror-configured"))).toBe("explore.demo.errors.mirrorConfigured");
    expect(demoProblem(new ApiRequestError("forbidden", 403, "no"))).toBe(
      "explore.demo.errors.forbidden",
    );
    // A conflict without the refusal details is no refusal.
    expect(demoProblem(new ApiRequestError("conflict", 409, "x"))).toBe(
      "explore.demo.errors.failed",
    );
    for (const code of ["ref_changed", "compile_errors", "network_error"] as const) {
      expect(demoProblem(new ApiRequestError(code, 409, code)), code).toBe(
        "explore.demo.errors.failed",
      );
    }
    expect(demoProblem(new ApiRequestError("picture_store_full", 409, "x"))).toBe(
      "explore.demo.errors.picturesFull",
    );
    expect(demoProblem(new Error("boom"))).toBe("explore.demo.errors.failed");
    // Only a failed step may have written something.
    expect(demoMayHaveWritten(conflict("not-empty"))).toBe(false);
    expect(demoMayHaveWritten(new ApiRequestError("forbidden", 403, "no"))).toBe(false);
    expect(demoMayHaveWritten(new ApiRequestError("ref_changed", 409, "x"))).toBe(true);
  });
});

describe("the empty landscape", () => {
  test("an admin of an empty install gets the button under the unchanged text", async () => {
    await renderApp(emptyInstall(() => json(201, { refs: LOADED })));
    const text = await screen.findByText(new RegExp(EMPTY));
    // The text is the one everyone sees (Management mode adds the switch hint).
    expect(text.textContent).toBe(
      `${EMPTY} hochladen. Zum Hochladen wechseln Sie oben in den Modus Key-User oder Expert.`,
    );
    const button = await screen.findByRole("button", { name: "Beispielunternehmen laden" });
    // A secondary button below the text, not inside it.
    expect(text.contains(button)).toBe(false);
    expect(button.className).toContain("bg-surface");
  });

  test("others see the text unchanged and no button", async () => {
    for (const role of ["viewer", "keyuser", "expert"] as const) {
      const app = await renderApp({
        session: session({ role }),
        refs: [],
        workspace: "ref_not_found",
      });
      await screen.findByText(new RegExp(EMPTY));
      await waitFor(() => expect(apiCalls(app.fetchMock)).toContain("GET /api/v1/refs"));
      expect(demoButton(), role).toBeNull();
      app.unmount();
    }
  });

  test("no button once the repository has refs", async () => {
    const app = await renderApp({ session: ADMIN, workspace: "ref_not_found" });
    await screen.findByText(new RegExp(EMPTY));
    await waitFor(() => expect(apiCalls(app.fetchMock)).toContain("GET /api/v1/refs"));
    expect(demoButton()).toBeNull();
  });

  test("only the landscape offers it", async () => {
    await renderApp({
      url: "/r/main/capabilities",
      session: ADMIN,
      refs: [],
      workspace: "ref_not_found",
    });
    await screen.findByText(new RegExp(EMPTY));
    expect(demoButton()).toBeNull();
  });
});

describe("the dialog", () => {
  test("says what is loaded; Laden loads it and shows the landscape", async () => {
    // A small system context: its few nodes are laid out fast (landscape.test.ts).
    const url = "/r/main/landscape?level=L2&focus=element%3Acad";
    const loaded = {
      result: await compiledExample(),
      files: EXAMPLE_FILES,
      commit: EXAMPLE_COMMIT,
    };
    const { user, fetchMock, queryClient, router } = await renderApp(
      emptyInstall(() => json(201, { refs: LOADED }), { url, loaded }),
    );
    await user.click(await screen.findByRole("button", { name: "Beispielunternehmen laden" }));
    const dialog = screen.getByRole("dialog", { name: "Beispielunternehmen laden?" });
    expect(dialog.className).toContain("w-[520px]");
    expect(
      within(dialog).getByText(
        "Lädt Muster Antriebstechnik mit einem Snapshot und einem Szenario.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Für Testinstallationen. Die Daten bleiben dauerhaft in der Historie; neu beginnen geht nur mit neuen Volumes.",
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("alert")).toBeNull();

    await confirm(user, dialog, "Laden");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(apiCalls(fetchMock).filter((call) => call === "POST /api/v1/admin/demo")).toHaveLength(
      1,
    );
    // The landscape of main, the URL kept; the model read again.
    expect(currentPath(router)).toBe("/r/main/landscape");
    await viewsSettled(queryClient);
    await waitFor(() =>
      expect(document.querySelector('.react-flow__node[data-id="element:cad"]')).not.toBeNull(),
    );
    expect(screen.queryByText(new RegExp(EMPTY))).toBeNull();
    expect(demoButton()).toBeNull();
  });

  test("from another ref's comparison it lands on main's landscape without it", async () => {
    const { user, router } = await renderApp(
      emptyInstall(() => json(201, { refs: LOADED }), {
        url: "/r/scenario%2Fx/landscape?compare=main",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Beispielunternehmen laden" }));
    const dialog = screen.getByRole("dialog", { name: "Beispielunternehmen laden?" });
    await confirm(user, dialog, "Laden");
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/landscape"));
    expect(router.state.location.search).toEqual({});
  });

  test("Wird geladen … while the load runs; closing waits for it", async () => {
    let release: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const { user } = await renderApp({
      url: "/r/scenario%2Fx/landscape",
      session: ADMIN,
      refs: [],
      workspace: "ref_not_found",
      routes: (request) =>
        request.method === "POST" && request.url === "/api/v1/admin/demo" ? pending : undefined,
    });
    await user.click(await screen.findByRole("button", { name: "Beispielunternehmen laden" }));
    const dialog = screen.getByRole("dialog", { name: "Beispielunternehmen laden?" });
    await confirm(user, dialog, "Laden");
    const loading = await within(dialog).findByRole("button", { name: "Wird geladen …" });
    expect((loading as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(dialog).getByRole("button", { name: "Abbrechen" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Beispielunternehmen laden?" })).toBeTruthy();
    release(apiErrorResponse(409, "ref_changed"));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Das Beispielunternehmen ließ sich nicht vollständig laden. Was bis dahin geladen war, " +
        "bleibt in der Historie; Einzelheiten stehen im Protokoll des Servers.",
    );
    expect(within(dialog).getByRole("button", { name: "Laden" })).toBeTruthy();
  });

  test.each([
    [
      "not-empty",
      "Das Beispielunternehmen lässt sich nur in eine leere Installation laden. Dieses Repository enthält schon Daten.",
    ],
    [
      "mirror-configured",
      "Das Beispielunternehmen lässt sich nicht laden, solange eine Spiegelung eingerichtet ist: Sie würde es in das Git der Firma übertragen.",
    ],
  ])("a refusal (%s) is the dialog's error note", async (reason, note) => {
    const { user, router } = await renderApp(emptyInstall(() => refused(reason)));
    await user.click(await screen.findByRole("button", { name: "Beispielunternehmen laden" }));
    const dialog = screen.getByRole("dialog", { name: "Beispielunternehmen laden?" });
    await confirm(user, dialog, "Laden");
    expect((await within(dialog).findByRole("alert")).textContent).toBe(note);
    expect(currentPath(router)).toBe("/r/main/landscape");
    // Abbrechen closes it; the empty landscape stays.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(new RegExp(EMPTY))).toBeTruthy();
  });

  /** An install whose demo company exists in `languages`, with the bodies of the loads it was asked for. */
  const withLanguages = (languages: () => Response, options: { locale?: "de" | "en" } = {}) => {
    const bodies: unknown[] = [];
    const fixture = {
      url: "/r/main/landscape",
      session: ADMIN,
      refs: [],
      workspace: "ref_not_found" as const,
      ...options,
      routes: (request: { method: string; url: string; body?: unknown }) => {
        if (request.url !== "/api/v1/admin/demo") return undefined;
        if (request.method === "GET") return languages();
        bodies.push(request.body);
        return refused("language");
      },
    };
    return { bodies, fixture };
  };
  const both = () => json(200, { languages: ["de", "en"] });

  test.each([
    ["de", "Beispielunternehmen laden", "Laden", "Deutsch", "Englisch"],
    ["en", "Load the demo company", "Load", "English", "German"],
  ] as const)(
    "with two languages it asks for one; the interface's (%s) is chosen beforehand",
    async (locale, action, load, own, other) => {
      const { bodies, fixture } = withLanguages(both, { locale });
      const { user } = await renderApp(fixture);
      await user.click(await screen.findByRole("button", { name: action }));
      const dialog = screen.getByRole("dialog");
      const radio = (name: string) => within(dialog).getByRole<HTMLInputElement>("radio", { name });
      await within(dialog).findByRole("radio", { name: own });
      expect([radio(own).checked, radio(other).checked]).toEqual([true, false]);
      await confirm(user, dialog, load);
      // A demo company that lost the language meanwhile, as after another image: a sentence, and the choice stays.
      expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Sprache|language/);
      await user.click(radio(other));
      await confirm(user, dialog, load);
      await waitFor(() => expect(bodies).toHaveLength(2));
      const code = locale === "de" ? ["de", "en"] : ["en", "de"];
      expect(bodies).toEqual(code.map((language) => ({ language })));
    },
  );

  test("with one language it asks nothing and names that one, whatever the interface speaks", async () => {
    const { bodies, fixture } = withLanguages(() => json(200, { languages: ["de"] }), {
      locale: "en",
    });
    const { user } = await renderApp(fixture);
    await user.click(await screen.findByRole("button", { name: "Load the demo company" }));
    const dialog = screen.getByRole("dialog");
    await confirm(user, dialog, "Load");
    await waitFor(() => expect(bodies).toEqual([{ language: "de" }]));
    expect(within(dialog).queryByRole("radio")).toBeNull();
  });

  test("a language that is not offered any more is not chosen any more", async () => {
    let languages = ["de", "en"];
    const { bodies, fixture } = withLanguages(() => json(200, { languages }));
    const { user } = await renderApp(fixture);
    await user.click(await screen.findByRole("button", { name: "Beispielunternehmen laden" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("radio", { name: "Englisch" }));
    languages = ["de"];
    await confirm(user, dialog, "Laden");
    // The refusal reads the languages again.
    await waitFor(() => expect(within(dialog).queryByRole("radio")).toBeNull());
    await confirm(user, dialog, "Laden");
    await waitFor(() => expect(bodies).toEqual([{ language: "en" }, { language: "de" }]));
  });

  test.each([
    ["an answer that is none", () => apiErrorResponse(503, "service_unavailable")],
    [
      "no answer in time",
      // As `fetch` once its signal has run out.
      () =>
        new Promise<Response>((_, reject) => {
          setTimeout(() => reject(new DOMException("late", "TimeoutError")), 50);
        }),
    ],
  ])(
    "%s: it says that German is loaded, and loads as before there was a choice",
    async (_, answer) => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      onTestFinished(() => timeout.mockRestore());
      const { bodies, fixture } = withLanguages(answer as () => Response, { locale: "en" });
      const { user } = await renderApp(fixture);
      await user.click(await screen.findByRole("button", { name: "Load the demo company" }));
      const dialog = screen.getByRole("dialog");
      expect((await within(dialog).findByRole("status")).textContent).toBe(
        "The languages it exists in could not be read. The demo company is loaded in German.",
      );
      await confirm(user, dialog, "Load");
      await waitFor(() => expect(bodies).toEqual([undefined]));
      expect(timeout).toHaveBeenCalledWith(5000);
    },
  );

  test("in English", async () => {
    const { user } = await renderApp(
      emptyInstall(() => apiErrorResponse(403, "forbidden"), { locale: "en" }),
    );
    await user.click(await screen.findByRole("button", { name: "Load the demo company" }));
    const dialog = screen.getByRole("dialog", { name: "Load the demo company?" });
    expect(
      within(dialog).getByText("Loads Muster Antriebstechnik with a snapshot and a scenario."),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "For test installs. The data stays in the history for good; starting over needs new volumes.",
      ),
    ).toBeTruthy();
    await confirm(user, dialog, "Load");
    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "Only admins can load the demo company.",
    );
  });
});
