// What the exams share: the reviewers' bank (bank.ts) and past work done again (replays.ts). Their cases are real work, so they lie in Hamlet's
// own folder, which no agent can read. One task in three is hidden: whoever proposes a change never sees it, and it is asked once.
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ownHome, ROOMS, run } from "./exec.ts";
import { printOf, type Meter } from "./model-use.ts";
import type { Paired } from "./paired.ts";
import type { Project } from "./project.ts";

/** The folder of one exam, made if need be. Write its files with mode 0600. */
export function examFolder(name: string, kind: "bank" | "replay" | "."): string {
  const at = join(ownHome(), "exam", name, kind);
  mkdirSync(at, { recursive: true, mode: 0o700 });
  return at;
}

const lines = (file: string): string[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);

/** Whether a task is hidden, the same for every exam and for the idea finder. By a secret, so nobody can work it out from the task's name. */
export function isHidden(name: string, task: string): boolean {
  const at = examFolder(name, "."), salt = join(at, "salt");
  if (!existsSync(salt)) writeFileSync(salt, randomBytes(16).toString("hex"), { mode: 0o600, flag: "wx" });
  return createHash("sha256").update(`${readFileSync(salt, "utf8")}:${task}`).digest()[0] % 3 === 0 || lines(join(at, "hidden-too")).includes(task);
}
/** Hides other tasks too, such as the one that mended a hidden case's bug: it gives the case away. */
export const hideToo = (name: string, tasks: readonly string[]): void => tasks.filter((t) => !isHidden(name, t)).forEach((t) => appendFileSync(join(examFolder(name, "."), "hidden-too"), `${t}\n`, { mode: 0o600 }));

type Sides = readonly [unknown, unknown];
type Much = Pick<Trial<unknown>, "cases" | "times">;
const asked = (name: string, kind: "bank" | "replay", sides: Sides, { cases, times }: Much) => {
  const file = join(examFolder(name, "."), "asked"), pair = printOf([kind, ...sides.map(printOf).sort()]), much = `${cases}x${times}`;
  return { file, pair, much, had: lines(file).map((l) => l.split(" ")).find(([p]) => p === pair)?.[1] };
};
/** Whether the hidden cases may be asked about two versions, for `ask`: nobody should say yes to a run that is refused after. */
export const hiddenFree = (name: string, kind: "bank" | "replay", sides: Sides, much: Much): boolean => { const a = asked(name, kind, sides, much); return a.had === undefined || a.had === a.much; };
/** Hidden cases are asked once about two versions, or trying until luck helps would wear them out. `sides` is all that each version is, without its
    name, and their order is all the same. A run that was cut off may go on, and so may a later one that asks for just as much: an exam does what is missing and nothing twice. */
export function hiddenOnce(name: string, kind: "bank" | "replay", sides: Sides, much: Much): void {
  const a = asked(name, kind, sides, much);
  if (!hiddenFree(name, kind, sides, much)) throw new Error("the hidden cases were asked about these two versions already");
  if (a.had === undefined) appendFileSync(a.file, `${a.pair} ${a.much}\n`, { mode: 0o600 });
}

/** The Claude sign-in of an exam. Claude Code keeps what was said in each run beside it, so it lies in Hamlet's own folder, where no agent can read. */
export function signIn(folder: string): void {
  if (!existsSync(folder)) throw new Error(`there is no folder ${folder}. Sign in to Claude there first`);
  process.env.CLAUDE_CONFIG_DIR = realpathSync(folder), signedInApart();
}
/** Ask it before hidden cases are read. */
export function signedInApart(): void {
  const at = process.env.CLAUDE_CONFIG_DIR, home = ownHome();
  if (!at || !existsSync(at) || !existsSync(home) || !`${realpathSync(at)}/`.startsWith(`${realpathSync(home)}/`)) throw new Error(`this needs a Claude sign-in of its own, in a folder in ${home}, where no agent can read what was said. Name it with --sign-in`);
}

