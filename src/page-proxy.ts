// Every connection of the reader comes through here, each step of a redirect too. A name is looked up once, here, all its
// addresses are checked, and the connection goes to an address that was checked, so a name cannot change between the two.
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { BlockList, connect, isIP, type AddressInfo, type Socket } from "node:net";
import { networkInterfaces } from "node:os";

export type PageProxy = Readonly<{ port: number; /** The address one run gives its reader. It holds that run's key, which ends with `close`. */ open: () => Readonly<{ url: string; close: () => void }>; close: () => Promise<void> }>;
/** `find` and `dial` let a test put a stand-in where a public site is. What may be reached is decided between the two. */
export type PageProxyOptions = Readonly<{ log: (line: string) => void; find?: (host: string) => Promise<readonly string[]>; dial?: (address: string, port: number) => Readonly<{ host: string; port: number }> }>;

/** Not public: this machine, private and carrier networks (Tailscale is in 100.64.0.0/10), link-local with the clouds' metadata, tests, multicast and what is kept back. */
const INSIDE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) INSIDE.addSubnet(net, bits, "ipv4");
/** Of IPv6 only 2000::/3 is public. In it these carry an IPv4 address inside them, or are for documents. */
const PUBLIC6 = new BlockList(), INSIDE6 = new BlockList();
PUBLIC6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) INSIDE6.addSubnet(net, bits, "ipv6");

/** Whether an address belongs to the open web, and not to this machine or the network it stands in. */
export function isPublic(address: string, own = Object.values(networkInterfaces()).flatMap((x) => x ?? [])): boolean {
  const kind = isIP(address);
  if (kind === 0) return false;
  const near = new BlockList();
  if (kind === 4) {
    // Some networks, such as a university's, give their machines public addresses. One that claims most of the internet, as a VPN may, says nothing.
    for (const o of own) if (o.family === "IPv4") { const bits = Number(o.cidr?.split("/")[1] ?? 32); near.addSubnet(o.address, bits >= 8 ? bits : 32, "ipv4"); }
    return !INSIDE.check(address, "ipv4") && !near.check(address, "ipv4");
  }
  // Machines at home have public IPv6 addresses too, and share the first half of them.
  for (const o of own) if (o.family === "IPv6") near.addSubnet(o.address.split("%")[0], 64, "ipv6");
  return PUBLIC6.check(address, "ipv6") && !INSIDE6.check(address, "ipv6") && !near.check(address, "ipv6");
}

const systemLookup = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address);
const WAIT_MS = 15_000;
/** What a page's answer may say of itself to the reader. */
const PASSED = ["content-type", "content-encoding", "content-length", "location"] as const;
/** The most that one connection may bring, as it comes over the wire. What it unpacks to is held in the reader (capped-fetch.ts). */
const MOST_BYTES = 25_000_000, TOO_MUCH = "was cut: it is too large";
const counted = (over: () => void): ((d: Buffer) => void) => { let had = 0; return (d) => void ((had += d.length) > MOST_BYTES && over()); };

