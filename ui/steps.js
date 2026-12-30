// Where someone is in their first change, read from what Hamlet holds and not from what they pressed. So a reload, a second tab or a
// change of mind in the chat never leaves the walkthrough telling them something that is not so. No imports, so a test reads it as it is.

/** Screens with a question the owner has not answered. A landed one is looked at live, a dropped one not at all, and one that was
    answered or dismissed goes until its agent asks again. */
export const openScreens = (s) => s.screens.filter((x) => !x.settled && x.tour?.items.some((q) => q.answer === undefined) && x.state !== "dropped" && s.tasks.find((t) => t.id === x.task)?.car !== "landed");

/** Whether a task still has a way to go: not dropped, live or taken out again, and not done with nothing to land. */
const going = (s, t) => t.state !== "dropped" && !["reverted", "removed"].includes(t.car) && (t.car === "landed" ? !s.shipped.some((x) => x.task === t.id) : t.state !== "done" || Boolean(t.car));

/** What `tasks`, all of them still going, come to for the person: the first of these that is so. */
function progress(s, tasks) {
  const swarms = s.swarms.filter((w) => w.state === "paused" && tasks.some((t) => t.swarm === w.id)), of = (w) => tasks.filter((t) => t.swarm === w.id);
  const plan = swarms.find((w) => s.tasks.every((t) => t.swarm !== w.id || ["open", "dropped"].includes(t.state)));
  if (plan) return { name: "plan", swarm: plan.id };
  // A failed one has nothing to look at. Its card comes only once the orchestrator has tried to settle it, so until then the step says so.
  const failed = tasks.some((t) => t.state === "failed"), screen = openScreens(s).find((x) => tasks.some((t) => t.id === x.task && t.state !== "failed"));
  if (screen) return { name: "look", task: screen.task };
  if (s.needs.length > 0) return { name: "answer" };
  if (s.resting.claude) return { name: "limit", why: s.resting.claude };
  if (tasks.some((t) => ["running", "waiting", "checking"].includes(t.state))) return { name: "wait" };
  if (failed) return { name: "trouble" };
  // The orchestrator still reads what was asked. Neither a pause of new work nor a busy computer holds that up.
  if (tasks.length === 0) return { name: "begins" };
  // One that was sent back keeps its place in the list while it is open again, so the place alone does not say that it is built.
  if (tasks.every((t) => t.car && t.state === "done")) {
    if (s.paused !== null && tasks.some((t) => t.car === "queued")) return { name: "stands" };
    if (s.frozen !== null && tasks.every((t) => t.car === "landed")) return { name: "frozen" };
    return { name: tasks.some((t) => t.car === "held") ? "kept" : "landing" };
  }
  if (s.workPaused) return { name: "paused" };
  const held = swarms.find((w) => of(w).some((t) => t.state === "open"));
  if (held) return { name: "held", swarm: held.id };
  return { name: s.crowded ? "crowded" : "begins" };
}

/** What stood there by the time the first change landed, kept when they look at it: its swarm and those before it. One that is newer may be
    the larger change already, asked for before they looked. */
export function seenAt(s, task) {
  const ids = s.swarms.map((w) => w.id), from = ids.indexOf(s.tasks.find((t) => t.id === task)?.swarm);
  return { task, swarms: from < 0 ? ids : ids.slice(from) };
}

/** Where they begin when they ask for it on the Guide page: on from where they were, or anew once they have been through it or something
    has landed that it never led them to. `led` is what had landed when they skipped it before they looked. */
export function beginAt(s, mark) {
  const { off, ...kept } = { past: [], ...mark }, own = s.shipped.findLast((x) => !kept.past.includes(x.task));
  // Whether they have been through it does not depend on who is signed in now.
  if ((!own || own.task === (kept.led ?? kept.task)) && stepOf({ ...s, plans: [] }, kept).name !== "done") return kept;
  return { past: s.shipped.length > 0 ? s.tasks.map((t) => t.id) : [] };
}

/** The step to show: its name, and what it is about. `seen` is null, or what stood there when they looked at the first change that
    landed: its task, and the swarms there were, so that a later one is known for what they asked next. Its `past` are the tasks from before
    they began, which are no part of it. */
export function stepOf(all, seen) {
  const past = new Set(seen?.past), s = past.size === 0 ? all : { ...all, tasks: all.tasks.filter((t) => !past.has(t.id)), shipped: all.shipped.filter((x) => !past.has(x.task)) };
  const plans = s.plans.filter((p) => p.provider === "claude"), ready = plans.find((p) => p.signedIn !== false);
  if (plans.length > 0 && !ready) return { name: "sign-in", plan: plans[0].name, command: plans[0].signIn, key: plans[0].key === true };
  if (ready && !plans.some((p) => p.active && p.signedIn !== false)) return { name: "stopped", plan: ready.name };
  // Hamlet also takes turns of its own, so only a line of theirs with no answer yet is a wish on its way.
  const asked = s.chat.findLast((c) => !c.note)?.from === "owner", tasks = s.tasks.filter((t) => going(s, t)), first = s.shipped.at(-1);
  if (!first) return tasks.length > 0 || asked ? { ...progress(s, tasks), n: 2 } : { name: "ask", n: 1 };
  if (seen?.task !== first.task) return { name: "landed", task: first.task, n: 3 };
  // A quick change beside it is no larger one.
  const next = s.tasks.filter((t) => !seen.swarms.includes(t.swarm) && t.state !== "dropped" && t.kind !== "quick");
  const mine = tasks.filter((t) => !next.includes(t));
  if (next.length > 0) {
    const at = progress(s, tasks.filter((t) => next.includes(t)));
    return at.name === "plan" ? { ...at, n: 4 } : { name: "done" };
  }
  if (mine.length > 0) return { ...progress(s, mine), n: 3 };
  if (asked) return s.resting.claude ? { name: "limit", why: s.resting.claude, n: 4 } : { name: "planning", n: 4 };
  return { name: "larger", n: 4 };
}
