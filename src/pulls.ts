// Which pull request each task brings onto main, and so where every open one stands. A link is said when a task is made and never
// read out of its words, since many tasks only mention a pull request that another one brings.
import { neverKey } from "./plan.ts";
import type { Row, Store } from "./store.ts";

export const PULLS = `create table if not exists pulls (
  task text not null references tasks(id), number integer not null, hand integer not null default 0, changed integer, at integer not null, primary key (task, number))`;

export const PULL = "the number of the GitHub pull request whose change this task brings onto main, such as 287, or several with commas. The word none when its words only mention one";
/** The numbers in what was given as `pull`, or null when it is not a list of numbers. An address is none: it can be another repository's. */
export function numbersIn(said: string): number[] | null {
  const parts = said.split(",").map((p) => /^\s*#?([1-9]\d{0,8})\s*$/.exec(p)?.[1]);
  return parts.every((p) => p !== undefined) ? [...new Set(parts.map(Number))] : null;
}
/** Whether a text names a pull request, so its task has to say if it brings it. */
export const namesPull = (text: string): boolean => /\bpull requests?\s*(?:number|no\.?)?\s*#?\d+|\bpull\s*#\d+|\/pull\/\d+|\bPRs?[\s-]*(?:number|no\.?)?\s*#?\d+/i.test(text);

/** Says what a task brings. `hand` is a link made after its work had landed: that one is closed by the owner's button alone. */
export function link(store: Store, task: string, numbers: readonly number[], more: Readonly<{ hand?: boolean; changed?: boolean }> = {}): void {
  numbers.forEach((n) => store.run("insert into pulls (task, number, hand, changed, at) values (?, ?, ?, ?, ?) on conflict do update set hand = excluded.hand, changed = excluded.changed", task, n, more.hand ? 1 : 0, more.changed === undefined ? null : more.changed ? 1 : 0, store.now()));
}

/** The tasks that bring this pull request, without the dropped ones, unless what they had is still on main: one that was live, was
    sent back and was then dropped changed nothing there (`was.` in src/queue.ts). One that ended with nothing of its own to land counts as landed,
    without a commit, once what it gave way to is live: the queue tells by the same signs (`fate` in src/queue.ts). */
export const bringing = (store: Store, number: number): Row[] => store.all(`select t.id, t.title, t.state, t.kind, t.attempt, a.turns, a.note said, c.note, c.batch, p.hand, p.changed,
    case when t.state = 'dropped' then 'landed' when t.state = 'done' and coalesce(c.state, 'removed') = 'removed' and not exists (select 1 from commits m where m.task = t.id)
      and not exists (select 1 from settings s where s.key = 'nothing.' || t.id and s.value is not null) then 'landed' else c.state end car,
    case when t.state = 'dropped' then json_extract(w.value, '$.landed') when c.state = 'landed' then c.landed end landed,
    coalesce((select max(e.at) from events e where e.ref = t.id and e.type = 'car.landed'), (select max(e.at) from events e where e.ref = t.id and e.type = 'car.live')) at
  from pulls p join tasks t on t.id = p.task left join attempts a on a.id = t.id || '#' || t.attempt left join cars c on c.task = t.id left join settings w on w.key = 'was.' || t.id
  where p.number = ? and (t.state != 'dropped' or w.value is not null) order by at, t.rowid`, number);

export type Stand = "none" | "planned" | "building" | "checking" | "queued" | "landing" | "waiting" | "parked" | "failed" | "landed" | "unknown";
export type Standing = Readonly<{ state: Stand; detail: string; commits: readonly string[]; at: number | null; changed: boolean; tasks: readonly string[] }>;
type Part = Readonly<{ state: Stand; detail: string }>;
/** What needs someone comes before what goes on by itself, so a pull request in parts never looks further than it is. */
const FIRST: readonly Stand[] = ["unknown", "failed", "parked", "waiting", "planned", "building", "checking", "queued", "landing", "landed"];
const line = (text: string): string => {
  const [first] = text.trim().split("\n");
  return first.length > 260 ? `${first.slice(0, 259).trimEnd()}…` : first;
};

export type Explain = Readonly<{ task: (id: string) => string; car: (id: string) => string }>;

function partOf(store: Store, t: Row, explain: Explain, onMain: ReadonlySet<string>): Part {
  if (t.car === "landed") return t.landed === null || onMain.has(t.landed) ? { state: "landed", detail: "" } : { state: "parked", detail: `its commit ${t.landed.slice(0, 9)} is not on main` };
  if (t.state === "failed") return { state: "failed", detail: line(t.said || "its agent gave up on it") };
  if (t.state === "open") return { state: "planned", detail: line(explain.task(t.id)) };
  if (t.state === "running") return { state: "building", detail: "" };
  if (t.state === "waiting") return { state: "waiting", detail: line(explain.task(t.id)) };
  if (t.state === "checking") return { state: "checking", detail: "" };
  if (t.car === "batched") return { state: "landing", detail: line(explain.car(t.id)) };
  if (t.car === "queued") return { state: "queued", detail: line(explain.car(t.id)) };
  if (t.car === "held") return { state: "waiting", detail: line(t.note || "it is held") };
  const never = store.setting(neverKey(t.id));
  if (never !== null) return { state: "parked", detail: line(never) };
  if (t.car === "reverted") return { state: "parked", detail: "it was taken back out of the live app" };
  if (t.car !== null) return { state: "parked", detail: line(t.note || (t.car === "ejected" ? "it was sent back from a batch" : "it was taken out of the land queue")) };
  if (store.setting(`nothing.${t.id}`) !== null) return { state: "parked", detail: "its task ended with nothing of its own to land" };
  return { state: "waiting", detail: line(explain.task(t.id)) };
}

/** Where one pull request stands, from every task that brings it. */
export function standing(store: Store, number: number, explain: Explain, onMain: ReadonlySet<string>): Standing {
  const rows = bringing(store, number), parts = rows.map((t) => partOf(store, t, explain, onMain));
  if (rows.length === 0) return { state: "none", detail: "", commits: [], at: null, changed: false, tasks: [] };
  const state = FIRST.find((s) => parts.some((p) => p.state === s))!, there = rows.filter((_, i) => parts[i].state === "landed");
  const said = [...new Set(parts.filter((p) => p.state === state && p.detail !== "").map((p) => p.detail))];
  if (state !== "landed" && there.length > 0) said.push(`${there.length} of its ${rows.length} parts ${there.length === 1 ? "is" : "are"} on main`);
  return {
    state, detail: said.join(". "), commits: there.filter((t) => t.landed !== null).map((t) => t.landed), at: Math.max(0, ...there.map((t) => t.at ?? 0)) || null,
    // A change that was taken in as it was made is a changed one when an agent had to work on it.
    changed: there.some((t) => (t.changed === null ? t.kind === "pull" && (t.attempt > 1 || t.turns > 1) : t.changed === 1)), tasks: rows.map((t) => t.id),
  };
}

export const unknown = (why: string): Standing => ({ state: "unknown", detail: line(why), commits: [], at: null, changed: false, tasks: [] });
/** The commits that landed tasks put on main for these pull requests. */
export const landedCommits = (store: Store, numbers: readonly string[]): string[] => [...new Set(numbers.flatMap((n) => bringing(store, Number(n)).filter((t) => t.car === "landed" && t.landed !== null).map((t) => t.landed as string)))];
