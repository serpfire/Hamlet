// A link to a screen while it is being built. Each task's preview is its own address in front of the dev server in its
// worktree; it adds the comment layer to every page, and a comment goes to that task's agent as a message.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request as call, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { DRAW_POLICY, drawFile } from "./draw.ts";
import { Refused, type Engine } from "./engine.ts";
import type { Files } from "./files.ts";
import type { Drawn, Front, Looks, Seen } from "./look.ts";
import { ON_SCREEN } from "./owners-words.ts";
import { answered, leaves, show, tourOf } from "./tour.ts";

const LAYER = ["comments.js", "copy.js", "keys.js", "loading.js", "place.js", "spot.js", "tour.js"], UI = join(import.meta.dirname, "..", "ui");
const TAG = '<script type="module" src="/__harness/comments.js"></script>';
const OURS = "/__harness/";
/** How long a browser waits on a white tab before it is given a page that says what it waits for: for the dev server to be up, and for it to answer. */
const START_MS = 700, ANSWER_MS = 3000;
const quoted = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const pause = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(resolve, ms, value).unref());

/** The script that says a preview is loading, or what went wrong with it (`ui/loading.js`). */
const loading = (at: string, task: string, more = ""): string => `<script src="${at}loading.js" data-harness-task="${quoted(task)}"${more}></script>`;
/** A page of the harness's own where there is no page yet: `said` is what went wrong, and without it the page waits. */
export const standIn = (at: string, task: string, said?: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${said === undefined ? "Loading the preview" : "The preview could not open"}</title></head><body>${loading(at, task, said === undefined ? " data-wait" : ` data-said="${quoted(said)}"`)}</body></html>`;

/** The page with the loading notice before anything else in it, and the comment layer at its end. */
function layered(html: string, task: string): string {
  const first = [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i].map((r) => r.exec(html)).find((m) => m !== null), top = first ? first.index + first[0].length : 0;
  const whole = html.slice(0, top) + loading(OURS, task) + html.slice(top), at = whole.lastIndexOf("</body>");
  return at < 0 ? whole + TAG : whole.slice(0, at) + TAG + whole.slice(at);
}

/** Whether a request is for a page a person will look at, and not for something a page needs. */
function forPage(request: IncomingMessage): boolean {
  const { "sec-fetch-dest": dest, accept } = request.headers;
  return request.method === "GET" && (dest === undefined ? /text\/html/.test(accept ?? "") : dest === "document");
}

/** How a page opened, as it says itself: how long until there was something to see, or null when nothing came, and what failed. */
type Drew = Readonly<{ path: string; ms: number | null; files: number; errors: readonly string[]; blocked: readonly string[] }>;
function drewProblems(d: any): string[] {
  const texts = (k: string, most: number, long: number): string[] => (Array.isArray(d?.[k]) && d[k].length <= most && d[k].every((x: unknown) => typeof x === "string" && x.length <= long) ? [] : [`${k} is not a short list of words`]);
  return [...(typeof d?.path === "string" && d.path.length <= 500 ? [] : ["path is missing or too long"]), ...(d?.ms === null || Number.isFinite(d?.ms) ? [] : ["ms is not a number"]), ...(Number.isFinite(d?.files) ? [] : ["files is not a number"]), ...texts("errors", 5, 300), ...texts("blocked", 10, 120)];
}

/** `ownersOwn` is what the owner wrote of it, where `text` says more than that, and `asked` the question it answers. Both are set here and never by the page. */
export type Comment = Readonly<{ path: string; selector: string; words: string; width: number; height: number; x: number; y: number; w: number; h: number; text: string; ownersOwn?: string; asked?: string }>;
/** A drawing made on the page: the comment it carries, and the words and spots in it. */
type Drawing = Comment & Readonly<{ png: string; page: Seen; points: readonly Readonly<{ kind: string; x: number; y: number; selector: string; words: string }>[] }>;
const MOST_DRAWN = 60_000_000;

function commentProblems(c: any): string[] {
  const text = (k: string, most: number): string[] => (typeof c?.[k] === "string" && c[k].length <= most ? [] : [`${k} is missing or too long`]);
  const number = (k: string): string[] => (Number.isFinite(c?.[k]) ? [] : [`${k} is not a number`]);
  return [...text("path", 500), ...text("selector", 500), ...text("words", 300), ...text("text", 4000), ...(typeof c?.text === "string" && c.text.trim() === "" ? ["the comment is empty"] : []), ...["width", "height", "x", "y", "w", "h"].flatMap(number)];
}

function drawingProblems(d: any): string[] {
  const fits = (list: unknown, most: number, numbers: readonly string[], texts: readonly string[]): boolean =>
    Array.isArray(list) && list.length <= most && list.every((x) => numbers.every((k) => Number.isFinite(x?.[k])) && texts.every((k) => typeof x?.[k] === "string" && x[k].length <= 500));
  return [...commentProblems({ ...d, text: "a drawing" }), ...(typeof d?.text === "string" && d.text.length <= 4000 ? [] : ["its words are missing or too long"]), ...(typeof d?.path === "string" && /^\/(?!\/)/.test(d.path) ? [] : ["path is not a page of this site"]),
    ...(typeof d?.png === "string" && d.png.length > 0 ? [] : ["the picture is missing"]), ...(typeof d?.page?.tree === "object" && d.page.tree !== null && Number.isFinite(d.page.lost) && Array.isArray(d.page.boxes) && d.page.boxes.every((b: unknown) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite)) ? [] : ["this page was opened before an update, so reload it and draw again"]), ...(fits(d?.points, 12, ["x", "y"], ["kind", "selector", "words"]) ? [] : ["points is not in its form"])];
}

/** A drawing in words: what is written on it and what each mark is on, then the picture itself. */
export function drawingText(d: Drawing, mark: string, drawn: Omit<Drawn, "png">): string {
  const spots = d.points.map((p) => `- ${p.kind === "arrow" ? "An arrow points at" : `A ${p.kind} is on`} ${p.selector}${p.words ? ` (${JSON.stringify(p.words)})` : ""}`);
  const first = drawn.same ? `The owner drew on the screen. Open the picture: the marks are laid over the page as it was on the owner's screen.${drawn.lost > 0 ? ` ${drawn.lost} of the things on it, such as a map or a video, could not be copied and may be blank there.` : ""}`
    : "The owner drew on the screen. The page could not be pictured as the owner saw it, so the picture holds the marks alone, on white. Go by what each mark is on, below, and ask the owner where that leaves a doubt.";
  return [first, mark, ...(d.text.trim() ? [`Written on it: ${d.text.trim()}`] : []), ...spots].join("\n");
}

