// Where a task and its landing stand. No page code in here, so a test can read it as it is.

/** What a task shows: its landing once it is done, and why it has not started. */
export function shown(task, state) {
  if (task.state === "done") return task.car && task.car !== "removed" ? (task.car === "landed" ? "landed" : task.car) : "done";
  if (task.state === "checking" && task.reviewing) return "reviewing";
  if (task.state !== "open") return task.state;
  const waits = state.deps.some((d) => d.task === task.id && !["done", "dropped"].includes(state.tasks.find((t) => t.id === d.needs)?.state));
  return waits ? "blocked" : "open";
}

/** The changes on their way to land. One sent back shows what is happening to it now, and one that was dropped is not on its way. */
export function onTheWay(state) {
  const tasks = new Map(state.tasks.map((t) => [t.id, t]));
  return state.cars.filter((c) => ["queued", "held", "ejected"].includes(c.state)).flatMap((c) => {
    if (c.state !== "ejected") return [{ ...c, show: c.state }];
    const task = tasks.get(c.task);
    if (task?.state === "dropped") return [];
    const now = task === undefined ? "ejected" : shown(task, state);
    return [{ ...c, show: now === "running" ? "fixing" : now }];
  });
}

/** The stopped tasks, as how many have a card for the owner and how many do not. Without a card, Hamlet is about to look at it or waits for a time it set. */
export function stopped(tasks, needs) {
  const failed = tasks.filter((t) => t.state === "failed"), yours = failed.filter((t) => needs.some((n) => n.task === t.id)).length;
  return [yours, failed.length - yours];
}

/** How many are in line, and apart from them how many were sent back. */
export function counted(line) {
  const back = line.filter((c) => c.state === "ejected").length;
  return `${line.length - back} in line${back > 0 ? `, ${back} sent back` : ""}`;
}

const UNLANDED = ["queued", "held", "ejected"], MOVING = ["running", "checking", "waiting"];

/** The tasks of each swarm, sorted out once for each answer of Hamlet's: a list of many swarms asks for each of them. */
const sortedOut = new WeakMap();
const tasksOf = (swarm, tasks) => (sortedOut.get(tasks) ?? sortedOut.set(tasks, Map.groupBy(tasks, (t) => t.swarm)).get(tasks)).get(swarm) ?? [];

/** What a swarm holds, counted once for its row, its page and what deleting it would do. Each task is in exactly one count. */
export function tally(swarm, state) {
  const all = tasksOf(swarm.id, state.tasks).filter((t) => t.state !== "dropped"), n = (f) => all.filter(f).length;
  const working = n((t) => MOVING.includes(t.state)), failed = n((t) => t.state === "failed"), open = n((t) => t.state === "open");
  const live = n((t) => t.state === "done" && t.car === "landed"), landing = n((t) => t.state === "done" && t.car === "batched"), line = n((t) => t.state === "done" && UNLANDED.includes(t.car));
  return { all: all.length, working, failed, open, live, landing, line, other: all.length - working - failed - open - live - landing - line };
}

/** Whether nothing of a swarm is still to go live. */
export const settledIn = (n) => n.landing + n.line === 0;

/** The swarms by what can be done with them. A finished one with changes still on their way in comes before those with none. */
export function sorted(state, words = "") {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = state.swarms.filter((w) => w.hidden !== "deleted" && wanted.every((x) => `${w.goal} ${w.id}`.toLowerCase().includes(x))).map((w) => ({ ...w, n: tally(w, state) }));
  const of = (name) => rows.filter((w) => !w.hidden && w.state === name);
  return {
    running: of("running").sort((a, b) => (b.n.failed > 0) - (a.n.failed > 0)), paused: of("paused"),
    finished: of("done").sort((a, b) => settledIn(a.n) - settledIn(b.n)), dismissed: rows.filter((w) => w.hidden === "dismissed"),
  };
}

