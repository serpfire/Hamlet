// Looking at what an agent built: the service runs the project's own dev server in the task's worktree, takes pictures
// in a real browser, and measures what a script can judge. The agent gets both back and goes on from there.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ChildProcess, ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Readable } from "node:stream";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page, type Request } from "playwright-core";
import { Bench } from "./bench.ts";
import { bridge, type Bridge } from "./bridge.ts";
import { Refused, type Engine } from "./engine.ts";
import { cleanEnv, guarded, scratch } from "./exec.ts";
import { type Found, inWords, onPhone, PHONE, SLIDES } from "./phone.ts";
import { showsOn } from "./ports.ts";
import { commandWords, type Project } from "./project.ts";
import { sessionOf } from "./plans.ts";
import { processes } from "./processes.ts";
import { UNTOUCHED, type Repo } from "./repo.ts";
import { screenLook } from "./screens.ts";
import type { Row } from "./store.ts";
import { findSpot } from "../ui/spot.js";

/** One thing done on a page: a click on the words that name something, text typed into the field that has that name, or a wait
    until words are there, or gone, for `seconds` at most. */
export type Step = Readonly<{ click?: string; type?: string; into?: string; wait_for?: string; wait_gone?: string; seconds?: number }>;
export type Ask = Readonly<{ path: string; steps?: readonly Step[] }>;
const narrow = (size: string): boolean => parseInt(size) < PHONE;
const types = (ask: Ask): boolean => (ask.steps ?? []).some((s) => s.type !== undefined);
const words = (w: unknown): boolean => typeof w === "string" && w.trim() !== "";
const isStep = (s: any): boolean => {
  const kinds = ["click", "type", "wait_for", "wait_gone"].filter((k) => s?.[k] !== undefined);
  if (kinds.length !== 1 || typeof s[kinds[0]] !== "string") return false;
  if (kinds[0] === "type") return typeof s.into === "string";
  return kinds[0] === "click" || (words(s[kinds[0]]) && (s.seconds === undefined || (Number.isFinite(s.seconds) && s.seconds > 0)));
};
export type Shot = Readonly<{ path: string; file: string; size: string; png: Buffer; problems: readonly string[]; blocks: readonly string[] }>;
/** A page as someone saw it: its path, the window it was in, and the page itself, element by element (`ui/copy.js`). */
export type Seen = Readonly<{ tree: object; boxes: readonly (readonly number[])[]; lost: number; quirks: boolean }>;
export type Spot = Readonly<{ path: string; width: number; height: number; page: Seen }>;
/** A picture with a drawing on it. `same` is false when the page could not be made as it was, and then only the drawing is on it. */
export type Drawn = Readonly<{ png: Buffer; same: boolean; off: number; lost: number }>;
/** A drawing and where it sat in that window. */
export type Laid = Readonly<{ png: Buffer; x: number; y: number; w: number; h: number }>;
type Preview = NonNullable<Project["preview"]>;
type Server = Readonly<{ child: ChildProcess; port: number; packages: string; said: () => string; answers: () => Promise<boolean> }>;

const MOST = 6;
const IDLE_MS = 30 * 60_000;
/** How long a step waits for words when it does not say, and how long all the waits of one page may take. */
const WAIT_MS = 20_000, WAITS_MS = 60_000;
/** How long a page may take to show the thing a question is about. */
const FIND_MS = 20_000;
/** What the browser says of work on a page that went elsewhere meanwhile. */
const MOVED = /Execution context was destroyed|Cannot find context with specified id|interrupted by another navigation|net::ERR_ABORTED/;

/** Whether the browser is closed, or is just closing: the work in it can fail a moment before it is known to be gone. */
const closes = (browser: Browser): Promise<boolean> => new Promise((resolve) => {
  if (!browser.isConnected()) return resolve(true);
  const gone = (): void => (clearTimeout(timer), resolve(true)), timer = setTimeout(() => (browser.off("disconnected", gone), resolve(false)), 2000);
  browser.once("disconnected", gone);
});

/** What a script can judge on a drawn page. Runs in the browser, so it uses nothing from this file. */
function measure(minText: number): { blank: boolean; problems: string[]; blocks: string[] } {
  const seen = (e: Element): boolean => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    // Words kept for screen readers alone are drawn a pixel or two across.
    return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && Number(s.opacity) > 0.05;
  };
  const words = (e: Element): string => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(" ").trim();
  const name = (e: Element): string => `"${words(e).slice(0, 40)}"`;
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rgba = (color: string): number[] => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top: number[], under: number[]): number[] => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const light = ([r, g, b]: number[]): number => {
    const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  // The colour behind an element, or null when a picture or gradient is there and the answer is not one colour.
  const behind = (e: Element | null): number[] | null => {
    if (!e) return [...rgba(getComputedStyle(document.documentElement).colorScheme.startsWith("dark") ? "#121212" : "#fff")];
    const s = getComputedStyle(e);
    if (s.backgroundImage !== "none") return null;
    const own = rgba(s.backgroundColor);
    if (own[3] === 1) return own;
    const under = behind(e.parentElement);
    return under && over(own, under);
  };
  const texts = [...document.body.querySelectorAll("*")].filter((e) => words(e) !== "" && !["SCRIPT", "STYLE", "NOSCRIPT"].includes(e.tagName) && seen(e));
  const small = texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < minText);
  const faint = texts.flatMap((e) => {
    const back = behind(e);
    if (!back) return [];
    const front = over(rgba(getComputedStyle(e).color), back);
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    return ratio < 4.5 ? [`${name(e)} ${ratio.toFixed(1)}:1`] : [];
  });
  const cut = texts.filter((e) => ["hidden", "clip"].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1);
  // About how many characters fit on a line of running text. Past 95 the eye loses its place, which wide screens cause.
  const long = texts.flatMap((e) => {
    canvas.font = getComputedStyle(e).font;
    const all = words(e), fit = Math.round(e.clientWidth / (canvas.measureText(all).width / all.length));
    return all.length > fit && fit > 95 ? [`${name(e)} about ${fit} characters`] : [];
  });
  const some = (list: string[]): string => `${[...new Set(list)].slice(0, 6).join(", ")}${list.length > 6 ? ` and ${list.length - 6} more` : ""}`;
  const wide = document.documentElement.scrollWidth - innerWidth;
  // Nothing at all is drawn: no words, no picture, no field.
  const blank = document.body.innerText.trim() === "" && ![...document.querySelectorAll("img, svg, canvas, video, input, button, iframe")].some(seen);
  return {
    blank,
    blocks: wide > 1 ? [`the page scrolls sideways by ${wide}px`] : [],
    problems: [
      ...(small.length ? [`text under ${minText}px: ${some(small.map(name))}`] : []),
      ...(faint.length ? [`contrast under 4.5:1: ${some(faint)}`] : []),
      ...(long.length ? [`lines too long to read easily: ${some(long)}`] : []),
      ...(cut.length ? [`words cut off: ${some(cut.map(name))}`] : []),
    ],
  };
}

