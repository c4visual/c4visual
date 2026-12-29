// The process editor page (/r/$ref/process/$id/edit) with the bpmn-js surfaces stubbed: the
// modeler and the viewer record their props (bpmn-js needs SVG layout that jsdom lacks;
// diagram-ui tests both). The entry in the journey header, who edits on which ref, the deep link,
// unsaved changes with Verwerfen and the leave prompt, the menu setting, the source rule that the journey
// never imports the modeler, and no hard-coded strings. What follows the working copy's compile
// (the badges, a task's findings in the panel) is awaited with `workingCopySettled`, not with
// `waitFor`'s one second: in jsdom the compile runs on the main thread.
import type { Audience, Session } from "@c4visual/api-contract";
import { type BpmnModelerChange, type BpmnViewProps, READABLE_ZOOM } from "@c4visual/diagram-ui";
import { compile } from "@c4visual/engine";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { Process } from "@c4visual/model";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import {
  type EditedProcess,
  keyuserMayChange,
  processEditAccess,
  processEditPaths,
} from "../src/features/process-edit/access";
import { hasDiagramInterchange } from "../src/features/process-edit/diagram-interchange";
import { parseProcessEditSearch } from "../src/features/process-edit/process-edit-search";
import { APP_VERSION } from "../src/lib/version";
import { saveAudience } from "../src/preferences/audience";
import { dialogButton, discardConfirmed, discardDialog } from "./discard";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { apiCalls, currentPath, json, REFS, refInfo, renderApp, session } from "./helpers";
import { CODE_NAMES } from "./marked-i18n";
import { modeler, modelerMounted, modelerSurface, resetModeler } from "./modeler-stub";
import { clickWhenReady } from "./pointer";
import { page, proposal } from "./proposal-fixtures";
import { queriesSettled } from "./settle";
import { workingCopySettled } from "./working-copy-probe";

const surfaces = vi.hoisted(() => ({ viewer: undefined as BpmnViewProps | undefined }));

vi.mock("@c4visual/diagram-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@c4visual/diagram-ui")>()),
  BpmnView: (props: BpmnViewProps) => {
    surfaces.viewer = props;
    return <figure data-testid="bpmn-view" aria-label={props.label} />;
  },
  // Like the real view: a handle, and one onChange after mounting (the import, not dirty).
  BpmnModelerView: (await import("./modeler-stub")).StubModeler,
}));

// Counts what the page sends to its working copy, so a test waits for its answers.
vi.mock("../src/features/working-copy/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/working-copy/client")>();
  const { trackWorkingCopy } = await import("./working-copy-probe");
  return {
    ...actual,
    createWorkingCopyClient: (...args: Parameters<typeof actual.createWorkingCopyClient>) =>
      trackWorkingCopy(actual.createWorkingCopyClient(...args)),
  };
});

const BPMN_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";
const VERTRIEB_KEYUSER = session({ role: "keyuser", departments: ["org:vertrieb"] });

async function workspace() {
  return { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT };
}

function reset() {
  resetModeler();
  surfaces.viewer = undefined;
}

async function openEditor(
  options: { url?: string; session?: Session } & Parameters<typeof renderApp>[0] = {},
) {
  reset();
  const app = await renderApp({
    url: "/r/main/process/o2c/edit",
    session: VERTRIEB_KEYUSER,
    workspace: await workspace(),
    ...options,
  });
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Order-to-Cash/),
  );
  return app;
}

function draw(dirty = true) {
  const change: BpmnModelerChange = { dirty, flowNodeIds: [], laneIds: [] };
  act(() => modeler().onChange?.(change));
}

function saveBar(): HTMLElement {
  return screen.getByRole("region", { name: "Ungespeicherte Änderungen" });
}

function note(): HTMLElement | undefined {
  return screen
    .queryAllByRole("status")
    .find((element) => element.textContent?.includes("Nur lesen."));
}

// --- access -------------------------------------------------------------------------------------

// Only the provenance's file matters to the access rule.
const O2C: EditedProcess = {
  department: "org:vertrieb",
  provenance: { file: "departments/vertrieb/vertrieb.c4v" } as Process["provenance"],
  bpmnFile: BPMN_FILE,
};

