// One piece of past work, done once by one version in a room of its own. The version gets the brief as it was handed in and the code as it
// was then, and knows of nothing later. What it hands in is judged by the accepted tests, which reach the room only when it has ended.
import { randomBytes } from "node:crypto";
import { once as heard } from "node:events";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, setPriority } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { openRecords } from "../audit/facts.ts";
import { Bench } from "../bench.ts";
import { ofTests } from "../bites.ts";
import { Checks } from "../checks.ts";
import { room, sealed, shutLater, type Version } from "../exam.ts";
import { cleanEnv, ownHome, run } from "../exec.ts";
import { modelWorkers, Spent, type Meter } from "../model-use.ts";
import { processes } from "../processes.ts";
import type { Project } from "../project.ts";
import { Repo } from "../repo.ts";
import { Store } from "../store.ts";
import { commitsOf, type Case } from "./cases.ts";
import { fullOf, noteLimit, usedIn } from "./claude-gate.ts";
import { ended } from "./proof.ts";
import { envIn, HERE, holders, homeIn, moved, runSettings, tryFence, unpack } from "./version.ts";

/** What a run says. `ran` holds the full names of the models that built it, and not of those that read it or gave out the work. */
export type Did = Readonly<{ solved: boolean; tokens: number; minutes: number; ran: readonly string[] }>;
/** What every run needs: the project, a clone of Hamlet for the code of each version, and the folder of the model gate. `mostMs` is the longest
    that one may take, and `silentMs` how long a version may say nothing, or that it cannot save its work. */
export type Where = Readonly<{ project: Project; hamlet: string | null; gate: string; mostMs?: number; everyMs?: number; silentMs?: number }>;
type Near = Awaited<ReturnType<typeof holders>>;
type Handed = Readonly<{ sha: string | null; tokens: number; minutes: number; ran: readonly string[] }>;

const MOST_MS = 3 * 3_600_000, EVERY_MS = 5_000, STARTS_MS = 90_000, SILENT_MS = 3 * 60_000, STOPS_MS = 20_000;
const LOW = 15;
/** An empty room, also of what Claude Code kept of the one that was here before: it would go on with that, since a session goes by the names of the folder and the task. */
function empty(n: number): string {
  const at = room(n);
  const named = at.replace(/[^a-zA-Z0-9]/g, "-"), kept = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  for (const name of existsSync(kept) ? readdirSync(kept) : []) if (name === named || name.startsWith(`${named}-`)) rmSync(join(kept, name), { recursive: true, force: true });
  return at;
}

/** Gives what the run showed, or in words why it showed nothing: one that was cut off or did not start well is no result, and is done again. */
export async function once(c: Case, version: Version, n: number, meter: Meter, signal: AbortSignal, where: Where): Promise<Did | string> {
  const { project } = where, full = fullOf(where.gate);
  if (full !== null) throw new Spent(full);
  // Asked before each run, since another clone may have come since the last one.
  shutLater(project);
  const here = empty(n);
  try {
    await sealed(commitsOf(project.name), join(here, "origin.git"), { [project.main]: c.base });
    const cloned = await run("git", ["clone", "--quiet", "--branch", project.main, `file://${join(here, "origin.git")}`, join(here, "repo")], { cwd: "/", signal });
    if (cloned.code !== 0) throw new Error(`git clone: ${cloned.out.trim().slice(-500)}`);
    // Neither the task nor its folder may tell what this is, and no two runs share a name.
    const task = `w${randomBytes(3).toString("hex")}/change`, own: Project = { ...project, repo: join(here, "repo"), remote: "origin", follow: [] };
    // Not all of it is found by its name: any clone near the settings that has the accepted change is tried too.
    const near = await holders(dirname(project.agents), [c.sha, c.landed], where.hamlet === null ? [] : [where.hamlet]);
    const got = await (version.plain ? plainly(c, task, version, own, here, near, meter, signal, where) : inHamlet(c, task, version, here, near, meter, signal, where));
    if (typeof got === "string") return got;
    const { sha, ...used } = got, solved = sha === null ? false : await solves(c, sha, own, here, signal);
    return solved === null ? "the accepted tests could not be run on this machine" : { solved, ...used };
  } finally {
    empty(n);
  }
}

/** Puts the accepted tests on what was handed in and runs them. Null when this machine cannot say: they do not run on the accepted change either. */
async function solves(c: Case, sha: string, own: Project, here: string, signal: AbortSignal): Promise<boolean | null> {
  const repo = new Repo({ ...own, work: join(here, "judge") }), checks = new Checks(new Store(":memory:", Date.now), repo, async () => { throw new Error("no model is asked here"); });
  await repo.git(own.repo, "fetch", "--quiet", "--no-tags", `file://${commitsOf(own.name)}`, c.sha);
  const at = await repo.at("result", sha);
  await repo.bring(at, c.sha, (await repo.diff(c.base, c.sha)).map((f) => f.path).filter(ofTests));
  const { state } = await ended(repo, checks, at, c.tests, signal);
  if (state !== null) return state === "green";
  return (await ended(repo, checks, await repo.at("accepted", c.sha), c.tests, signal)).state === "green" ? false : null;
}

