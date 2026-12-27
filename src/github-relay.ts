// The sign-in never leaves this process. An agent's gh and git speak to a socket here with a key made for that one run, and
// the relay sends the request on to GitHub with the sign-in in its Authorization header. An address or a body is passed on as
// it came, so GitHub can echo no more than the agent sent.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { request, type RequestOptions } from "node:https";
import { createServer as listen, type Socket } from "node:net";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { promisify } from "node:util";
import { cleanEnv, RELAYS, SCRATCH } from "./exec.ts";
import type { Account } from "./github-account.ts";

/** The only hosts that are ever given the sign-in: the repos, the API, and where a release's files go up. */
export const GITHUB_HOSTS: readonly string[] = ["github.com", "api.github.com", "uploads.github.com"];
/** Headers between two neighbours, or that say who asks. They are never passed on. */
const OWN = new Set(["host", "authorization", "connection", "keep-alive", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "expect", "cookie"]);
/** How long an address that GitHub sent a run on to may be read. */
const ONWARD_MS = 5 * 60_000;

export type Run = Readonly<{ env: Readonly<Record<string, string>>; close: () => void }>;
export type Relay = Readonly<{ socket: string; open: (attempt: string) => Run; close: () => Promise<void> }>;
/** `dial` lets a test put a stand-in where GitHub is. It changes where a request goes and nothing else. */
export type RelayOptions = Readonly<{ account: Account; log: (line: string) => void; now?: () => number; dial?: (host: string) => RequestOptions }>;

/** A certificate for github.com that only the agents' git is told to trust, made anew at each start. Its key is kept in memory alone. */
async function certificate(folder: string): Promise<Readonly<{ key: string; cert: string }>> {
  const key = join(folder, "key.pem"), cert = join(folder, "github.pem");
  try {
    await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "800", "-subj", "/CN=github.com", "-addext", "subjectAltName=DNS:github.com", "-addext", "extendedKeyUsage=serverAuth", "-keyout", key, "-out", cert], { env: cleanEnv(), timeout: 20_000 });
    return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  } finally {
    rmSync(key, { force: true });
  }
}

/** The key in what gh ("token …") or git ("Basic …") sends. */
export function keyIn(header: string | undefined): string | null {
  const [, kind, value] = /^(token|bearer|basic) +(\S+)$/i.exec(header ?? "") ?? [];
  if (value === undefined) return null;
  return kind.toLowerCase() === "basic" ? Buffer.from(value, "base64").toString().split(":").slice(1).join(":") : value;
}

const kept = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const named = new Set(String(headers.connection ?? "").toLowerCase().split(",").map((x) => x.trim()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !OWN.has(name) && !named.has(name)));
};

