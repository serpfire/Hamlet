// One made-up day of the land queue: a few changes, and its own buttons pressed at random moments while they land. The remote, the clone,
// the store, the runner and the checks are real. Only the agents, the deploy command and the world's faults are stood in for.
// A plan comes from a number, so the same number gives the same plan. Which step a press falls on still hangs on the machine a little.
import { fork, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Store } from "../src/store.ts";
import { put, rig, states, task } from "./queue-rig.ts";

const KEYS = ["a", "b", "c"] as const, SITES = ["api", "site"] as const, SETTLE_MS = 120_000;
/** What is pressed about one change. */
const ABOUT_ONE = ["hold", "release", "undo", "undo to mend", "remove", "requeue", "send back", "same by hand", "yes back"] as const;
/** What is pressed about all of landing, and what goes wrong in the world. */
const ABOUT_ALL = ["pause", "resume", "freeze", "unfreeze", "restart", "lost answer", "push refused", "remote gone", "main moves", "deploys break", "deploys work", "live check fails"] as const;
type Kind = (typeof ABOUT_ONE)[number] | (typeof ABOUT_ALL)[number] | "hang";
/** Most of what is stopped is let go again while it still matters, and then now and then stopped once more. */
const THEN: Partial<Record<Kind, Kind>> = { hold: "release", remove: "requeue", pause: "resume", freeze: "unfreeze", unfreeze: "freeze", "deploys break": "deploys work", release: "yes back", "yes back": "release" };
/** A batch that lands takes about 60 moments, each an event in Hamlet's own record or the end of one of its git commands. */
const MOMENTS = 180;
type Move = Readonly<{ /** The press falls after this many moments, counted from when the first batch begins. */ at: number; kind: Kind; key: string; ms: number }>;
export type Plan = Readonly<{ /** How long the slow checks take, which a small batch lands ahead of, or null without any. */ slow: number | null; down: boolean; /** b builds on a. */ dep: boolean;
  /** All three ride in one batch. */ gather: boolean; /** The one whose first version breaks a check. */ bad: string | null; /** The one that needs the owner's yes. */ yes: string | null; moves: readonly Move[]; /** Planted in Hamlet, to see that a rule names it. */ fault?: keyof typeof FAULTS }>;
export type Hamlet = ReturnType<ReturnType<typeof rig>["boot"]>;

