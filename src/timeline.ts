// One run as a strip of time: what a change or a batch was doing at each moment, from its start until it was live. Nothing is
// kept for this. It is read from the steps and events the harness writes down anyway, so every old run has one too.
import { at as shareAt } from "./measure.ts";
import type { Reader, Row } from "./store.ts";
import { isRelay, named as nameOf } from "./who.ts";

/** What the time went to. "live" is the time a change was live before it was opened again, and counts for nothing. */
export type Kind = "build" | "check" | "you" | "wait" | "land" | "find" | "live";
export type Span = Readonly<{ at: number; ms: number; kind: Kind; what: string; going?: true; bad?: true; note?: string; answer?: string; list?: readonly Readonly<{ text: string; task?: string }>[] }>;
export type Run = Readonly<{ from: number; ms: number; end: string | null; good: boolean; spans: readonly Span[]; totals: Readonly<Record<string, number>> }>;

type Event = Readonly<{ seq: number; at: number; type: string; ref: string; data: any }>;
type Idle = Pick<Span, "kind" | "what"> & Partial<Span>;

/** A gap shorter than this is the harness going from one step to the next. */
const BLINK = 5_000;
const LONGEST_NOTE = 200;

/** The first line, with a capital, and cut when it is long. */
const clip = (text: string): string => {
  const line = text.split("\n")[0].replaceAll("`", "").trim(), whole = line.slice(0, 1).toUpperCase() + line.slice(1);
  return whole.length > LONGEST_NOTE ? `${whole.slice(0, LONGEST_NOTE - 1).trimEnd()}…` : whole;
};
const times = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Why a change came back, in words that need no knowledge of tests. The whole reason is under Messages. */
const back = (why: string): string => (/fail on current main/i.test(why) ? "Its tests failed on the newest code" : /no longer fits|conflict/i.test(why) ? "It clashed with a newer change" : clip(why));

const parsed = (rows: readonly Row[]): Event[] => rows.map((e) => ({ seq: e.seq, at: e.at, type: e.type, ref: e.ref, data: JSON.parse(e.data) }));
const TASK = ["task.ready", "task.sent-back", "task.reopened", "task.failed", "task.done", "task.dropped", "look.waits", "tour.made", "tour.answered", "car.joined", "car.riding", "car.ejected", "car.live", "queue.hold", "queue.release", "queue.requeue", "queue.remove", "change.released", "change.settled", "finding.raised"];
const TRY = ["attempt.failed", "look.taken", "helper.called", "turn.ended"];
const CHOICE = ["decision.open", "decision.answered", "decision.withdrawn"];
const marks = (types: readonly string[]): string => types.map((t) => `'${t}'`).join();

/** What happened to one task, in order. A name with # is one of its tries, and one with ? a choice it asked for. */
function eventsOf(store: Reader, task: string): Event[] {
  return parsed([
    ...store.all(`select * from events where ref = ? and type in (${marks(TASK)})`, task),
    ...store.all(`select * from events where ref > ? and ref < ? and type in (${marks(TRY)})`, `${task}#`, `${task}$`),
    ...store.all(`select * from events where ref > ? and ref < ? and type in (${marks(CHOICE)})`, `${task}?`, `${task}@`),
  ]).sort((a, b) => a.seq - b.seq);
}

const batchEvents = (store: Reader, batch: number | string): Event[] =>
  parsed(store.all("select * from events where ref = ? and type in ('batch.started','batch.boarded','batch.moved','batch.blamed','batch.ended') order by seq", String(batch)));