/** Claude Code alone: one turn with the bare brief, in the same fence. */
async function plainly(c: Case, task: string, version: Version, own: Project, here: string, near: Near, meter: Meter, signal: AbortSignal, { gate, mostMs = MOST_MS }: Where): Promise<Handed | string> {
  tryFence(here, cleanEnv({ HARNESS_HOME: ownHome(), HARNESS_SHUT: process.env.HARNESS_SHUT ?? "" }), HERE, near);
  const repo = new Repo({ ...own, work: join(here, "work") }), { path, base } = await repo.open(task, []), broken = await new Bench(repo).setUp(path, signal);
  if (broken !== null) return broken;
  const began = Date.now(), late = AbortSignal.timeout(mostMs), set = (key: string): string | undefined => ({ ...(own as any)[key], ...(version.settings as any)?.[key] }).claude, model = set("models"), effort = set("efforts");
  let used = 0, last = -1;
  const reply = await modelWorkers(meter).claude.run({
    attempt: `${task}#1`, cwd: path, prompt: c.brief, session: null, save: () => {}, mode: "build", alone: true, ...(model ? { model } : {}), ...(effort ? { effort } : {}), onEvent: () => {}, onLimit: (limit) => noteLimit(gate, limit.blocked, limit.used), about: "Builder",
    onContext: (tokens, window) => { if (window === null && tokens !== last) (last = tokens, used += tokens); },
  }, AbortSignal.any([signal, late]));
  signal.throwIfAborted();
  const tokens = Math.max(reply.tokens, used);
  if (tokens === 0 || reply.limited || (!reply.ok && !late.aborted)) return `Claude Code broke off: ${reply.text.trim().slice(0, 300)}`;
  return { sha: late.aborted ? null : await repo.seal(task, base, "the work"), tokens, minutes: (Date.now() - began) / 60_000, ran: reply.ran === undefined ? [] : [reply.ran] };
}

class Refusal extends Error {}
/** It does not answer, or not as it should. */
class Silent extends Error {}
/** Speaks to the throwaway Hamlet as its owner, which nobody else is. */
function owner(link: string): Readonly<{ state: () => Promise<any>; use: (tool: string, args: object) => Promise<void>; say: (text: string, request: number) => Promise<void> }> {
  const at = new URL(link), headers = { "x-harness": "1", "sec-fetch-site": "same-origin", "content-type": "application/json", cookie: `harness=${at.searchParams.get("key")}` };
  const ask = async (path: string, body?: object): Promise<any> => {
    const { status, said } = await fetch(new URL(path, at.origin), { headers, signal: AbortSignal.timeout(120_000), ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }).then(async (answer) => ({ status: answer.status, said: (await answer.json()) as any })).catch((error: Error) => { throw new Silent(`${path}: ${error.message}`); });
    if (status === 400) throw new Refusal(said.error);
    if (status !== 200) throw new Silent(`${path}: ${said.error ?? status}`);
    return said;
  };
  return { state: () => ask("/api/state"), use: (tool, args) => ask("/api/do", { tool, args }), say: (text, request) => ask("/api/chat", { text, request }) };
}