/** Whether anything listens there. It asks for ten seconds, since a dev server that restarts itself is away for a moment. */
async function answers(asked: () => Promise<boolean>, tries = 40): Promise<boolean> {
  const open = await asked();
  if (open || tries <= 1) return open;
  await new Promise((r) => setTimeout(r, 250));
  return answers(asked, tries - 1);
}
const listens = (port: number) => (): Promise<boolean> => new Promise((resolve) => {
  const socket = connect(port, "127.0.0.1", () => (socket.destroy(), resolve(true))).once("error", () => resolve(false));
});

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

/** Which browser takes the pictures. Chrome does, and on Linux, where it is often not there, one made from the same code. */
export function browserAt(named?: string | null, has: (at: string) => boolean = existsSync): Readonly<{ executablePath: string } | { channel: string }> {
  const other = process.platform !== "linux" || has("/opt/google/chrome/chrome") ? undefined : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/usr/bin/brave-browser", "/snap/bin/chromium"].find(has);
  return named ? { executablePath: named } : other ? { executablePath: other } : { channel: "chrome" };
}

type Asked = Readonly<{ what: string; at: number; end: number | null }>;

/** What keeps a page loading: the requests still open, the longest first, and those it makes again and again. An address goes
    without what follows its "?", which can hold a key or a client's data. */
export function busyWith(asked: readonly Asked[], now: number): string {
  const secs = (from: number): string => `${((now - from) / 1000).toFixed(0)} seconds`;
  const open = asked.filter((a) => a.end === null).sort((a, b) => a.at - b.at);
  const again = [...Map.groupBy(asked, (a) => a.what)].filter(([, all]) => all.length >= 3).sort((a, b) => b[1].length - a[1].length);
  const few = (all: readonly string[]): string => `${all.slice(0, 5).join(", ")}${all.length > 5 ? ` and ${all.length - 5} more` : ""}`;
  const said = [
    ...(open.length > 0 ? [`still open: ${few(open.map((a) => `${a.what} (for ${secs(a.at)})`))}`] : []),
    ...(again.length > 0 ? [`asked again and again: ${few(again.map(([what, all]) => `${what} (${all.length} times)`))}`] : []),
  ];
  return said.length === 0 ? "" : `: ${said.join("; ")}`;
}

/** One thing a page did or was not let do. `fault` marks a stop that is this harness's doing and not the page's. */
type Did = Readonly<{ what: string; why: string | null; status?: number; fault?: true }>;
/** Whether a screen failed for a reason outside the change: the preview's own packages did not come, or the live API answered
 *  with a fault of its own. A fault the dev server gives for the project's own files is the change's. */
export function outsideFault(blocks: readonly string[], origin: string): boolean {
  const outer = (b: string): boolean => {
    const url = /^the console shows an error: Failed to load resource: the server responded with a status of 5\d\d\b.*\((https?:[^)]+)\)$/.exec(b)?.[1];
    return url !== undefined && URL.canParse(url) && (new URL(url).origin !== new URL(origin).origin || new URL(url).pathname.startsWith("/node_modules/.vite/"));
  };
  // What the page then logs or throws follows from it. How the page is laid out does not.
  return blocks.some(outer) && blocks.every((b) => /^the (?:console shows|page threw|page never|page came up blank)/.test(b));
}

/** The live routes that failed on a page and that the change says nothing of, when nothing else is wrong there. A route is known by
    the words in its address. Null when anything else is wrong, or a route could be the change's own. */
export function unrelated(blocks: readonly string[], origin: string, patch: string): string[] | null {
  const routes = blocks.map((b) => {
    const url = /^the console shows an error: Failed to load resource: the server responded with a status of [45]\d\d\b.*\((https?:[^)]+)\)$/.exec(b)?.[1];
    return url !== undefined && URL.canParse(url) && (new URL(url).origin !== new URL(origin).origin || new URL(url).pathname.startsWith("/api/")) ? new URL(url).pathname : null;
  });
  if (blocks.length === 0 || routes.some((r) => r === null)) return null;
  const named = (route: string): boolean => {
    const words = route.split("/").filter((w) => /[a-z]{3}/i.test(w) && !/^(?:api|v\d+)$/.test(w) && !/^[0-9a-f-]{16,}$/i.test(w));
    return words.length === 0 || words.some((w) => patch.includes(w));
  };
  return (routes as string[]).some(named) ? null : [...new Set(routes as string[])];
}

