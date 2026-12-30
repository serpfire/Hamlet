import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { connect, createServer as listen, type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { capped } from "../src/capped-fetch.ts";
import { isPublic, pageProxy } from "../src/page-proxy.ts";

const PUBLIC = "93.184.216.34";
/** A site on this machine that stands where public addresses are, and a proxy that finds names in `names`. */
async function rig(t: TestContext, names: Readonly<Record<string, readonly string[]>> = {}) {
  const seen: { url: string; headers: IncomingHttpHeaders }[] = [], dialled: string[] = [], lines: string[] = [], looked: string[] = [];
  const site = createServer((q, r) => (seen.push({ url: q.url!, headers: q.headers }), q.url === "/away" ? r.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end() : r.end("a page"))).listen(0, "127.0.0.1");
  await new Promise((ready) => site.once("listening", ready));
  const port = (site.address() as AddressInfo).port;
  const proxy = await pageProxy({
    log: (l) => lines.push(l), dial: (address) => (dialled.push(address), { host: "127.0.0.1", port }),
    find: async (host) => {
      looked.push(host);
      if (!names[host]) throw Object.assign(new Error("no"), { code: "ENOTFOUND" });
      return names[host];
    },
  });
  t.after(async () => (site.closeAllConnections(), site.close(), await proxy.close()));
  const run = proxy.open(), key = (url: string) => `Basic ${Buffer.from(`hamlet:${new URL(url).password}`).toString("base64")}`;
  const get = (url: string, headers: Record<string, string> = {}, method = "GET", auth: string | null = key(run.url)) => new Promise<string>((done, failed) => {
    request({ host: "127.0.0.1", port: proxy.port, path: url, method, headers: { ...headers, ...(auth ? { "proxy-authorization": auth } : {}) }, agent: false }, (r) => {
      let had = "";
      r.on("data", (d) => (had += d)).on("end", () => done(`${r.statusCode} ${had.trim()}`));
    }).on("error", failed).end();
  });
  /** Opens a way through to host:port and says what the proxy answered first. */
  const through = (to: string, auth: string | null = key(run.url)) => new Promise<string>((done, failed) => {
    const s = connect(proxy.port, "127.0.0.1", () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n${auth ? `Proxy-Authorization: ${auth}\r\n` : ""}\r\n`));
    let had = "";
    s.on("data", (d) => {
      had += d;
      if (/^HTTP\/1\.1 200/.test(had)) (s.destroy(), done("200"));
    }).on("end", () => done(`${had.split(" ")[1]} ${had.split("\r\n\r\n")[1]?.trim()}`)).on("error", failed);
  });
  return { get, through, run, seen, dialled, lines, looked };
}

test("only addresses of the open web are public: not this machine, a private or carrier network, Tailscale, link-local, metadata, or an address inside another", () => {
  for (const a of [PUBLIC, "1.1.1.1", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "2606:4700::1111", "2a00:1450:4001:81b::200e"]) assert.equal(isPublic(a, []), true, a);
  for (const a of ["127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.100.1.2", "100.127.255.255", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:7f00:1::", "2001:db8::1", "localhost", ""]) assert.equal(isPublic(a, []), false, a);
  const own = [{ address: "2600:1700:1:2:aaaa::5", family: "IPv6" }, { address: "8.8.4.4", family: "IPv4" }] as unknown as Parameters<typeof isPublic>[1];
  assert.deepEqual(["2600:1700:1:2:aaaa::5", "2600:1700:1:2::1", "2600:1700:1:3::1", "8.8.4.4", "8.8.8.8"].map((a) => isPublic(a, own)), [false, false, true, false, true], "nor this machine's own public address, nor its neighbours'");
  const campus = [{ address: "128.30.2.10", family: "IPv4", cidr: "128.30.2.10/24" }, { address: "8.8.4.4", family: "IPv4", cidr: "8.8.4.4/1" }] as unknown as Parameters<typeof isPublic>[1];
  assert.deepEqual(["128.30.2.11", "128.30.3.11", "8.8.4.4", "8.8.8.8"].map((a) => isPublic(a, campus)), [false, true, false, true], "nor a neighbour with a public IPv4 address, where the network is no larger than a real one");
});

test("a page of a public site is read, by name or by address, and the check and the connection use the same lookup", async (t) => {
  const { get, through, dialled, looked, lines } = await rig(t, { "docs.example": [PUBLIC] });
  assert.equal(await get("http://docs.example/a?b=c"), "200 a page");
  assert.equal(await through("docs.example:443"), "200");
  assert.equal(await through("1.1.1.1:443"), "200");
  assert.deepEqual([dialled, looked], [[PUBLIC, PUBLIC, "1.1.1.1"], ["docs.example", "docs.example"]], "it goes to the address that was checked, and no name is looked up twice for one connection");
  assert.equal(lines.some((l) => l.includes("b=c")), false, "what follows the ? is not kept");
});

test("a name that points inside is refused after its lookup, also when only one of its addresses does", async (t) => {
  const { get, through, dialled } = await rig(t, { "inside.example": ["10.0.0.5"], "tail.example": ["100.100.1.2"], "meta.example": ["169.254.169.254"], "home.example": ["::1"], "both.example": [PUBLIC, "127.0.0.1"], "none.example": [] });
  for (const host of ["inside.example", "tail.example", "meta.example", "home.example", "both.example", "none.example", "127.0.0.1", "[::1]", "[fd7a:115c:a1e0::1]", "169.254.169.254", "0.0.0.0"]) {
    assert.match(await through(`${host}:443`), /^403 Hamlet: it is not a public site/, host);
    assert.match(await get(`http://${host}/`), /^403 Hamlet: it is not a public site/, host);
  }
  // Other ways to write 127.0.0.1.
  for (const host of ["2130706433", "0x7f.1", "127.1"]) assert.match(await get(`http://${host}/`), /^403/, host);
  assert.match(await through("gone.example:443"), /^403 Hamlet: its name was not found \(ENOTFOUND\)/);
  for (const to of [`${PUBLIC}:22`, `${PUBLIC}:7340`, `${PUBLIC}:8444`]) assert.match(await through(to), /^403 Hamlet: only the usual ports/);
  assert.deepEqual(dialled, []);
});

test("each step of a redirect is asked for anew, so one that leads inside ends there", async (t) => {
  const { get, dialled } = await rig(t, { "docs.example": [PUBLIC] });
  assert.match(await get("http://docs.example/away"), /^302/);
  assert.match(await get("http://169.254.169.254/latest/meta-data/"), /^403/);
  assert.deepEqual(dialled, [PUBLIC]);
});

test("a page is only read, and no cookie or sign-in goes with it", async (t) => {
  const { get, seen } = await rig(t, { "docs.example": [PUBLIC] });
  await get("http://docs.example/", { cookie: "a=b", authorization: "Bearer x", "x-api-key": "k", referer: "http://secret" });
  assert.deepEqual(Object.keys(seen[0].headers).sort(), ["accept", "connection", "host", "user-agent"]);
  assert.match(await get("http://docs.example/", {}, "POST"), /^405/);
  assert.equal(seen.length, 1);
});

/** What the reader gets of a site that says exactly these bytes. */
async function says(t: TestContext, answer: string | Buffer): Promise<{ got: string; lines: string[] }> {
  const site = listen((s) => (s.on("error", () => {}), s.once("data", () => s.end(answer)))).listen(0, "127.0.0.1"), lines: string[] = [];
  await new Promise((ready) => site.once("listening", ready));
  const proxy = await pageProxy({ log: (l) => lines.push(l), find: async () => [PUBLIC], dial: () => ({ host: "127.0.0.1", port: (site.address() as AddressInfo).port }) }), url = new URL(proxy.open().url);
  t.after(async () => (site.close(), await proxy.close()));
  const got = await new Promise<string>((done) => {
    let had = 0;
    const end = (how: string): void => done(`${how} ${had}`);
    request({ host: "127.0.0.1", port: proxy.port, path: "http://docs.example/", agent: false, headers: { "proxy-authorization": `Basic ${Buffer.from(`hamlet:${url.password}`).toString("base64")}` } }, (r) => {
      r.on("data", (d) => (had += d.length)).on("end", () => end(`${r.statusCode} ${Object.keys(r.headers).filter((h) => !["connection", "transfer-encoding", "date", "keep-alive"].includes(h)).join(",")}`)).on("error", () => end("cut"));
    }).on("error", () => end("cut")).end();
  });
  return { got, lines };
}

test("a site that answers with a status or headers no answer may hold is cut off, and the service goes on", async (t) => {
  // Each of these once threw where nobody caught it, which ended all of Hamlet.
  assert.equal((await says(t, "HTTP/1.1 099 X\r\nContent-Length: 0\r\n\r\n")).got, "cut 0");
  assert.equal((await says(t, "HTTP/1.1 200 OK\r\nTrailer: X-A\r\nContent-Length: 2\r\nContent-Type: text/plain\r\nSet-Cookie: a=b\r\nX-Odd: 1\r\n\r\nhi")).got, "200 content-type,content-length 2", "and only what a reader needs is passed on");
});

test("a page that is too large is cut, on the way and once it is unpacked", async (t) => {
  const { got, lines } = await says(t, Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n"), Buffer.alloc(27_000_000, 97)]));
  assert.match(got, /^cut /);
  assert.ok(lines.some((l) => /too large/.test(l)));
  const page = (size: number, status = 200) => capped((async () => new Response(status === 204 ? null : "x".repeat(size), { status, headers: { "content-type": "text/plain" } })) as typeof fetch, 1000);
  const small = await page(1000)("http://a");
  assert.deepEqual([small.ok, small.headers.get("content-type"), (await small.text()).length, (await page(0, 204)("http://a")).status, (await page(5, 404)("http://a")).ok], [true, "text/plain", 1000, 204, false]);
  await assert.rejects(page(1001)("http://a").then((r) => r.text()), /is larger than 0\.001 MB/);
});

test("nobody without the key of a run that still goes on gets through, though the port is open to all on this machine", async (t) => {
  const { get, through, run, dialled } = await rig(t, { "docs.example": [PUBLIC] }), wrong = `Basic ${Buffer.from("hamlet:x").toString("base64")}`;
  for (const auth of [null, wrong, "Basic", `Basic ${Buffer.from("hamlet").toString("base64")}`]) assert.deepEqual([(await through("docs.example:443", auth)).slice(0, 3), (await get("http://docs.example/", {}, "GET", auth)).slice(0, 3)], ["407", "407"]);
  run.close();
  assert.match(await through("docs.example:443"), /^407/);
  assert.deepEqual(dialled, []);
});
