// Every long-lived program this harness starts: agents, reviewers, tests, dev servers and deploys. Nobody can see a
// headless session on a screen, so each is kept here with what it is for, can be watched and closed, and takes
// everything it started with it when it ends. One that outlives a crash of the harness is found and closed at the start.
import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import * as linux from "./linux.ts";
import type { Store } from "./store.ts";

/** `what` it is, in plain words, and `ref`, the task attempt or batch it works for. `agents` is how many it may have at work at once, where it is more than one. */
export type About = Readonly<{ what: string; ref: string; model?: string; agents?: number }>;
export type Session = About & Readonly<{ pid: number; since: number; heard: number; context: number | null; memory: number; cpu: number }>;
type Kept = { about: About; since: number; heard: number; context: number | null; under: Map<number, string>; memory: number; cpu: number; busy: number };
type Seen = linux.Seen;

/** Where the programs of a check come from: the packages all worktrees share, and the folder that holds each check's temp files. */
type Checked = Readonly<{ packages: string; temp: string }>;

const GRACE_MS = 3000;

/** Every process on this machine now. */
function look(): Promise<Seen[]> {
  if (process.platform === "linux") return new Promise((resolve) => resolve(linux.look()));
  return new Promise((resolve, reject) => execFile("/bin/ps", ["-Axo", "pid=,ppid=,pgid=,rss=,pcpu=,lstart="], { maxBuffer: 20_000_000 }, (error, out) => {
    if (error) return reject(error);
    resolve(out.split("\n").flatMap((l) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.,]+)\s+(.+?)\s*$/.exec(l);
      return m ? [{ pid: +m[1], parent: +m[2], group: +m[3], memory: +m[4] * 1024, cpu: Number(m[5].replace(",", ".")), started: m[6] }] : [];
    }));
  }));
}

/** Programs that live inside this harness's own worktrees and have lost their parent: nobody but a run of ours starts those,
    and a test server that made a group of its own outlives a restart. */
function runFrom(trees: string): Promise<number[]> {
  if (process.platform === "linux") return new Promise((resolve) => resolve(linux.orphans().filter((p) => p.command.startsWith(`${trees}/`)).map((p) => p.pid)));
  return new Promise((resolve, reject) => execFile("/bin/ps", ["-Axo", "pid=,ppid=,command="], { maxBuffer: 50_000_000 }, (error, out) => {
    if (error) return reject(error);
    resolve(out.split("\n").flatMap((l) => {
      const m = /^\s*(\d+)\s+1\s+(.+)$/.exec(l);
      return m && m[2].startsWith(`${trees}/`) ? [+m[1]] : [];
    }));
  }));
}

/** A process and all it started, whether they still hang under it or only share its group. */
function under(pid: number, all: readonly Seen[]): Seen[] {
  const found = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of all) if (!found.has(p.pid) && (found.has(p.parent) || p.group === pid)) (found.add(p.pid), (grew = true));
  }
  return all.filter((p) => found.has(p.pid));
}

/** Test servers of the shared `packages` that have lost their parent and that a check of this harness started. Only a check
    gets a temp folder of its own in `temp`, and what it starts inherits that: an agent, a preview and the owner have another. */
