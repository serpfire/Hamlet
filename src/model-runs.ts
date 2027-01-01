// Starts the runs that the owner allowed, so that nobody has to start them by hand: at the tap, when the plan has room again, and when Hamlet
// starts again, which ends them. Each is a command of the improvement loop in a program of its own, signed in as Hamlet is. What it may use
// is settled by its yes alone (model-use.ts), however often it is started.
import { join } from "node:path";
import type { Loop, Part } from "./loop.ts";
import { type Kind, LATER, modelUseTools, type Use } from "./model-use.ts";
import { Refused } from "./engine.ts";
import { processes, type About } from "./processes.ts";
import { holdsBack } from "./self-build.ts";
import { BY_TYPE } from "./store.ts";

/** The command of each kind that Hamlet starts. The others need a sign-in and a clone of their own, which whoever starts them names. */
const COMMANDS: Readonly<Partial<Record<Kind, string>>> = { reviewers: "bank.ts" };
const CALLED: Readonly<Partial<Record<Kind, string>>> = { reviewers: "Reviewer test" };
/** So long after one that could not go on, it is tried again. And so long Hamlet waits for one to end when it stops itself. */
const AGAIN_MS = 15 * 60_000, GRACE_MS = 10_000;
/** How many of those that ended are shown. */
const SHOWN = 3, SAID_NOTHING = "all of it was read";

type Ended = Readonly<{ code: number | null; out: string }>;
type Going = Readonly<{ ended: Promise<Ended>; stop: () => void }>;
/** `plan` is the one it ran on, and has too little left until then, if it said so. */
type Was = Ended & Readonly<{ at: number; plan: string; until?: number }>;
/** What Hamlet ended it for, where it goes on later or the program can't say it. */
type Mine = { why?: Ended };
/** Starts one of Hamlet's own programs with these arguments after its settings. */
export type Beside = (script: string, args: readonly string[], about: About) => Going;

/** In the folder and with the settings of this Hamlet. `env` is what makes it use the plan that Hamlet uses. */
export const besideHamlet = (settings: string, env: () => Readonly<Record<string, string>>): Beside => (script, args, about) => {
  const own = Object.fromEntries(["HARNESS_HOME", "HARNESS_SHUT"].flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]!]])));
  const child = processes.start(process.execPath, [join(import.meta.dirname, script), settings, ...args], { cwd: "/", env: { ...env(), ...own }, stdio: ["ignore", "pipe", "pipe"] }, about);
  let out = "";
  for (const s of [child.stdout!, child.stderr!]) s.setEncoding("utf8"), s.on("data", (text: string) => { out = (out + text).slice(-2000); });
  return {
    ended: new Promise((resolve) => (child.once("error", (error) => resolve({ code: null, out: error.message })), child.once("close", (code) => resolve({ code, out: out.trim() })))),
    stop: () => void (child.pid !== undefined && processes.close(child.pid).catch((error) => console.error("a run of the improvement loop:", error))),
  };
};

/** What the page shows beside a run that may use a model now. */
type Now = Readonly<{ state: "going" | "waits" | "stopped"; words: string; /** It goes on then, if nothing else holds it. */ until?: number; /** A tap can start it again. */ again?: true }>;

