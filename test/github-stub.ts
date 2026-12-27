// A stand-in for GitHub: HTTPS, one bare repo that git can fetch from and push to, and an API that says back what it was sent.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { githubAccount, type Account } from "../src/github-account.ts";
import { githubRelay, type Relay } from "../src/github-relay.ts";

export const TOKEN = "gho_thisIsNoRealSignIn0000000000000000", ENCODED = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
export type Heard = Readonly<{ method: string; host: string; url: string; auth: string | undefined; body: string }>;
export const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export async function stand(t: TestContext, more: Readonly<{ ask?: () => string; strange?: boolean; now?: () => number }> = {}): Promise<Readonly<{ relay: Relay; account: Account; heard: Heard[]; logged: string[]; problems: (string | null)[]; bare: string }>> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "hub-"))), bare = join(folder, "o", "r.git"), seed = join(folder, "seed");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]), execFileSync("git", ["init", "-q", "-b", "main", seed]);
  git(bare, "config", "http.receivepack", "true"), git(seed, "commit", "-q", "--allow-empty", "-m", "one"), git(seed, "push", "-q", bare, "main");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=hub", "-addext", "subjectAltName=DNS:github.com,DNS:api.github.com,DNS:files.example.com", "-keyout", join(folder, "k"), "-out", join(folder, "c")], { stdio: "ignore" });
  const cert = readFileSync(join(folder, "c"), "utf8"), heard: Heard[] = [], logged: string[] = [], problems: (string | null)[] = [];
  const server = createServer({ key: readFileSync(join(folder, "k")), cert }, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const c of request) chunks.push(c);
    const body = Buffer.concat(chunks), { host = "", authorization: auth } = request.headers, url = request.url!, method = request.method!;
    heard.push({ method, host, url, auth, body: body.toString("latin1") });
    if (host === "github.com") {
      if (auth !== `Basic ${ENCODED}`) return void response.writeHead(401, { "www-authenticate": "Basic" }).end();
      const [path, query = ""] = url.split("?"), { "content-type": type = "", "content-encoding": encoding, "git-protocol": protocol } = request.headers;
      const cgi = spawn("git", ["http-backend"], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: folder, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: path, QUERY_STRING: query, REQUEST_METHOD: method, REMOTE_USER: "x", CONTENT_TYPE: type, ...(encoding ? { HTTP_CONTENT_ENCODING: encoding } : {}), ...(protocol ? { GIT_PROTOCOL: String(protocol) } : {}), CONTENT_LENGTH: String(body.length) } });
      const out: Buffer[] = [];
      cgi.stdout.on("data", (d) => out.push(d)), cgi.stdin.on("error", () => {}), cgi.stdin.end(body);
      return void cgi.on("close", () => {
        const all = Buffer.concat(out), at = all.indexOf("\r\n\r\n"), headers = all.subarray(0, at).toString().split("\r\n").map((l) => l.split(": ")), status = headers.find(([k]) => k === "Status")?.[1];
        response.writeHead(Number.parseInt(status ?? "200"), Object.fromEntries(headers.filter(([k]) => k !== "Status"))).end(all.subarray(at + 4));
      });
    }
    if (url === "/refused") return void response.writeHead(401).end("{}");
    if (url === "/file") return void response.writeHead(302, { location: "https://files.example.com/one?sig=abc" }).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ login: "someone", said: body.toString(), url }));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo, account = githubAccount((p) => problems.push(p), more.ask ?? (() => TOKEN), more.now);
  const relay = await githubRelay({ account, log: (l) => logged.push(l), now: more.now, dial: (host) => ({ host: "127.0.0.1", port, servername: host, ...(more.strange ? {} : { ca: cert }) }) });
  t.after(async () => (await relay.close(), server.closeAllConnections(), server.close(), rmSync(folder, { recursive: true, force: true, maxRetries: 3 })));
  return { relay, account, heard, logged, problems, bare };
}