describe("who edits a process", () => {
  test.each([
    ["viewer", [], "main", { writable: false, reason: "viewer" }],
    ["keyuser", ["org:vertrieb"], "main", { writable: true }],
    ["keyuser", ["org:einkauf", "org:vertrieb"], "scenario/erp-2027", { writable: true }],
    ["keyuser", ["org:einkauf"], "main", { writable: false, reason: "department" }],
    ["keyuser", ["org:vertrieb"], "snapshot/ist-2026-q4", { writable: false, reason: "snapshot" }],
    ["keyuser", ["org:einkauf"], "snapshot/ist-2026-q4", { writable: false, reason: "department" }],
    ["expert", [], "main", { writable: true }],
    ["admin", [], "proposal/3", { writable: true }],
    ["expert", [], "snapshot/ist-2026-q4", { writable: false, reason: "snapshot" }],
    ["admin", [], EXAMPLE_COMMIT, { writable: false, reason: "commit" }],
  ] as const)("%s %j at %s", (role, departments, ref, expected) => {
    expect(processEditAccess(session({ role, departments: [...departments] }), ref, O2C)).toEqual(
      expected,
    );
  });

  test("on a proposal ref a keyuser edits only their own proposal (ADR-0023)", () => {
    const keyuser = session({ role: "keyuser", departments: ["org:vertrieb"] });
    const own = keyuser.user.id;
    expect(processEditAccess(keyuser, "proposal/12", O2C, own)).toEqual({ writable: true });
    for (const author of ["someone-else", null, undefined]) {
      expect(processEditAccess(keyuser, "proposal/12", O2C, author)).toEqual({
        writable: false,
        reason: "proposal",
      });
    }
    // The department rule comes first; experts and admins add to any proposal.
    expect(
      processEditAccess(
        session({ role: "keyuser", departments: ["org:einkauf"] }),
        "proposal/12",
        O2C,
        "x",
      ),
    ).toEqual({ writable: false, reason: "department" });
    expect(processEditAccess(session({ role: "expert" }), "proposal/12", O2C, null)).toEqual({
      writable: true,
    });
    // Not a proposal ref: the author does not matter.
    expect(processEditAccess(keyuser, "main", O2C, null)).toEqual({ writable: true });
  });

  test("a keyuser's own interview proposal reads: Experts amend it (ADR-0017)", () => {
    const keyuser = session({ role: "keyuser", departments: ["org:vertrieb"] });
    // `useProposalAuthor` gives no author for the user's own interview proposal.
    expect(processEditAccess(keyuser, "proposal/12", O2C, null, true)).toEqual({
      writable: false,
      reason: "interview",
    });
    // The department rule still comes first; experts and admins amend it.
    expect(
      processEditAccess(
        session({ role: "keyuser", departments: ["org:einkauf"] }),
        "proposal/12",
        O2C,
        null,
        true,
      ),
    ).toEqual({ writable: false, reason: "department" });
    expect(processEditAccess(session({ role: "expert" }), "proposal/12", O2C, null, true)).toEqual({
      writable: true,
    });
  });

  test("users without a role (interview invitees) and without a session read", () => {
    expect(processEditAccess(session({ role: null }), "main", O2C)).toEqual({
      writable: false,
      reason: "viewer",
    });
    expect(processEditAccess(undefined, "main", O2C)).toEqual({
      writable: false,
      reason: "viewer",
    });
  });

  test("the keyuser's path rule mirrors the server's: every file in their departments' folders", () => {
    expect(processEditPaths(O2C)).toEqual(["departments/vertrieb/vertrieb.c4v", BPMN_FILE]);
    expect(keyuserMayChange(["org:vertrieb"], BPMN_FILE)).toBe(true);
    // Whole path segments: einkauf_alt is not einkauf.
    expect(keyuserMayChange(["org:einkauf"], "departments/einkauf_alt/einkauf.c4v")).toBe(false);
    expect(keyuserMayChange(["org:vertrieb"], "catalog/systems.c4v")).toBe(false);
    // A process drawn in another department's folder is not the keyuser's alone.
    const foreign = { ...O2C, bpmnFile: "departments/einkauf/processes/o2c.bpmn" };
    expect(processEditAccess(VERTRIEB_KEYUSER, "main", foreign)).toEqual({
      writable: false,
      reason: "department",
    });
  });

  test("the search keeps a task id and drops anything else", () => {
    expect(parseProcessEditSearch({ task: "Task_Auftrag" })).toEqual({ task: "Task_Auftrag" });
    expect(parseProcessEditSearch({ task: "" })).toEqual({ task: undefined });
    expect(parseProcessEditSearch({ task: 12 })).toEqual({ task: undefined });
    expect(parseProcessEditSearch({})).toEqual({ task: undefined });
  });
});

// --- entry --------------------------------------------------------------------------------------

describe("the journey header's entry", () => {
  /**
   * The journey of Order-to-Cash at `url` for `sessionValue`, in `audience` (default: the role's
   * mode; an admin starts in Management mode, which shows no edit entries).
   */
  async function entry(sessionValue: Session, url = "/r/main/process/o2c", audience?: Audience) {
    if (audience !== undefined) saveAudience(sessionValue.user.id, audience);
    const rendered = await renderApp({ url, session: sessionValue, workspace: await workspace() });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Order-to-Cash/),
    );
    return { ...rendered, link: screen.queryByRole("link", { name: "BPMN bearbeiten" }) };
  }

  test.each([
    ["the department's keyuser", VERTRIEB_KEYUSER, "/r/main/process/o2c", undefined],
    ["an expert", session({ role: "expert" }), "/r/scenario%2Ferp-2027/process/o2c", undefined],
    [
      "an admin in Expert mode",
      session({ role: "admin" }),
      "/r/proposal%2F12/process/o2c",
      "expert",
    ],
    ["an admin in Key-User mode", session({ role: "admin" }), "/r/main/process/o2c", "keyuser"],
  ] as const)("%s gets 'BPMN bearbeiten'", async (_, user, url, audience) => {
    const { link } = await entry(user, url, audience);
    expect(link?.getAttribute("href")).toBe(`${url}/edit`);
  });

  // Management mode carries no edit entries, whatever the role, as in "Prüfung".
  test.each([
    ["an admin (Management is the admin's default)", session({ role: "admin" }), undefined],
    ["an expert", session({ role: "expert" }), "management"],
    ["the department's keyuser", VERTRIEB_KEYUSER, "management"],
  ] as const)("%s in Management mode gets none", async (_, user, audience) => {
    expect((await entry(user, "/r/main/process/o2c", audience)).link).toBeNull();
  });

  test("on a proposal ref the keyuser's own proposal gets it, their interview proposal none", async () => {
    // ADR-0017: Experts amend an interview proposal, also the self-started KeyUser's.
    const url = "/r/proposal%2F12/process/o2c";
    for (const origin of ["form", "interview"] as const) {
      const rendered = await renderApp({
        url,
        session: VERTRIEB_KEYUSER,
        workspace: await workspace(),
        routes: (request) =>
          request.url.startsWith("/api/v1/proposals?")
            ? json(200, page([proposal(12, { origin, createdBy: VERTRIEB_KEYUSER.user })]))
            : undefined,
      });
      await waitFor(() =>
        expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Order-to-Cash/),
      );
      if (origin === "form") {
        const link = await screen.findByRole("link", { name: "BPMN bearbeiten" });
        expect(link.getAttribute("href")).toBe(`${url}/edit`);
      } else {
        // The own proposals have answered: the entry would show by now.
        await queriesSettled(rendered.queryClient);
        expect(screen.queryByRole("link", { name: "BPMN bearbeiten" })).toBeNull();
      }
      rendered.unmount();
    }
  });

  test("switching from Management to Key-User mode shows the entry, and back hides it", async () => {
    const { user } = await entry(session({ role: "admin" }));
    const modes = screen.getByRole("group", { name: "Ansichtsmodus" });

    await user.click(within(modes).getByRole("button", { name: "Key-User" }));
    expect(await screen.findByRole("link", { name: "BPMN bearbeiten" })).toBeTruthy();
    await user.click(within(modes).getByRole("button", { name: "Management" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "BPMN bearbeiten" })).toBeNull());
  });

  test.each([
    ["a viewer", session({ role: "viewer" }), "/r/main/process/o2c"],
    ["another department's keyuser", session({ role: "keyuser", departments: ["org:einkauf"] })],
    [
      "an expert on a snapshot",
      session({ role: "expert" }),
      "/r/snapshot%2Fist-2026-q4/process/o2c",
    ],
    ["an admin on a commit id", session({ role: "admin" }), `/r/${EXAMPLE_COMMIT}/process/o2c`],
  ])("%s gets none", async (_, user, url = "/r/main/process/o2c") => {
    expect((await entry(user, url, "expert")).link).toBeNull();
  });

  test("a process without BPMN gets none", async () => {
    saveAudience("u-dirk", "expert");
    await renderApp({
      url: "/r/main/process/p2p",
      session: session({ role: "admin" }),
      workspace: await workspace(),
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Procure-to-Pay/),
    );
    expect(screen.queryByRole("link", { name: "BPMN bearbeiten" })).toBeNull();
  });

  test("opens the editor page", async () => {
    const { user, router } = await renderApp({
      url: "/r/main/process/o2c",
      session: VERTRIEB_KEYUSER,
      workspace: await workspace(),
    });
    reset();
    await user.click(await screen.findByRole("link", { name: "BPMN bearbeiten" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process/o2c/edit"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Order-to-Cash bearbeiten");
  });
});

