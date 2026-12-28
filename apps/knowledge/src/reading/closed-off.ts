// What the process that reads a file from outside must not do. Node's permission switch keeps files, processes, threads and
// native parts away from it, but in this version neither the network nor signals. Both are taken away here, in JavaScript:
// that stops a reader that misbehaves, not somebody who has broken out of one and looks for another way. The wall against
// those is the firewall rule of the guide, and that the program itself never opens a debugger (`--disable-sigusr1`).
import { syncBuiltinESMExports } from "node:module";

/** Thrown for everything a reader must not do. */
export class NotAllowed extends Error {
  readonly code = "NOT_ALLOWED";
  constructor(what: string) {
    super(`${what} is not allowed while a file is read`);
    this.name = "NotAllowed";
  }
}

const deny = (what: string) => () => {
  throw new NotAllowed(what);
};

/** @throws NotAllowed when the permission switch is not on: then nothing is read at all */
export function closeOff(): void {
  const { permission } = process as { readonly permission?: { has(scope: string): boolean } };
  if (permission === undefined || permission.has("fs.write") || permission.has("child"))
    throw new NotAllowed("reading without the permission switch");

  const builtin = process.getBuiltinModule.bind(process);
  const network = deny("the network");
  const net = builtin("node:net");
  // Everything over TCP goes through this one, http, https, tls and fetch included.
  net.Socket.prototype.connect = network;
  Object.assign(net.Server.prototype, { listen: network, _listen2: network });
  Object.assign(net, { connect: network, createConnection: network, _createServerHandle: network });
  const dgram = builtin("node:dgram");
  Object.assign(dgram.Socket.prototype, { bind: network, connect: network, send: network });
  const dns = builtin("node:dns");
  for (const names of [
    dns,
    dns.promises,
    dns.Resolver.prototype,
    dns.promises.Resolver.prototype,
  ]) {
    for (const name of Object.getOwnPropertyNames(names)) {
      if (/^(?:lookup|resolve|reverse)/.test(name)) Object.assign(names, { [name]: network });
    }
  }
  const signals = deny("a signal");
  // `_debugProcess` is a signal, too: it opens the debugger of another process.
  Object.assign(process, {
    ...{ kill: signals, _kill: signals, _debugProcess: signals, _debugEnd: signals },
    getBuiltinModule: deny("a module"),
  });
  Object.assign(builtin("node:os"), { setPriority: signals });
  for (const name of ["fetch", "WebSocket", "EventSource"]) {
    Object.defineProperty(globalThis, name, { value: network, configurable: false });
  }
  syncBuiltinESMExports();
}
