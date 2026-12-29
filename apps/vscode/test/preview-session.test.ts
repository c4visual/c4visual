// What the preview shows and when it asks again, on fake language servers: the view
// of the declaration at the cursor, kept outside every declaration and while the newest compile
// lacks it; the pin keeping its declaration wherever the cursor goes, also across compiles; only
// the newest answers counting; the collapsed groups kept per declaration. The real
// server's `c4v/view` is in language-server.test.ts.
import { describe, expect, test, vi } from "vitest";
import type { PreviewState } from "../src/preview-messages";
import { type CursorPosition, PreviewSession, type PreviewSource } from "../src/preview-session";
import type { PreviewGraph } from "../src/protocol";

/**
 * A view answer for `key` in compile `version` (only what the session reads): a landscape with
 * the groups `group:a` and `group:b`, which can collapse, and `group:focus`, which cannot; those
 * of `collapsed` drawn collapsed.
 */
function viewOf(key: string, version = 1, collapsed: readonly string[] = []): PreviewGraph {
  const group = (id: string) => ({
    id,
    ...(id === "group:focus" ? {} : { collapsible: true }),
    ...(collapsed.includes(id) ? { collapsed: { counts: [] } } : {}),
  });
  return {
    version,
    target: {
      key: key as PreviewGraph["target"]["key"],
      view: "systemContext",
      request: {
        type: "landscape",
        level: "L2",
        grouping: "department",
        audience: "expert",
        filters: {},
        ref: "checkout",
      },
      selection: key,
    },
    graph: {
      nodes: [],
      edges: [],
      groups: ["group:a", "group:b", "group:focus"].map(group),
    } as unknown as PreviewGraph["graph"],
    facts: {},
  };
}

/** A language server whose declarations are by line and whose views are by key and version. */
function fakeSource(declarations: Record<number, string>) {
  let version = 1;
  const missing = new Set<string>();
  const asked: string[] = [];
  /** The `collapsed` of every view request, in order (`-` for none). */
  const collapsedAsked: string[] = [];
  const source: PreviewSource = {
    async declarationAt(position: CursorPosition) {
      return declarations[position.line];
    },
    async view(key: string, collapsed?: readonly string[]) {
      asked.push(key);
      collapsedAsked.push(collapsed === undefined ? "-" : collapsed.join(","));
      return missing.has(key) ? null : viewOf(key, version, collapsed);
    },
  };
  return {
    source,
    asked,
    collapsedAsked,
    compile(change?: { readonly drop?: string; readonly restore?: string }) {
      version += 1;
      if (change?.drop !== undefined) missing.add(change.drop);
      if (change?.restore !== undefined) missing.delete(change.restore);
    },
  };
}

const at = (line: number): CursorPosition => ({
  uri: "file:///c%3A/repo/a.c4v",
  line,
  character: 2,
});

function session() {
  const published: PreviewState[] = [];
  const preview = new PreviewSession((state) => published.push(state));
  const shown = () => published.at(-1);
  return { preview, published, shown };
}

