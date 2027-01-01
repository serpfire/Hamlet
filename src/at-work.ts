// What the agents are doing now, for the page: one entry for each change in hand, with where it stands, since when, what is
// odd about it and what is known of why. It only reads. What waits for room on this machine is told by the zone itself.
import { bareOf } from "./bites.ts";
import { at } from "./measure.ts";
import type { Session } from "./processes.ts";
import type { Row, Store } from "./store.ts";
import type { Seat } from "./zone.ts";

/** `room`: it waits until this machine can take its tests. `line`: it is put on current main. `next`: its next step has not begun. */
export type Doing = "build" | "room" | "test" | "review" | "line" | "answer" | "next" | "stopped";
export type Odd = Readonly<{ kind: "tries" | "back" | "over" | "tokens" | "slow" | "quiet" | "stopped"; text: string }>;
export type Hand = Readonly<{
  task: string; doing: Doing; since: number | null;
  /** The typical and the slow length of this step in the last two days. Null when there is nothing to go by. */
  usual: number | null; slow: number | null;
  tries: number; back: number; tokens: number;
  /** Who is asked, when it waits for an answer. `screen`: the owner, on the screen it builds. */
  asks: "owner" | "screen" | "hamlet" | null;
  reviewers: readonly string[];
  /** What it did or said last, in plain words. */
  last: Readonly<{ at: number; text: string }> | null;
  /** When the orchestrator looks at it again by its own note. */
  looks: number | null;
  odd: readonly Odd[];
}>;
export type AtWork = Readonly<{
  hands: readonly Hand[];
  room: Readonly<{ waiting: number; longest: number | null; mine: number }>;
  users: readonly Readonly<{ what: string; task: string | null; cpu: number; memory: number }>[];
  next: readonly string[]; held: number;
  day: readonly Readonly<{ who: "builders" | "reviewers" | "hamlet"; tokens: number }>[];
  typical: number | null;
}>;