export async function pageProxy({ log, find = systemLookup, dial = (host, port) => ({ host, port }) }: PageProxyOptions): Promise<PageProxy> {
  const keys = new Set<string>(), open = new Set<Socket>();
  const known = (asked: IncomingMessage): boolean => keys.has(Buffer.from(/^basic +(\S+)$/i.exec(asked.headers["proxy-authorization"] ?? "")?.[1] ?? "", "base64").toString().split(":").slice(1).join(":"));

  /** An address to connect to, or why there is none. */
  async function allowed(host: string, port: number): Promise<Readonly<{ to: Readonly<{ host: string; port: number }> } | { no: string }>> {
    if (port !== 80 && port !== 443) return { no: "only the usual ports of the web can be reached" };
    const bare = host.replace(/^\[|\]$/g, "");
    let addresses: readonly string[];
    try {
      addresses = isIP(bare) ? [bare] : await find(bare);
    } catch (error) {
      return { no: `its name was not found (${(error as NodeJS.ErrnoException).code ?? "no answer"})` };
    }
    // One that is not public is enough: such a name points inside on purpose.
    if (addresses.length === 0 || !addresses.every((a) => isPublic(a))) return { no: "it is not a public site" };
    return { to: dial(addresses.find((a) => isIP(a) === 4) ?? addresses[0], port) };
  }
  const told = (host: string, what: string): void => log(`web page: ${host.replace(/[^\w.:[\]-]/g, "?").slice(0, 200)} ${what}`);

  /** A plain http page. Only reading, and with nothing of the reader's own that could say who asks. */
  async function plain(asked: IncomingMessage, response: ServerResponse): Promise<void> {
    const refuse = (status: number, words: string): void => void response.writeHead(status, { "content-type": "text/plain", connection: "close" }).end(`Hamlet: ${words}\n`);
    if (!known(asked)) return refuse(407, "this needs the key of a run that is still going on");
    const url = URL.parse(asked.url ?? "");
    if (url?.protocol !== "http:" || asked.method !== "GET") return refuse(405, "pages can only be read");
    const may = await allowed(url.hostname, Number(url.port || 80));
    told(url.host, "no" in may ? may.no : "read");
    if ("no" in may) return refuse(403, may.no);
    const onto = request({ ...may.to, path: `${url.pathname}${url.search}`, headers: { host: url.host, accept: asked.headers.accept ?? "*/*", "user-agent": asked.headers["user-agent"] ?? "node" }, agent: false, timeout: WAIT_MS }, (answer) => {
      // A site can answer with a status or headers that no answer of ours may hold. What is thrown in here, nobody above would catch.
      try {
        response.writeHead(answer.statusCode ?? 502, Object.fromEntries(PASSED.flatMap((h) => (answer.headers[h] === undefined ? [] : [[h, answer.headers[h]]]))));
      } catch (error) {
        told(url.host, `gave no proper answer: ${(error as Error).message.slice(0, 100)}`);
        return (onto.destroy(), void response.destroy());
      }
      answer.on("error", () => response.destroy());
      answer.on("data", counted(() => (told(url.host, TOO_MUCH), onto.destroy(), response.destroy())));
      answer.pipe(response);
    });
    onto.on("timeout", () => onto.destroy(new Error("no answer in time")));
    onto.on("error", (error) => (response.headersSent ? response.destroy() : refuse(502, `the site could not be reached: ${error.message}`)));
    response.on("close", () => onto.destroy());
    onto.end();
  }

  const server = createServer((asked, response) => void plain(asked, response).catch((error) => (console.error("web page:", error), response.destroy())));
  server.on("connection", (s) => (open.add(s), s.on("close", () => open.delete(s))));
  server.on("connect", (asked: IncomingMessage, s: Socket, first: Buffer) => {
    s.on("error", () => s.destroy());
    const refuse = (status: string, words: string): void => void s.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nHamlet: ${words}\n`);
    if (!known(asked)) return refuse("407 Proxy Authentication Required", "this needs the key of a run that is still going on");
    const [, host, port] = /^(\[[0-9a-f:.]+\]|[^:/@\s]+):(\d{1,5})$/i.exec(asked.url ?? "") ?? [];
    if (host === undefined) return refuse("400 Bad Request", "that is no address of a site");
    allowed(host, Number(port)).then((may) => {
      told(asked.url!, "no" in may ? may.no : "read");
      if ("no" in may) return refuse("403 Forbidden", may.no);
      if (s.destroyed) return;
      const onto = connect(may.to), late = setTimeout(() => onto.destroy(new Error("no answer in time")), WAIT_MS);
      let through = false;
      onto.on("connect", () => {
        clearTimeout(late);
        through = true;
        s.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        onto.write(first);
        onto.on("data", counted(() => (told(asked.url!, TOO_MUCH), onto.destroy())));
        s.pipe(onto).pipe(s);
      });
      onto.on("error", (error) => (clearTimeout(late), through ? s.destroy() : refuse("502 Bad Gateway", `the site could not be reached: ${error.message}`)));
      onto.on("close", () => (clearTimeout(late), through && s.destroy()));
      s.on("close", () => onto.destroy());
    }).catch((error) => (console.error("web page:", error), s.destroy()));
  });
  await new Promise<void>((ready, failed) => server.once("error", failed).listen(0, "127.0.0.1", ready));
  // It holds nothing open by itself: a Hamlet, or a test, that is done may end.
  server.unref();
  const { port } = server.address() as AddressInfo;
  return {
    port,
    open() {
      const key = randomBytes(24).toString("hex");
      keys.add(key);
      return { url: `http://hamlet:${key}@127.0.0.1:${port}`, close: () => void keys.delete(key) };
    },
    async close() {
      keys.clear();
      open.forEach((s) => s.destroy());
      await new Promise((done) => server.close(done));
    },
  };
}