// --- page ---------------------------------------------------------------------------------------

describe("editor page", () => {
  test("the keyuser of the department gets the header, the save bar and the modeler with the badges", async () => {
    await openEditor();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Order-to-Cash bearbeiten");
    // The browser tab reads as the heading.
    await waitFor(() => expect(document.title).toBe("Order-to-Cash bearbeiten · C4visual"));
    const header = screen.getByRole("heading", { level: 1 }).parentElement;
    expect(header?.textContent).toContain("Prozesse · Vertrieb");
    await waitFor(() =>
      expect(header?.textContent).toContain("Arbeitskopie von main, geladen auf Stand 1111111"),
    );
    expect(screen.getByRole("link", { name: "Zur Journey" }).getAttribute("href")).toBe(
      "/r/main/process/o2c",
    );
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(within(saveBar()).getByRole("button", { name: "Verwerfen" })).toHaveProperty(
      "disabled",
      true,
    );

    await modelerMounted();
    expect(modeler().xml).toBe(EXAMPLE_FILES.get(BPMN_FILE));
    expect(modeler().exporterVersion).toBe(APP_VERSION);
    // The first fit starts no smaller than the canvas's readable zoom.
    expect(modeler().minFitZoom).toBe(READABLE_ZOOM);
    expect(modeler().label).toBe("Diagramm Order-to-Cash, bearbeitbar");
    expect(modeler().selection).toBeNull();
    // The badges follow the working copy's compile.
    await workingCopySettled();
    expect(modeler().tasks?.Task_Auftrag?.systems).toEqual([{ label: "ERP · Vertrieb" }]);
    expect(modeler().tasks?.Task_Auftrag?.findings?.[0]?.code).toBe("C4V-PR-003");
    expect(surfaces.viewer).toBeUndefined();

    const panel = screen.getByRole("complementary", { name: "Verknüpfung" });
    expect(panel.textContent).toContain("Order-to-Cash");
    expect(panel.textContent).toContain("6 Aufgaben · 6 verknüpft");
    expect(panel.textContent).toContain(
      "Wählen Sie eine Aufgabe, um System und Daten zu verknüpfen.",
    );
  });

  test("the Diagramm panel's chip is OK when every task is linked", async () => {
    await openEditor();
    const panel = screen.getByRole("region", { name: "Diagramm" });
    const chip = within(panel).getByText("6 von 6 Aufgaben verknüpft");
    expect(chip.getAttribute("data-tone")).toBe("ok");
    // The OK chip is text only (ProcessEdit designs).
    expect(chip.querySelector("svg")).toBeNull();
  });

  test("the Diagramm panel's chip counts the unlinked tasks", async () => {
    const result = await compiledExample();
    const bpmnCoverage = result.bpmnCoverage.map((entry) =>
      entry.process === "process:o2c"
        ? { ...entry, mapped: entry.mapped.slice(2), unmapped: entry.mapped.slice(0, 2) }
        : entry,
    );
    await openEditor({
      workspace: { ...(await workspace()), result: { ...result, bpmnCoverage } },
    });
    const panel = screen.getByRole("region", { name: "Diagramm" });
    const chip = within(panel).getByText("2 nicht verknüpft");
    expect(chip.getAttribute("data-tone")).toBe("info");
    // The 12px info-circle icon comes before the text, in the chip's text colour (ProcessEdit
    // designs, light and dark: `currentColor` of `text-info-text`), and is decorative.
    const icon = chip.firstChild as Element | null;
    expect(icon?.nodeName.toLowerCase()).toBe("svg");
    expect(icon?.getAttribute("data-severity-icon")).toBe("info");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.getAttribute("stroke")).toBe("currentColor");
    expect(icon?.getAttribute("class")).toContain("size-3");
    expect(chip.className).toContain("text-info-text");
    expect(chip.className).toContain("inline-flex");
    expect(chip.className).toContain("items-center");
    expect(chip.className).toContain("gap-1.5");
  });

  test("the Diagramm panel's zoom controls zoom and fit through the modeler's handle", async () => {
    const { user } = await openEditor();
    await modelerMounted();
    const panel = screen.getByRole("region", { name: "Diagramm" });
    const zoomOut = within(panel).getByRole("button", { name: "Verkleinern" });
    const zoomIn = within(panel).getByRole("button", { name: "Vergrößern" });
    const fit = within(panel).getByRole("button", { name: "Einpassen" });
    expect(zoomOut.getAttribute("title")).toBe("Verkleinern");
    expect(zoomIn.getAttribute("title")).toBe("Vergrößern");
    // Design order: the chip beside the title, then −, the zoom, + and "Einpassen" on the right.
    const header = panel.firstElementChild as HTMLElement;
    // The zoom appears with the modeler's first report, after its mount.
    await waitFor(() =>
      expect(header.textContent).toBe("Diagramm6 von 6 Aufgaben verknüpft100 %Einpassen"),
    );
    await waitFor(() => expect(zoomIn).toHaveProperty("disabled", false));

    await user.click(zoomIn);
    expect(modelerSurface.zoomSteps).toEqual([1]);
    expect(header.textContent).toContain("125 %");
    await user.click(zoomOut);
    await user.click(zoomOut);
    expect(modelerSurface.zoomSteps).toEqual([1, -1, -1]);
    expect(header.textContent).toContain("80 %");
    // The wheel or the keyboard on the canvas: the view reports the new zoom.
    act(() => modeler().onZoomChange?.(2.345));
    expect(header.textContent).toContain("235 %");
    modelerSurface.fitZoom = 0.66;
    await user.click(fit);
    expect(modelerSurface.fits).toBe(1);
    expect(header.textContent).toContain("66 %");
  });

  test("the zoom controls in English", async () => {
    await openEditor({ locale: "en" });
    await modelerMounted();
    const panel = screen.getByRole("region", { name: "Diagram" });
    for (const name of ["Zoom out", "Zoom in", "Fit"]) {
      expect(within(panel).getByRole("button", { name })).toBeDefined();
    }
    await waitFor(() => expect(panel.textContent).toContain("100 %"));
  });

  test("?task= selects the task, scrolls to it and shows its links", async () => {
    await openEditor({ url: "/r/main/process/o2c/edit?task=Task_Auftrag" });

    await modelerMounted();
    expect(modeler().selection).toBe("Task_Auftrag");
    await waitFor(() => expect(modelerSurface.scrolled).toEqual(["Task_Auftrag"]));
    const panel = screen.getByRole("complementary", { name: "Verknüpfung" });
    // The task's links and findings, once the working copy has compiled.
    await workingCopySettled();
    expect(panel.textContent).toContain("Auftrag erfassen");
    expect(panel.textContent).toContain("ERP · Vertrieb");
    expect(panel.textContent).toContain("Medienbruch");

    // Selecting on the canvas moves the panel along; clearing shows the process again.
    act(() => modeler().onSelect?.("Task_Angebot"));
    expect(modeler().selection).toBe("Task_Angebot");
    expect(panel.textContent).toContain("Angebot erstellen");
    act(() => modeler().onSelect?.(null));
    expect(panel.textContent).toContain("6 Aufgaben · 6 verknüpft");
  });

  test("?task= follows the selection, never asks to leave, and a remount restores it", async () => {
    const { router, unmount } = await openEditor();
    await modelerMounted();
    const entries = router.history.length;
    // Unsaved: a search-only change still leaves the page where it is, without the prompt.
    draw();

    act(() => modeler().onSelect?.("Task_Angebot"));
    await waitFor(() => expect(router.state.location.search).toEqual({ task: "Task_Angebot" }));
    expect(modeler().selection).toBe("Task_Angebot");
    act(() => modeler().onSelect?.(null));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(modeler().selection).toBeNull();
    act(() => modeler().onSelect?.("Task_Auftrag"));
    await waitFor(() => expect(router.state.location.search).toEqual({ task: "Task_Auftrag" }));
    expect(modeler().selection).toBe("Task_Auftrag");
    // Replaced, not pushed; the page's own URL writes neither scroll nor ask.
    expect(router.history.length).toBe(entries);
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    expect(modelerSurface.scrolled).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");

    // A reload (a fresh app at the URL) selects the task again and scrolls to it.
    const href = router.state.location.href;
    expect(href).toBe("/r/main/process/o2c/edit?task=Task_Auftrag");
    unmount();
    await openEditor({ url: href });
    await modelerMounted();
    expect(modeler().selection).toBe("Task_Auftrag");
    await waitFor(() => expect(modelerSurface.scrolled).toEqual(["Task_Auftrag"]));
  });

  test("an outside ?task= after the user's own selections selects and scrolls once; without one the selection stays", async () => {
    const { router } = await openEditor();
    await modelerMounted();
    for (const task of ["Task_Angebot", "Task_Auftrag"]) {
      act(() => modeler().onSelect?.(task));
      await waitFor(() => expect(router.state.location.search).toEqual({ task }));
    }
    expect(modelerSurface.scrolled).toEqual([]);

    await act(() => router.navigate({ to: ".", search: { task: "Task_Versand" } }));
    await waitFor(() => expect(modeler().selection).toBe("Task_Versand"));
    expect(modelerSurface.scrolled).toEqual(["Task_Versand"]);
    // Back to a task the user had chosen before: an outside address too.
    await act(() => router.navigate({ to: ".", search: { task: "Task_Angebot" } }));
    await waitFor(() => expect(modeler().selection).toBe("Task_Angebot"));
    expect(modelerSurface.scrolled).toEqual(["Task_Versand", "Task_Angebot"]);

    await act(() => router.navigate({ to: ".", search: {} }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(modeler().selection).toBe("Task_Angebot");
    expect(modelerSurface.scrolled).toHaveLength(2);
  });

  test("quick selections end on the last one, in the page and in the address, without a scroll", async () => {
    const { router } = await openEditor();
    await modelerMounted();
    act(() => {
      for (const task of ["Task_Angebot", "Task_Auftrag", "Task_Versand"]) {
        modeler().onSelect?.(task);
      }
    });
    await waitFor(() => expect(router.state.location.search).toEqual({ task: "Task_Versand" }));
    await workingCopySettled();
    expect(modeler().selection).toBe("Task_Versand");
    expect(router.state.location.search).toEqual({ task: "Task_Versand" });
    expect(modelerSurface.scrolled).toEqual([]);
  });

  test("the editor follows the menu setting: wide by default, the rail once collapsed, Prozesse active", async () => {
    const { user } = await openEditor();
    const wide = screen.getByRole("navigation", { name: "Hauptnavigation" });
    expect(within(wide).getByRole("link", { name: "Prozesse" }).textContent).toBe("Prozesse");
    await user.click(within(wide).getByRole("button", { name: "Menü einklappen" }));
    expect(localStorage.getItem("c4v.navigation")).toBe("collapsed");

    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });
    const links = within(nav).getAllByRole("link");
    expect(links.every((link) => link.textContent === "")).toBe(true);
    const current = links.filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.getAttribute("aria-label"))).toEqual(["Prozesse"]);
  });

  test("English", async () => {
    await openEditor({ locale: "en" });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Edit Order-to-Cash");
    expect(screen.getByRole("link", { name: "Back to the journey" })).toBeDefined();
    expect(screen.getByRole("region", { name: "Unsaved changes" }).textContent).toContain(
      "No unsaved changes",
    );
    expect(screen.getByRole("region", { name: "Diagram" }).textContent).toContain(
      "6 of 6 tasks linked",
    );
  });

  test("a process its proposal adds gets the neutral 'neu' chip next to the h1", async () => {
    // The ProcessEntry design: only the chip; the design's "noch nicht gespeichert" line is
    // not built, as the editor never opens an unsaved new process.
    const { result } = await workspace();
    const withoutO2c = {
      ...result.model,
      elements: Object.fromEntries(
        Object.entries(result.model.elements).filter(([key]) => key !== "process:o2c"),
      ),
    };
    for (const [target, locale, chip] of [
      ["main", "de", "neu"],
      ["scenario/erp-2027", "en", "new"],
    ] as const) {
      const targetModel = `/api/v1/refs/${encodeURIComponent(target)}/model`;
      const { unmount } = await openEditor({
        url: "/r/proposal%2F12/process/o2c/edit",
        locale,
        refs: [
          ...REFS,
          { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Reklamation" } },
        ],
        routes: (request) => {
          if (request.method !== "GET") return undefined;
          if (request.url.startsWith("/api/v1/proposals?")) {
            return json(
              200,
              page([proposal(12, { origin: "form", target, createdBy: VERTRIEB_KEYUSER.user })]),
            );
          }
          if (request.url === targetModel) {
            return json(200, {
              commit: EXAMPLE_COMMIT,
              model: withoutO2c,
              stepSequences: result.stepSequences,
              bpmnCoverage: result.bpmnCoverage,
            });
          }
          return undefined;
        },
      });
      const heading = screen.getByRole("heading", { level: 1 });
      const shown = await within(heading.parentElement as HTMLElement).findByText(chip);
      // Next to the h1, not in it: the heading's name stays the title.
      expect(heading.nextElementSibling?.contains(shown)).toBe(true);
      expect(heading.contains(shown)).toBe(false);
      expect(shown.getAttribute("data-tone")).toBe("neutral");
      expect(heading.textContent).toBe(
        locale === "de" ? "Order-to-Cash bearbeiten" : "Edit Order-to-Cash",
      );
      expect(heading.parentElement?.textContent).not.toContain("noch nicht gespeichert");
      unmount();
    }
  });

  test("no 'neu' chip on main, on a scenario, or for a process the proposal's target has", async () => {
    for (const url of [
      "/r/main/process/o2c/edit",
      "/r/scenario%2Ferp-2027/process/o2c/edit",
      "/r/proposal%2F12/process/o2c/edit",
    ]) {
      const { queryClient, fetchMock, unmount } = await openEditor({
        url,
        refs: [
          ...REFS,
          { ...refInfo("proposal/12", "proposal"), proposal: { number: 12, title: "Messeleads" } },
        ],
        routes: (request) =>
          request.method === "GET" && request.url.startsWith("/api/v1/proposals?")
            ? json(200, page([proposal(12, { origin: "form", createdBy: VERTRIEB_KEYUSER.user })]))
            : undefined,
      });
      await queriesSettled(queryClient);
      const heading = screen.getByRole("heading", { level: 1 });
      // No new-process chip; the actual subtitle follows the heading and its help link.
      expect(heading.parentElement?.querySelector("[data-tone]")).toBeNull();
      expect(heading.parentElement?.querySelector(":scope > h1 ~ p")?.textContent).toContain(
        "Arbeitskopie von",
      );
      const calls = apiCalls(fetchMock);
      if (url.startsWith("/r/proposal")) {
        // The target's model answered (main has Order-to-Cash): the chip had its answer.
        expect(calls).toContain("GET /api/v1/refs/main/model");
        expect(calls).toContain("GET /api/v1/proposals?limit=100&status=open");
      } else {
        // Only a proposal ref asks for the open proposals.
        expect(calls).not.toContain("GET /api/v1/proposals?limit=100&status=open");
      }
      unmount();
    }
  });

  test("a DSL-only process waits for explicit generation instead of opening an empty template", async () => {
    reset();
    await renderApp({
      url: "/r/main/process/p2p/edit",
      session: session({ role: "admin" }),
      workspace: await workspace(),
    });
    await screen.findByText(/Procure-to-Pay hat noch kein Diagramm\./);
    expect(modelerSurface.modeler).toBeUndefined();
  });
});