/** `beside` is null where nothing may be started, as in a test that gives its own agents. */
export function modelRunsPart({ uses, engine, project }: Pick<Loop, "uses" | "engine" | "project">, beside: Beside | null): Part {
  const { store } = engine, { now } = store, going = new Map<number, Going & Mine & Readonly<{ plan: string }>>();
  /** All whose agents a run may start, and the plans that Hamlet uses of them now. */
  const providers = [...new Set(["claude", ...project.reviewers.map((r) => r.provider)])], planNow = (): string => providers.map((p) => store.plan(p)).join(" ");
  // One that Hamlet ended itself by stopping left no end, so it is taken up again. Any other waits as it did before.
  const last = new Map<number, Was>(store.all(`select e.ref, e.at, e.data from events e where e.${BY_TYPE} and e.type = 'model-run.ended' and not exists (select 1 from events s where s.ref = e.ref and s.type in ('model-run.started', 'model-run.again', 'model-run.ended') and s.seq > e.seq)`).map((e) => [Number(e.ref), { ...JSON.parse(e.data), at: e.at }]));
  let over = false;
  /** Hidden cases are only read with a sign-in that no agent can look into, and whoever starts that run names it. */
  const mine = (u: Use): boolean => beside !== null && COMMANDS[u.kind] !== undefined && (u.run as { hidden?: boolean }).hidden !== true;
  const start = (u: Use): void => {
    // Two changes at once, each with all who read it.
    const what = `${CALLED[u.kind]}, run ${u.id}`, began = now(), plan = planNow(), run: Going & Mine & Readonly<{ plan: string }> = { ...beside!(COMMANDS[u.kind]!, ["run", "--ask", String(u.id)], { what, ref: "service", agents: 2 * Math.max(1, project.reviewers.length) }), plan };
    going.set(u.id, run), last.delete(u.id), store.event("model-run.started", String(u.id), { kind: u.kind });
    void run.ended.then((end) => {
      // Hamlet closes its log when it stops.
      if (over) return void going.delete(u.id);
      const big = store.one(`select json_extract(data, '$.memory') memory from events where ${BY_TYPE} and type = 'session.too-big' and json_extract(data, '$.what') = ? and at >= ?`, what, began);
      const { code, out } = run.why ?? (big ? { code: end.code, out: `it was ended for using ${(big.memory / 1e9).toFixed(0)} GB, all its agents together (room.sessionGb)` } : { code: end.code, out: end.out || `it ended without a word, ${end.code === null ? "as a program does that is killed" : `with code ${end.code}`}` }), rests = uses.list().find((x) => x.id === u.id)?.rests;
      // What another plan said before this start holds nothing now.
      const was: Was = { code, out: out.slice(-1000), at: now(), plan, ...(rests !== undefined && rests.at >= began ? { until: rests.until } : {}) };
      going.delete(u.id), last.set(u.id, was), store.event("model-run.ended", String(u.id), was);
    }).catch((error) => console.error("a run of the improvement loop:", error));
  };
  const held = (): string | null => holdsBack(engine, project, "a run") ?? providers.flatMap((p) => { const why = engine.resting().get(p); return why === undefined ? [] : [`${p}: ${why}`]; })[0] ?? null;
  /** Starts what may go on, and ends what may not any more. */
  const look = (): void => {
    if (over) return;
    const all = uses.list(), blocked = all.some((u) => u.state === "yes" && mine(u) && !going.has(u.id)) ? held() : null;
    for (const u of all.filter(mine)) {
      const run = going.get(u.id);
      // Its sign-in was settled when it began, so it ends where Hamlet leaves that plan.
      if (run !== undefined && run.plan !== planNow()) run.why ??= { code: LATER, out: "the plan it ran on was stopped or switched" };
      // One at the end of its limits ends by itself: it may still try the proofs of what was read, which uses no model.
      if (u.state === "stopped" || run?.why !== undefined) run?.stop();
      else if (u.state !== "yes" || going.has(u.id)) continue;
      // Two of a kind would be in each other's way.
      else if (blocked === null && !all.some((o) => o.kind === u.kind && going.has(o.id)) && goesOn(u)) start(u);
    }
  };
  /** One that ended although it may still use something is only tried again when it said that it could go on later. */
  const goesOn = (u: Use): boolean => { const end = last.get(u.id); return hasCalls(u) && (end === undefined || (end.code === LATER && now() - end.at >= AGAIN_MS && rests(u) === null)); };
  /** One that made all its calls is over, though its yes still stands: the last of them may have been at work. */
  const hasCalls = (u: Use): boolean => u.calls < u.most.calls;
  /** Until when the plan that it ran out on has too little left. Another plan may have more. */
  const rests = ({ id }: Use): number | null => { const { until = 0, plan } = last.get(id) ?? {}; return until > now() && plan === planNow() ? until : null; };
  /** Why one would not begin now. */
  const first = (u: Use): string | null => held() ?? (uses.list().some((o) => o.kind === u.kind && going.has(o.id)) ? "another one is at work, and this one starts after it" : null);
  const told = (u: Use): Now => {
    if (going.has(u.id)) return { state: "going", words: "" };
    const end = last.get(u.id), until = rests(u);
    if (!hasCalls(u)) return { state: "stopped", words: end?.out ?? `it has made its ${u.most.calls} calls` };
    if (end !== undefined && end.code !== LATER) return { state: "stopped", words: end.out, again: true };
    if (until !== null && u.began !== null && until >= u.began + u.most.hours * 3_600_000) return { state: "stopped", words: "the plan has room again only after its hours are over, so to go on it takes a new yes: stop it, and ask for the same again" };
    // What the command says after its first sentence is for whoever started it by hand.
    return { state: "waits", words: end?.out.split(/\. |\n/)[0] ?? first(u) ?? "it starts within a minute", ...(until === null ? {} : { until }) };
  };
  const { answer_model_use: answer, ...rest } = modelUseTools(uses);
  return {
    tools: {
      ...rest,
      answer_model_use: { ...answer, run: (a, by) => { const said = answer.run(a, by); look(); return said; } },
      go_on_model_use: { about: "Start a run of the improvement loop again that stopped before its end. It keeps to the limits that the owner said yes to.", ownerOnly: true, sessions: true, args: { run: { type: "integer", about: "its number on the Progress page" } }, run: (a) => {
        const u = uses.list().find((x) => x.id === a.run);
        if (u === undefined || u.state !== "yes" || !mine(u) || !hasCalls(u)) throw new Refused([`run ${a.run} can't be started here`]);
        last.delete(u.id), store.event("model-run.again", String(u.id)), look();
      } },
    },
    page: () => {
      const all = uses.list(), ended = new Set(all.filter((u) => u.state === "ended" && u.note !== SAID_NOTHING && COMMANDS[u.kind] !== undefined).slice(-SHOWN));
      return all.map((u) => ({ ...u, starts: mine(u), ...(u.state === "yes" && mine(u) ? { now: told(u) } : {}), ...(u.state === "asked" && mine(u) ? { waits: first(u) } : {}), ...(ended.has(u) ? { shown: true } : {}) }));
    },
    minute: look,
    stop: async () => {
      over = true;
      const left = [...going.values()];
      left.forEach((g) => g.stop());
      if (left.length > 0) await Promise.race([Promise.all(left.map((g) => g.ended)), new Promise((resolve) => setTimeout(resolve, GRACE_MS).unref())]);
    },
  };
}