export async function githubRelay({ account, log, now = Date.now, dial = (host) => ({ host, port: 443, servername: host }) }: RelayOptions): Promise<Relay> {
  mkdirSync(SCRATCH, { recursive: true, mode: 0o700 });
  const folder = mkdtempSync(join(realpathSync(SCRATCH), RELAYS)), socket = join(folder, "s");
  writeFileSync(join(folder, "config.yml"), `version: "1"\nhttp_unix_socket: ${socket}\n`);
  const tls = await certificate(folder), runs = new Map<string, string>(), onward = new Map<string, number>(), open = new Set<Socket>();

  const refuse = (response: ServerResponse, status: number, words: string): void => {
    if (response.headersSent) return void response.destroy();
    response.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify({ message: `Hamlet: ${words}` }));
  };

  function pass(asked: IncomingMessage, response: ServerResponse): void {
    const host = String(asked.headers.host ?? "").toLowerCase().replace(/:443$/, ""), path = asked.url ?? "";
    const run = runs.get(keyIn(asked.headers.authorization) ?? ""), address = `https://${host}${path}`, sentOn = (onward.get(address) ?? 0) > now() && asked.method === "GET";
    // Neither a header nor what follows the ? is kept: both can hold secrets.
    const say = (what: string | number): void => log(`github ${run ?? (sentOn ? "sent on" : "no key")}: ${/^[A-Z]{1,10}$/.test(asked.method ?? "") ? asked.method : "?"} ${host.slice(0, 100)}${path.split("?")[0].slice(0, 200)} ${what}`);
    const no = (status: number, words: string): void => (say(status), refuse(response, status, words));
    if (!path.startsWith("/") || !/^[a-z0-9.-]+$/.test(host)) return no(400, "this is no request for GitHub");
    if (run === undefined && !sentOn) return no(407, "this needs the key of an agent's run that is still going on");
    if (!GITHUB_HOSTS.includes(host) && !sentOn) return no(403, `only ${GITHUB_HOSTS.join(", ")} can be reached this way, not ${host}`);
    let auth: { authorization?: string } = {};
    if (GITHUB_HOSTS.includes(host) && run !== undefined) {
      const token = account.token();
      if (token === null) return no(503, `The owner's GitHub sign-in cannot be used now. ${account.problem()}`);
      auth = { authorization: host === "github.com" ? `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` : `token ${token}` };
    }
    const onto = request({ ...dial(host), method: asked.method, path, headers: { ...kept(asked.headers), host, ...auth }, agent: false }, (answer) => {
      say(answer.statusCode ?? 0);
      if ("authorization" in auth && (answer.statusCode ?? 500) < 500) account.answered(answer.statusCode !== 401);
      // Files of a release or a run's log stand elsewhere. gh may read that one address, without the sign-in.
      const to = answer.headers.location;
      if (to?.startsWith("https://") && run !== undefined) {
        for (const [a, until] of onward) if (until <= now()) onward.delete(a);
        const u = URL.parse(to);
        if (u && !GITHUB_HOSTS.includes(u.hostname) && u.port === "") onward.set(`https://${u.hostname}${u.pathname}${u.search}`, now() + ONWARD_MS);
      }
      response.writeHead(answer.statusCode ?? 502, kept(answer.headers));
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    onto.on("error", (error) => no(502, `GitHub could not be reached: ${error.message}`));
    response.on("close", () => onto.destroy());
    asked.pipe(onto);
  }

  const http = createServer({ requestTimeout: 0 }, pass);
  const hold = (s: Socket): void => (open.add(s), void s.on("close", () => open.delete(s)).on("error", () => s.destroy()));
  /** gh speaks plain HTTP over the socket. git takes the socket for a SOCKS proxy, and then speaks TLS to what it takes for github.com. */
  const server = listen((s) => {
    hold(s);
    let had = Buffer.alloc(0), greeted = false;
    const read = (d: Buffer): void => {
      had = Buffer.concat([had, d]);
      if (!greeted && had[0] !== 5) {
        s.off("data", read).pause();
        s.unshift(had);
        http.emit("connection", s);
        return void process.nextTick(() => s.resume());
      }
      if (!greeted) {
        if (had.length < 2 || had.length < 2 + had[1]) return;
        had = had.subarray(2 + had[1]);
        greeted = true;
        s.write(Buffer.from([5, 0]));
      }
      if (had.length < 5) return;
      const size = 7 + had[4];
      if (had[1] !== 1 || had[3] !== 3 || (had.length >= size && had.subarray(5, size - 2).toString() !== "github.com")) return void s.end(Buffer.from([5, 2, 0, 1, 0, 0, 0, 0, 0, 0]));
      if (had.length < size) return;
      s.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      s.off("data", read).pause();
      if (had.length > size) s.unshift(had.subarray(size));
      const inner = new TLSSocket(s, { isServer: true, ...tls, ALPNProtocols: ["http/1.1"] });
      hold(inner);
      http.emit("connection", inner);
    };
    s.on("data", read);
  });
  await new Promise<void>((ready, failed) => server.once("error", failed).listen(socket, ready));
  chmodSync(socket, 0o600);
  // What has not changed for a day in there is cleared away by any Hamlet that starts, and in time by the Mac.
  const fresh = setInterval(() => [folder, socket, join(folder, "config.yml"), join(folder, "github.pem")].forEach((p) => utimesSync(p, new Date(), new Date())), 3_600_000).unref();

  return {
    socket,
    open(attempt) {
      const key = `hamlet_${randomBytes(24).toString("hex")}`;
      runs.set(key, attempt);
      return { env: relayEnv(folder, socket, key), close: () => void runs.delete(key) };
    },
    async close() {
      clearInterval(fresh);
      runs.clear();
      open.forEach((s) => s.destroy());
      await new Promise((done) => server.close(done));
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/** What gh and git start with. The key opens this relay alone, and only while its run goes on. */
function relayEnv(folder: string, socket: string, key: string): Record<string, string> {
  const git = [
    ["http.https://github.com/.proxy", `socks5h://localhost${socket}`], ["http.https://github.com/.sslCAInfo", join(folder, "github.pem")],
    ["http.https://github.com/.extraHeader", `Authorization: Basic ${Buffer.from(`x-access-token:${key}`).toString("base64")}`],
    ["url.https://github.com/.insteadOf", "git@github.com:"], ["url.https://github.com/.insteadOf", "ssh://git@github.com/"],
  ];
  return {
    GH_TOKEN: key, GH_CONFIG_DIR: folder, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: String(git.length), ...Object.fromEntries(git.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
  };
}
