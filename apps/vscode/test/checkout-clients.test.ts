// The language clients follow the checkout roots without a restart: `CheckoutClients` on a
// stand-in host (no language client, no server process) and `watchCheckoutRoots` on the watchers
// and events of test/vscode-stub.ts.
import { afterEach, describe, expect, test, vi } from "vitest";
import * as vscode from "vscode";
import {
  type CheckoutClientHost,
  CheckoutClients,
  clientAt,
  FOLDER_CREATE_DEBOUNCE_MS,
  type StoppableClient,
  stopLanguageClient,
  watchCheckoutRoots,
} from "../src/checkout-clients";
import { checkoutClientOptions } from "../src/client-options";
import {
  created,
  onDisk,
  statted,
  workspaceFolderListeners,
  workspaceFoldersChanged,
} from "./vscode-stub";

const ROOT = "file:///c%3A/Users/Anna%20Weber/Firma%20Repo";
const uri = (path = "") => vscode.Uri.parse(path === "" ? ROOT : `${ROOT}/${path}`);

afterEach(() => {
  created.length = 0;
  onDisk.clear();
  statted.length = 0;
});

/** Puts folders (`workspace.fs.stat`: a directory) and files on the stand-in's disk. */
function disk(entries: { folders?: readonly string[]; files?: readonly string[] }): void {
  for (const path of entries.folders ?? []) {
    onDisk.set(uri(path).toString(), vscode.FileType.Directory);
  }
  for (const path of entries.files ?? []) onDisk.set(uri(path).toString(), vscode.FileType.File);
}

interface FakeClient {
  readonly id: number;
  readonly root: string;
  /** The nested roots the client was made with, as `checkoutClientOptions` leaves them out. */
  readonly selector: unknown;
}

/** A host whose roots the test sets; it logs every start and stop. */
function fakeHost(roots: string[]) {
  const log: string[] = [];
  const failing = new Set<string>();
  const stopFailing = new Set<string>();
  let next = 0;
  const host: CheckoutClientHost<FakeClient> & {
    roots: string[];
    log: string[];
    failing: Set<string>;
    /** Clients whose stop rejects (a server that took too long to stop). */
    stopFailing: Set<string>;
    lookups: number;
    /** While set, a lookup waits for it. */
    gate: Promise<void> | undefined;
  } = {
    roots,
    log,
    failing,
    stopFailing,
    lookups: 0,
    gate: undefined,
    async findRoots() {
      host.lookups += 1;
      await host.gate;
      return host.roots.map(uri);
    },
    create(root, all) {
      const { options } = checkoutClientOptions(root, "en", all);
      return { id: next++, root: root.toString(), selector: options.documentSelector };
    },
    async start(client) {
      log.push(`start ${name(client)}`);
      if (failing.has(name(client))) throw new Error("server did not start");
    },
    async stop(client) {
      log.push(`stop ${name(client)}`);
      if (stopFailing.has(name(client))) throw new Error("Stopping the server timed out");
    },
  };
  return host;
}

function name(client: FakeClient): string {
  return client.root === ROOT ? "outer" : client.root.slice(ROOT.length + 1);
}

function runningNames(clients: CheckoutClients<FakeClient>): string[] {
  return clients.running.map(({ client }) => name(client));
}