function serversLeft({ packages, temp }: Checked): Promise<number[]> {
  const server = (command: string): boolean => command.startsWith(`${packages}/`) && /^\/\S+\/workerd(\s|$)/.test(command.slice(packages.length));
  if (process.platform === "linux") return new Promise((resolve) => resolve(linux.orphans().filter((p) => server(p.command) && linux.variable(p.pid, "TMPDIR")?.startsWith(`${temp}/r-`)).map((p) => p.pid)));
  const orphans = (flags: readonly string[]): Promise<{ pid: number; rest: string }[]> => new Promise((resolve, reject) => execFile("/bin/ps", [...flags], { maxBuffer: 50_000_000 }, (error, out) => {
    // It ends with 1 and says nothing when none of the numbers it was asked about is there any more.
    if (error && !(error.code === 1 && out === "")) return reject(error);
    resolve(out.split("\n").flatMap((l) => {
      const m = /^\s*(\d+)\s+1\s+(.+)$/.exec(l);
      return m && server(m[2]) ? [{ pid: +m[1], rest: m[2] }] : [];
    }));
  }));
  return orphans(["-Axo", "pid=,ppid=,command="]).then(async (found) => {
    if (found.length === 0) return [];
    // With E, what a program was started with follows its command. Asked of these alone, since it can hold keys.
    const known = await orphans(["-Eww", "-o", "pid=,ppid=,command=", "-p", found.map((p) => p.pid).join(",")]);
    return known.filter((p) => / TMPDIR=(\S*)/.exec(p.rest)?.[1].replace(/^\/private\//, "/").startsWith(`${temp}/r-`)).map((p) => p.pid);
  });
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch (error) {
    // It is gone, or on macOS has ended and is not yet cleared away.
    if (!["ESRCH", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
  }
}

export class Processes {
  private readonly live = new Map<number, Kept>();
  private store: Store | null = null;

  /** Where the running ones are written down, so a restart knows what a crash left. */
  keepIn(store: Store): void {
    this.store = store;
  }

  start(command: string, args: readonly string[], options: SpawnOptions, about: About): ChildProcess {
    // A group of its own, so all of it can be ended at once.
    const child = spawn(command, [...args], { ...options, detached: true });
    const { pid } = child;
    if (pid === undefined) return child;
    const now = Date.now(), kept: Kept = { about, since: now, heard: now, context: null, under: new Map(), memory: 0, cpu: 0, busy: now };
    this.live.set(pid, kept);
    const { store } = this;
    store?.run("insert or replace into processes (pid, started, about) values (?, '', ?)", pid, JSON.stringify(about));
    if (store) void look().then((all) => { const me = all.find((p) => p.pid === pid); if (me && this.live.has(pid)) store.run("update processes set started = ? where pid = ?", me.started, pid); }, (error) => console.error("processes:", error));
    [child.stdout, child.stderr].forEach((s) => s?.on("data", () => (kept.heard = Date.now())));
    child.once("exit", () => {
      this.live.delete(pid);
      store?.run("delete from processes where pid = ?", pid);
      signal(-pid, "SIGKILL");
      // What it moved into a group of its own is found by when it began, so a reused number is never hit.
      if (kept.under.size > 0) void look().then((all) => all.filter((p) => kept.under.get(p.pid) === p.started).forEach((p) => signal(p.pid, "SIGKILL")), (error) => console.error("processes:", error));
    });
    return child;
  }

  /** How full a session's memory of the conversation is, in tokens. */
  context(ref: string, tokens: number): void {
    for (const kept of this.live.values()) if (kept.about.ref === ref) kept.context = tokens;
  }

  /** Reads what each one uses now, with everything under it. */
  async measure(): Promise<void> {
    if (this.live.size === 0) return;
    const all = await look();
    for (const [pid, kept] of this.live) {
      const tree = under(pid, all);
      kept.memory = tree.reduce((n, p) => n + p.memory, 0);
      kept.cpu = tree.reduce((n, p) => n + p.cpu, 0);
      if (kept.cpu > 5) kept.busy = Date.now();
      tree.filter((p) => p.pid !== pid).forEach((p) => kept.under.set(p.pid, p.started));
    }
  }

  list(): Session[] {
    return [...this.live].map(([pid, k]) => ({ ...k.about, pid, since: k.since, heard: k.heard, context: k.context, memory: k.memory, cpu: k.cpu }));
  }

  /** How long since a session of this attempt, or a test it started, did any work; null when it has none. */
  idle(ref: string): number | null {
    const last = [...this.live.values()].filter((k) => k.about.ref === ref).map((k) => Math.max(k.busy, k.heard));
    return last.length === 0 ? null : Date.now() - Math.max(...last);
  }

  /** Ends one with all it started: asked first, then made to. False when it is not one of ours, or is already gone. */
  async close(pid: number): Promise<boolean> {
    if (!this.live.has(pid)) return false;
    const tree = under(pid, await look());
    signal(-pid, "SIGTERM");
    tree.forEach((p) => signal(p.pid, "SIGTERM"));
    setTimeout(() => void look().then((all) => all.filter((p) => tree.some((t) => t.pid === p.pid && t.started === p.started)).forEach((p) => signal(p.pid, "SIGKILL")), (error) => console.error("processes:", error)), GRACE_MS);
    return true;
  }

  /** Ends what an earlier run of this harness left behind, then the programs of its worktrees in `trees` and the test servers of its
      checks that nothing holds any more. The start time has to match, so a number used again is left alone. */
  async leftovers(store: Store, trees?: string, checked?: Checked): Promise<About[]> {
    const rows = store.all("select * from processes"), all = rows.length === 0 ? [] : await look();
    const left = rows.filter((r) => r.started !== "" && all.some((p) => p.pid === r.pid && p.started === r.started));
    left.forEach((r) => under(r.pid, all).forEach((p) => signal(p.pid, "SIGKILL")));
    store.run("delete from processes");
    // Last, since ending those can take the parent from one more.
    if (trees) (await runFrom(trees)).forEach((pid) => signal(pid, "SIGKILL"));
    const servers = checked ? await serversLeft(checked) : [];
    servers.forEach((pid) => signal(pid, "SIGKILL"));
    return [...left.map((r) => JSON.parse(r.about)), ...servers.map((pid) => ({ what: `Test server ${pid} of a check that is gone`, ref: "service" }))];
  }
}

export const processes = new Processes();