/** A project's own way to open a preview signed in. The page is an agent's code in the browser of someone who is signed in, so
    `policy` says which sites it may reach, and `answer` stands between it and the API. */
export type Front = Readonly<{
  /** The name previews are opened at, on the port the preview has. A helper on the person's machine answers there. */
  host: string;
  policy: (origin: string) => string;
  /** Answers a request that is not the dev server's to answer, or gives false. `made` holds what this preview has made. */
  answer: (request: IncomingMessage, response: ServerResponse, made: Set<string>, log: (did: Did) => void) => Promise<boolean>;
}>;
/** How every answer to a request that `preview.access` stopped begins. An app that logs such an answer is right to, so it is not a fault of the page. */
const STOPPED = "Stopped by the harness: ";

/** What `preview.access` exports. `said` grows with each thing the page was not let do. */
type Access = Readonly<{
  settings: () => BrowserContextOptions;
  /** How a preview is opened signed in, in the person's own browser. */
  front?: Front;
  /** `sent` says how many times this task's looks have been let make a request, in all its windows, so that `access` can cap it.
      What is logged with no `why` counts, from that moment on. */
  open: (context: BrowserContext, base: string, log: (did: Did) => void, sent: (what: string) => number) => Promise<Readonly<{ origin: string; said: readonly string[] }>>;
}>;

export class Looks {
  private readonly engine: Engine;
  private readonly repo: Repo;
  private readonly project: Project;
  private readonly servers = new Map<string, Promise<Server>>();
  private readonly idle = new Map<string, NodeJS.Timeout>();
  /** How long a page has to stop loading, in milliseconds. */
  rest = 8000;
  private browser: Promise<Browser> | null = null;
  private access: Promise<Access> | null = null;

  constructor(engine: Engine, repo: Repo) {
    this.engine = engine;
    this.repo = repo;
    this.project = repo.project;
  }

  /** What the project says an agent may do on its pages. */
  get about(): string | undefined {
    return this.preview.about;
  }

  /** The rules for screens, for a builder whose brief could not tell that its work is on one. Null once its session has them. */
  rulesFor(attempt: string): string | null {
    const { store } = this.engine, row = store.one("select t.id, t.files, a.provider from attempts a join tasks t on t.id = a.task where a.id = ?", attempt);
    return row ? screenLook(store, this.project, { task: row.id, attempt, session: sessionOf(store, row.provider, attempt), files: JSON.parse(row.files) }) : null;
  }

  private get preview(): Preview {
    if (!this.project.preview) throw new Refused(["this project has no preview set up, so there is nothing to look at"]);
    return this.project.preview;
  }

  /** Whether the project has a way to open a preview as someone new, so that a builder is asked if its screen is one they face. */
  get newcomers(): boolean {
    return this.preview.also.length > 0;
  }

  /** Keeps what a builder says of its screens: whether someone new to the app faces them. The last word counts. */
  faced(task: string, byNew: boolean): void {
    this.engine.store.set(`newcomer.${task}`, byNew ? "yes" : "no");
  }

  /** The tasks that have pictures and still have their copy of the code, without those that were dropped. */
  shown(): string[] {
    const there = this.repo.kept();
    return this.engine.store.all("select l.task from (select distinct task from looks) l join tasks t on t.id = l.task where t.state != 'dropped'").map((l) => l.task as string).filter(there);
  }

  /** The project's other ways to open this task's preview, those its worktree can do. Until its builder has said, they are
     shown. */
  also(task: string): Readonly<{ label: string; to: string }>[] {
    if (this.engine.store.setting(`newcomer.${task}`) === "no") return [];
    return this.preview.also.filter((a) => existsSync(join(this.repo.tree(task), a.has))).map(({ label, to }) => ({ label, to }));
  }

  /** Whether a task has a screen that can still be opened: a look was taken of it, and its worktree is there. */
  stands(task: string): boolean {
    return this.engine.store.one("select 1 from looks where task = ?", task) !== undefined && existsSync(this.repo.tree(task));
  }

  /** The one browser all looks share. */
  private async open(): Promise<Browser> {
    const known = (this.browser ??= chromium.launch(browserAt(this.preview.browser)).catch((error: Error) => {
      this.browser = null;
      throw error;
    }));
    const browser = await known;
    if (browser.isConnected()) return browser;
    // Another look may have replaced it already.
    if (this.browser === known) {
      this.browser = null;
      this.engine.store.event("browser.replaced", "service", {});
    }
    return this.open();
  }

  /** Work on the task's app in the shared browser. When the browser closes under it, whatever then failed says nothing of the page. */
  private async inBrowser<T>(task: string, work: (browser: Browser, port: number) => Promise<T>): Promise<T> {
    const [{ port }, browser] = await Promise.all([this.server(task), this.open()]);
    return work(browser, port).catch(async (error: Error) => {
      if (!(await closes(browser))) throw error;
      console.error("look: the browser closed during a look at", task, error.message.split("\n")[0].slice(0, 200));
      throw new Refused(["the browser that takes the pictures closed while it was at work. That says nothing about your change, and this look is not counted. Do the same again: a new browser is opened for it"]);
    });
  }