/** What a run is doing while none of its steps goes on, from each event that changes it. */
function idleAfter(e: Event, later: readonly Event[], earlier: readonly Event[], store: Reader): Idle | null {
  switch (e.type) {
    case "task.ready": case "task.reopened": case "decision.answered": case "decision.withdrawn": return { kind: "wait", what: "Waited to start" };
    case "turn.ended": {
      // A choice it left with the owner stays what it waits for.
      const asked = earlier.findLast((x) => CHOICE.includes(x.type));
      return e.data.outcome !== "waiting" || asked?.type === "decision.open" ? null : { kind: "wait", what: "Waited for an answer" };
    }
    case "attempt.failed": return { kind: "wait", what: "Waited to start" };
    case "task.sent-back": return { kind: "wait", what: "Waited for its builder" };
    case "task.failed": return { kind: "wait", what: "Stopped and needed help", bad: true, ...(e.data.why ? { note: clip(e.data.why) } : {}) };
    case "look.waits": {
      const next = later.findIndex((x) => x.type === "look.waits"), mine = next < 0 ? later : later.slice(0, next);
      const answers = mine.filter((x) => x.type === "tour.answered").map((x) => x.data.item).filter((a) => a !== undefined);
      return { kind: "you", what: "Waited for you", note: answers.length === 0 ? "To look at its screen" : clip(answers[0].ask), ...(answers[0]?.answer ? { answer: clip(answers[0].answer) } : {}), ...(answers.length > 1 ? { list: answers.slice(1).map((a) => ({ text: `${clip(a.ask)} ${clip(a.answer ?? "")}`.trim() })) } : {}) };
    }
    case "decision.open": {
      const row = store.one("select question, answer, by from decisions where id = ?", e.ref);
      return { kind: "you", what: "Waited for you", note: clip(row?.question ?? ""), ...(row?.answer && row.by === "owner" ? { answer: clip(row.answer) } : row?.answer && isRelay(row.by ?? "") ? { answer: clip(`${row.answer} (${nameOf(row.by)})`) } : {}) };
    }
    case "car.joined": {
      if (!e.data.held) return { kind: "wait", what: "In line to land" };
      const over = later.find((x) => ["change.released", "change.settled", "queue.release"].includes(x.type));
      return over?.type === "change.released" && over.data.by === "owner" ? { kind: "you", what: "Waited for your OK" } : { kind: "wait", what: "On hold for a second look" };
    }
    case "queue.hold": return { kind: "wait", what: "On hold" };
    case "queue.release": case "queue.requeue": case "change.released": case "change.settled": case "car.riding": return { kind: "wait", what: "In line to land" };
    case "car.ejected": return { kind: "wait", what: "Waited for its builder" };
    case "car.live": return { kind: "live", what: "Live" };
    default: return null;
  }
}

/** The steps of one task: building with its checks, reviews, and its rides in a batch. */
function stepsOf(store: Reader, task: string, events: readonly Event[], now: number): Span[] {
  const effects = store.all("select kind, data, state, began, ended, outcome from effects where key > ? and key < ? and kind in ('turn','reply','check','review') and began is not null order by began", `${task}#`, `${task}$`);
  const steps = effects.map((e): Span => {
    const to = e.ended ?? now, going = e.ended === null ? { going: true as const } : {}, base = { at: e.began, ms: to - e.began, ...going };
    if (e.kind !== "review") return { ...base, kind: "build", what: "", ...(e.kind === "check" && e.outcome === "failed" ? { note: "failed" } : {}) };
    if (e.ended === null) return { ...base, kind: "check", what: "Being reviewed" };
    if (e.outcome === "ok") return { ...base, kind: "check", what: "Review passed" };
    if (e.outcome !== "found problems") return { ...base, kind: "check", what: "Review did not finish", bad: true };
    // A finding is written down as its review ends, so the moments around the end are looked at too.
    const found = events.filter((x) => x.type === "finding.raised" && x.at >= e.began && x.at <= to + BLINK && !x.data.shadow && ["proven", "unproven"].includes(x.data.state));
    return { ...base, kind: "check", bad: true, ...(found.length === 0 ? { what: "Review was not settled by the fix" } : { what: `Review found ${many(found.length, "problem")}`, list: found.map((x) => ({ text: clip(x.data.short || x.data.problem) })) }) };
  });
  return [...steps, ...events.filter((e) => e.type === "car.riding").flatMap((e) => ride(store, task, e, events, now))].sort((a, b) => a.at - b.at);
}