const DAY = 86_400_000, TEN = 600_000, QUIET = 900_000, KIND: Partial<Record<Doing, string>> = { build: "turn", test: "check", review: "review" };
const dashes = (text: string): string => text.replace(/[^a-z0-9]+/gi, "-");
const times = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** The first sentence of what an agent or the harness wrote, with no marks in it. */
export function plain(text: string, most = 170): string {
  const flat = text.replace(/```[\s\S]*?```/g, " ").replace(/[*`#]+/g, "").replace(/\s+/g, " ").trim(), first = /^.+?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  return first.length <= most ? first : `${first.slice(0, most).replace(/\s+\S*$/, "")}…`;
}

/** Why a change came back or an attempt ended, short. The whole reason stands on the change's own page. */
export function reason(why: string): string {
  if (/no longer fits on main|clashes with|these files conflict/i.test(why)) return "other work changed the same files first";
  if (/passes? alone but fail|passed alone but fail/i.test(why)) return "its tests failed together with newer work";
  if (/ran out of time/i.test(why)) return "it ran out of time";
  const open = /(\d+) findings are still open/i.exec(why);
  if (open) return `${open[1]} of the reviewers' findings are still open after the fix`;
  if (/finding is still open/i.test(why)) return "a reviewer's finding is still open after the fix";
  const said = plain(why.replace(/^the agent says it cannot be done:\s*/i, "its agent cannot go on: "), 140);
  return `${said.slice(0, 1).toLowerCase()}${said.slice(1)}`.replace(/[.\s]+$/, "");
}

/** A sentence that ends once, also when what it says was cut short. */
const full = (text: string): string => (/[…?!.]$/.test(text) ? text : `${text}.`);

/** What a tool call was for, in a few words. */
export function deed(call: string): string {
  const [tool] = call.split(" ");
  if (/run_test$/.test(tool) || (tool === "Bash" && /\btest\b|vitest/.test(call))) return "Running a test";
  if (/__look$|ask_on_screen/.test(tool)) return "Looking at its screen";
  if (/ask_lead|blocked|decide/.test(tool)) return "Asking Hamlet something";
  if (/need_files/.test(tool)) return "Asking for more files to change";
  if (/^(Edit|Write|NotebookEdit)$/.test(tool) || (tool === "Bash" && /\bsed -i|\bgit (add|apply|cherry-pick|checkout)\b|<<|\btee\b/.test(call))) return "Changing code";
  if (/^(Read|Grep|Glob|WebFetch|WebSearch)$/.test(tool) || tool === "Bash" || /look_up|recall|read_|__ctx_/.test(tool)) return "Reading code";
  return "Working";
}

/** `reviewers`: the names of all that may try a proof, by which the folder a proof runs in is told from that of another change. */
export function atWork(store: Store, sessions: readonly Session[], seats: readonly Seat[], reviewers: readonly string[]): AtWork {
  const now = store.now(), { tasks, spent, typical, most, lengths } = read(store, now);
  const belongs = owner(store, seats, reviewers), hands = tasks.map((t): Hand => {
    const attempt = `${t.id}#${t.attempt}`, mine = seats.filter((s) => belongs(s, t.id, attempt)), going = mine.some((s) => !s.waiting);
    const effect = store.one("select kind, state, queued, began from effects where ref = ? and state != 'done' and kind in ('turn','check','review','line') order by state = 'started' desc, queued limit 1", attempt);
    const waits = mine.filter((s) => s.waiting).sort((a, b) => a.at - b.at)[0], held = waits !== undefined && !going;
    const doing: Doing = t.state === "failed" ? "stopped" : t.state === "waiting" ? "answer" : effect === undefined || effect.state !== "started" ? "next" : effect.kind === "line" ? "line"
      : effect.kind === "review" ? (held && reviewersOf(sessions, attempt).length <= waitingFor(mine) ? "room" : "review") : held ? "room" : effect.kind === "check" ? "test" : "build";
    const asked = doing === "answer" ? store.one("select stage, (select min(at) from events where ref = d.id and type = 'decision.asked') at from decisions d where task = ? and answer is null order by rowid desc limit 1", t.id) : undefined;
    const looks = doing === "answer" && store.setting(`looking.${attempt}`) !== null ? store.one("select at from tours where task = ?", t.id) : undefined;
    const last = store.one("select at, type, json_extract(data, '$.text') text from events where ref = ? and type in ('worker.said','worker.used') order by seq desc limit 1", attempt);
    const ended = store.one("select at, json_extract(data, '$.why') why from events where ref in (?, ?) and type in ('attempt.failed','task.failed') order by seq desc limit 1", attempt, `${t.id}#${t.attempt - 1}`);
    const back = store.all("select json_extract(data, '$.why') why from events where ref = ? and type = 'car.ejected' order by seq desc", t.id), tokens = spent(t.id);
    const over = doing === "stopped" ? [] : store.all(`select json_extract(data, '$.why') why from events where type = 'review.ended' and ref >= ? and ref < ? and json_extract(data, '$.reviewed') = 0
      and seq > (select coalesce(max(seq), 0) from events where type = 'turn.ended' and ref >= ? and ref < ?) order by seq desc`, `${attempt}:review:`, `${attempt}:review;`, `${attempt}:turn:`, `${attempt}:turn;`);
    const since = doing === "stopped" ? ended?.at ?? null : doing === "answer" ? looks?.at ?? asked?.at ?? last?.at ?? null : doing === "room" ? waits!.at : effect ? effect.began ?? effect.queued : null;
    const length = lengths.get(KIND[doing] ?? "") ?? null, long = since === null ? 0 : now - since;
    const live = sessions.filter((s) => s.ref === attempt), heard = Math.max(last?.at ?? 0, ...live.map((s) => s.heard)), idle = now - Math.max(heard, since ?? 0);
    const odd: Odd[] = [
      ...(doing === "stopped" ? [{ kind: "stopped" as const, text: full(`It stopped: ${reason(ended?.why ?? "no reason was kept")}`) }] : []),
      ...(t.attempt >= 3 && doing !== "stopped" ? [{ kind: "tries" as const, text: `This is try ${t.attempt}.${ended?.why ? ` ${full(`The one before ended because ${reason(ended.why)}`)}` : ""}` }] : []),
      ...(back.length >= 2 ? [{ kind: "back" as const, text: full(`It came back from the line ${times(back.length)}, last because ${reason(back[0].why ?? "it did not fit")}`) }] : []),
      ...(over.length >= 2 ? [{ kind: "over" as const, text: full(`Its review has started over ${times(over.length)}, last because ${reason(over[0].why ?? "it did not finish")}`) }] : []),
      ...(typical !== null && most !== null && tokens >= most ? [{ kind: "tokens" as const, text: `It has used about ${Math.round(tokens / typical)} times the tokens of a typical change.` }] : []),
      ...(length !== null && ["build", "review", "test"].includes(doing) && long > Math.max(TEN, length.slow) ? [{ kind: "slow" as const, text: "This step takes much longer than usual." }] : []),
      ...(doing === "build" && idle > QUIET && live.every((s) => s.cpu < 5) ? [{ kind: "quiet" as const, text: `Its agent has shown no sign of work for ${Math.round(idle / 60_000)} minutes.` }] : []),
    ];
    return {
      task: t.id, doing, since, usual: length?.usual ?? null, slow: length?.slow ?? null, tries: t.attempt, back: back.length, tokens, asks: doing !== "answer" ? null : looks ? "screen" : asked?.stage === "owner" ? "owner" : "hamlet",
      reviewers: reviewersOf(sessions, attempt), last: last ? { at: last.at, text: last.type === "worker.used" ? deed(last.text) : plain(last.text) } : null,
      looks: store.one("select min(at) at from wakes where task = ? and at > ?", t.id, now)?.at ?? null, odd,
    };
  });
  const queue = seats.filter((s) => s.waiting), inHand = new Map(tasks.map((t) => [t.id as string, `${t.id}#${t.attempt}`]));
  const ready = store.all(`select t.id, exists (select 1 from deps d join tasks n on n.id = d.needs where d.task = t.id and n.state != 'done') blocked
    from tasks t join swarms s on s.id = t.swarm where t.state = 'open' and s.state = 'running' order by t.rowid`);
  return {
    hands, typical,
    room: { waiting: queue.length, longest: queue.length === 0 ? null : Math.min(...queue.map((s) => s.at)), mine: queue.filter((s) => [...inHand].some(([id, a]) => belongs(s, id, a))).length },
    users: sessions.filter((s) => s.cpu >= 50 || s.memory >= 4e9).map((s) => ({ what: s.what, task: s.ref.includes("#") ? s.ref.slice(0, s.ref.indexOf("#")) : [...inHand.keys()].find((id) => id.replace("/", "--") === s.ref) ?? null, cpu: s.cpu, memory: s.memory })).sort((a, b) => b.cpu - a.cpu),
    next: ready.filter((r) => !r.blocked).map((r) => r.id), held: ready.filter((r) => r.blocked).length,
    day: ([["builders", "('turn','reply')"], ["reviewers", "('review','judge','close')"], ["hamlet", "('chat')"]] as const).map(([who, kinds]) => ({ who, tokens: store.one(`select coalesce(sum(tokens), 0) n from effects where ended >= ? and kind in ${kinds}`, now - DAY)!.n })),
  };
}

const reviewersOf = (sessions: readonly Session[], attempt: string): string[] => sessions.filter((s) => s.ref.startsWith(`${attempt}:`)).map((s) => s.ref.slice(attempt.length + 1));
/** How many different reviewers have a proof that waits. */
const waitingFor = (seats: readonly Seat[]): number => new Set(seats.filter((s) => s.waiting).map((s) => s.who.replace(/-\d+$/, ""))).size;

/** Whether a run is this change's: in its own worktree, in a copy without its change, or in one where a proof about it is tried. What follows the change's
    name must be a reviewer and a number, or `copy` would be shown the proofs of `copy-shapes`. A proof that is run again after a
    fix, or for a second reader, is named by its finding. */
function owner(store: Store, seats: readonly Seat[], reviewers: readonly string[]): (s: Seat, task: string, attempt: string) => boolean {
  const names = [...reviewers.map(dashes), "judge-\\d+-\\d+"], rest = new RegExp(`^(?:${names.join("|")})-\\d+$`);
  const found = new Map(seats.flatMap((s) => { const id = /^proof-(?:again|second)-(\d+)$/.exec(s.who)?.[1]; return id === undefined ? [] : [[s.who, store.one("select task from findings where id = ?", Number(id))?.task as string | undefined] as const]; }));
  return (s, task, attempt) => s.who === task.replace("/", "--") || found.get(s.who) === task || s.who === bareOf(attempt) || s.who === `before-${dashes(attempt)}`
    || [`proof-try-${dashes(attempt)}-`, `proof-${dashes(attempt)}-`, `proof-new-${task.replace("/", "-")}-`].some((p) => s.who.startsWith(p) && rest.test(s.who.slice(p.length)));
}

type Spent = { upto: number; readonly by: Map<string, number> };
const SPENT = new WeakMap<Store, Spent>();

/** The tokens each task has used. Events are only ever added, so each is read once and not with every look at the page. */
export function spentBy(store: Store): ReadonlyMap<string, number> {
  const kept = SPENT.get(store) ?? { upto: 0, by: new Map<string, number>() }, upto = store.one("select coalesce(max(seq), 0) n from events")!.n as number;
  const fresh = store.all("select substr(ref, 1, instr(ref, '#') - 1) task, sum(json_extract(data, '$.tokens')) n from events where seq > ? and seq <= ? and type in ('worker.turn','worker.review') and seq > 0 group by 1", kept.upto, upto);
  const by = new Map([...kept.by, ...fresh.map((r) => [r.task as string, (kept.by.get(r.task) ?? 0) + (r.n ?? 0)] as const)]);
  SPENT.set(store, { upto, by });
  return by;
}

function read(store: Store, now: number): Readonly<{ tasks: Row[]; spent: (task: string) => number; typical: number | null; most: number | null; lengths: ReadonlyMap<string, Readonly<{ usual: number; slow: number }>> }> {
  const all = spentBy(store);
  const live = store.all("select task from cars where state = 'landed'").map((c) => all.get(c.task)).filter((n) => n !== undefined);
  const steps = Map.groupBy(store.all("select kind, ended - began ms from effects where kind in ('turn','check','review') and began is not null and ended >= ?", now - 2 * DAY), (r) => r.kind as string);
  return {
    tasks: store.all("select t.id, t.state, t.attempt from tasks t join swarms s on s.id = t.swarm where t.state in ('running','checking','waiting') or (t.state = 'failed' and s.state = 'running') order by t.rowid"),
    spent: (task) => all.get(task) ?? 0,
    // A handful of landed changes says nothing about what is typical.
    typical: live.length < 20 ? null : at(live, 0.5), most: live.length < 20 ? null : at(live, 0.95),
    lengths: new Map([...steps].filter(([, rows]) => rows.length >= 20).map(([kind, rows]) => [kind, { usual: at(rows.map((r) => r.ms), 0.5), slow: at(rows.map((r) => r.ms), 0.95) }])),
  };
}
