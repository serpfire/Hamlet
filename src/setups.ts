// What builders and reviewers run on: the model, its effort, the version of its command line tool and how many agents may work at
// once, as each turn wrote it down, and when that switched. Nobody writes such a switch down as a change to Hamlet, and it moves the
// same numbers as one.
import { BY_TYPE, type Reader, type Row } from "./store.ts";

/** What one turn ran on. A turn on a model that was chosen for its task alone writes none, since that says nothing of the others. */
export type Setup = Readonly<{ provider: string; model: string | null; effort: string | null; version: string | null }>;
/** So many turns after each other on the new one make a switch. */
const ROW = 3;
/** Reviewers that switch from the same to the same within this time are one switch: a name such as opus stands for another model for all of them at once. */
const DAY = 86_400_000;
const TOOLS: Readonly<Record<string, string>> = { claude: "Claude Code", codex: "Codex" };
const named = (text: string): string => text.replace(/^./, (c) => c.toUpperCase());

/** `since` is when the first turn on what runs now began, and `at` when the first one on the next did. */
type Watched = { now: string; since: number; next: string; times: number; at: number; seq: number };
type Part = Readonly<{ part: string; who: string; group?: string; title: (who: string, now: string, was: string) => string; builds: boolean }>;

/** Every switch in the log, the oldest first, in the shape of a change (progress.ts). */
export function switches(store: Reader): Row[] {
  const watched = new Map<string, Watched>(), found: Row[] = [], grouped = new Map<string, Readonly<{ who: Set<string>; row: Row }>>(), builders = new Set<string>();
  /** Notes what a turn that began then ran on, and tells of a switch once enough turns have run on the new one. */
  const note = (p: Part, value: string | null, seq: number, began: number): void => {
    if (value === null) return;
    const key = `${p.who} ${p.part}`, w = watched.get(key);
    if (!w) return void watched.set(key, { now: value, since: began, next: value, times: 0, at: 0, seq: 0 });
    // Turns are written down as they end. One that was at work before the switch says nothing of a switch back.
    if (value === w.now) return void (w.times > 0 && began >= w.at && (w.times = 0));
    if (began < w.since) return;
    if (w.times === 0 || value !== w.next) Object.assign(w, { next: value, times: 0, at: began, seq });
    w.times += 1, w.at = Math.min(w.at, began);
    if (w.times < ROW) return;
    const same = `${p.group} ${p.part} ${w.now} ${value}`, one = p.group === undefined ? undefined : grouped.get(same);
    if (one && !one.who.has(p.who) && Math.abs(w.at - one.row.at) < DAY) one.who.add(p.who), one.row.title = p.title(p.group!, value, w.now);
    else {
      const row: Row = {
        id: `switch-${p.part}-${w.seq}`, title: p.title(p.who, value, w.now), why: "", does: "Hamlet found this in its log. It is no change to Hamlet itself, but it can move the same numbers.", system: p.builds ? "building" : "reviewing", measure: p.builds ? "failed-attempts" : "review-problems",
        problem: null, trial: null, proof: null, at: w.at, undo: null, improvement: null, promised: null, undone: null,
      };
      found.push(row), grouped.set(same, { who: new Set([p.who]), row });
    }
    Object.assign(w, { now: value, since: w.at, times: 0 });
  };
  for (const e of store.all(`select seq, at, type, data from events where ${BY_TYPE} and type in ('worker.turn', 'worker.review') order by seq`)) {
    const d = JSON.parse(e.data), began = e.at - (d.ms ?? 0), s: Setup | undefined = d.setup, builds = e.type === "worker.turn";
    if (d.limit !== undefined) note({ part: "agents", who: "Agents at once", title: (who, now, was) => `${who}: ${now}, before ${was}`, builds: true }, String(d.limit), e.seq, began);
    // A reviewer on trial has no say in what is built, so what it runs on moves nothing.
    if (s === undefined || d.shadow === true) continue;
    if (builds) builders.add(s.provider);
    note({ part: "version", who: TOOLS[s.provider] ?? named(s.provider), title: (who, now, was) => `${who} ${now}, before ${was}`, builds: builders.has(s.provider) }, s.version, e.seq, began);
    const by = builds ? { who: `Builders on ${named(s.provider)}`, builds } : { who: `The reviewer ${d.reviewer}`, group: "Reviewers", builds };
    note({ ...by, part: "model", title: (who, now, was) => `${who}: ${now}, before ${was}` }, s.model, e.seq, began);
    note({ ...by, part: "effort", title: (who, now, was) => `${who}: ${now} effort, before ${was}` }, s.effort, e.seq, began);
  }
  return found.sort((a, b) => a.at - b.at);
}