describe("checkout clients", () => {
  test("start a client for a root that appears and stop the one of a root that goes", async () => {
    const host = fakeHost(["a"]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    expect(host.log).toEqual(["start a"]);
    const first = clients.running[0]?.client;

    host.roots = ["a", "b"];
    await clients.refresh();
    expect(host.log).toEqual(["start a", "start b"]);
    expect(runningNames(clients)).toEqual(["a", "b"]);
    // The client of a root that stays is left alone.
    expect(clients.running[0]?.client).toBe(first);

    host.roots = ["b"];
    await clients.refresh();
    expect(host.log).toEqual(["start a", "start b", "stop a"]);
    expect(runningNames(clients)).toEqual(["b"]);

    host.roots = [];
    await clients.refresh();
    expect(host.log.at(-1)).toBe("stop b");
    expect(clients.running).toEqual([]);
  });

  test("give the outer root a new client when its nested roots change", async () => {
    const host = fakeHost([""]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    const before = clients.running[0]?.client;
    expect(before?.selector).toEqual([
      { scheme: "file", language: "c4visual", pattern: { baseUri: ROOT, pattern: "**/*" } },
    ]);

    // A c4visual.json appears in examples/zweite: the outer client stops before its new one starts.
    host.roots = ["", "examples/zweite"];
    await clients.refresh();
    expect(host.log).toEqual(["start outer", "stop outer", "start outer", "start examples/zweite"]);
    const outer = clients.running[0]?.client;
    expect(outer).not.toBe(before);
    expect(outer?.selector).not.toContainEqual(
      expect.objectContaining({ pattern: { baseUri: ROOT, pattern: "**/*" } }),
    );

    // A root inside the nested one is the nested root's business: the outer client stays.
    host.log.length = 0;
    host.roots = ["", "examples/zweite", "examples/zweite/inner"];
    await clients.refresh();
    expect(host.log).toEqual([
      "stop examples/zweite",
      "start examples/zweite",
      "start examples/zweite/inner",
    ]);
    expect(clients.running[0]?.client).toBe(outer);

    // The nested roots go again: the outer client takes their folders back.
    host.log.length = 0;
    host.roots = [""];
    await clients.refresh();
    expect(host.log).toEqual([
      "stop outer",
      "stop examples/zweite",
      "stop examples/zweite/inner",
      "start outer",
    ]);
    expect(clients.running[0]?.client.selector).toEqual(before?.selector);
  });

  test("restart every client on restart", async () => {
    const host = fakeHost(["a", "b"]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    host.log.length = 0;
    await clients.restart();
    expect(host.log).toEqual(["stop a", "stop b", "start a", "start b"]);
  });

  test("run one after the other and share one more run between the requests that wait", async () => {
    const host = fakeHost(["a"]);
    let open = () => {};
    host.gate = new Promise((resolve) => {
      open = resolve;
    });
    const clients = new CheckoutClients(host);
    const first = clients.refresh();
    // Requests before the run begins join it.
    expect(clients.refresh()).toBe(first);
    await vi.waitFor(() => expect(host.lookups).toBe(1));

    // The run looks for the roots: the requests meanwhile share the next run.
    const waiting = [clients.refresh(), clients.refresh(), clients.refresh()];
    expect(waiting[0]).not.toBe(first);
    expect(waiting[1]).toBe(waiting[0]);
    expect(waiting[2]).toBe(waiting[0]);
    host.roots = ["a", "b"];
    host.gate = undefined;
    open();
    await Promise.all([first, ...waiting]);
    expect(host.lookups).toBe(2);
    expect(host.log).toEqual(["start a", "start b"]);
  });

  test("keep a client that did not start, and go on with the next run", async () => {
    const host = fakeHost(["a", "b"]);
    host.failing.add("b");
    const clients = new CheckoutClients(host);
    await expect(clients.refresh()).rejects.toThrow("server did not start");
    expect(runningNames(clients)).toEqual(["a", "b"]);

    host.roots = ["a"];
    await clients.refresh();
    expect(host.log).toEqual(["start a", "start b", "stop b"]);
  });

  test("a stop that fails holds up neither a restart nor the other clients", async () => {
    const host = fakeHost(["a", "b"]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    const before = clients.running.map(({ client }) => client);
    host.log.length = 0;
    host.stopFailing.add("a");

    await clients.restart();
    expect(host.log).toEqual(["stop a", "stop b", "start a", "start b"]);
    expect(runningNames(clients)).toEqual(["a", "b"]);
    // Every root has a new client: none of the stopped ones stays listed.
    for (const { client } of clients.running) expect(before).not.toContain(client);
  });

  test("a stop that fails does not keep a refresh from starting the new clients", async () => {
    const host = fakeHost([""]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    host.log.length = 0;
    host.stopFailing.add("outer");

    host.roots = ["", "examples/zweite"];
    await clients.refresh();
    expect(host.log).toEqual(["stop outer", "start outer", "start examples/zweite"]);
    expect(runningNames(clients)).toEqual(["outer", "examples/zweite"]);
  });

  test("stop every client for good on stopAll", async () => {
    const host = fakeHost(["a", "b"]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    const late = clients.refresh();
    await clients.stopAll();
    await late;
    await clients.refresh();
    await clients.restart();
    expect(host.log).toEqual(["start a", "start b", "stop a", "stop b"]);
    expect(clients.running).toEqual([]);
  });
});

/**
 * A language client as `vscode-languageclient` 11 stops one: `stop()` throws unless it runs
 * ("Client is not running and can't be stopped"), and `start()` of a client that is starting or
 * did not start answers that start.
 */
function fakeLanguageClient(state: "starting" | "running" | "startFailed" | "stopped") {
  const calls: string[] = [];
  let finishStart: (ok: boolean) => void = () => {};
  const starting = new Promise<void>((resolve, reject) => {
    finishStart = (ok) => {
      client.state = ok ? "running" : "startFailed";
      if (ok) resolve();
      else reject(new Error("couldn't create connection to server"));
    };
  });
  starting.catch(() => undefined);
  const client: StoppableClient<string> & { state: string } = {
    state,
    async start() {
      calls.push("start");
      if (client.state === "starting" || client.state === "startFailed") return starting;
      throw new Error("not expected");
    },
    async stop() {
      calls.push("stop");
      if (client.state !== "running") {
        throw new Error(
          `Client is not running and can't be stopped. It's current state is: ${client.state}`,
        );
      }
      client.state = "stopped";
    },
  };
  if (state === "startFailed") finishStart(false);
  return { client, calls, finishStart: (ok: boolean) => finishStart(ok) };
}

describe("stopping a language client", () => {
  const states = { starting: "starting", running: "running" };

  test("stop a running client", async () => {
    const { client, calls } = fakeLanguageClient("running");
    await stopLanguageClient(client, states);
    expect(calls).toEqual(["stop"]);
    expect(client.state).toBe("stopped");
  });

  test("leave a client whose server did not start, and one already stopped", async () => {
    for (const state of ["startFailed", "stopped"] as const) {
      const { client, calls } = fakeLanguageClient(state);
      await stopLanguageClient(client, states);
      expect(calls).toEqual([]);
    }
  });

  test("wait for a client that is starting, then stop it if it runs", async () => {
    const started = fakeLanguageClient("starting");
    const stopping = stopLanguageClient(started.client, states);
    started.finishStart(true);
    await stopping;
    expect(started.calls).toEqual(["start", "stop"]);
    expect(started.client.state).toBe("stopped");

    const failed = fakeLanguageClient("starting");
    const giving = stopLanguageClient(failed.client, states);
    failed.finishStart(false);
    await giving;
    expect(failed.calls).toEqual(["start"]);
  });

  test("a stop that times out resolves", async () => {
    const { client } = fakeLanguageClient("running");
    client.stop = () => Promise.reject(new Error("Stopping the server timed out"));
    await expect(stopLanguageClient(client, states)).resolves.toBeUndefined();
  });
});

describe("the client of a document", () => {
  const running = (paths: readonly string[]) =>
    paths.map((path) => ({ root: uri(path), client: path === "" ? "outer" : path }));

  test("take the innermost root that holds the document", () => {
    const clients = running(["", "examples/zweite"]);
    expect(clientAt(clients, uri("systems.c4v"), false)).toBe("outer");
    expect(clientAt(clients, uri("examples/zweite/a.c4v"), false)).toBe("examples/zweite");
    expect(clientAt(clients, uri("examples/zweiter/a.c4v"), false)).toBe("outer");
    // The root folder itself and a file outside every root belong to no client.
    expect(clientAt(clients, uri(), false)).toBeUndefined();
    expect(
      clientAt(clients, vscode.Uri.parse("file:///c%3A/anderswo/a.c4v"), false),
    ).toBeUndefined();
  });

  test("compare as the URI converters do: a drive letter in any case, folders without case", () => {
    const clients = running(["", "examples/zweite"]);
    // `Uri.file` writes the drive letter in upper case, `findFiles` in lower case (forward
    // slashes here, which `Uri.file` keeps on every platform).
    const upper = vscode.Uri.file("C:/Users/Anna Weber/Firma Repo/examples/zweite/a.c4v");
    expect(clientAt(clients, upper, false)).toBe("examples/zweite");
    // A path in another case is served by the nested root's client where paths ignore case.
    const otherCase = vscode.Uri.parse(
      `${ROOT.replace("Firma%20Repo", "firma%20repo")}/Examples/Zweite/a.c4v`,
    );
    expect(clientAt(clients, otherCase, true)).toBe("examples/zweite");
    expect(clientAt(clients, otherCase, false)).toBeUndefined();
  });
});

describe("watching the roots", () => {
  const watching: vscode.Disposable[] = [];
  afterEach(() => {
    for (const disposable of watching.splice(0)) disposable.dispose();
    vi.useRealTimers();
  });

  /** Lets the pending `stat`s answer without moving the clock on. */
  const statsAnswered = () => vi.advanceTimersByTimeAsync(0);

  function watch(roots: readonly (string | vscode.Uri)[] = []) {
    let changes = 0;
    const disposables = watchCheckoutRoots(
      () => {
        changes += 1;
      },
      () => roots.map((root) => (typeof root === "string" ? uri(root) : root)),
    );
    watching.push(...disposables);
    const [configs, folders] = created;
    if (configs === undefined || folders === undefined) throw new Error("no watchers");
    return { disposables, configs, folders, changes: () => changes };
  }

  test("watch every c4visual.json for creation and deletion, outside node_modules", () => {
    const { configs, changes } = watch();
    expect(configs.globPattern).toBe("**/c4visual.json");
    expect(configs.ignored).toEqual(["change"]);

    configs.fire("create", uri("examples/zweite/c4visual.json"));
    expect(changes()).toBe(1);
    configs.fire("delete", uri("examples/zweite/c4visual.json"));
    expect(changes()).toBe(2);
    // A changed file is no new root, and node_modules holds none (findFiles leaves it out).
    configs.fire("change", uri("c4visual.json"));
    configs.fire("create", uri("node_modules/paket/c4visual.json"));
    expect(changes()).toBe(2);
  });

  test("notice a deleted folder that held a root, which VS Code reports without its files", () => {
    const { folders, changes } = watch(["", "examples/zweite"]);
    expect(folders.globPattern).toBe("**/*");
    expect(folders.ignored).toEqual(["change"]);

    folders.fire("delete", uri("examples/zweite"));
    expect(changes()).toBe(1);
    folders.fire("delete", uri("examples"));
    expect(changes()).toBe(2);
    // A file, a folder beside a root or one with a longer name holds none.
    folders.fire("delete", uri("catalog/systems.c4v"));
    folders.fire("delete", uri("examples/zweite2"));
    folders.fire("delete", uri("examples/zweite/catalog"));
    folders.fire("delete", vscode.Uri.parse("file://fileserver/share/repo"));
    expect(changes()).toBe(2);
  });

  test("notice a deleted folder whose drive letter or server is in another case", () => {
    // findFiles gives `/c:/…` (a parsed `file:///c%3A/…`), the watcher may give `/C:/…`
    // (`Uri.file("C:\…")`; forward slashes here, which `Uri.file` keeps on every platform).
    const { folders, changes } = watch([
      "examples/zweite",
      vscode.Uri.parse("file://fileserver/share/repo"),
    ]);
    const zweite = "/Users/Anna Weber/Firma Repo/examples/zweite";
    expect(vscode.Uri.file(`C:${zweite}`).path).toBe(`/C:${zweite}`);
    folders.fire("delete", vscode.Uri.file(`C:${zweite}`));
    expect(changes()).toBe(1);
    folders.fire("delete", vscode.Uri.parse("file://FILESERVER/share/repo"));
    expect(changes()).toBe(2);
    folders.fire("delete", vscode.Uri.file(`D:${zweite}`));
    folders.fire("delete", vscode.Uri.parse("file://otherserver/share/repo"));
    expect(changes()).toBe(2);
  });

  test("look for the roots once after created folders, which VS Code may report without their files", async () => {
    vi.useFakeTimers();
    const { folders, changes } = watch([""]);
    disk({ folders: ["examples/kopie", "examples/kopie/catalog", "examples/kopie/departments"] });

    // A checkout folder copied in from outside VS Code: its folders, no c4visual.json event.
    folders.fire("create", uri("examples/kopie"));
    await statsAnswered();
    await vi.advanceTimersByTimeAsync(FOLDER_CREATE_DEBOUNCE_MS - 1);
    // Each further folder of the burst waits anew, so the burst gets one lookup after its last.
    folders.fire("create", uri("examples/kopie/catalog"));
    folders.fire("create", uri("examples/kopie/departments"));
    await statsAnswered();
    await vi.advanceTimersByTimeAsync(FOLDER_CREATE_DEBOUNCE_MS - 1);
    expect(changes()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(changes()).toBe(1);

    // A link to a folder is a folder too.
    onDisk.set(
      uri("verknuepft").toString(),
      vscode.FileType.SymbolicLink | vscode.FileType.Directory,
    );
    folders.fire("create", uri("verknuepft"));
    await vi.advanceTimersByTimeAsync(FOLDER_CREATE_DEBOUNCE_MS);
    expect(changes()).toBe(2);
    await vi.runAllTimersAsync();
    expect(changes()).toBe(2);
  });

  test("ask the disk once per created path and look for no roots after a file", async () => {
    vi.useFakeTimers();
    const { folders, changes } = watch([""]);
    disk({
      folders: ["node_modules/paket", "examples/zweite/node_modules/paket", ".git/refs/remotes"],
      files: ["catalog/neu.c4v", "examples/kopie/c4visual.json"],
    });

    // A file and a path that is gone again before the stat: one stat each, no lookup.
    folders.fire("create", uri("catalog/neu.c4v"));
    folders.fire("create", uri("schon/wieder/weg"));
    // Folders where findFiles finds no root, and the config file (the other watcher's): no stat.
    folders.fire("create", uri("node_modules/paket"));
    folders.fire("create", uri("examples/zweite/node_modules/paket"));
    folders.fire("create", uri(".git/refs/remotes"));
    folders.fire("create", uri("examples/kopie/c4visual.json"));
    await vi.runAllTimersAsync();
    expect(statted).toEqual([uri("catalog/neu.c4v"), uri("schon/wieder/weg")].map(String));
    expect(changes()).toBe(0);
  });

  test("drop a created folder's lookup once disposed, also while its stat is out", async () => {
    vi.useFakeTimers();
    const { disposables, folders, changes } = watch([""]);
    disk({ folders: ["examples/kopie", "examples/dritte"] });

    folders.fire("create", uri("examples/kopie"));
    await statsAnswered();
    expect(vi.getTimerCount()).toBe(1);
    // The stat of this one answers after the dispose.
    folders.fire("create", uri("examples/dritte"));
    for (const disposable of disposables) disposable.dispose();
    await vi.runAllTimersAsync();
    expect(statted).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(changes()).toBe(0);
  });

  test("notice the open folders changing, and stop listening once disposed", () => {
    const { disposables, configs, folders, changes } = watch();
    workspaceFoldersChanged();
    expect(changes()).toBe(1);

    expect(workspaceFolderListeners()).toBe(1);
    for (const disposable of disposables) disposable.dispose();
    workspaceFoldersChanged();
    configs.fire("create", uri("c4visual.json"));
    expect(changes()).toBe(1);
    expect([configs.disposed, folders.disposed]).toEqual([true, true]);
    expect(workspaceFolderListeners()).toBe(0);
  });

  test("start and stop clients as a nested c4visual.json appears and goes", async () => {
    const host = fakeHost([""]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    let refreshing: Promise<void> = Promise.resolve();
    watching.push(
      ...watchCheckoutRoots(
        () => {
          refreshing = clients.refresh();
        },
        () => clients.running.map(({ root }) => root),
      ),
    );
    const configs = created.find(({ globPattern }) => globPattern === "**/c4visual.json");
    const folders = created.find(({ globPattern }) => globPattern === "**/*");
    if (configs === undefined || folders === undefined) throw new Error("no watchers");

    host.roots = ["", "examples/zweite"];
    configs.fire("create", uri("examples/zweite/c4visual.json"));
    await refreshing;
    expect(runningNames(clients)).toEqual(["outer", "examples/zweite"]);

    host.roots = [""];
    folders.fire("delete", uri("examples/zweite"));
    await refreshing;
    expect(runningNames(clients)).toEqual(["outer"]);
    expect(host.log).toEqual([
      "start outer",
      "stop outer",
      "start outer",
      "start examples/zweite",
      "stop outer",
      "stop examples/zweite",
      "start outer",
    ]);
  });

  test("start the server of a checkout folder that arrives as a folder event only, and none for a folder without a root", async () => {
    vi.useFakeTimers();
    const host = fakeHost([""]);
    const clients = new CheckoutClients(host);
    await clients.refresh();
    let refreshing: Promise<void> | undefined;
    watching.push(
      ...watchCheckoutRoots(
        () => {
          refreshing = clients.refresh();
        },
        () => clients.running.map(({ root }) => root),
      ),
    );
    const folders = created.find(({ globPattern }) => globPattern === "**/*");
    if (folders === undefined) throw new Error("no watcher");
    disk({ folders: ["kunden/kopie", "notizen"], files: ["kunden/kopie/firma/c4visual.json"] });
    host.log.length = 0;

    // `git clone` or a copy in the Explorer put kunden/kopie into the workspace, with its
    // c4visual.json one folder down: VS Code reports the folder only.
    host.roots = ["", "kunden/kopie/firma"];
    folders.fire("create", uri("kunden/kopie"));
    await vi.advanceTimersByTimeAsync(FOLDER_CREATE_DEBOUNCE_MS);
    await refreshing;
    expect(runningNames(clients)).toEqual(["outer", "kunden/kopie/firma"]);
    expect(host.log).toEqual(["stop outer", "start outer", "start kunden/kopie/firma"]);
    expect(host.lookups).toBe(2);

    // A folder that brings no root: one more lookup, every client left alone.
    const before = clients.running.map(({ client }) => client);
    refreshing = undefined;
    folders.fire("create", uri("notizen"));
    await vi.advanceTimersByTimeAsync(FOLDER_CREATE_DEBOUNCE_MS);
    await refreshing;
    expect(host.lookups).toBe(3);
    expect(host.log).toHaveLength(3);
    expect(clients.running.map(({ client }) => client)).toEqual(before);
  });
});