describe("read-only", () => {
  test.each([
    ["a viewer", session({ role: "viewer" })],
    ["another department's keyuser", session({ role: "keyuser", departments: ["org:einkauf"] })],
  ])("%s reads, with the note and the way back to the journey", async (_, user) => {
    await openEditor({ session: user });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Order-to-Cash");
    expect(screen.getByRole("heading", { level: 1 }).parentElement?.textContent).toContain(
      "main · nur lesen",
    );
    await waitFor(() => expect(note()).toBeDefined());
    expect(note()?.textContent).toContain(
      "Nur lesen. Prozesse von Vertrieb bearbeiten die Key-User von Vertrieb und die IT.",
    );
    expect(
      within(note() as HTMLElement)
        .getByRole("link", { name: "Zur Journey" })
        .getAttribute("href"),
    ).toBe("/r/main/process/o2c");
    expect(screen.queryByRole("region", { name: "Ungespeicherte Änderungen" })).toBeNull();

    // The viewer instead of the modeler: no palette, no context pad.
    await waitFor(() => expect(surfaces.viewer).toBeDefined());
    expect(modelerSurface.modeler).toBeUndefined();
    expect(surfaces.viewer?.xml).toBe(EXAMPLE_FILES.get(BPMN_FILE));
    // The modeler's zoom controls are the editor's.
    const diagram = screen.getByRole("region", { name: "Diagramm" });
    expect(within(diagram).queryByRole("button", { name: "Vergrößern" })).toBeNull();
    expect(within(diagram).queryByRole("button", { name: "Einpassen" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Verknüpfung" }).textContent).toContain(
      "Wählen Sie eine Aufgabe, um ihre Verknüpfung zu sehen.",
    );
  });

  test("the process that describes a task is a row of its links", async () => {
    const path = "departments/vertrieb/vertrieb.c4v";
    const files = new Map(EXAMPLE_FILES).set(
      path,
      (EXAMPLE_FILES.get(path) ?? "").replace(
        "      writes kundenauftrag\n",
        "      writes kundenauftrag\n      calls ware_annehmen\n",
      ),
    );
    await openEditor({
      url: "/r/main/process/o2c/edit?task=Task_Auftrag",
      session: session({ role: "viewer" }),
      workspace: { result: await compile(files), files, commit: EXAMPLE_COMMIT },
    });
    const links = await screen.findByRole("complementary", { name: "Verknüpfung" });
    const term = await within(links).findByText("Beschrieben in Prozess");
    expect(term.nextElementSibling?.textContent).toBe("Ware annehmen und einlagern");
    expect(within(links).queryByRole("button", { name: /^Beschrieben/ })).toBeNull();
  });

  test("a snapshot reads and offers main; a deep-linked task is highlighted", async () => {
    const { user, router } = await openEditor({
      url: "/r/snapshot%2Fist-2026-q4/process/o2c/edit?task=Task_Auftrag",
      session: session({ role: "expert" }),
    });

    await waitFor(() => expect(note()).toBeDefined());
    expect(note()?.textContent).toContain(
      "Nur lesen. snapshot/ist-2026-q4 ist ein Snapshot. Zum Bearbeiten wechseln Sie zu main oder einem Szenario.",
    );
    await waitFor(() => expect(surfaces.viewer).toBeDefined());
    expect(surfaces.viewer?.highlighted).toEqual(["Task_Auftrag"]);

    reset();
    await user.click(
      within(note() as HTMLElement).getByRole("button", { name: "Zu main wechseln" }),
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process/o2c/edit"));
    // The deep-linked task stays selected at the other ref.
    expect(router.state.location.search).toEqual({ task: "Task_Auftrag" });
    await modelerMounted();
  });

  test("a commit id reads as a fixed commit and offers main", async () => {
    await openEditor({
      url: `/r/${EXAMPLE_COMMIT}/process/o2c/edit`,
      session: session({ role: "admin" }),
    });

    await waitFor(() =>
      expect(note()?.textContent).toBe(
        "Nur lesen. 1111111 ist ein fester Stand (Commit). Zum Bearbeiten wechseln Sie zu main oder einem Szenario.Zu main wechseln",
      ),
    );
    expect(modelerSurface.modeler).toBeUndefined();
  });
});

describe("unsaved changes", () => {
  test("a drawing change shows in the save bar; Verwerfen loads the diagram again", async () => {
    await openEditor();
    await modelerMounted();

    draw();
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");
    const discard = within(saveBar()).getByRole("button", { name: "Verwerfen" });
    expect(discard).toHaveProperty("disabled", false);

    // "Verwerfen" asks first: the modeler remounts, nothing brings the drawing back.
    // "Weiter bearbeiten" and Escape keep it.
    fireEvent.click(discard);
    let dialog = discardDialog();
    expect(dialog.textContent).toContain(
      "Ungespeicherte Änderungen an Order-to-Cash gehen verloren.",
    );
    expect(dialog.textContent).not.toContain("wenn Sie die Seite verlassen");
    fireEvent.click(dialogButton(dialog, "Weiter bearbeiten"));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(modelerSurface.mounts).toBe(1);
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");
    fireEvent.click(discard);
    dialog = discardDialog();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(modelerSurface.mounts).toBe(1);
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");

    discardConfirmed(discard);
    await modelerMounted(2);
    expect(modeler().xml).toBe(EXAMPLE_FILES.get(BPMN_FILE));
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
    expect(within(saveBar()).getByRole("button", { name: "Verwerfen" })).toHaveProperty(
      "disabled",
      true,
    );

    // Undoing to the start is clean again, too (the modeler reports it).
    draw();
    draw(false);
    expect(saveBar().textContent).toContain("Keine ungespeicherten Änderungen");
  });

  test("after a confirmed Verwerfen the canvas takes the focus once the diagram is loaded again, not <body>", async () => {
    await openEditor();
    await modelerMounted();
    draw();
    const discard = within(saveBar()).getByRole("button", { name: "Verwerfen" });
    discard.focus();

    // The new modeler loads bpmn-js and imports the diagram first: when the dialog has closed
    // (Radix returns the focus a task later), its `focusCanvas` still answers false.
    let imported = () => {};
    modelerSurface.importing = new Promise<void>((resolve) => {
      imported = resolve;
    });
    discardConfirmed(discard);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(modelerSurface.mounts).toBe(1);
    expect(discard).toHaveProperty("disabled", true);
    expect(document.activeElement).toBe(document.body);

    // The import is reported: the canvas takes the focus.
    await act(async () => imported());
    await modelerMounted(2);
    expect(document.activeElement).toBe(screen.getByTestId("bpmn-modeler"));

    // A focus the user moved meanwhile stays where it is.
    draw();
    modelerSurface.importing = new Promise<void>((resolve) => {
      imported = resolve;
    });
    discardConfirmed(discard);
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    const toJourney = screen.getByRole("link", { name: "Zur Journey" });
    toJourney.focus();
    await act(async () => imported());
    await modelerMounted(3);
    expect(document.activeElement).toBe(toJourney);

    // After "Weiter bearbeiten" the focus is back on "Verwerfen".
    draw();
    discard.focus();
    fireEvent.click(discard);
    fireEvent.click(dialogButton(discardDialog(), "Weiter bearbeiten"));
    await waitFor(() => expect(document.activeElement).toBe(discard));
  });

  test("leaving asks first: 'Weiter bearbeiten' stays, 'Verwerfen' leaves", async () => {
    const { user, router } = await openEditor();
    // The modeler reports its import (not dirty) once it is mounted, not when it first renders:
    // a drawing reported before that is overwritten, nothing blocks and the link leaves at once
    // (a busy CI runner). So draw after the mount, and leave only once the save bar shows
    // the change: the leave prompt blocks on the same state.
    await modelerMounted();
    draw();
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");
    const nav = screen.getByRole("navigation", { name: "Hauptnavigation" });

    await user.click(within(nav).getByRole("link", { name: "Landschaft" }));
    const dialog = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(dialog.textContent).toContain(
      "Ungespeicherte Änderungen an Order-to-Cash gehen verloren, wenn Sie die Seite verlassen.",
    );
    // The ProcessReview design's footer: a 1px top border over the two buttons.
    const keep = within(dialog).getByRole("button", { name: "Weiter bearbeiten" });
    expect(keep.parentElement?.className).toContain("border-t");
    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(currentPath(router)).toBe("/r/main/process/o2c/edit");
    expect(saveBar().textContent).toContain("Ungespeicherte Änderungen am Diagramm");

    await user.click(within(nav).getByRole("link", { name: "Landschaft" }));
    const discard = within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Verwerfen",
    });
    // The second dialog opens while the first one's layer may still hold the body's
    // `pointer-events: none`: click once the button takes the pointer again (`clickWhenReady` of
    // test/pointer.ts: it ends on the style change, not after a deadline).
    await clickWhenReady(user, discard);
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/landscape"));
  });

  test("without changes, leaving does not ask", async () => {
    const { user, router } = await openEditor();
    await modelerMounted();

    await user.click(screen.getByRole("link", { name: "Zur Journey" }));
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process/o2c"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// --- a .bpmn without diagram interchange ---------------------------------------------------------

/** The example's O2C without its drawing, as some Bizagi exports come. */
function withoutDrawing(xml: string): string {
  return xml.replace(/<bpmndi:BPMNDiagram[\s\S]*<\/bpmndi:BPMNDiagram>/, "");
}

describe("a .bpmn without diagram interchange", () => {
  test("is told apart by its BPMNDiagram and BPMNPlane, under any prefix", () => {
    const xml = EXAMPLE_FILES.get(BPMN_FILE) ?? "";
    expect(hasDiagramInterchange(xml)).toBe(true);
    expect(hasDiagramInterchange(withoutDrawing(xml))).toBe(false);
    expect(
      hasDiagramInterchange(
        '<definitions><BPMNDiagram id="d"><BPMNPlane id="p" bpmnElement="x"/></BPMNDiagram></definitions>',
      ),
    ).toBe(true);
    expect(hasDiagramInterchange('<definitions><di:BPMNDiagram id="d"/></definitions>')).toBe(
      false,
    );
  });

  test("shows a notice instead of the canvas", async () => {
    const files = new Map(EXAMPLE_FILES);
    files.set(BPMN_FILE, withoutDrawing(EXAMPLE_FILES.get(BPMN_FILE) ?? ""));
    await openEditor({ workspace: { ...(await workspace()), files } });

    await waitFor(() =>
      expect(
        screen.getByText(
          "Diese BPMN-Datei enthält keine Zeichnung (keine Diagrammdaten). Sie lässt sich hier nicht anzeigen und nicht zeichnen; ihre Aufgaben lassen sich unten verknüpfen.",
        ),
      ).toBeDefined(),
    );
    expect(modelerSurface.modeler).toBeUndefined();
    expect(surfaces.viewer).toBeUndefined();
    const panel = screen.getByRole("region", { name: "Diagramm" });
    expect(within(panel).queryByRole("button", { name: "Vergrößern" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Einpassen" })).toBeNull();
  });
});

// --- the journey never imports the modeler -------------------------------------------------------

const JOURNEY_SOURCES = {
  ...import.meta.glob<string>("../src/features/process-journey/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>("../src/routes/r.$ref.process.{$id,index}.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

const EDIT_SOURCES = import.meta.glob<string>("../src/features/process-edit/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The dropdown menu's search, which the step-link form imports. */
const SEARCH_SOURCES = import.meta.glob<string>("../src/components/ui/dropdown-menu-search.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The module specifiers a source imports statically (`import … from "x"`, `export … from "x"`). */
function staticImports(source: string): string[] {
  return [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/gms)].map(
    (match) => match[1] ?? "",
  );
}

describe("the journey never imports the modeler", () => {
  test("no journey source names the modeler or imports the editor page", () => {
    const files = Object.keys(JOURNEY_SOURCES);
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const [file, source] of Object.entries(JOURNEY_SOURCES)) {
      expect(source, file).not.toMatch(/BpmnModeler|bpmn-js\/lib\/Modeler|process-modeler/);
      for (const specifier of staticImports(source)) {
        if (specifier.includes("process-edit/")) {
          expect(
            [
              "../process-edit/access",
              "../process-edit/link-options",
              "../process-edit/new-diagram",
              "../process-edit/proposal-author",
              "../process-edit/step-link-form",
            ],
            file,
          ).toContain(specifier);
        }
      }
    }
  });

  test("the modeler loads lazily; access.ts and new-diagram.ts have no diagram code", () => {
    const page = EDIT_SOURCES["../src/features/process-edit/process-edit-page.tsx"] ?? "";
    const editor = EDIT_SOURCES["../src/features/process-edit/process-diagram-editor.tsx"] ?? "";
    expect(editor).toContain('import("./process-modeler")');
    for (const source of [page, editor]) {
      expect(staticImports(source)).not.toContain("./process-modeler");
      for (const specifier of staticImports(source)) {
        if (specifier === "@c4visual/diagram-ui") {
          // Types and the read-only viewer only.
          expect(source).not.toMatch(/import\s*\{[^}]*\bBpmnModelerView\b[^}]*\}\s*from/);
        }
      }
    }
    const access = EDIT_SOURCES["../src/features/process-edit/access.ts"] ?? "";
    expect(staticImports(access).sort()).toEqual([
      "../../lib/refs",
      "@c4visual/api-contract",
      "@c4visual/model",
    ]);
    // The journey's "Diagramm anlegen" reads the new diagram's path: no diagram code either.
    const created = EDIT_SOURCES["../src/features/process-edit/new-diagram.ts"] ?? "";
    expect(staticImports(created).sort()).toEqual(["../views/names", "@c4visual/model"]);
    // The step-link form of a process without BPMN reuses the pickers: no diagram code.
    const options = EDIT_SOURCES["../src/features/process-edit/link-options.ts"] ?? "";
    expect(staticImports(options).sort()).toEqual(["../views/names", "@c4visual/model"]);
    const form = EDIT_SOURCES["../src/features/process-edit/step-link-form.tsx"] ?? "";
    expect(staticImports(form).sort()).toEqual([
      "../../components/ui/dropdown-menu",
      "../../components/ui/dropdown-menu-search",
      "../../lib/utils",
      "../views/names",
      "../views/text",
      "../views/ui/panel",
      "./link-options",
      "@c4visual/model",
      "lucide-react",
      "react",
    ]);
    // The pickers' search is part of the dropdown menu: no diagram code either.
    const search = SEARCH_SOURCES["../src/components/ui/dropdown-menu-search.tsx"] ?? "";
    expect(staticImports(search).sort()).toEqual(["./dropdown-menu", "lucide-react", "react"]);
  });
});

// --- no hard-coded strings ----------------------------------------------------------------------

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: { ...resources.de, ui: mark(resources.de.ui) as LocaleResources["ui"] } },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

/** Company data (names of the example), refs and commits that the page shows as they are. */
const DATA =
  /^(?:process:o2c|·?\s*Vertrieb|Order-to-Cash|Auftrag erfassen|ERP · Vertrieb|Vertriebsinnendienst|Angebot|Kundenstamm|Angebot, Kundenstamm|Kundenauftrag|main|DM|C4visual|1111111|snapshot\/ist-2026-q4)$/;

/**
 * Diagnostic messages do not go through i18next: a finding card's text must be the renderer's
 * message of an example diagnostic (`diagnosticMessage`, as on the journey's cards).
 */
async function findingMessages(): Promise<Set<string>> {
  const { model, diagnostics } = await compiledExample();
  const labels = diagnosticLabels(model, "keyuser");
  return new Set(diagnostics.map((diagnostic) => diagnosticMessage("de", diagnostic, labels)));
}

function unmarkedTexts(root: HTMLElement, messages: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    // A marked text that `<Trans>` split around an element keeps a bracket in each part.
    const marked = text.includes("⟦") || text.includes("⟧");
    const finding =
      (node.parentElement?.closest("[data-code]") !== null && messages.has(text)) ||
      CODE_NAMES.has(text);
    if (/\p{L}/u.test(text) && !marked && !finding && !DATA.test(text)) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value === null || DATA.test(value)) continue;
      if (/\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings", () => {
  test.each([
    [VERTRIEB_KEYUSER, "/r/main/process/o2c/edit?task=Task_Auftrag", "modeler"],
    [session({ role: "viewer" }), "/r/main/process/o2c/edit", "viewer"],
    [session({ role: "expert" }), "/r/snapshot%2Fist-2026-q4/process/o2c/edit", "viewer"],
  ] as const)("%j at %s", async (user, url, surface) => {
    reset();
    await renderApp({ i18n: markedI18n(), workspace: await workspace(), url, session: user });
    if (surface === "modeler") {
      // Drawn after the mount: the import's report would overwrite an earlier drawing.
      await modelerMounted();
      draw();
    } else {
      await waitFor(() => expect(surfaces.viewer).toBeDefined());
    }
    // The deep-linked task's links and its Medienbruch card are in the panel, from the working
    // copy's compile (only the editable page has one).
    if (url.includes("?task=")) {
      await workingCopySettled();
      expect(document.querySelector('[data-code="C4V-PR-003"]')).not.toBeNull();
    }

    expect(unmarkedTexts(document.body, await findingMessages())).toEqual([]);
  });
});