/** One ride: the tests of its batch, then the way out. A batch that stops lets its changes go without a word about each. */
function ride(store: Reader, task: string, from: Event, events: readonly Event[], now: number): Span[] {
  const { batch } = from.data, of = batchEvents(store, batch).filter((x) => x.seq > from.seq);
  const off = events.find((x) => x.seq > from.seq && ["car.ejected", "task.sent-back", "car.live"].includes(x.type)), over = of.find((x) => x.type === "batch.ended");
  const last = [off, over].filter((x) => x !== undefined).sort((a, b) => a.seq - b.seq)[0], to = last?.at ?? now;
  if (off && off === last && off.type !== "car.live") return [{ at: from.at, ms: to - from.at, kind: "land", what: `Sent back by batch ${batch}`, bad: true, note: back(off.data.why ?? "") }];
  const others = of.filter((x) => x.type === "batch.blamed" && x.at <= to).flatMap((x) => x.data.guilty as string[]).filter((t) => t !== task).length;
  const note = others > 0 ? { note: `${others === 1 ? "Another change" : `${others} other changes`} broke a test run, so the tests ran again` } : {};
  const out = of.find((x) => x.type === "batch.moved" && ["pushing", "deploying"].includes(x.data.state)), tested = out?.at ?? to;
  if (over && over === last && over.data.state !== "done" && !out) return [{ at: from.at, ms: to - from.at, kind: "land", what: `Batch ${batch} stopped`, bad: true, ...note }];
  const going = last === undefined ? { going: true as const } : {};
  return [{ at: from.at, ms: tested - from.at, kind: "land", what: out ? `Tested in batch ${batch}` : `Being tested in batch ${batch}`, ...note, ...(out ? {} : going) },
    ...(out ? [{ at: tested, ms: to - tested, kind: "land" as const, what: last ? "Deployed" : "Being deployed", ...going }] : [])];
}

/** Every moment gets one thing: the step that goes on, or else what the run waits for. Of two steps at once, the one that began last. */
function fill(from: number, to: number, steps: readonly Span[], idles: readonly Readonly<{ at: number; idle: Idle }>[]): Span[] {
  const cuts = [...new Set([from, to, ...steps.flatMap((s) => [s.at, s.at + s.ms]), ...idles.map((i) => i.at)])].filter((t) => t >= from && t <= to).sort((a, b) => a - b);
  let step = 0, idle = -1, on: Span[] = [];
  const parts: { key: unknown; span: Span }[] = [];
  for (const [n, start] of cuts.slice(0, -1).entries()) {
    const stop = cuts[n + 1];
    while (step < steps.length && steps[step].at <= start) on.push(steps[step++]);
    while (idle + 1 < idles.length && idles[idle + 1].at <= start) idle += 1;
    on = on.filter((s) => s.at + s.ms > start);
    const now = on.at(-1), what: Idle = now ?? idles[idle]?.idle ?? { kind: "wait", what: "Waited" }, before = parts.at(-1);
    if (before?.key === (now ?? idles[idle])) before!.span = { ...before!.span, ms: stop - before!.span.at };
    // The moment between two steps belongs to the one before it.
    else if (!now && before && stop - start < BLINK && what.kind !== "live") before.span = { ...before.span, ms: stop - before.span.at };
    else parts.push({ key: now ?? idles[idle], span: { ...what, at: start, ms: stop - start } });
  }
  return parts.map((p) => p.span);
}

/** Building and the checks after it are one piece, named after what called for it. */
function named(spans: readonly Span[], events: readonly Event[]): Span[] {
  const joined = spans.reduce<{ span: Span; reds: number }[]>((all, s) => {
    const before = all.at(-1), red = s.kind === "build" && s.note === "failed" ? 1 : 0, { note: _, ...bare } = s;
    if (s.kind !== "build") return [...all, { span: s, reds: 0 }];
    if (before?.span.kind !== "build" || events.some((e) => e.type === "attempt.failed" && e.at > before.span.at && e.at <= s.at)) return [...all, { span: bare, reds: red }];
    return [...all.slice(0, -1), { span: { ...before.span, ms: s.at + s.ms - before.span.at, ...(s.going ? { going: true } : {}) }, reds: before.reds + red }];
  }, []);
  let built = false;
  return joined.map(({ span, reds }, i) => {
    if (span.kind !== "build") return span;
    const to = span.at + span.ms, within = (type: string): Event[] => events.filter((e) => e.type === type && e.at >= span.at && e.at <= to);
    const cause = joined.slice(0, i).map((j) => j.span).findLast((s) => s.kind === "check" || s.kind === "build" || (s.kind === "land" && s.bad) || s.kind === "you" || s.kind === "live" || s.bad);
    const failed = within("attempt.failed").at(-1), helper = events.some((e) => e.type === "helper.called" && Math.abs(e.at - span.at) < 60_000);
    const what = span.going ? "Being built" : helper ? "A stronger model took over" : !built ? "Built" : cause?.kind === "check" && cause.bad ? (cause.list?.length === 1 ? "Fixed it" : cause.list ? "Fixed them" : "Tried again") : cause?.kind === "land" ? "Fixed what sent it back" : (cause?.kind === "build" || cause?.kind === "wait") && cause.bad ? "Built again" : "Went on building";
    built = true;
    const looks = within("look.taken").length, notes = [...(looks > 0 ? [`Looked at the page ${times(looks)}`] : []), ...(reds > 0 ? [`Its checks failed ${times(reds)}`] : [])];
    return failed ? { ...span, what: "This try was stopped", bad: true, note: clip(failed.data.why ?? "") } : { ...span, what, ...(notes.length > 0 ? { note: notes.join(". ") } : {}) };
  });
}