const after = (h: Hamlet, type: string, sql: string): void => { const event = h.store.event; h.store.event = (...given) => (event(...given), given[0] === type && h.store.run(sql, given[1])); };
const nothingIn = (h: Hamlet, name: "frozen" | "paused" | "undos", is: unknown): void => void Object.defineProperty(h.queue, name, { get: () => is });
/** One fault for each rule, by its name. Each breaks one thing of a Hamlet that has just started. */
export const FAULTS = {
  HELD: (h: Hamlet) => after(h, "queue.hold", "update cars set state = 'queued' where task = ?"),
  PAUSE: (h: Hamlet) => nothingIn(h, "paused", null),
  FREEZE: (h: Hamlet) => nothingIn(h, "frozen", null),
  UNDO: (h: Hamlet) => nothingIn(h, "undos", []),
  COMMIT: (h: Hamlet) => after(h, "car.landed", "update cars set landed = null where task = ?"),
  MAIN: (h: Hamlet) => void (h.queue.leave = () => {}),
  NEEDS: (h: Hamlet) => { const line = h.queue.inLine.bind(h.queue); h.queue.inLine = () => ({ ...line(), needs: new Map() }); },
  LOST: (h: Hamlet) => void (h.repo.push = async (head) => { await h.repo.raw(h.repo.project.repo, ["push", "--force", "origin", `${head}:refs/heads/main`]); return "pushed"; }),
  STUCK: (h: Hamlet) => void (h.engine.sendBack = () => {}),
  RED: (h: Hamlet) => void (h.queue.withoutThem = (b) => h.queue.step(b.id, "pushing")),
  LATE: (h: Hamlet) => void (h.queue.goLive = (batch) => h.queue.end(batch, "done")),
  ORDER: (h: Hamlet) => { const command = h.queue.command, heads = new Set<string>(); h.queue.command = (b, ...rest) => command({ ...b, head: heads.add(b.head).size > 2 ? [...heads][0] : b.head }, ...rest); },
  CHECK: (h: Hamlet) => { const command = h.queue.command; h.queue.command = async (...given) => ({ ...(await command(...given)), ok: true }); },
  TOLD: (h: Hamlet) => { const event = h.store.event; h.store.event = (type, ...rest) => void (type !== "car.live" && event(type, ...rest)); },
  RUNNER: (h: Hamlet) => void (h.queue.carry = async () => { throw new Error("planted"); }),
};

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Numbers that look random and are the same for the same seed (mulberry32). */
function random(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planOf(seed: number): Plan {
  const r = random(seed), upTo = (n: number): number => 1 + Math.floor(r() * n), pick = <T>(of: readonly T[]): T => of[upTo(of.length) - 1];
  const yes = r() < 0.2 ? pick(KEYS) : null, moves: Move[] = [];
  const press = (at: number, kind: Kind, key: string): void => {
    moves.push({ at, kind, key, ms: 50 + upTo(400) });
    const then = THEN[kind];
    if (then !== undefined && (then !== "yes back" || key === yes) && r() < 0.5) press(at + upTo(60), then, key);
  };
  if (yes !== null) press(upTo(60), "release", yes);
  for (let n = upTo(5); n > 0; n -= 1) press(upTo(MOMENTS), pick([...ABOUT_ONE.slice(0, -1), ...ABOUT_ALL]), pick(KEYS));
  return { slow: r() < 0.5 ? upTo(900) : null, down: r() < 0.3, dep: r() < 0.3, gather: r() < 0.5, bad: r() < 0.25 ? pick(KEYS) : null, yes, moves: moves.sort((x, y) => x.at - y.at) };
}

/** The plan in one line, for whoever reads what broke. */
export const words = (p: Plan): string => `${p.gather ? "one batch" : "as they come"}${p.dep ? ", b builds on a" : ""}${p.bad ? `, ${p.bad} breaks a check at first` : ""}${p.yes ? `, ${p.yes} needs a yes` : ""}${p.slow === null ? "" : `, slow checks of ${p.slow} ms`}${p.down ? ", deploys fail at first" : ""}; ${p.moves.map((m) => `${m.kind}${(ABOUT_ONE as readonly string[]).includes(m.kind) ? ` ${m.key}` : ""} at ${m.at}`).join(", ")}`;

/** The world's side of a deploy. */
const DEPLOY = `cd "$(dirname "$0")" && [ ! -e down ] && printf %s "$HARNESS_COMMIT" > "live-$1"`;
/** Fails once after "live check fails". */
const VERIFY = `cd "$(dirname "$0")" && mv sick was-sick 2>/dev/null && exit 1; exit 0`;

/** One line of what happened, in its order: an event of Hamlet's own record, or what the rig saw of its deploys, its pushes and its rest. */
export type Seen = Readonly<{ type: string; ref: string; data?: any }>;
/** The rules about what was pressed and in which order things went, and where each change stands by that. `age` is the place of a commit
    in the history of main. */
export function inOrder(log: readonly Seen[], age: ReadonlyMap<string, number>): Readonly<{ no: string[]; kept: ReadonlyMap<string, string>; told: ReadonlySet<string> }> {
  const no: string[] = [], kept = new Map<string, string>(), undos = new Set<string>(), told = new Set<string>(), well = new Map<string, boolean>();
  const live = new Map<string, { head: string; by: number | null }>(), old = (site: string, than: string): boolean => (age.get(live.get(site)?.head ?? "") ?? -1) < age.get(than)!;
  let paused = false, frozen = false, own = "";
  log.forEach(({ type, ref, data }, i) => {
    if (type === "queue.hold") kept.set(ref, "held");
    else if (type === "queue.remove") kept.set(ref, "taken out of line");
    // A new version is a change of its own: the one that was held or taken out never lands.
    else if (type === "car.joined") data.held ? kept.set(ref, "waiting for a yes") : kept.delete(ref);
    else if (type === "queue.release" || type === "queue.requeue") kept.delete(ref);
    else if (type === "queue.pause" || type === "queue.paused") paused = true;
    else if (type === "queue.resume") paused = false;
    else if (type === "queue.freeze") frozen = true;
    else if (type === "queue.unfreeze") frozen = false;
    // Where the undo has to be built, that is said just before.
    else if (type === "queue.undo") { if (log[i - 1]?.type !== "undo.asked") undos.add(ref); }
    // A rollback of its batch takes it out as well.
    else if (["change.undone", "undo.asked", "undo.dropped", "car.ejected"].includes(type)) undos.delete(ref);
    else if (type === "rig.pushed" && age.has(ref)) own = ref;
    else if (type === "rig.looked") well.set(ref, data.ok);
    else if (type === "rig.deploys") {
      const was = live.get(ref);
      well.delete(String(data.batch));
      if (frozen) no.push(`FREEZE: the ${ref} deploy of batch ${data.batch} began while deploys were frozen`);
      if (!age.has(data.head)) no.push(`ORDER: batch ${data.batch} sent a commit to ${ref} that main does not have`);
      else if (was && age.get(data.head)! < age.get(was.head)!) no.push(`ORDER: batch ${data.batch} sent an older commit to ${ref} than the one that was live`);
      // Another batch may send it again, when nothing was left for it to put on main.
      else if (was?.head === data.head && was!.by === data.batch) no.push(`ORDER: batch ${data.batch} went to ${ref} once more after Hamlet had called it live there`);
    } else if (type === "rig.live") { if (live.get(ref)?.head !== data.head) live.set(ref, { head: data.head, by: null }); }
    else if (type === "deploy.live") {
      if (live.get(ref)?.head !== data.head) no.push(`TOLD: Hamlet says that batch ${data.batch} is live on ${ref}, and it is not`);
      else live.get(ref)!.by = data.batch;
      if (!well.get(String(data.batch))) no.push(`CHECK: Hamlet says that batch ${data.batch} is live on ${ref}, and its live check did not pass`);
    } else if (type === "car.live") {
      told.add(ref);
      for (const site of SITES) if (data.landed && age.has(data.landed) && old(site, data.landed)) no.push(`TOLD: Hamlet says that ${ref} is live, and ${site} does not have it`);
    }
    if (["car.riding", "car.landed"].includes(type) && kept.has(ref)) no.push(`HELD: ${ref} ${type === "car.landed" ? "landed" : "began to land"} though it was ${kept.get(ref)}`);
    if (type === "car.landed") told.delete(ref);
    if (type === "batch.started" && paused) no.push(`PAUSE: batch ${ref} began while landing was paused`);
    if ((type === "batch.started" || (type === "rig.rests" && !paused)) && !frozen && own !== "") for (const site of SITES) if (old(site, own)) no.push(`LATE: ${type === "rig.rests" ? "Hamlet came to rest" : `batch ${ref} began`} before ${site} had what Hamlet last put on main`);
  });
  undos.forEach((k) => no.push(`UNDO: Hamlet took the order to undo ${k}, and never came back to it`));
  return { no: [...new Set(no)], kept, told };
}

/** Plays one plan to its end, with everything let go at last, and says which rules do not hold then. */
async function play(p: Plan): Promise<string[]> {
  const turns = new Map<string, number>(), build = (k: string) => (cwd: string): void => {
    const n = (turns.get(k) ?? 0) + 1;
    turns.set(k, n);
    put(cwd, `${k}.txt`, `${k} ${n}`);
    if (p.bad === k) n === 1 ? put(cwd, "bad.txt", "x") : rmSync(join(cwd, "bad.txt"), { force: true });
  };
  // Whoever has this played takes the folder away, since that has to be done after a crash too.
  const r = rig({ after: () => {} } as unknown as TestContext, (dir) => ({ quickChecks: ["true"], allowChecks: ["true"], deploys: SITES.map((name) => ({ name, paths: ["**"], run: `sh ${dir}/deploy.sh ${name}`, verify: `sh ${dir}/verify.sh` })),
    ...(p.yes === null ? {} : { rules: { oneWay: { touches: [], paths: [`${p.yes}.txt`] } } }),
    landChecks: [...(p.slow === null ? [] : [{ run: `sleep ${p.slow / 1000}`, slow: true }]), ...(p.bad === null ? [] : [{ run: "test ! -e bad.txt", slow: p.slow !== null }])] }), { "x.txt": "0" }, Object.fromEntries(KEYS.map((k) => [k, build(k)])));
  const at = (name: string): string => join(r.dir, name), origin = at("origin.git"), byHand = new Set<string>(), log: Seen[] = [], left = [...p.moves];
  const liveOn = (site: string): string | null => (existsSync(at(`live-${site}`)) ? readFileSync(at(`live-${site}`), "utf8") : null);
  // Written down at once, so that it can be read from outside when this never ends.
  const did = (what: string): void => appendFileSync(at("pressed"), `${what}, `);
  let lose = 0, refuse = 0, moving = 0, broke = "", dead = false, begun = false, seen = 0;
  const moment = (): void => {
    if (begun) seen += 1;
    while (left.length > 0 && left[0].at <= seen) { const m = left.shift()!; moving += 1; setImmediate(() => void act(m).finally(() => (moving -= 1))); }
  };
  const boot = () => {
    const h = r.boot(at("h.db")), raw = h.repo.raw.bind(h.repo), event = h.store.event.bind(h.store), tx = h.store.tx.bind(h.store), command = h.queue.command.bind(h.queue);
    h.queue.pollMs = 30;
    h.repo.raw = async (...given) => {
      const push = given[1][0] === "push";
      if (push && refuse > 0) return ((refuse -= 1), { code: 1, out: "remote: this branch is protected", stdout: "", ms: 0, stopped: false });
      const ran = await raw(...given);
      if (push) log.push({ type: "rig.pushed", ref: given[1].at(-1)!.split(":")[0].replace("+", "") });
      moment();
      // The remote takes the push, and the connection breaks before its answer.
      return !push || lose === 0 || ran.code !== 0 ? ran : ((lose -= 1), { ...ran, code: 128, out: "fatal: the remote end hung up unexpectedly", stdout: "" });
    };
    h.queue.command = async (batch, line, signal) => {
      const site = SITES.find((s) => line.endsWith(`deploy.sh ${s}`)), { id, head } = batch;
      if (site) log.push({ type: "rig.deploys", ref: site, data: { batch: id, head } });
      const ran = await command(batch, line, signal);
      if (!site) log.push({ type: "rig.looked", ref: String(id), data: { ok: ran.ok } });
      else if (liveOn(site) === head) log.push({ type: "rig.live", ref: site, data: { head } });
      return ran;
    };
    h.store.event = (type, ref, data) => {
      event(type, ref, data);
      begun ||= type === "batch.started";
      log.push({ type, ref, data: type === "car.live" ? { ...data, landed: h.store.one("select landed from cars where task = ?", ref)?.landed } : data });
      moment();
    };
    // Once it is dead nothing more is written down, as when the process was ended.
    const alive = (): void => { if (dead) throw new Error("ended"); };
    h.store.tx = (work) => {
      const was = log.length;
      try { return (alive(), tx(work)); } catch (e) { log.length = was; throw e; }
    };
    // Around all of these, so that the rig still sees what really happens.
    if (p.fault) FAULTS[p.fault](h);
    return h;
  };
  let h = boot();
  const act = async ({ kind, key, ms, at: when }: Move): Promise<void> => {
    const id = `s/${key}`, q = h.queue, what = `${kind}${(ABOUT_ONE as readonly string[]).includes(kind) ? ` ${key}` : ""}@${when}`;
    try {
      if (kind === "restart") dead = true;
      else if (kind === "hang") for (;;);
      else if (kind === "pause") q.pause("x");
      else if (kind === "resume") q.resume();
      else if (kind === "hold") q.hold(id, "x");
      else if (kind === "release") q.release(id, "owner");
      else if (kind === "yes back") { if (h.store.tx(() => q.takeYesBack(id, "owner")) !== "held") throw new Error("it is too late, or there was none"); }
      else if (kind === "undo" || kind === "undo to mend") await q.undo(id, "it is wrong", kind === "undo" ? "leave" : "fix");
      else if (kind === "remove") q.remove(id, "x");
      else if (kind === "requeue") q.requeue(id);
      else if (kind === "send back") q.sendBack(id, "change it", false, "owner");
      else if (kind === "freeze") q.freeze("x");
      else if (kind === "unfreeze") await q.unfreeze();
      else if (kind === "lost answer") lose = 1;
      // Landing gives up after three, so some of these stop it and some do not.
      else if (kind === "push refused") refuse = 1 + (ms % 4);
      else if (kind === "deploys break") writeFileSync(at("down"), "");
      else if (kind === "deploys work") rmSync(at("down"), { force: true });
      else if (kind === "live check fails") writeFileSync(at("sick"), "");
      else if (kind === "remote gone") { if (existsSync(origin)) (renameSync(origin, at("gone.git")), await wait(ms), renameSync(at("gone.git"), origin)); }
      else {
        const same = kind === "same by hand", peer = at("peer");
        if (same && (r.main(`${key}.txt`) !== null || !turns.has(key))) throw new Error("it is there already");
        (r.git(peer, "fetch", "-q", "origin"), r.git(peer, "reset", "-q", "--hard", "origin/main"));
        r.land(same ? "same by hand" : "unrelated", same ? { [`${key}.txt`]: `${key} ${turns.get(key)}` } : { [`u${when}.txt`]: "u" });
        if (same) byHand.add(key);
      }
      did(what);
    } catch { did(`(${what}: no)`); }
  };
  /** Until nothing moves. A process that was ended is started again on what it had written down. */
  const settle = async (): Promise<void> => {
    while (broke === "") {
      try {
        if (!h.store.one("select 1 from swarms")) h.engine.createSwarm("s", "g", KEYS.map((k) => task(k, k === "b" && p.dep ? ["a"] : [], undefined, ["true"])));
        await h.runner.untilIdle();
        if (dead) throw new Error("ended");
        await wait(5);
        if (moving > 0 || dead) continue;
        await h.runner.untilIdle();
        return void log.push({ type: "rig.rests", ref: "" });
      } catch (e) {
        if (!dead) return void (broke = (e as Error).message);
        await h.runner.halt();
        while (moving > 0) await wait(10);
        await wait(100);
        h.store.close();
        dead = false;
        h = boot();
        h.engine.recover();
      }
    }
  };
  (writeFileSync(at("deploy.sh"), DEPLOY), writeFileSync(at("verify.sh"), VERIFY));
  // Git then notes each commit that main ever stood on.
  r.git(origin, "config", "core.logAllRefUpdates", "always");
  if (p.down) writeFileSync(at("down"), "");
  if (p.gather) h.queue.pause("gather");
  await settle();
  if (p.gather && h.queue.paused !== null) h.queue.resume();
  await settle();
  while (left.length > 0 && broke === "") (await act(left.shift()!), await settle());
  // The world is well again, and everything that was stopped is let go.
  for (const f of ["down", "sick"]) rmSync(at(f), { force: true });
  (lose = 0), (refuse = 0);
  for (let i = 0; i < 3 && broke === ""; i += 1) {
    if (h.queue.paused !== null) h.queue.resume();
    if (p.yes !== null && states(h.store)[p.yes] === "held") h.queue.release(`s/${p.yes}`, "owner");
    await settle();
    if (h.queue.frozen !== null) await h.queue.unfreeze().catch((e) => did(`(unfreeze at the end: ${(e as Error).message})`));
    await settle();
  }
  if (broke !== "") await h.runner.halt();
  const bad = broke !== "" ? [`RUNNER: Hamlet's own runner stopped: ${broke.slice(0, 200)}`] : rules();
  h.store.close();
  return bad.length === 0 ? [] : [...bad, ...stands(r.dir)];

  function rules(): string[] {
    const is = states(h.store) as Record<string, string>, show = (commit: string, path: string): string | null => (r.git(origin, "ls-tree", "--name-only", commit, "--", path) === "" ? null : r.git(origin, "show", `${commit}:${path}`));
    const age = new Map<string, number>(), there = new Set<string>(), no: string[] = [];
    for (const one of r.git(origin, "log", "--reverse", "--format=%x00%H", "--name-status", "--no-renames", "main").split("\0").slice(1)) {
      const [sha, ...files] = one.split("\n").filter(Boolean);
      age.set(sha, age.size);
      files.forEach((f) => (f[0] === "D" ? there.delete(f.slice(2)) : there.add(f.slice(2))));
      if (p.dep && there.has("b.txt") && !there.has("a.txt") && !byHand.has("b")) no.push(`NEEDS: b is on main without a, which it builds on, from "${r.git(origin, "log", "-1", "--format=%s", sha)}" on`);
    }
    const gone = r.git(origin, "reflog", "show", "--format=%H", "main").split("\n").filter((c) => c !== "" && !age.has(c));
    if (gone.length > 0) no.push(`LOST: main stood on "${r.git(origin, "log", "-1", "--format=%s", gone.at(-1)!)}" and does not hold it any more`);
    const order = inOrder(log, age);
    no.push(...order.no);
    for (const k of KEYS) {
      // Work that failed is no part of landing any more, and Hamlet says so by itself.
      const given = h.store.one("select state from tasks where id = ?", `s/${k}`)!.state !== "failed", car = h.store.one("select * from cars where task = ?", `s/${k}`), why = order.kept.get(`s/${k}`) ?? "", on = there.has(`${k}.txt`);
      if (!car && given) no.push(`STUCK: ${k} never came into line`);
      if (!car) continue;
      if (is[k] === "landed" && !order.told.has(`s/${k}`)) no.push(`TOLD: ${k} is called landed, and Hamlet never said that it is live`);
      if (["queued", "batched"].includes(is[k]) && !(k === "b" && p.dep && is.a !== "landed")) no.push(`STUCK: ${k} stays ${is[k]} with landing open`);
      // After a few times Hamlet leaves it for somebody to look at, and says so.
      if (is[k] === "ejected" && given && !h.queue.stuck().some((c) => c.task === car.task)) no.push(`STUCK: ${k} was sent back and nobody is at work on it`);
      if ((is[k] === "held" && why !== "held" && !h.queue.needsOwner(car.task)) || (is[k] === "removed" && why !== "taken out of line")) no.push(`STUCK: ${k} is ${is[k]}, and nobody asked for that`);
      if (byHand.has(k)) continue;
      if (is[k] === "landed" && (!on || show("main", `${k}.txt`) !== r.git(at("repo"), "show", `${car.sha}:${k}.txt`))) no.push(`MAIN: ${k} is called landed, and main has ${on ? `"${show("main", `${k}.txt`)}"` : "nothing of it"}`);
      if (["held", "removed", "reverted", "queued"].includes(is[k]) && on && h.store.setting(`was.s/${k}`) === null) no.push(`MAIN: ${k} is called ${is[k]}, and it is on main`);
      if (is[k] !== "landed") continue;
      const name = car.landed && r.git(origin, "log", "-1", "--format=%s", car.landed);
      if (name !== `Add ${k}`) no.push(`COMMIT: ${name ? `the commit Hamlet keeps for ${k} is "${name}"` : `Hamlet keeps no commit for ${k}, which it landed itself`}`);
    }
    for (const b of h.store.all("select id, state, note from batches where state != 'done' and (state != 'failed' or note like 'deploying:%' or note like 'reverting:%')")) no.push(`STUCK: batch ${b.id} stays ${b.state} (${b.note.slice(0, 100)}) with landing open`);
    if (h.queue.owed.length > 0) no.push(`STUCK: ${h.queue.owed.join(" and ")} is still to be deployed, and no deploy is on its way`);
    // What others push is not Hamlet's to put live, so only its own files count.
    const files = (commit: string): string => KEYS.filter((k) => !byHand.has(k)).map((k) => show(commit, `${k}.txt`) ?? "-").join(", ");
    for (const name of SITES) {
      const live = files(liveOn(name) ?? r.git(origin, "rev-list", "--max-parents=0", "main"));
      if (live !== files("main")) no.push(`LIVE: main has ${files("main")} and ${name} has ${live}`);
    }
    if (p.bad !== null && there.has("bad.txt")) no.push("RED: what breaks a check is still on main");
    return no;
  }
}

/** What was pressed and how landing stands, read from the folder of a plan alone: whoever plays it may hang. */
function stands(dir: string): string[] {
  if (!existsSync(join(dir, "h.db"))) return [];
  const store = new Store(join(dir, "h.db"));
  try {
    return [`pressed: ${existsSync(join(dir, "pressed")) ? readFileSync(join(dir, "pressed"), "utf8").slice(0, -2) : "nothing yet"}`, `it stands so: ${JSON.stringify(states(store))}; batches ${JSON.stringify(store.all("select id, state, note, cars, out from batches")).slice(0, 2000)}`];
  } finally {
    store.close();
  }
}

/** Plays one plan after another in a process beside this one, each in a folder of its own in `folder`. So a plan that never lets go of its
    process can be ended, and is told of, and what it left goes away. */
export class Player {
  private readonly folder: string;
  private readonly most: number;
  private child: ChildProcess | null = null;

  constructor(folder: string, most = SETTLE_MS) {
    this.folder = folder;
    this.most = most;
  }

  async tried(p: Plan): Promise<string[]> {
    const dir = mkdtempSync(join(this.folder, "plan-")), child = (this.child ??= fork(import.meta.filename, { stdio: ["ignore", "ignore", "pipe", "ipc"] }));
    let late: NodeJS.Timeout | undefined, last = "";
    const hear = (text: Buffer): void => void (last = `${last}${text}`.slice(-600));
    child.stderr!.on("data", hear);
    try {
      const said = await new Promise<string[]>((r) => {
        late = setTimeout(r, this.most, [`HANG: not settled after ${this.most / 1000} seconds`]);
        child.once("message", (m) => r(m as string[])).once("close", (code, signal) => r([`CRASH: what played it ended with ${signal ?? code}: ${last}`]));
        child.send({ p, dir });
      });
      if (!/^(HANG|CRASH)/.test(said[0] ?? "")) return said;
      this.end();
      const at = readdirSync(dir).find((n) => n.startsWith("land-"));
      return [...said, ...(at === undefined ? [] : stands(join(dir, at)))];
    } finally {
      clearTimeout(late);
      child.removeAllListeners("message").removeAllListeners("close").stderr!.off("data", hear);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  end(): void {
    this.child?.kill("SIGKILL");
    this.child = null;
  }
}
if (import.meta.main) {
  process.on("message", async ({ p, dir }: { p: Plan; dir: string }) => {
    process.env.TMPDIR = dir;
    process.send!(await play(p).catch((e: Error) => [`RIG: ${e.stack?.slice(0, 600)}`]));
  });
  process.on("disconnect", () => process.exit());
}

const rule = (said: string): string => said.split(":")[0];
/** Takes away whatever is not needed for the same rule to break, so what is left can be read. Each try is made twice, since a moment may be missed. */
export async function shortest(player: Player, p: Plan, said: string[], mostMs = 120_000): Promise<Readonly<{ plan: Plan; said: string[] }>> {
  const until = Date.now() + mostMs;
  let best = { plan: p, said };
  for (let again = true; again; ) {
    again = false;
    const { plan } = best, fewer: Plan[] = [...plan.moves.map((m) => ({ ...plan, moves: plan.moves.filter((o) => o !== m) })), ...(plan.slow === null ? [] : [{ ...plan, slow: null }]), ...(plan.down ? [{ ...plan, down: false }] : []), ...(plan.dep ? [{ ...plan, dep: false }] : []), ...(plan.bad ? [{ ...plan, bad: null }] : []), ...(plan.yes ? [{ ...plan, yes: null }] : [])];
    for (const less of fewer) {
      for (let i = 0; i < 2 && !again && Date.now() < until; i += 1) {
        const got = await player.tried(less);
        if (got.some((g) => rule(g) === rule(said[0]))) (best = { plan: less, said: got }), (again = true);
      }
      if (again) break;
    }
  }
  return best;
}