  /** A window on the task's app, signed in when the project has a way to. Everything it changes in the app is kept in the record. */
  private async window(browser: Browser, task: string, port: number, options: BrowserContextOptions): Promise<Readonly<{ context: BrowserContext; origin: string; said: readonly string[]; faults: () => number }>> {
    const base = `http://127.0.0.1:${port}`, { access, signIn } = this.preview;
    if (!access) return { context: await browser.newContext({ ...options, ...(signIn ? { storageState: signIn } : {}) }), origin: base, said: [], faults: () => 0 };
    const way = await this.way(access), context = await browser.newContext({ ...options, ...way.settings() });
    let faults = 0;
    try {
      const opened = await way.open(context, base, (did) => ((faults += did.fault ? 1 : 0), this.engine.store.event("look.acted", task, did)),
        (what) => this.engine.store.one("select count(*) n from events where type = 'look.acted' and ref = ? and json_extract(data, '$.what') = ? and json_extract(data, '$.why') is null", task, what)!.n);
      return { context, ...opened, faults: () => faults };
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  private way(access: string): Promise<Access> {
    return (this.access ??= import(pathToFileURL(access).href));
  }

  /** How this project's previews are opened signed in, or undefined when they are not. */
  async front(): Promise<Front | undefined> {
    const { access } = this.preview;
    return access ? (await this.way(access)).front : undefined;
  }

  /** The port of the task's dev server, started if it is not running. */
  async address(task: string): Promise<number> {
    return (await this.server(task)).port;
  }

  /** The task's dev server, started once and kept until nobody has used it for a while. */
  private async server(task: string): Promise<Server> {
    clearTimeout(this.idle.get(task));
    this.idle.set(task, setTimeout(() => this.end(task), IDLE_MS).unref());
    const known = this.servers.get(task);
    if (known) {
      const server = await known;
      if ((await answers(server.answers)) && server.packages === this.packages(task)) return server;
      // Another look may have replaced it while this one was asking.
      if (this.servers.get(task) !== known) return this.server(task);
      this.servers.delete(task);
      kill(server.child);
      this.engine.store.event("server.replaced", task, { port: server.port });
    }
    const starting = this.startServer(task);
    this.servers.set(task, starting);
    // By the time one ends, another may stand in its place.
    const gone = (): unknown => this.servers.get(task) === starting && this.servers.delete(task);
    starting.then(({ child }) => child.on("close", gone), gone);
    return starting;
  }

  /** Which packages stand in the task's worktree. */
  private packages(task: string): string {
    const at = join(this.repo.tree(task), this.preview.folder, "node_modules"), shared = join(at, ".from");
    // Links made again to the same shared set are the same packages, and a page that is open on them goes on working.
    return existsSync(shared) ? readFileSync(shared, "utf8") : String(statSync(at, { throwIfNoEntry: false })?.ino ?? "none");
  }

  /** The way to a dev server that Linux's fence gives a network of its own, or null where it shares this machine's. */
  private async across(port: number): Promise<Bridge | null> {
    if (process.platform !== "linux" || this.preview.network) return null;
    const temp = scratch();
    try {
      const way = await bridge(temp.path, port);
      return { ...way, close: () => (way.close(), temp.drop()) };
    } catch (error) {
      temp.drop();
      throw error;
    }
  }

  private async startServer(task: string): Promise<Server> {
    // A worktree made again, as when the owner's answer sends a change back, has no packages yet.
    await this.repo.whole(task);
    const failed = await new Bench(this.repo).setUp(this.repo.tree(task), new AbortController().signal);
    if (failed !== null) throw new Refused([failed]);
    const port = await freePort(), packages = this.packages(task);
    const [program, ...args] = commandWords(this.preview.run.replaceAll("PORT", String(port)));
    const cwd = join(this.repo.tree(task), this.preview.folder);
    // It runs the agent's code, so it is fenced as the agent's tests are.
    const across = await this.across(port), [first, ...rest] = across?.wrap([program, ...args]) ?? [program, ...args];
    const [command, all] = guarded(first, rest, this.repo.tree(task), this.preview.network, across ? [across.folder] : [], across ? [across.folder] : []);
    const child = processes.start(command, all, { cwd, env: cleanEnv({ PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] }, { what: "Dev server for its screens", ref: task }) as ChildProcessByStdio<null, Readable, Readable>;
    let said = "";
    let over = false;
    [child.stdout, child.stderr].forEach((s) => s.on("data", (d) => (said = (said + d).slice(-4000))));
    child.on("error", (error) => ((over = true), (said += error.message)));
    child.on("close", () => ((over = true), across?.close()));
    child.on("error", () => across?.close());
    const server = { child, port, packages, said: () => said, answers: across?.answers ?? listens(port) };
    for (let tries = 0; tries < 240; tries += 1) {
      // Its worktree was taken from under it as it started.
      if (over && this.repo.unmade(task)) return this.startServer(task);
      if (over) throw new Refused([`the dev server stopped: ${said.trim().slice(-1500)}`]);
      if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) return server;
      await new Promise((r) => setTimeout(r, 250));
    }
    kill(child);
    throw new Refused([`the dev server did not answer within a minute: ${said.trim().slice(-1500)}`]);
  }

  /** Takes one picture per size of each page asked for, and keeps them against the exact code they show. */
  async take(task: string, attempt: string, asks: readonly Ask[]): Promise<readonly Shot[]> {
    const { sizes } = this.preview;
    if (asks.length === 0 || asks.length * sizes.length > MOST) throw new Refused([`ask for 1 to ${Math.floor(MOST / sizes.length)} pages at a time`]);
    const bad = asks.filter((a) => typeof a?.path !== "string" || !a.path.startsWith("/") || a.path.startsWith("//"));
    if (bad.length > 0) throw new Refused(["a page is a path on this site, such as /reports"]);
    if (asks.some((a) => a.steps !== undefined && !(Array.isArray(a.steps) && a.steps.every(isStep)))) throw new Refused(["a step is a click, or a type with the field it goes into, or a wait_for or wait_gone with the words to wait for"]);
    const tree = await this.repo.snapshot(task), screen = await this.repo.drawn(task, tree, this.shows);
    return this.inBrowser(task, (browser, port) => this.pictures(browser, port, task, attempt, asks, tree, screen));
  }

  private async pictures(browser: Browser, port: number, task: string, attempt: string, asks: readonly Ask[], tree: string, screen: string): Promise<readonly Shot[]> {
    const { sizes, scheme } = this.preview, { store } = this.engine;
    const n = store.one("select count(distinct look) n from looks where task = ?", task)!.n + 1;
    // Counted for this try alone, so a task that is tried again, perhaps since looking did not work, can look again.
    // One this harness spoiled is not counted either, up to as many again, so no page can earn looks without end.
    const { used, all } = store.one("select count(*) \"all\", count(*) filter (where json_extract(data, '$.spoiled') is null) used from events where type = 'look.taken' and ref = ?", attempt)!;
    const most = this.preview.most + store.one("select coalesce(sum(json_extract(data, '$.looks')), 0) n from events where type = 'looks.given' and ref = ?", attempt)!.n;
    if (used >= most || all >= 2 * most) throw new Refused([`you have looked at ${used >= most ? used : all} versions, which is the most for now: go back to the best one if this is not it, and stop. If more would really help, ask with ask_lead and say what is still wrong`]);
    const folder = join(this.project.work, "looks", task.replace("/", "--"));
    mkdirSync(folder, { recursive: true });
    // The newest picture of each page and size, to tell a version that looks just the same.
    const shotsBefore = store.all("select path, size, file from looks where task = ? order by look desc, rowid desc", task);
    const shots: (Shot & { phone: string | null })[] = [];
    let spoiled = false, same = shotsBefore.length > 0;
    const outside: boolean[] = [];
    let patch: string | null = null;
    const untouched = screen === UNTOUCHED, before = untouched ? [] : await this.before(task);
    for (const [i, a] of asks.entries()) {
      // What is typed is mostly saved, so it is done once and not again at each size.
      for (const size of types(a) ? sizes.slice(0, 1) : sizes) {
        const [width, height] = size.split("x").map(Number);
        const { context, origin, said, faults } = await this.window(browser, task, port, { viewport: { width, height }, colorScheme: scheme, hasTouch: narrow(size) });
        try {
          const { blank, phone, ...drawn } = await this.one(await context.newPage(), origin, a, said), way = JSON.stringify([a.path, size, a.steps ?? []]);
          // A page that did not come up well is set beside no other look, and no other beside it.
          const well = faults() === 0 && drawn.blocks.every((b) => b.startsWith(SLIDES)), at = phone && inWords(phone, well ? before.filter((b) => b.way === way).map((b) => b.found) : [], untouched);
          const unseen = types(a) && !narrow(size) && sizes.some(narrow) && !asks.some((b) => b.path === a.path && !types(b)) && !store.one("select 1 from looks where task = ? and screen = ? and path = ? and cast(size as integer) < ?", task, screen, a.path, PHONE);
          const seen = { ...drawn, blocks: at ? [...drawn.blocks.filter((b) => !b.startsWith(SLIDES)), ...at.blocks] : drawn.blocks, problems: [...drawn.problems, ...(at?.problems ?? []), ...(unseen ? [`you typed on this page, so it was seen at ${size} only. Look at it once more without typing, to see it on a phone`] : [])] };
          // A live route that fails and that this change has nothing to do with is told and fails nobody.
          const routes = seen.blocks.length === 0 ? null : unrelated(seen.blocks, origin, (patch ??= (await this.repo.live(task)).map((f) => f.patch).join("")));
          const shot = routes === null ? seen : { ...seen, blocks: [], problems: [...seen.problems, `not from your change, so leave it: the live API failed at ${routes.join(", ")}`] };
          const last = shotsBefore.find((s) => s.path === a.path && s.size === size);
          same &&= last !== undefined && existsSync(join(folder, last.file)) && readFileSync(join(folder, last.file)).equals(shot.png);
          const file = `${n}-${i + 1}-${size}.png`;
          writeFileSync(join(folder, file), shot.png);
          shots.push({ ...shot, file, size, path: a.path, phone: phone && well ? JSON.stringify({ way, found: phone }) : null });
          if (shot.blocks.length > 0) outside.push(outsideFault(shot.blocks, origin));
          spoiled ||= blank || (shot.blocks.length > 0 && faults() > 0);
        } finally {
          await context.close();
        }
      }
    }
    // Nothing but a fault from outside kept this look from being a good one.
    const outer = outside.length > 0 && outside.every(Boolean);
    // A version that looks just like the one before it has used up nothing either.
    spoiled ||= outer || same;
    store.tx(() => {
      shots.forEach((s) => store.run("insert into looks (task, look, tree, screen, outside, path, size, file, problems, blocks, phone, at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        task, n, tree, screen, outer ? 1 : 0, s.path, s.size, s.file, JSON.stringify(s.problems), JSON.stringify(s.blocks), s.phone, store.now()));
      store.event("look.taken", attempt, { look: n, pages: asks.map((a) => a.path), ...(spoiled ? { spoiled } : {}) });
    });
    return shots;
  }

  /** What a phone showed of each page, and the way it was opened, before this task changed a screen. It counts only while the task stands on
      those same screens. One that was set on a newer main has what is wrong there from others, and what they mended excuses nothing. */
  private async before(task: string): Promise<readonly Readonly<{ way: string; found: Found }>[]> {
    const looks = this.engine.store.all("select tree, phone from looks where task = ? and screen = ? and phone is not null", task, UNTOUCHED), same = new Set<string>();
    for (const tree of new Set<string>(looks.map((l) => l.tree))) if ((await this.repo.drawn(task, tree, this.shows).catch(() => null)) === UNTOUCHED) same.add(tree);
    return looks.filter((l) => same.has(l.tree)).map((l) => JSON.parse(l.phone));
  }

  /** One picture of a page with a drawing laid over it where it was drawn. The page is not opened again: it is built from what
      was in the person's browser, with no script, and each thing on it is measured against where it stood there. */
  under(task: string, spot: Spot, top: Laid): Promise<Drawn> {
    return this.inBrowser(task, (browser, port) => this.laidOver(browser, port, task, spot, top));
  }

  private async laidOver(browser: Browser, port: number, task: string, spot: Spot, top: Laid): Promise<Drawn> {
    const { context, origin } = await this.window(browser, task, port, { viewport: { width: Math.min(5120, Math.max(200, Math.round(spot.width))), height: Math.min(4000, Math.max(200, Math.round(spot.height))) }, colorScheme: this.preview.scheme });
    try {
      const page = await context.newPage(), at = `${origin}${spot.path}`.split("#")[0];
      // At its own address, so its styles, fonts and pictures are found. The policy keeps every script in it from running.
      await page.route((url) => url.href.split("#")[0] === new URL(at).href, (route) => route.fulfill({ contentType: "text/html", headers: { "Content-Security-Policy": "script-src 'none'" }, body: spot.page.quirks ? "<html></html>" : "<!doctype html>" }));
      await page.goto(at, { waitUntil: "load", timeout: 30_000 });
      await page.evaluate(rebuild, spot.page.tree);
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const { off, blank } = await page.evaluate(compare, { boxes: spot.page.boxes, area: top });
      const same = off === 0;
      await page.evaluate(({ same, laid }) => {
        if (!same) document.documentElement.replaceChildren(), document.documentElement.removeAttribute("class"), (document.documentElement.style.cssText = "background:#fff");
        const image = new Image();
        image.src = `data:image/png;base64,${laid.png}`;
        image.style.cssText = `all:initial;position:fixed;z-index:2147483647;max-width:none;margin:0;border:0;left:${laid.x}px;top:${laid.y}px;width:${laid.w}px;height:${laid.h}px`;
        // Above a window the page has open, which stands over everything else.
        image.popover = "manual";
        document.documentElement.append(image);
        image.showPopover();
        return image.decode();
      }, { same, laid: { ...top, png: top.png.toString("base64") } });
      return { png: await page.screenshot({ animations: "disabled" }), same, off, lost: spot.page.lost + blank };
    } finally {
      await context.close();
    }
  }

  private async one(page: Page, base: string, ask: Ask, said: readonly string[]): Promise<Omit<Shot, "file" | "size" | "path"> & { blank: boolean; phone: Found | null }> {
    const errors: string[] = [], theirs = new Set<string>();
    // A picture another site does not have, such as the icon of a site with none, is not the page's own fault. Its own pictures are.
    page.on("response", (r) => r.status() >= 400 && r.request().resourceType() === "image" && new URL(r.url()).origin !== new URL(base).origin && theirs.add(r.url()));
    page.on("pageerror", (e) => errors.push(`the page threw: ${e.message.slice(0, 200)}`));
    // A key a page printed is not passed on, and what this harness refused the page is told in its own words below.
    page.on("console", (m) => m.type() === "error" && !/status of 403/.test(m.text()) && !(said.length > 0 && m.text().includes(STOPPED)) && !(/^Failed to load/.test(m.text()) && theirs.has(m.location().url)) && errors.push(`the console shows an error: ${m.text().replace(/eyJ[\w.-]+/g, "(a key)").slice(0, 200)}${/^Failed to load/.test(m.text()) ? ` (${m.location().url.split("?")[0].slice(0, 200)})` : ""}`));
    const asked = new Map<Request, Asked>(), waits: string[] = [];
    page.on("request", (r) => asked.set(r, { what: `${r.method()} ${r.url().split("?")[0].slice(0, 200)}`, at: Date.now(), end: null }));
    const over = (r: Request): void => void (asked.has(r) && asked.set(r, { ...asked.get(r)!, end: Date.now() }));
    page.on("requestfinished", over), page.on("requestfailed", over);
    // Why the page did not come to rest, or null when it did. Only a wait the agent asked for gives it more time.
    let busy: string | null = null, left = WAITS_MS;
    const settle = (timeout = this.rest): Promise<void> => page.waitForLoadState("networkidle", { timeout }).then(() => {}, () => void (busy = `the page never stopped loading${busyWith([...asked.values()], Date.now())}`));
    const wait = async ({ wait_for: here, wait_gone: gone, seconds }: Step): Promise<void> => {
      const from = Date.now(), most = Math.min(seconds === undefined ? WAIT_MS : seconds * 1000, left), it = page.getByText((here ?? gone)!).filter({ visible: true }).first();
      const came = most > 0 && (await it.waitFor({ state: here === undefined ? "detached" : "visible", timeout: most }).then(() => true, () => false));
      const took = Date.now() - from, secs = `${(took / 1000).toFixed(1)} seconds`;
      if (came) waits.push(`"${here ?? gone}" was ${here === undefined ? "gone" : "there"} after a wait of ${secs}`);
      else errors.push(`the page never ${here === undefined ? "stopped showing" : "showed"} "${here ?? gone}" in ${secs}`);
      // What is left of this wait goes to a page that was still loading.
      if (busy !== null) busy = null, await settle(Math.max(1, most - took));
      left -= Date.now() - from;
    };
    await page.goto(base + ask.path, { waitUntil: "load", timeout: 30_000 });
    await settle();
    for (const step of ask.steps ?? []) {
      const { click: words, type, into } = step;
      if (step.wait_for !== undefined || step.wait_gone !== undefined) {
        await wait(step);
        continue;
      }
      if (words === undefined) {
        await page.getByLabel(into!).or(page.getByPlaceholder(into!)).or(page.getByRole("textbox", { name: into! })).first().fill(type!, { timeout: 5000 }).catch(() => {
          throw new Refused([`no field on ${ask.path} is named "${into}"`]);
        });
        continue;
      }
      const target = page.getByRole("button", { name: words }).or(page.getByRole("link", { name: words })).or(page.getByRole("tab", { name: words })).or(page.getByText(words, { exact: true })).first();
      await target.click({ timeout: 5000 }).catch(() => {
        throw new Refused([`nothing on ${ask.path} that says "${words}" could be clicked`]);
      });
      await settle();
    }
    const found = await page.evaluate(measure, this.preview.minText), png = await page.screenshot();
    // A page on which this cannot be measured is still seen.
    const phone = page.viewportSize()!.width >= PHONE ? null : ((await page.evaluate(`(() => { try { return (${onPhone})(); } catch (e) { return String(e); } })()`)) as Found | string), failed = typeof phone === "string" ? [`what a phone shows badly could not be measured here: ${phone}`] : [];
    return { png, blank: found.blank, phone: typeof phone === "string" ? null : phone, problems: [...found.problems, ...failed, ...new Set(said), ...waits], blocks: [...new Set([...(found.blank ? ["the page came up blank"] : []), ...found.blocks, ...errors, ...(busy === null ? [] : [busy])])] };
  }

  /** Which of these things are not in sight on their pages, by number. Each page is opened once, at the first size. */
  missing(task: string, things: readonly Readonly<{ path: string; on: string }>[], wait = FIND_MS): Promise<number[]> {
    return this.inBrowser(task, (browser, port) => this.absent(browser, port, task, things, wait));
  }

  private async absent(browser: Browser, port: number, task: string, things: readonly Readonly<{ path: string; on: string }>[], wait: number): Promise<number[]> {
    const [width, height] = this.preview.sizes[0].split("x").map(Number), missing: number[] = [];
    for (const [path, group] of Map.groupBy(things.map((t, n) => ({ ...t, n })), (t) => t.path)) {
      const { context, origin } = await this.window(browser, task, port, { viewport: { width, height }, colorScheme: this.preview.scheme });
      try {
        const page = await context.newPage(), ends = Date.now() + wait;
        // A page that goes on to another address, or loads anew, cuts off the opening or the search. Its next document is searched then.
        const uncut = <T>(work: Promise<T>): Promise<T | null> => work.catch((error: Error) => { if (MOVED.test(error.message)) return null; throw error; });
        await uncut(page.goto(origin + path, { waitUntil: "load", timeout: 30_000 })).catch((error: Error) => {
          throw error.name === "TimeoutError" ? new Refused([`${path} did not finish opening in 30 seconds, so nothing on it could be looked for. See with the look tool what it waits for`]) : error;
        });
        let left = group;
        while (left.length > 0) {
          const found = await uncut(page.evaluate(`((find) => ${JSON.stringify(left.map((t) => t.on))}.map((on) => find(on) !== null))(${findSpot})`) as Promise<boolean[]>);
          if (found !== null) left = left.filter((_, i) => !found[i]);
          if (Date.now() > ends) {
            if (found === null) throw new Refused([`${path} kept loading anew for ${Math.round(wait / 1000)} seconds, so nothing on it could be looked for. That says nothing about your words. Find what makes the page load again, or ask about another page`]);
            break;
          }
          if (left.length > 0) await page.waitForTimeout(500);
        }
        missing.push(...left.map((t) => t.n));
      } finally {
        await context.close();
      }
    }
    return missing.sort((a, b) => a - b);
  }

  /** Puts the worktree back to a version that was looked at. */
  async goBack(task: string, attempt: string, look: number): Promise<void> {
    const row = this.engine.store.one("select tree from looks where task = ? and look = ?", task, look);
    if (!row) throw new Refused([`there is no version ${look}`]);
    await this.repo.restore(task, row.tree);
    this.engine.store.event("look.restored", attempt, { look });
  }

  /** A part of a screen, as `preview.paths` has it. A test there is nothing to look at. */
  private readonly shows = (path: string): boolean => showsOn(path, this.project.preview);

  /** The look that counts for a screen as it now is: the newest one of the same files, whatever else the task has changed since.
      One that a fault from outside spoiled counts only when there is no other. */
  private async counts(task: string, tree: string): Promise<Row[]> {
    const screen = await this.repo.drawn(task, tree, this.shows);
    return this.engine.store.all(`select path, size, blocks, outside from looks where task = ? and look = (
      select look from looks where task = ? and (tree = ? or screen = ?) order by outside, look desc limit 1)`, task, task, tree, screen);
  }

  /** Whether all that is wrong with the look that counts came from outside the change. */
  async outside(task: string, tree: string): Promise<boolean> {
    return (await this.counts(task, tree)).some((r) => r.outside === 1);
  }

  /** What stops a change to a screen from passing: nobody looked at it as it now is, or what they saw is broken. With `show`, the owner is
      there to look and has to have been shown it. */
  async problems(task: string, tree: string, once = false, show = false): Promise<string[]> {
    const { store } = this.engine;
    // A nudge, or a change to no more than what a screen is given or does, needs one look. Only a larger change to the screen itself has to be improved and looked at again.
    const least = once ? 1 : this.preview.looks;
    const n = store.one("select count(distinct tree) n from looks where task = ?", task)!.n;
    const now = await this.counts(task, tree);
    if (now.length === 0) return ["You changed a screen but have not looked at it as it is now. Use the look tool, judge what you see, and fix what is weak in what your task changes."];
    const broken = now.flatMap((r) => JSON.parse(r.blocks).map((b: string) => `${r.path} at ${r.size}: ${b}`));
    if (broken.length > 0) return now[0].outside === 1 ? [...broken, "All of this came from the preview or the live API, and not from your change. Look once more. If it is the same, say so and stop: this turn is not counted."] : broken;
    if (n < least) return [`You have looked at ${n} of at least ${least} versions of this screen. Find the weakest thing your task draws, improve it, and look again.`];
    return show && !store.one("select 1 from events where type = 'tour.made' and ref = ?", task) ? ["The owner is there now and wants a say in how this screen looks and feels while you work on it. Show it with ask_on_screen: what it is, and what is really open about its look. That changes no file, so what you looked at still counts."] : [];
  }

  /** Ends a task's dev server and has a new one answer before it returns. */
  async restart(task: string): Promise<void> {
    const old = this.servers.get(task);
    this.servers.delete(task);
    await old?.then((s) => kill(s.child), () => {});
    await this.server(task);
    this.engine.store.event("server.restarted", task);
  }

  /** Ends a task's dev server. The next look or preview starts it again. */
  end(task: string): void {
    clearTimeout(this.idle.get(task));
    this.servers.get(task)?.then((s) => kill(s.child), () => {});
  }

  async close(): Promise<void> {
    [...this.servers.keys()].forEach((t) => this.end(t));
    await this.browser?.then((b) => b.close(), () => {});
  }
}

function kill(child: ChildProcess): void {
  try {
    process.kill(-child.pid!, "SIGKILL");
  } catch {
    child.kill("SIGKILL"); // The group is already gone; this ends the leader if it is still there.
  }
}

/** Runs in the page: builds what `copyPage` read. Made element by element, since a parser would move what is nested in ways it does not allow. */
function rebuild(tree: any): Promise<unknown> {
  const later: (() => void)[] = [];
  const make = (n: any): Node => {
    if (typeof n === "string") return document.createTextNode(n);
    const e = n.space ? document.createElementNS(n.space, n.tag) : document.createElement(n.tag);
    fill(e, n);
    return e;
  };
  const fill = (e: any, n: any): void => {
    for (const [k, v] of Object.entries(n.attrs)) try { k.startsWith("xlink:") ? e.setAttributeNS("http://www.w3.org/1999/xlink", k, v) : e.setAttribute(k, v); } catch { /* A name only a parser takes. No style can depend on it. */ }
    if (n.box !== undefined) e.hamlet = n.box;
    if (n.image) e.hamletImage = true;
    if (n.shadow && !e.shadowRoot) e.attachShadow({ mode: "open" }).append(...n.shadow.map(make));
    e.replaceChildren(...n.children.map(make));
    if (n.top === "modal") later.push(() => (e.removeAttribute("open"), e.showModal(), (document.activeElement as HTMLElement | null)?.blur()));
    if (n.top === "popover") later.push(() => e.showPopover());
    if (n.scroll) later.push(() => e.scrollTo({ left: n.scroll[0], top: n.scroll[1], behavior: "instant" }));
  };
  const root = document.documentElement;
  fill(root, tree);
  const sheets = [...document.querySelectorAll<HTMLLinkElement>("link[rel~=stylesheet]")].filter((l) => !l.sheet && !l.disabled);
  return Promise.all(sheets.map((l) => new Promise((r) => ((l.onload = r), (l.onerror = r), setTimeout(r, 10_000))))).then(() => document.fonts.ready).then(() => {
    later.forEach((f) => f());
    document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* One that never ends. The picture is taken without it. */ } });
  });
}

/** Runs in the page: how many things do not stand where the person saw them, and how many pictures did not come. A few in a
    thousand may differ where nothing was drawn. */
function compare({ boxes, area }: { boxes: readonly (readonly number[])[]; area: Readonly<{ x: number; y: number; w: number; h: number }> }): { off: number; blank: number } {
  let near = 0, far = 0, blank = 0, found = 0;
  const look = (root: Document | ShadowRoot): void => {
    for (const e of root.querySelectorAll<any>("*")) {
      if (e.shadowRoot) look(e.shadowRoot);
      if (e.hamletImage && !(e.complete && e.naturalWidth > 0)) blank += 1;
      if (e.hamlet === undefined) continue;
      found += 1;
      const [x, y, w, h] = boxes[e.hamlet], r = e.getBoundingClientRect();
      if (Math.max(Math.abs(r.left - x), Math.abs(r.top - y), Math.abs(r.width - w), Math.abs(r.height - h)) <= 2) continue;
      x < area.x + area.w && y < area.y + area.h && x + w > area.x && y + h > area.y ? (near += 1) : (far += 1);
    }
  };
  look(document);
  far += boxes.length - found;
  return { off: near > 0 || far > boxes.length / 200 ? near + far : 0, blank };
}