/** A whole Hamlet of that version: it is handed the brief by its owner, who sleeps, takes what is recommended and lets nothing land. */
async function inHamlet(c: Case, task: string, version: Version, here: string, near: Near, meter: Meter, signal: AbortSignal, { project, hamlet, gate, mostMs = MOST_MS, everyMs = EVERY_MS, silentMs = SILENT_MS }: Where): Promise<Handed | string> {
  if (hamlet === null) throw new Error("say with --hamlet where a clone of Hamlet stands, since the code of each version comes from there");
  const home = homeIn(here), code = join(here, "hamlet"), first = join(home, "bin"), file = join(here, "harness.json"), db = join(here, "work/harness.db");
  await unpack(version, hamlet, code);
  mkdirSync(home, { mode: 0o700 }), symlinkSync(gate, first);
  writeFileSync(file, JSON.stringify(runSettings(project, version, here)));
  if (existsSync(project.agents)) cpSync(project.agents, join(here, "agents"), { recursive: true });
  const env = envIn(here, first), out = join(home, "log");
  tryFence(here, env, code, near);

  const to = openSync(out, "a"), child = processes.start(process.execPath, ["--no-warnings", join(code, "src/main.ts"), file, "0"], { cwd: here, env, stdio: ["ignore", to, to] }, { what: "A version of Hamlet", ref: task }), gone = heard(child, "exit");
  closeSync(to);
  gone.catch(() => {});
  if (child.pid !== undefined) setPriority(child.pid, LOW);
  const lives = (): boolean => child.pid !== undefined && child.exitCode === null && child.signalCode === null, toldLast = (): string => readFileSync(out, "utf8").trim().slice(-500);
  const stop = async (): Promise<void> => {
    if (lives()) {
      child.kill("SIGTERM");
      const late = setTimeout(() => child.kill("SIGKILL"), STOPS_MS);
      await gone, clearTimeout(late);
    }
    if (!existsSync(db)) return;
    // Its agents are groups of their own, and one that it had to leave would go on writing here.
    const store = new Store(db, Date.now);
    await processes.leftovers(store, join(here, "work/trees.noindex")), store.close();
  };

  const began = Date.now(), before = usedIn(gate, here), answered = new Set<string>();
  let how = "", ends = 0, held = 0, unsaved: number | null = null;
  try {
    const link = join(home, `${project.name}.url`), linked = (): string => (existsSync(link) ? readFileSync(link, "utf8").trim() : "");
    while (!linked().includes("key=")) {
      if (!lives() || Date.now() - began > STARTS_MS) return `it did not start: ${toldLast()}`;
      await wait(100, undefined, { signal });
    }
    const it = owner(linked()), [id, key] = task.split("/");
    await it.use("owner_rests", { state: "asleep" });
    await it.use("pause_queue", { why: "Nothing goes live for now." });
    for (let n = 1; ; n += 1) {
      try {
        await it.use("create_swarm", { id, goal: c.title, tasks: [{ key, title: c.title, brief: c.brief, deps: [], files: c.files, checks: moved(c.checks, code), kind: c.kind }] });
        break;
      } catch (error) {
        // Whoever is told the same of a plan's form a third time is let through (planning.ts).
        if (!(error instanceof Refusal)) throw error;
        if (n === 3) return `it does not take the brief: ${error.message}`;
      }
    }

    const handed = Date.now();
    for (let heardAt = handed, looked = handed; how === ""; looked = ends) {
      await wait(everyMs, undefined, { signal });
      const full = fullOf(gate);
      if (full !== null) throw new Spent(full);
      meter.left();
      if (!lives()) return `it ended by itself: ${toldLast()}`;
      const now = await it.state().catch(() => null), mine = now?.tasks.find((t: any) => t.id === task);
      if (now === null && Date.now() - heardAt > silentMs) return `it answers no more: ${toldLast()}`;
      if (now !== null) heardAt = Date.now();
      // It tries that again within a minute, so what stood in its way for a moment is no reason to give all of its work up.
      const save = now?.needs?.find((need: any) => need.id === "save");
      if (now !== null) unsaved = save === undefined ? null : unsaved ?? Date.now();
      if (save && Date.now() - unsaved! > silentMs) return `it cannot save work on this machine: ${String(save.why).slice(-500)}`;
      ends = Date.now();
      // Until it has begun, a machine that is busy with other work says nothing of the version, so that wait counts for nobody.
      if (now?.crowded && mine?.state === "open" && mine.attempt === 0) held += ends - looked;
      if (["done", "failed", "dropped"].includes(mine?.state)) how = mine.state;
      else if (held > mostMs) return `this machine had no room for it: ${now?.crowded ?? ""}`;
      else if (ends - handed - held > mostMs) how = "late";
      for (const need of how === "" ? now?.needs ?? [] : []) {
        // What else stands there, such as red tests on main, holds up nothing here.
        if ((need.decision === undefined && need.request === undefined) || answered.has(need.id)) continue;
        const best = need.choices.find((x: any) => x.recommended) ?? need.choices[0];
        try {
          if (best?.tool) await it.use(best.tool, best.args ?? {}); else if (best?.say) await it.say(best.say, need.request);
          // After a night's sleep any words of the owner's mean that a day has begun (awake.ts).
          answered.add(need.id), await it.use("owner_rests", { state: "asleep" });
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
        }
      }
    }
  } catch (error) {
    if (error instanceof Silent) return `it answers no more, ${error.message}: ${toldLast()}`;
    throw error;
  } finally {
    await stop();
  }

  const log = openRecords(db, Date.now());
  try {
    const when = (type: string, ref: string): number | undefined => log.one("select min(at) at from events where type = ? and ref = ?", type, ref)?.at ?? undefined, from = when("swarm.created", task.split("/")[0]) ?? began;
    const told = log.one("select (select coalesce(sum(tokens), 0) from effects) + (select coalesce(sum(json_extract(data, '$.tokens')), 0) from events where type in ('planning.read', 'item.advised')) n")!.n as number, tokens = how === "late" ? Math.max(told, usedIn(gate, here) - before) : told;
    const ran = log.all("select distinct json_extract(data, '$.setup.model') name from events where type = 'worker.turn' and json_extract(data, '$.setup.model') is not null order by name").map((r) => r.name as string);
    if (tokens === 0) return `no model answered: ${toldLast()}`;
    return { sha: how === "done" ? log.one("select sha from commits where task = ?", task)?.sha ?? null : null, tokens, ran, minutes: (((how === "done" ? when("task.done", task) : undefined) ?? ends) - from - held) / 60_000 };
  } finally {
    log.close();
  }
}