/** What the agent reads: the words, and enough to find the spot without seeing it. */
export function commentText(c: Comment): string {
  const spot = c.w > 0 ? `the area ${Math.round(c.w)}×${Math.round(c.h)}px at ${Math.round(c.x)}, ${Math.round(c.y)}` : `the point ${Math.round(c.x)}, ${Math.round(c.y)}`;
  return `The owner's comment on the screen you are building:\n${c.text.trim()}\n\nWhere: ${c.path}, ${spot} in a ${c.width}×${c.height} window, on ${c.selector}${c.words ? ` (${JSON.stringify(c.words)})` : ""}.\nFix it, look at the result at that size and the others, and end by saying in one sentence what you changed.`;
}

/** The server in front of one task's dev server. `sockets` are its live-reload connections, both ends of each. */
type Held = Readonly<{ server: Server; port: number; sockets: Set<Duplex> }>;

export class Previews {
  private readonly engine: Engine;
  private readonly looks: Looks;
  private readonly files: Files;
  /** Whether a request comes from someone signed in to the harness. */
  private readonly allowed: (request: IncomingMessage) => boolean;
  /** Sends words to a task's agent, whatever state the task is in. */
  private readonly tell: (task: string, words: string) => void;
  /** The ports previews may use, or none when any will do. */
  private readonly ports: readonly number[];
  /** Lets a browser into signed-in previews and nothing else of the harness. The page there is an agent's, at another name. */
  private readonly pass = randomBytes(32).toString("hex");
  /** Links that let a browser in, each for one use within a minute. */
  private readonly tickets = new Map<string, number>();
  /** Every open preview, the one asked for longest ago first, with the port it was given (0 for any). */
  private readonly open = new Map<string, Readonly<{ on: number; ready: Promise<Held> }>>();