const inside = (at: string): string[] => { try { return readdirSync(at).map((name) => join(at, name)); } catch { return []; } };
/** Every folder a repository is checked out in: its own, and its worktrees, wherever they lie. */
const checkouts = (repo: string): string[] =>
  [repo, ...[join(repo, ".git/worktrees"), join(repo, "worktrees")].flatMap(inside).flatMap((w) => { try { return [dirname(readFileSync(join(w, "gitdir"), "utf8").trim())]; } catch { return []; } })];
/** What lies beside a project's settings and shows the same: another clone, such as the one the live app is put up from, and copies of Hamlet's log, there or one folder up. */
const beside = (settings: string): string[] =>
  [...inside(settings).filter((p) => existsSync(join(p, ".git"))), ...[settings, dirname(settings)].flatMap(inside).filter((p) => existsSync(join(p, "harness.db")))];
/** All on this machine that shows how past work ended: the project and its copies, Hamlet's log and its backups, the answers, and what agents said. What lies anywhere else has to be named in HARNESS_SHUT. */
export const laterThan = (project: Pick<Project, "repo" | "work" | "follow" | "decided" | "answers" | "agents">): string[] =>
  [...new Set([...[project.repo, ...project.follow].flatMap(checkouts), project.work, ...beside(dirname(project.agents)), ...project.decided, ...(project.answers === null ? [] : [project.answers]), join(homedir(), ".claude/projects"), ...(process.env.CLAUDE_CONFIG_DIR ? [join(process.env.CLAUDE_CONFIG_DIR, "projects")] : [])])];
/** Shuts that to every agent this program starts from now on (shutTo in exec.ts). What HARNESS_SHUT held already stays shut, and nothing stands in it twice: a long run asks this before each task, and a program with too much in its environment does not start. */
export const shutLater = (project: Parameters<typeof laterThan>[0]): void => void (process.env.HARNESS_SHUT = [...new Set([...(process.env.HARNESS_SHUT ?? "").split(":"), ...laterThan(project)])].filter(Boolean).join(":"));

/** An empty room to do past work in. All eight are made at once, since an agent is only kept out of those that are there when it starts.
    1 and 2 are the bank's, 3 to 6 the replays', 7 the idea finder's and 8 the search's. */
export function room(n: number, rooms = ROOMS): string {
  for (let i = 1; i <= 8; i += 1) mkdirSync(join(rooms, String(i)), { recursive: true, mode: 0o700 });
  const at = join(rooms, String(n));
  // The folder itself stays. A fence that starts for the room beside it looks for it just then, and would not start without it.
  for (const name of readdirSync(at)) rmSync(join(at, name), { recursive: true, force: true, maxRetries: 3 });
  return at;
}

/** The exam cannot be held as things stand here, and the version that is tried has no part in it: another run is at work, there are too few cases, or
    the clone or the fence is not as it has to be. Whoever tries several versions stops then, and counts none of them as one that failed. */
export class NotNow extends Error {}

const mine = new Set<string>();
const lives = (pid: number): boolean => { try { return process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; } };
/** Looks at who holds which room, or changes that, while no other program does: two that start at the same moment would else both find a room free
    and both take it. The lock is SQLite's, which is gone with its program, also with one that was killed. */
function atRooms<T>(act: (at: string) => T, at = join(ownHome(), "exam")): T {
  mkdirSync(at, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(at, "rooms.db"));
  try {
    lock.exec("pragma busy_timeout = 10000; begin exclusive");
    return act(at);
  } finally {
    lock.close();
  }
}
/** The file that says who holds a room, once nobody does. */
function freeRoom(at: string, n: number): string {
  const file = join(at, `room-${n}`), pid = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  if (pid > 0 && (pid === process.pid ? mine.has(file) : lives(pid))) throw new NotNow(`another run is at work in room ${n}: the program with the number ${pid}. Start this again when that has ended. If no such program runs, take ${file} away`);
  return file;
}
/** Whether a run could have these rooms now. It takes none, or two that only ask at the same moment would be in each other's way. */
export const roomsFree = (...numbers: readonly number[]): void => atRooms((at) => numbers.forEach((n) => freeRoom(at, n)));
/** Keeps these rooms for one run until the function it gives is called: each task begins by emptying its room, also under someone else. What a program held that was killed is free again. */
export function holdRooms(...numbers: readonly number[]): () => void {
  const home = join(ownHome(), "exam"), held = atRooms((at) => {
    const files = numbers.map((n) => freeRoom(at, n));
    files.forEach((file) => writeFileSync(file, String(process.pid), { mode: 0o600 }));
    files.forEach((file) => mine.add(file));
    return files;
  }, home);
  return () => { if (held.length > 0) atRooms(() => held.splice(0).forEach((f) => (mine.delete(f), rmSync(f, { force: true }))), home); };
}

