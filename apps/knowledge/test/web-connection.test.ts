// The one way to the outside (ADR-0053 §12, #662): which addresses it opens, and that nothing talks it into another one. These run against the real connection.
import { readFileSync } from "node:fs";
import { type AddressInfo, connect as connectTcp, createServer as createTcp } from "node:net";
import { createServer as createTls, getCACertificates, setDefaultCACertificates } from "node:tls";
import { expect, onTestFinished, test, vi } from "vitest";
import { isPublicAddress } from "../src/web/addresses";
import { type Destination, encrypted, straight, throughProxy } from "../src/web/connection";
import { NotFetched } from "../src/web/not-fetched";

const NAME: Destination = { name: "wiki.example.com", port: 443 };
const signal = () => AbortSignal.timeout(3000);
const reason = (work: Promise<unknown>) =>
  work.then(
    () => "opened",
    (error) => error.reason,
  );

test.each([
  ["127.0.0.1", "this machine"],
  ["0.0.0.0", "this machine"],
  ["10.1.2.3", "private"],
  ["172.31.255.255", "private"],
  ["192.168.0.1", "private"],
  ["100.64.0.1", "a provider's own network"],
  ["169.254.169.254", "the services of a cloud"],
  ["168.63.129.16", "the services of a cloud"],
  ["192.0.0.170", "reserved"],
  ["198.18.0.1", "for measurements"],
  ["224.0.0.1", "to many"],
  ["255.255.255.255", "to all"],
  ["::1", "this machine"],
  ["::", "this machine"],
  ["fe80::1", "this network"],
  ["fe80::1%eth0", "this network"],
  ["2606:2800:220::1%eth0", "with a zone"],
  ["fd12:3456::1", "private"],
  ["ff02::1", "to many"],
  ["2001:db8::1", "for documentation"],
  ["::ffff:127.0.0.1", "IPv4 inside IPv6"],
  ["::ffff:7f00:1", "IPv4 inside IPv6"],
  ["::ffff:93.184.216.34", "IPv4 inside IPv6"],
  ["::127.0.0.1", "IPv4 inside IPv6"],
  ["64:ff9b::7f00:1", "IPv4 inside IPv6"],
  ["64:ff9b:1::a00:1", "IPv4 inside IPv6"],
  ["2002:7f00:1::", "IPv4 inside IPv6"],
  ["2001:0:7f00:1::", "IPv4 inside IPv6"],
  ["wiki.example.com", "no address"],
  ["", "no address"],
])("%s is not public: %s", (address) => {
  expect(isPublicAddress(address)).toBe(false);
});

test("addresses out in the internet are", () => {
  for (const address of [
    "93.184.216.34",
    "172.32.0.1",
    "100.128.0.1",
    "2606:2800:220:1::1",
    "2a00:1450::1",
  ])
    expect(isPublicAddress(address), address).toBe(true);
});

/** Whether anybody reached this machine. */
async function listener() {
  const reached = vi.fn();
  const server = createTcp((socket) => {
    reached();
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void server.close());
  return { port: (server.address() as AddressInfo).port, reached };
}

test("a name that leads into the own network is not opened, not even when only one of its addresses does", async () => {
  const { port, reached } = await listener();
  const to = { ...NAME, port };
  for (const addresses of [
    ["127.0.0.1"],
    ["::ffff:127.0.0.1"],
    ["64:ff9b::7f00:1"],
    ["93.184.216.34", "127.0.0.1"],
    ["2606:2800:220::1", "::1"],
  ])
    expect(await reason(straight(async () => addresses)(to, signal())), addresses.join()).toBe(
      "not-public",
    );
  expect(reached).not.toHaveBeenCalled();
});

test("the name is asked for once, and the connection goes to the address that was checked", async () => {
  // First an address out in the internet, then this machine: as a name that changes in between.
  const answers = [["93.184.216.34", "93.184.216.35"], ["127.0.0.1"]];
  const resolve = vi.fn(async () => answers.shift() ?? []);
  // Not opened here: a test asks nothing of the internet.
  const open = vi.fn(() => Promise.reject(new Error("not here")));
  await expect(straight(resolve, open)(NAME, signal())).rejects.toThrow("not here");
  expect(resolve).toHaveBeenCalledTimes(1);
  const to = { host: "93.184.216.34", port: 443, name: "wiki.example.com" };
  expect(open).toHaveBeenCalledExactlyOnceWith(to, expect.anything());
});

test("an address that does not work is no reason to give up while there are others, all of them checked", async () => {
  const tried: string[] = [];
  const open = (async ({ host }: { host: string }) => {
    tried.push(host);
    if (tried.length < 3) throw new NotFetched("connection");
    return "opened";
  }) as never;
  const addresses = ["2606:2800:220::1", "93.184.216.34", "93.184.216.35", "93.184.216.36"];
  expect(await straight(async () => addresses, open)(NAME, signal())).toBe("opened");
  expect(tried).toEqual(addresses.slice(0, 3));
  const refused = (async () => Promise.reject(new NotFetched("certificate"))) as never;
  expect(await reason(straight(async () => addresses, refused)(NAME, signal()))).toBe(
    "certificate",
  );
});

test("a name nobody knows, and one whose answer never comes", async () => {
  expect(await reason(straight(async () => [])(NAME, signal()))).toBe("name");
  expect(
    await reason(straight(async () => Promise.reject(new Error("ENOTFOUND")))(NAME, signal())),
  ).toBe("name");
  const never = straight(() => new Promise(() => {}));
  expect(await reason(never(NAME, AbortSignal.timeout(20)))).toBe("name");
});

const fixture = (file: string) =>
  readFileSync(
    new URL(`../../../packages/workspace/test/fixtures/mirror-tls/${file}`, import.meta.url),
  );

/** An encrypted site for `localhost` that says "da" to everybody. */
async function encryptedSite() {
  const options = { cert: fixture("server.pem"), key: fixture("server-key.pem") };
  const server = createTls(options, (socket) => {
    socket.on("error", () => {});
    socket.end("da");
  });
  server.on("tlsClientError", () => {});
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void server.close());
  return (server.address() as AddressInfo).port;
}