/** A step of a few seconds, such as a check that had its answer already, is told as part of what came after it. */
const steady = (spans: readonly Span[]): Span[] => spans.reduce<Span[]>((all, s) => {
  const before = all.at(-1);
  if (before && before.ms < BLINK && before.kind !== "live" && !before.bad && s.kind !== "live") return [...all.slice(0, -1), { ...s, at: before.at, ms: s.at + s.ms - before.at }];
  // Why a try stopped is said once, on the try.
  return [...all, before?.bad && s.bad && before.note === s.note ? { ...s, note: undefined } : s];
}, []);

const totalsOf = (spans: readonly Span[]): Record<string, number> => spans.reduce<Record<string, number>>((all, s) => (s.kind === "live" ? all : { ...all, [s.kind]: (all[s.kind] ?? 0) + s.ms }), {});
const sum = (totals: Readonly<Record<string, number>>): number => Object.values(totals).reduce((a, b) => a + b, 0);

/** One change, from the moment it could start. With `once`, only until it was first live, which is what Numbers measures. */
export function runOf(store: Reader, task: string, once = false): Run | null {
  const all = eventsOf(store, task), first = all.find((e) => e.type === "task.ready");
  if (!first) return null;
  const live = once ? all.find((e) => e.type === "car.live") : undefined, events = live ? all.filter((e) => e.seq <= live.seq) : all;
  const now = store.now(), state = store.one("select t.state, c.state car from tasks t left join cars c on c.task = t.id where t.id = ?", task);
  const lastLive = events.findLast((e) => e.type === "car.live"), over = lastLive && (live || state?.car === "landed") ? lastLive : events.findLast((e) => e.type === "task.dropped" || e.type === "queue.remove");
  const dropped = over !== undefined && over.type !== "car.live" && (state?.state === "dropped" || state?.car === "removed"), settled = over !== undefined && (over.type === "car.live" || dropped);
  const to = settled ? over.at : now;
  const idles = events.flatMap((e, i) => { const idle = idleAfter(e, events.slice(i + 1), events.slice(0, i), store); return idle ? [{ at: e.at, idle }] : []; });
  const spans = steady(named(fill(first.at, to, stepsOf(store, task, events, to), idles), events));
  const open = settled || spans.length === 0 ? spans : [...spans.slice(0, -1), { ...spans.at(-1)!, going: true as const }];
  const totals = totalsOf(open);
  return { from: first.at, ms: sum(totals), end: settled ? (dropped ? (state?.state === "dropped" ? "Dropped" : "Removed") : "Live") : null, good: settled && !dropped, spans: open, totals };
}