  constructor(engine: Engine, looks: Looks, files: Files, allowed: (request: IncomingMessage) => boolean, tell: (task: string, words: string) => void, ports: readonly number[] = []) {
    this.engine = engine;
    this.looks = looks;
    this.files = files;
    this.allowed = allowed;
    this.tell = tell;
    this.ports = ports;
  }

  /** The lasting address of a task's preview, as a link to give to the owner, with the project's other ways to open it below it. */
  words(task: string, title: string): string {
    const named = title.replace(/[[\]]/g, "");
    return [`[See it: ${named}](/preview/${task})`, ...this.looks.also(task).map((a) => `[${a.label}: ${named}](/preview/${task}?to=${encodeURIComponent(a.to)})`)].join("\n\n");
  }

  /** The port a task's preview answers on. Asking again gives the same one. */
  async port(task: string): Promise<number> {
    if (!this.engine.store.one("select 1 from tasks where id = ? and attempt > 0", task)) throw new Refused([`${task} has not been started, so there is nothing to see`]);
    const known = this.open.get(task);
    if (known) {
      this.open.delete(task);
      this.open.set(task, known);
      return (await known.ready).port;
    }
    const { on, freed } = this.room();
    return (await this.stand(task, on, freed)).port;
  }

  /** Puts a server in front of a task's preview once `before` is over. */
  private stand(task: string, on: number, before: Promise<void>): Promise<Held> {
    const ready = before.then(() => this.listen(task, on));
    this.open.set(task, { on, ready });
    ready.catch(() => this.open.get(task)?.ready === ready && this.open.delete(task));
    return ready;
  }

  /** Where to send a browser that is signed in to the harness, so that it sees this page of the task's preview. */
  async link(task: string, to: string, host: string, scheme: string): Promise<string> {
    const [port, front] = [await this.port(task), await this.looks.front()];
    if (!front) return `${scheme}://${host}:${port}${to}`;
    const now = Date.now(), ticket = randomBytes(32).toString("hex");
    [...this.tickets].forEach(([t, ends]) => ends < now && this.tickets.delete(t));
    this.tickets.set(ticket, now + 60_000);
    return `https://${front.host}:${port}${OURS}enter?${new URLSearchParams({ ticket, to })}`;
  }

  /** Whether a request may see a preview. A signed-in one has its own pass, and answers at its own name alone. */
  private may(request: IncomingMessage, front: Front | undefined): boolean {
    if (!front) return this.allowed(request);
    return hostOf(request) === front.host && (request.headers.cookie ?? "").split("; ").includes(`preview=${this.pass}`);
  }

  /** A port for one more preview, and when it is free. When all are taken, the preview asked for longest ago gives up its own.
      It is chosen at once, so that no preview waits on another one's start. */
  private room(): Readonly<{ on: number; freed: Promise<void> }> {
    if (this.ports.length === 0) return { on: 0, freed: Promise.resolve() };
    const used = [...this.open.values()].map((o) => o.on), free = this.ports.find((p) => !used.includes(p));
    if (free !== undefined) return { on: free, freed: Promise.resolve() };
    const [task, { on, ready }] = this.open.entries().next().value!;
    this.open.delete(task);
    this.engine.store.event("preview.gave-way", task, { port: on });
    return { on, freed: this.shut(ready) };
  }

  /** Ends the server in front of a preview, with every connection to it. A live-reload socket is no longer the http server's
     own, so `closeAllConnections` leaves it, and `close` then waited for as long as a tab stayed open. */
  private async shut(ready: Promise<Held>): Promise<void> {
    const held = await ready.catch(() => null);
    if (!held) return;
    const closed = new Promise<void>((resolve) => held.server.close(() => resolve()));
    held.sockets.forEach((s) => s.destroy());
    held.server.closeAllConnections();
    await Promise.race([closed, pause(3000, undefined)]);
  }