/** A new bare repository that holds these commits and what came before them, and nothing later. `tips` gives each branch its commit. */
export async function sealed(from: string, to: string, tips: Readonly<Record<string, string>>, depth = 200): Promise<void> {
  const git = async (...args: string[]): Promise<void> => {
    const ran = await run("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: "/" });
    if (ran.code !== 0) throw new Error(`git ${args[0]}: ${ran.out.trim().slice(-500)}`);
  };
  await git("init", "--quiet", "--bare", "--initial-branch=main", to);
  await git("-C", to, "fetch", "--quiet", "--no-tags", `--depth=${depth}`, `file://${from}`, ...Object.entries(tips).map(([branch, sha]) => `${sha}:refs/heads/${branch}`));
  rmSync(join(to, "FETCH_HEAD"), { force: true });
}

/** A version of Hamlet on trial: the commit of its code, settings that go over the project's, and words added to what an agent is told, by the
    agent's name. `plain` is Claude Code alone, for comparison. */
export type Version = Readonly<{ name: string; commit: string; settings?: Readonly<Record<string, unknown>>; adds?: Readonly<Record<string, string>>; plain?: true }>;
/** The reviewers on trial: another model or effort for each of them, or a folder with other instructions. "now" and "weak" are there already. */
export type Panel = Readonly<{ name: string; model?: string; effort?: string; folder?: string }>;
/** `hidden` takes the hidden cases in place of the open ones. `cases` is how many at most, always the same ones first. `after` leaves out the first
    so many runs of each case: a version that was picked by them is really tried again with the ones after. */
export type Trial<V> = Readonly<{ was: V; now: V; hidden: boolean; cases: number; times: number; after?: number }>;
/** What it most likely takes. `from` says how that is known. */
export type Guess = Readonly<{ calls: number; tokens: number; hours: number; from: string }>;
/** `run` does what is missing and may be started again. `compared` gives totals and never names a case. It is null until a case has ended on both sides. */
export type Exam<V, C> = Readonly<{ guess: (trial: Trial<V>) => Guess | null; run: (trial: Trial<V>, meter: Meter, signal: AbortSignal) => Promise<void>; compared: (trial: Trial<V>) => C | null; /** Why it can't be run at all, for whoever asks the owner for it, or null. */ cannot?: (trial: Trial<V>) => string | null }>;

/** `ran` holds the full names of the models that did the work on trial, so the builders' in a Side and the reviewers' in a PanelSide. `left` counts the cases without a result on one side. */
export type Side = Readonly<{ runs: number; solved: number; tokens: number; minutes: number; ran: readonly string[] }>;
/** Tokens and minutes are compared by their logarithm, so `was`, `now` and `least` of those two are logarithms. */
export type Compared = Readonly<{ was: Side; now: Side; unsolved: Paired; tokens: Paired; minutes: Paired; left: number }>;
/** `narrow` are those of `found` whose proof still fails after the repair, so that only their place says that they mean this bug. `slight` and `unshown` are missed readings
    in which somebody did point at the bug's place: they called it minor, or their proof showed nothing. */
export type PanelSide = Readonly<{ bugs: number; found: number; narrow: number; slight: number; unshown: number; clean: number; alarms: number; tokens: number; minutes: number; ran: readonly string[] }>;
export type PanelsCompared = Readonly<{ was: PanelSide; now: PanelSide; missed: Paired; alarms: Paired; left: number }>;