/** One batch, from when its changes were put together. */
export function batchRun(store: Reader, batch: number): (Run & Readonly<{ of: number; live: number; changes: readonly Readonly<{ task: string; title: string; back: boolean }>[] }>) | null {
  const events = batchEvents(store, batch), first = events.find((e) => e.type === "batch.started");
  if (!first) return null;
  const title = (task: string): string => store.one("select title from tasks where id = ?", task)?.title ?? task;
  const over = events.find((e) => e.type === "batch.ended"), to = over?.at ?? store.now(), moves = events.filter((e) => e.type === "batch.moved" && e.seq < (over?.seq ?? Infinity));
  const riders = [...new Set(events.flatMap((e) => (e.type === "batch.started" || e.type === "batch.boarded" ? (e.data.cars as string[]) : [])))];
  const landed = new Set(store.all("select ref from events where type = 'car.landed' and json_extract(data, '$.batch') = ?", batch).map((e) => e.ref as string));
  const out = (state: string): boolean => ["pushing", "deploying", "waiting"].includes(state);
  let gone = 0, from: number | null = null;
  const spans = moves.reduce<Span[]>((all, m, i) => {
    const next = moves[i + 1], stop = next?.at ?? to, { state } = m.data, at = from ?? m.at, base = { at, ms: stop - at, ...(next || over ? {} : { going: true as const }) }, last = all.at(-1);
    from = null;
    if (state === "building") {
      if (all.length === 0) return [{ ...base, kind: "land", what: `${many((first.data.cars as string[]).length, "change")} put together` }];
      // Putting the rest together again takes seconds, so it goes with the tests it is for.
      if (next && stop - at < 60_000) return ((from = at), all);
      return [...all, { ...base, kind: "land", what: "Put together again" }];
    }
    if (state === "checking") {
      const failed = next?.data.state === "blaming" || (!next && over !== undefined);
      return [...all, { ...base, kind: "check", what: base.going ? "Being tested" : failed ? "Tests failed" : gone > 0 ? `Tests passed with the other ${riders.length - gone}` : "Tests passed", ...(failed ? { bad: true } : {}) }];
    }
    if (state === "blaming") {
      const guilty = events.filter((e) => e.type === "batch.blamed" && e.at >= m.at && e.at <= stop).flatMap((e) => e.data.guilty as string[]);
      gone += guilty.length;
      return [...all, { ...base, kind: "find", what: guilty.length > 0 ? "Found what broke them" : "Looked for what broke them", ...(guilty.length > 0 ? { note: "Sent back", list: guilty.map((t) => ({ text: title(t), task: t })) } : {}) }];
    }
    if (out(state)) {
      const what = base.going ? "Being deployed" : state === "pushing" && last?.kind !== "land" ? "Landed" : "Deployed";
      return last?.kind === "land" && out(moves[i - 1]?.data.state) ? [...all.slice(0, -1), { ...last, ms: stop - last.at, what, ...(base.going ? { going: true as const } : {}) }] : [...all, { ...base, kind: "land", what }];
    }
    return [...all, { ...base, kind: "find", what: "Taken back out", bad: true }];
  }, []);
  const good = over?.data.state === "done" && over.data.note !== "reverted", totals = totalsOf(spans);
  // One whose own deploy did not go out is over as well, and is live with a later one (src/queue.ts).
  const waits = (JSON.parse(store.one("select value from settings where key = 'deploy.waiting'")?.value ?? "[]") as number[]).includes(batch);
  return { from: first.at, ms: sum(totals), end: over ? (good ? (waits ? "Landed, not live yet" : "Live") : over.data.note === "reverted" ? "Taken back out" : "Stopped") : null, good, spans, totals,
    of: riders.length, live: riders.filter((t) => landed.has(t)).length, changes: riders.map((task) => ({ task, title: title(task), back: !landed.has(task) && over !== undefined })) };
}

/** The runs behind a number: every change of one size that went live in these days, with the slowest named. */
export function slowest(store: Reader, days: number, small: boolean, most = 40): object {
  const rows = store.all("select e.ref task, min(e.at) at, t.title from events e join cars c on c.task = e.ref join tasks t on t.id = e.ref where e.type = 'car.live' and c.small = ? group by e.ref having min(e.at) >= ?", small ? 1 : 0, store.now() - days * 86_400_000);
  const runs = rows.flatMap((r) => { const run = runOf(store, r.task, true); return run ? [{ task: r.task as string, title: r.title as string, ms: run.ms, totals: run.totals }] : []; }).sort((a, b) => b.ms - a.ms);
  const totals = runs.reduce<Record<string, number>>((all, r) => Object.entries(r.totals).reduce((x, [k, ms]) => ({ ...x, [k]: (x[k] ?? 0) + ms }), all), {});
  return { changes: runs.length, typical: shareAt(runs.map((r) => r.ms), 0.5), totals, runs: runs.slice(0, most) };
}