/** Where one change stands on its way to being live: the batch it goes in, how many batches and changes go before it, and when.
    `why` is there when it has no place yet. Null when it is not on its way. */
export function placed(task, state) {
  const at = state.when.legs.findIndex((l) => l.tasks.includes(task));
  if (at >= 0) return { ...state.when.legs[at], turn: at };
  const waits = state.when.waiting.find((w) => w.task === task);
  return waits ? { why: waits.why, needs: waits.needs } : null;
}

/** What a batch in line is called: the one on its way, the next one, and then by its number in line. */
export const turnName = (at, state) => {
  const { legs } = state.when;
  if (legs[at].batch !== null) return ["pushing", "deploying"].includes(state.batches.find((b) => b.id === legs[at].batch)?.state) ? "Going live now" : "Being tested now";
  const n = at + (legs[0].batch === null ? 1 : 0);
  return n <= 1 ? "Next batch" : `Batch ${n} in line`;
};

/** A swarm's changes that have a place in line: how many, and from the first one's time to the last one's. */
export function swarmWhen(swarm, state) {
  const legs = state.when.legs.map((l) => ({ ...l, mine: l.tasks.filter((t) => t.startsWith(`${swarm}/`)).length })).filter((l) => l.mine > 0);
  return legs.length === 0 ? null : { count: legs.reduce((n, l) => n + l.mine, 0), early: legs[0].early, late: legs.at(-1).late, last: legs.at(-1) };
}

/** The plans in one line: how much is left in the ones in use, and what has to be done about any. */
export function planLine(plans) {
  const levels = plans.filter((p) => p.active).flatMap((p) => p.levels.filter((l) => !/fable/i.test(l.name)).map((l) => Math.min(100, Math.max(0, Math.round(100 - l.used)))));
  const out = plans.filter((p) => p.signedIn === false).length, ends = plans.some((p) => p.until && new Date(p.until) - Date.now() < 7 * 86400000);
  return [levels.length > 0 ? `${Math.min(...levels)}% left` : plans.some((p) => p.active) ? "" : "none in use", out > 0 ? `${out} to sign in to` : "", ends ? "a sign-in ends soon" : ""].filter(Boolean).join(", ");
}

/** Everything under way, each thing in the one stage it is in. What waits for the owner is only there, whatever else is done with it meanwhile. `screens` are those with an open question. */
export function stages(state, screens) {
  const byId = new Map(state.tasks.map((t) => [t.id, t])), lives = new Set(state.swarms.filter((w) => w.state === "running").map((w) => w.id));
  const yours = new Set([...state.needs.map((n) => n.task), ...screens.map((x) => x.task)].filter(Boolean)), rest = state.tasks.filter((t) => !yours.has(t.id));
  const places = state.when.legs.map((l, i) => ({ ...l, name: turnName(i, state), tasks: l.tasks.filter((t) => !yours.has(t)) })).filter((l) => l.tasks.length > 0), placed = new Set(places.flatMap((l) => l.tasks));
  const held = onTheWay(state).filter((c) => !yours.has(c.task) && !placed.has(c.task) && !["fixing", "checking", "reviewing", "waiting", "open", "blocked", "failed"].includes(c.show));
  const next = state.next.filter((n) => byId.has(n.task) && !yours.has(n.task)), ready = new Set(next.map((n) => n.task));
  const after = rest.filter((t) => t.state === "open" && lives.has(t.swarm) && !ready.has(t.id));
  const land = new Set([...placed, ...held.map((c) => c.task)]);
  return {
    yours: { needs: state.needs, screens: screens.filter((x) => !state.needs.some((n) => n.task === x.task)) },
    next, after,
    build: rest.filter((t) => ["running", "waiting", "failed"].includes(t.state) && !land.has(t.id)), test: rest.filter((t) => t.state === "checking" && !land.has(t.id)),
    land: places, held, landing: land.size,
  };
}