/** As a company does with `NODE_EXTRA_CA_CERTS`. */
function trustTheFixture() {
  const before = getCACertificates("default");
  setDefaultCACertificates([...before, fixture("ca.pem").toString()]);
  onTestFinished(() => setDefaultCACertificates(before));
}

test("a certificate nobody vouches for is refused, whatever Node's own variable says; so is one for another name", async () => {
  const port = await encryptedSite();
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  onTestFinished(() => void vi.unstubAllEnvs());
  const to = { host: "127.0.0.1", port };
  expect(await reason(encrypted({ ...to, name: "localhost" }, signal()))).toBe("certificate");
  trustTheFixture();
  expect(await reason(encrypted({ ...to, name: "localhost" }, signal()))).toBe("opened");
  expect(await reason(encrypted({ ...to, name: "wiki.example.com" }, signal()))).toBe(
    "certificate",
  );
});

test("through a proxy to the site and its certificate", async () => {
  const site = await encryptedSite();
  trustTheFixture();
  const proxy = createTcp((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => {
      const on = connectTcp({ port: site, host: "127.0.0.1" }, () => {
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        socket.pipe(on).pipe(socket);
      });
      on.on("error", () => {});
    });
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void proxy.close());
  const connect = throughProxy(
    new URL(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`),
  );
  const socket = await connect({ name: "localhost", port: 443 }, signal());
  expect((await socket.toArray()).join("")).toBe("da");
  expect(await reason(connect(NAME, signal()))).toBe("certificate");
});

test("through a proxy: it gets the name, with its own login, and a refusal is one", async () => {
  const heads: string[] = [];
  let answer = "HTTP/1.1 403 Forbidden\r\n\r\n";
  const server = createTcp((socket) => {
    socket.on("error", () => {});
    socket.once("data", (head) => {
      heads.push(head.toString());
      socket.write(answer);
      // The tunnel leads nowhere: the encryption fails, after the proxy has let us through.
      socket.once("data", () => socket.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => void server.close());
  const { port } = server.address() as AddressInfo;
  const connect = throughProxy(new URL(`http://u%40a:p@127.0.0.1:${port}`));
  expect(await reason(connect(NAME, signal()))).toBe("proxy");
  expect(heads[0]).toBe(
    `CONNECT wiki.example.com:443 HTTP/1.1\r\nHost: wiki.example.com:443\r\nProxy-Authorization: Basic ${Buffer.from("u@a:p").toString("base64")}\r\n\r\n`,
  );
  answer = "HTTP/1.1 200 OK\r\n\r\n";
  expect(await reason(connect(NAME, signal()))).toBe("connection");
  // Something in the tunnel before we have said anything is not from the host.
  answer = "HTTP/1.1 200 OK\r\n\r\nHTTP/1.1 200 OK";
  expect(await reason(connect(NAME, signal()))).toBe("proxy");
});