describe("the preview session", () => {
  test("shows the view of the declaration at the cursor and keeps it between declarations", async () => {
    const server = fakeSource({ 1: "element:crm", 5: "element:erp" });
    const { preview, shown } = session();
    expect(preview.state).toEqual({ pinned: false });

    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    expect(shown()?.view?.target.key).toBe("element:crm");
    expect(shown()?.pinned).toBe(false);

    // Between declarations (no answer) and in a file of no checkout: the last view stays.
    const before = server.asked.length;
    await preview.cursorMoved(server.source, at(3), "systems.c4v");
    await preview.cursorMoved(undefined, at(1), "notes.c4v");
    expect(server.asked.length).toBe(before);
    expect(preview.state.view?.target.key).toBe("element:crm");

    await preview.cursorMoved(server.source, at(5), "systems.c4v");
    expect(shown()?.view?.target.key).toBe("element:erp");
  });

  test("a compile asks again; while it lacks the declaration the last view stays", async () => {
    const server = fakeSource({ 1: "element:crm" });
    const { preview, shown } = session();
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    expect(shown()?.view?.version).toBe(1);

    server.compile();
    await preview.modelChanged(server.source);
    expect(shown()?.view?.version).toBe(2);

    // `element:crm` is being renamed: the newest compile lacks it.
    server.compile({ drop: "element:crm" });
    await preview.modelChanged(server.source);
    expect(preview.state.view?.version).toBe(2);

    // Another server's compile changes nothing here.
    const other = fakeSource({});
    const asked = server.asked.length;
    await preview.modelChanged(other.source);
    expect(server.asked.length).toBe(asked);
  });

  test("a pin keeps its declaration while the cursor moves on, also across compiles", async () => {
    const server = fakeSource({ 1: "element:crm", 5: "element:erp" });
    const { preview, shown } = session();
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    await preview.togglePin();
    expect(shown()).toMatchObject({ pinned: true, cursorFile: "systems.c4v" });
    expect(shown()?.view?.target.key).toBe("element:crm");

    await preview.cursorMoved(server.source, at(5), "vertrieb.c4v");
    expect(shown()).toMatchObject({ pinned: true, cursorFile: "vertrieb.c4v" });
    expect(shown()?.view?.target.key).toBe("element:crm");

    server.compile();
    await preview.modelChanged(server.source);
    expect(shown()?.view).toMatchObject({ version: 2, target: { key: "element:crm" } });

    // Unpinned, the preview follows the cursor's last declaration.
    await preview.togglePin();
    expect(shown()?.pinned).toBe(false);
    expect(shown()?.view?.target.key).toBe("element:erp");
  });

  test("nothing to pin before the first view", async () => {
    const { preview, published } = session();
    await preview.togglePin();
    expect(published).toEqual([]);
    expect(preview.state.pinned).toBe(false);
  });

  test("only the newest answers count", async () => {
    let release: (() => void) | undefined;
    const slow: PreviewSource = {
      declarationAt: () =>
        new Promise<string>((resolve) => {
          release = () => resolve("element:old");
        }),
      view: async (key) => viewOf(key),
    };
    const fast = fakeSource({ 1: "element:new" });
    const { preview } = session();
    const first = preview.cursorMoved(slow, at(1), "a.c4v");
    await preview.cursorMoved(fast.source, at(1), "a.c4v");
    release?.();
    await first;
    expect(preview.state.view?.target.key).toBe("element:new");
  });

  test("a view still on its way when the pin changes or its server stops is dropped", async () => {
    // A server whose views wait until the test lets them through.
    const pending: (() => void)[] = [];
    const slowSource = (declarations: Record<number, string>): PreviewSource => ({
      declarationAt: async (position) => declarations[position.line],
      view: (key) =>
        new Promise((resolve) => {
          pending.push(() => resolve(viewOf(key)));
        }),
    });
    const releaseAll = () => {
      for (const release of pending.splice(0)) release();
    };
    /** Waits until the view request is on its way. */
    const viewAsked = () => vi.waitFor(() => expect(pending.length).toBe(1));

    // Pinned while the cursor's next view is on its way: the pinned view stays.
    const server = slowSource({ 1: "element:crm", 5: "element:erp" });
    const { preview, shown } = session();
    const first = preview.cursorMoved(server, at(1), "systems.c4v");
    await viewAsked();
    releaseAll();
    await first;
    const moved = preview.cursorMoved(server, at(5), "systems.c4v");
    await viewAsked();
    await preview.togglePin();
    releaseAll();
    await moved;
    expect(shown()).toMatchObject({ pinned: true, view: { target: { key: "element:crm" } } });

    // The server stops while a view is on its way: the view never ties the stopped server.
    const stopping = slowSource({ 1: "element:erp" });
    const other = session();
    const asked = other.preview.cursorMoved(stopping, at(1), "systems.c4v");
    await viewAsked();
    other.preview.forget(stopping);
    releaseAll();
    await asked;
    expect(other.preview.state.view).toBeUndefined();
    await other.preview.togglePin();
    expect(other.preview.state.pinned).toBe(false);
  });

  test("a stopped server's declarations are forgotten", async () => {
    const server = fakeSource({ 1: "element:crm" });
    const { preview, shown } = session();
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    await preview.togglePin();
    preview.forget(server.source);
    expect(shown()?.pinned).toBe(false);
    // The view stays on screen until the next declaration.
    expect(shown()?.view?.target.key).toBe("element:crm");
    const asked = server.asked.length;
    await preview.modelChanged(server.source);
    expect(server.asked.length).toBe(asked);
  });

  test("after a restart, Anheften never pins the stopped server", async () => {
    const stopped = fakeSource({ 1: "element:crm" });
    const { preview, shown } = session();
    await preview.cursorMoved(stopped.source, at(1), "systems.c4v");
    preview.forget(stopped.source);
    // The old view is still on screen; pinning it before the cursor moves pins nothing.
    await preview.togglePin();
    expect(shown()?.pinned).toBe(false);
    expect(shown()?.view?.target.key).toBe("element:crm");

    // The cursor's new server shows the declaration again: Anheften pins it there, and the new
    // server's compiles refresh the pinned view.
    const restarted = fakeSource({ 1: "element:crm" });
    await preview.cursorMoved(restarted.source, at(1), "systems.c4v");
    await preview.togglePin();
    expect(shown()?.pinned).toBe(true);
    restarted.compile();
    await preview.modelChanged(restarted.source);
    expect(shown()?.view?.version).toBe(2);
    expect(shown()?.pinned).toBe(true);
    const asked = stopped.asked.length;
    await preview.modelChanged(stopped.source);
    expect(stopped.asked.length).toBe(asked);
  });

  test("a chevron collapses or expands a group of the shown view and asks for it again", async () => {
    const server = fakeSource({ 1: "element:crm" });
    const { preview, shown } = session();
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    expect(server.collapsedAsked).toEqual(["-"]);

    await preview.toggleGroup("element:crm", "group:b");
    expect(server.collapsedAsked.at(-1)).toBe("group:b");
    expect(shown()?.view?.graph.groups.map((group) => group.collapsed !== undefined)).toEqual([
      false,
      true,
      false,
    ]);
    // A second group joins the first, sorted; pressed again, a group expands.
    await preview.toggleGroup("element:crm", "group:a");
    expect(server.collapsedAsked.at(-1)).toBe("group:a,group:b");
    await preview.toggleGroup("element:crm", "group:b");
    expect(server.collapsedAsked.at(-1)).toBe("group:a");
    await preview.toggleGroup("element:crm", "group:a");
    expect(server.collapsedAsked.at(-1)).toBe("-");
  });

  test("two chevrons pressed before the first answer both count", async () => {
    const collapsedAsked: string[] = [];
    const pending: (() => void)[] = [];
    let late = false;
    const server: PreviewSource = {
      declarationAt: async () => "element:crm",
      view: (key, collapsed) => {
        collapsedAsked.push(collapsed === undefined ? "-" : collapsed.join(","));
        const answer = viewOf(key, 1, collapsed);
        if (!late) return Promise.resolve(answer);
        return new Promise((resolve) => pending.push(() => resolve(answer)));
      },
    };
    const { preview, shown } = session();
    await preview.cursorMoved(server, at(1), "systems.c4v");
    late = true;

    // Both presses start from the groups asked for, not from the graph still on screen.
    const first = preview.toggleGroup("element:crm", "group:a");
    const second = preview.toggleGroup("element:crm", "group:b");
    for (const release of pending) release();
    await Promise.all([first, second]);
    expect(collapsedAsked).toEqual(["-", "group:a", "group:a,group:b"]);
    expect(shown()?.view?.graph.groups.map((group) => group.collapsed !== undefined)).toEqual([
      true,
      true,
      false,
    ]);

    // The same chevron twice before an answer collapses and expands again.
    pending.length = 0;
    const third = preview.toggleGroup("element:crm", "group:a");
    const fourth = preview.toggleGroup("element:crm", "group:a");
    for (const release of pending) release();
    await Promise.all([third, fourth]);
    expect(collapsedAsked.slice(3)).toEqual(["group:b", "group:a,group:b"]);
  });

  test("the collapsed groups stay with their declaration, across compiles and cursor moves", async () => {
    const server = fakeSource({ 1: "element:crm", 5: "element:erp" });
    const { preview } = session();
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    await preview.toggleGroup("element:crm", "group:a");

    server.compile();
    await preview.modelChanged(server.source);
    expect(server.collapsedAsked.at(-1)).toBe("group:a");
    expect(preview.state.view?.version).toBe(2);

    // Another declaration has its own groups, expanded until its chevrons are pressed.
    await preview.cursorMoved(server.source, at(5), "systems.c4v");
    expect(server.asked.at(-1)).toBe("element:erp");
    expect(server.collapsedAsked.at(-1)).toBe("-");
    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    expect(server.collapsedAsked.at(-1)).toBe("group:a");

    // Pinned, the pinned declaration's groups toggle.
    await preview.togglePin();
    await preview.toggleGroup("element:crm", "group:b");
    expect(server.collapsedAsked.at(-1)).toBe("group:a,group:b");
    expect(preview.state).toMatchObject({ pinned: true, view: { target: { key: "element:crm" } } });
  });

  test("two checkouts with the same declaration remember their own groups until forgotten", async () => {
    const first = fakeSource({ 1: "element:crm" });
    const second = fakeSource({ 1: "element:crm" });
    const { preview } = session();
    await preview.cursorMoved(first.source, at(1), "first/catalog.c4v");
    await preview.toggleGroup("element:crm", "group:a");
    await preview.cursorMoved(second.source, at(1), "second/catalog.c4v");
    expect(second.collapsedAsked.at(-1)).toBe("-");
    await preview.toggleGroup("element:crm", "group:b");
    await preview.cursorMoved(first.source, at(1), "first/catalog.c4v");
    expect(first.collapsedAsked.at(-1)).toBe("group:a");
    preview.forget(first.source);
    await preview.cursorMoved(first.source, at(1), "first/catalog.c4v");
    expect(first.collapsedAsked.at(-1)).toBe("-");
    await preview.cursorMoved(second.source, at(1), "second/catalog.c4v");
    expect(second.collapsedAsked.at(-1)).toBe("group:b");
  });

  test("a chevron of another view or a group that cannot collapse asks nothing", async () => {
    const server = fakeSource({ 1: "element:crm" });
    const { preview, published } = session();
    await preview.toggleGroup("element:crm", "group:a");
    expect(server.asked).toEqual([]);

    await preview.cursorMoved(server.source, at(1), "systems.c4v");
    const states = published.length;
    await preview.toggleGroup("element:erp", "group:a");
    await preview.toggleGroup("element:crm", "group:focus");
    await preview.toggleGroup("element:crm", "group:none");
    expect(server.asked).toEqual(["element:crm"]);
    expect(published.length).toBe(states);
  });
});

test("a server that stops while it is asked about the cursor does not come back, one of another checkout does", async () => {
  /** A server that says what stands at the cursor only when the test lets it. */
  const slow = (key: string) => {
    let release = () => {};
    const answer = new Promise<string>((resolve) => {
      release = () => resolve(key);
    });
    const view = vi.fn(async () => viewOf(key));
    return { source: { declarationAt: () => answer, view }, view, release };
  };
  const { preview } = session();
  const stopped = slow("element:erp");
  const moving = preview.cursorMoved(stopped.source, at(1), "a.c4v");
  preview.forget(stopped.source);
  stopped.release();
  await moving;
  expect(stopped.view).not.toHaveBeenCalled();
  expect(preview.state).toEqual({ pinned: false, cursorFile: "a.c4v" });

  // The cursor is in another checkout by the time the first one stops.
  const first = slow("element:erp");
  const second = slow("element:crm");
  const before = preview.cursorMoved(first.source, at(1), "a.c4v");
  const now = preview.cursorMoved(second.source, at(1), "b.c4v");
  preview.forget(first.source);
  first.release();
  second.release();
  await Promise.all([before, now]);
  expect(first.view).not.toHaveBeenCalled();
  expect(preview.state.view?.target.key).toBe("element:crm");
});