  private async listen(task: string, on: number): Promise<Held> {
    const front = await this.looks.front(), made = new Set<string>(), sockets = new Set<Duplex>();
    const server = createServer((request, response) => {
      if (front) response.setHeader("Content-Security-Policy", front.policy(`https://${front.host}:${on}`)); // On every answer, since a worker goes by its own.
      this.route(task, request, response, front, made).catch((error: Error) => {
        if (response.headersSent) return void response.end();
        const status = error instanceof Refused ? 400 : 502;
        if (forPage(request)) return this.instead(response, task, status, error.message);
        response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(error.message);
      });
    });
    // A dev server's live reload is a socket, passed through as it is.
    server.on("upgrade", (request, socket: Duplex, head) => {
      if (!this.may(request, front) || (front && request.headers.origin !== `https://${request.headers.host}`)) return void socket.destroy();
      this.looks.address(task).then((port) => {
        const up = connect(port, "127.0.0.1", () => {
          up.write(`${request.method} ${request.url} HTTP/1.1\r\n${Object.entries(forward(request, port, front)).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
          up.write(head);
          up.pipe(socket).pipe(up);
        });
        // Either end takes the other with it, however it goes.
        const both = [socket, up];
        both.forEach((s, i) => {
          sockets.add(s);
          s.on("error", () => s.destroy()).on("close", () => (sockets.delete(s), both[1 - i].destroy()));
        });
      }, () => socket.destroy());
    });
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(on, "127.0.0.1", resolve));
    return { server, port: (server.address() as { port: number }).port, sockets };
  }

  /** Gives a browser that would have been left on a white tab a page in its place. */
  private instead(response: ServerResponse, task: string, status: number, said?: string): void {
    response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(standIn(OURS, task, said));
  }

  /** Whether the task's dev server is up and answers. It asks for ten seconds, so the page that waits need not ask often. */
  private async ready(task: string): Promise<Readonly<{ ready: boolean; said?: string }>> {
    const answer = this.looks.address(task).then(async (port) => {
      const up = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
      await up?.body?.cancel();
      return { ready: up !== null };
    }, (error: Error) => ({ ready: false, said: error.message }));
    return Promise.race([answer, pause(10_000, { ready: false })]);
  }

  private async route(task: string, request: IncomingMessage, response: ServerResponse, front: Front | undefined, made: Set<string>): Promise<void> {
    const url = request.url ?? "/";
    if (front && url.startsWith(`${OURS}enter?`)) return this.enter(url, request, response, front);
    if (!this.may(request, front)) return void response.writeHead(401, { "Content-Type": "text/plain" }).end("Open this from the harness, where you are signed in.");
    // A service worker would outlive this preview and stand in front of the next one on its port.
    if (front && request.headers["service-worker"]) return void response.writeHead(403).end();
    if (url.startsWith(OURS)) return this.ours(task, url.slice(OURS.length), request, response);
    if (front && (await front.answer(request, response, made, (did) => this.engine.store.event("preview.acted", task, did)))) return;
    const page = forPage(request), starting = this.looks.address(task);
    const port = await (page ? Promise.race([starting, pause(START_MS, null)]) : starting);
    if (port === null) return (starting.catch(() => {}), this.instead(response, task, 503)); // The page asks again, and is told then what went wrong.
    await new Promise<void>((resolve, reject) => {
      const up = call({ host: "127.0.0.1", port, path: url, method: request.method, headers: forward(request, port, front) }, (from) => {
        clearTimeout(slow);
        const html = /text\/html/.test(from.headers["content-type"] ?? "");
        // The agent's code sets no cookies at an address where the person's own sign-in is.
        if (front) ["set-cookie", "content-security-policy", "content-security-policy-report-only"].forEach((h) => delete from.headers[h]);
        const { "content-length": length, "content-security-policy": policy, ...headers } = from.headers;
        from.on("error", reject);
        if (!html) {
          response.writeHead(from.statusCode ?? 502, from.headers);
          return void from.pipe(response).on("finish", resolve);
        }
        const parts: Buffer[] = [];
        from.on("data", (d) => parts.push(d)).on("end", () => {
          response.writeHead(from.statusCode ?? 200, { ...headers, "Cache-Control": "no-store" }).end(layered(Buffer.concat(parts).toString(), task));
          resolve();
        });
      });
      const instead = (): void => {
        if (!response.headersSent) this.instead(response, task, 503);
        resolve();
      };
      const slow = page ? setTimeout(() => (instead(), up.destroy()), ANSWER_MS) : undefined;
      up.on("error", () => (clearTimeout(slow), page ? instead() : reject(new Error("The preview is starting again. Reload in a moment."))));
      request.pipe(up);
    });
  }

  private enter(url: string, request: IncomingMessage, response: ServerResponse, front: Front): void {
    const asked = new URL(url, "http://preview").searchParams, ticket = asked.get("ticket") ?? "", to = asked.get("to") ?? "/";
    const ends = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (ends === undefined || ends < Date.now() || hostOf(request) !== front.host || !/^\/(?![/\\])/.test(to)) return void response.writeHead(401, { "Content-Type": "text/plain" }).end("This link was used or is too old. Open the preview from the harness again.");
    response.writeHead(303, { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Set-Cookie": `preview=${this.pass}; HttpOnly; Secure; SameSite=Lax; Path=/` }).end();
  }

  private async ours(task: string, what: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const json = (value: unknown): void => void response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(value));
    if (LAYER.includes(what)) return void response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }).end(readFileSync(join(UI, what)));
    if (what.startsWith("draw/")) {
      const file = drawFile(what.slice(5).split("?")[0]);
      return void (file ? response.writeHead(200, { "Content-Security-Policy": DRAW_POLICY, "Content-Type": file.type, "Cache-Control": "no-store" }).end(file.data) : response.writeHead(404).end());
    }
    if (what === "ready" && request.method === "GET") return json(await this.ready(task));
    // An old tab's preview may have given its port to this one. What is said there is about another screen.
    const about = request.headers["x-harness-task"];
    if (about !== undefined && about !== encodeURIComponent(task)) return void response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" }).end("Another preview is here now. Open this one from Hamlet again.");
    if (what === "comments" && request.method === "GET") return json(this.state(task));
    // A header another site's page cannot send, and one only a browser sends: what is said here counts as the owner's, so no session says it.
    if (!["comments", "drawings", "answers", "drew"].includes(what) || request.method !== "POST" || request.headers["x-harness"] !== "1" || request.headers["sec-fetch-site"] !== "same-origin") return void response.writeHead(404).end();
    const drawn = what === "drawings", parts: Buffer[] = [];
    let size = 0;
    for await (const part of request) {
      size += part.length;
      if (size > (drawn ? MOST_DRAWN : 20_000)) throw new Refused([`that ${drawn ? "drawing is too large" : "comment is too long"}`]);
      parts.push(part);
    }
    const { ownersOwn: _, asked: __, ...comment } = JSON.parse(Buffer.concat(parts).toString());
    if (what === "drew") return (this.drew(task, comment), json({ ok: true }));
    if (what === "answers") return (this.answer(task, comment), json(this.state(task)));
    const problems = drawn ? drawingProblems(comment) : commentProblems(comment);
    if (problems.length > 0) throw new Refused(problems);
    this.add(task, drawn ? await this.drawn(task, comment) : comment);
    json(this.state(task));
  }

  /** Keeps how a page opened, so the orchestrator can see what the person saw. The words are the page's own. */
  private drew(task: string, d: Drew): void {
    const problems = drewProblems(d);
    if (problems.length > 0) throw new Refused(problems);
    this.engine.store.event(d.ms === null ? "preview.blank" : "preview.drew", task, { path: d.path, ms: d.ms, files: d.files, errors: d.errors, blocked: d.blocked });
  }

  /** The comment a drawing becomes, with the picture of the page and the drawing kept as a file. */
  private async drawn(task: string, d: Drawing): Promise<Comment> {
    const picture = await this.looks.under(task, d, { png: Buffer.from(d.png, "base64"), x: d.x, y: d.y, w: d.w, h: d.h });
    const { png, page, points, ...comment } = d, { png: whole, ...how } = picture;
    this.engine.store.event("drawing.pictured", task, { path: d.path, things: page.boxes.length, ...how });
    return { ...comment, text: drawingText(d, this.files.keep("drawing.png", whole), how), ownersOwn: d.text };
  }

  /** Ends the dev server behind a preview and the server in front of it, and starts both again. The address stays. */
  async restart(task: string): Promise<string> {
    if (!this.engine.store.one("select 1 from tasks where id = ? and attempt > 0", task)) throw new Refused([`${task} has not been started, so there is nothing to see`]);
    const open = this.open.get(task);
    if (open) await this.stand(task, await open.ready.then((h) => h.port, () => open.on), this.shut(open.ready));
    await this.looks.restart(task);
    return "It is started again.";
  }

  /** Keeps what the owner is to be asked on a task's screen. */
  ask(task: string, about: unknown, questions: unknown): Promise<string> {
    return show(this.engine, this.looks, task, about, questions);
  }

  /** The owner's answer to one question. One that leaves the screen as it is calls no finished work back: its agent hears of it at work or with its next turn. */
  private answer(task: string, a: any): void {
    const { store } = this.engine, q = Number.isSafeInteger(a?.n) ? tourOf(this.engine, task)?.items[a.n] : undefined;
    // The questions may have been replaced since this page was opened.
    if (!q || q.ask !== a.ask) {
      // What the owner wrote is kept all the same, as with a button whose act is refused.
      if (typeof a?.answer === "string" && a.answer.trim() !== "") store.event("owner.wrote", task, { by: "owner", tool: ON_SCREEN, words: a.answer.slice(0, 3000) });
      throw new Refused(["the questions have changed, so read them again"]);
    }
    if (typeof a.answer !== "string" || a.answer.trim() === "" || a.answer.length > 3000) throw new Refused(["the answer is empty or too long"]);
    if (leaves(q, a.answer)) return answered(this.engine, task, a.n, a.answer);
    const comment = { ...a.spot, text: `You asked: ${q.ask}\nThe owner's answer: ${a.answer.trim()}`, ownersOwn: a.answer.trim(), asked: q.ask }, problems = commentProblems(comment);
    if (problems.length > 0) throw new Refused(problems);
    this.add(task, comment);
    answered(this.engine, task, a.n, a.answer.trim(), store.one("select max(id) id from comments where task = ?", task)!.id);
  }

  add(task: string, comment: Comment): void {
    this.tell(task, commentText(comment));
    const { store } = this.engine;
    const { id } = store.one("select max(id) id from messages where recipient = ?", task)!;
    store.run("insert into comments (task, message, spot, at) values (?, ?, ?, ?)", task, id, JSON.stringify(comment), store.now());
    store.event("comment.made", task, { path: comment.path });
  }

  /** Every comment on the task, and how far each has got: sent, being worked on, or done with what the agent said. */
  state(task: string): object {
    const { store } = this.engine;
    const row = store.one("select title, state from tasks where id = ?", task)!;
    const comments = store.all("select c.id, c.spot, c.at, m.turn, m.kind, e.state from comments c join messages m on m.id = c.message left join effects e on e.key = m.turn where c.task = ? order by c.id", task).map((c, i) => {
      const said = c.turn === null ? undefined : store.one("select json_extract(data, '$.said') said from events where type = 'turn.ended' and ref = ? order by seq desc limit 1", c.turn)?.said;
      return { id: c.id, n: i + 1, ...JSON.parse(c.spot), at: c.at, state: c.turn === null && c.kind === "later" ? "kept" : c.turn === null || c.state === "pending" ? "sent" : c.state === "started" ? "working" : "done", said: said ?? null };
    });
    const version = store.one("select coalesce(max(seq), 0) v from events where type = 'turn.ended' and substr(ref, 1, ?) = ?", task.length + 1, `${task}#`)!.v;
    return { task, title: row.title, state: row.state, version, comments, tour: tourOf(this.engine, task) };
  }

  async close(): Promise<void> {
    await Promise.all([...this.open.values()].map((o) => this.shut(o.ready)));
  }
}

const hostOf = (request: IncomingMessage): string => (request.headers.host ?? "").replace(/:\d+$/, "");

/** The request's headers for the dev server, which runs an agent's code and so never sees the harness's own cookie, nor any
    cookie or key where the person is signed in. */
function forward(request: IncomingMessage, port: number, front?: Front): Record<string, string> {
  const { cookie, "accept-encoding": packed, host, ...rest } = request.headers;
  if (front) delete rest.authorization;
  const others = (front ? "" : cookie ?? "").split("; ").filter((c) => c !== "" && !c.startsWith("harness="));
  return { ...(rest as Record<string, string>), host: `127.0.0.1:${port}`, ...(others.length > 0 ? { cookie: others.join("; ") } : {}) };
}
