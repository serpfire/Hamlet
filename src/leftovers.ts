// What was noticed and never mended: small findings of reviews on changes that landed, and failures that keep coming back. Reading them
// changes nothing. One group of findings, or one failure, can become one task at a time, so that small things are cleared where it pays
// and never flood the places that the owner's work needs.
import { causesOf } from "./causes.ts";
import { Refused, shortened } from "./engine.ts";
import type { Row, Store } from "./store.ts";

/** The most findings one task takes on, how often a failure comes back before it is one, and how far back that is counted. */
const MOST = 8, OFTEN = 3, DAYS = 7;
const KINDS: Readonly<Record<string, string>> = { "attempt.failed": "tries that failed", "car.ejected": "changes sent back while landing", "batch.trouble": "landing steps tried again", "check.flaky": "checks that pass and fail on the same code" };

/** A file's folder, three deep at most: near enough that one agent reads it once. */
export const areaOf = (file: string): string => file.split("/").slice(0, -1).slice(0, 3).join("/") || "(top folder)";

export type Finding = Readonly<{ id: number; task: string; file: string; line: number; severity: string; problem: string; harm: string; reviewer: string;
  /** False when it was raised on an earlier version of the change, so it may be mended already. */
  on_what_landed: boolean;
  /** How many changes landed on that file since, any of which may have mended it. */
  file_changed_since: number }>;

/** Findings nobody mended, the worst first: those a reviewer called serious and could not show, then those on the very code that
    landed, on files nobody touched since, and the newest. One that a task took on is left out, unless that task was dropped. */
function open(store: Store): Finding[] {
  const landed = store.all("select m.paths, c.batch from cars c join commits m on m.task = c.task where c.state = 'landed' and c.batch is not null");
  const batches = new Map<string, number[]>();
  landed.forEach((l) => (JSON.parse(l.paths) as string[]).forEach((p) => batches.set(p, [...(batches.get(p) ?? []), l.batch])));
  return store.all(`select f.*, c.sha landed_sha, c.batch from findings f join cars c on c.task = f.task left join tasks x on x.id = f.taken
    where f.state = 'minor' and f.shadow = 0 and c.state = 'landed' and (f.taken is null or x.state = 'dropped')`).map((f): Finding => ({
    id: f.id, task: f.task, file: f.file, line: f.line, severity: f.severity, problem: f.problem, harm: f.harm, reviewer: f.reviewer, on_what_landed: f.sha === f.landed_sha,
    file_changed_since: (batches.get(f.file) ?? []).filter((b) => f.batch !== null && b > f.batch).length,
  })).sort((a, b) => Number(b.severity === "serious") - Number(a.severity === "serious") || Number(b.on_what_landed) - Number(a.on_what_landed) || Math.min(1, a.file_changed_since) - Math.min(1, b.file_changed_since) || b.id - a.id);
}

/** Those a reviewer called serious, on the very code that is live, in files nobody touched since. */
export const graveLeft = (store: Store): readonly Readonly<{ id: number; task: string; problem: string; at: number }>[] => open(store).filter((f) => f.severity === "serious" && f.on_what_landed && f.file_changed_since === 0)
  .map((f) => ({ id: f.id, task: f.task, problem: f.problem, at: store.one("select max(at) at from events where ref = ? and type in ('car.landed', 'car.live')", f.task)?.at ?? store.now() }));

type Failure = Readonly<{ name: string; kind: string; times: number; examples: readonly string[]; task?: string }>;
const failureKey = (name: string): string => `leftover.${name}`;

/** Failures that gave the same reason again and again in the last days. What came before the task that took one on had landed, or
    ended with nothing to land, is not counted again. */
function failures(store: Store): Failure[] {
  return Object.entries(KINDS).flatMap(([type, kind]) => {
    const rows = store.all("select type, ref, data, at from events where type = ? and seq > 0 and at >= ? order by seq desc", type, store.now() - DAYS * 86_400_000);
    return causesOf(rows, Infinity).filter((c) => c.times >= OFTEN).flatMap((c): Failure[] => {
      const name = `${type}: ${c.name}`, task = store.setting(failureKey(name)), took = task === null ? undefined : store.one(`select t.state, coalesce((select max(at) from events where ref = t.id and type = 'car.landed'),
        case when t.state = 'done' and not exists (select 1 from cars c where c.task = t.id and c.state in ('queued', 'held', 'batched', 'ejected')) then (select max(at) from events where ref = t.id and type = 'task.done') end) at from tasks t where t.id = ?`, task);
      if (took === undefined || took.state === "dropped") return [{ name, kind, times: c.times, examples: c.examples }];
      if (took.at === null) return [{ name, kind, times: c.times, examples: c.examples, task: task! }];
      const again = causesOf(rows.filter((r) => r.at > took.at), Infinity).find((x) => x.name === c.name);
      return again && again.times >= OFTEN ? [{ name, kind, times: again.times, examples: again.examples }] : [];
    });
  }).sort((a, b) => b.times - a.times);
}

/** Every area with how much is open in it, the worst first, or all of one area in full. */
export function leftovers(store: Store, area: string | null): object {
  const all = open(store), groups = [...Map.groupBy(all, (f) => areaOf(f.file))], serious = (of: readonly Finding[]): number => of.filter((f) => f.severity === "serious").length;
  if (area !== null) {
    const mine = groups.find(([a]) => a === area)?.[1];
    if (!mine) throw new Refused([`nothing is open in ${area}. Areas: ${groups.map(([a]) => a).slice(0, 20).join(", ") || "(none)"}`]);
    return { area, in_all: mine.length, findings: mine };
  }
  return { in_all: all.length, areas: groups.sort(([, a], [, b]) => serious(b) - serious(a) || b.length - a.length).map(([a, of]) => ({ area: a, findings: of.length, called_serious: serious(of), worst: `${of[0].id}: ${shortened(of[0].problem.replace(/\s+/g, " "), 200)}` })), failures_that_repeat: failures(store) };
}

/** What a quick change is to mend besides its own words: one group of findings from one area, or one failure. `took` marks it as taken on.
    One such task goes at a time. */
export function mends(store: Store, ids: readonly (string | number)[], failure: string | null): Readonly<{ words: string; took: (task: string) => void }> {
  if (ids.length > 0 && failure !== null) throw new Refused(["give findings or a failure, not both: one task mends one thing"]);
  const going = store.one("select t.id from tasks t where t.state not in ('done', 'dropped') and (exists (select 1 from findings f where f.taken = t.id) or exists (select 1 from settings s where s.key glob 'leftover.*' and s.value = t.id)) limit 1")?.id;
  if (going) throw new Refused([`${going} mends leftovers now. One such task goes at a time`]);
  if (failure !== null) {
    const found = failures(store).find((f) => f.name === failure);
    if (!found) throw new Refused([`${JSON.stringify(failure)} is no failure that repeats now. Take its name exactly from minor_findings`]);
    if (found.task) throw new Refused([`${found.task} took that on already and has not landed`]);
    return { words: `This failure came back ${found.times} times in ${DAYS} days (${found.kind}). Find its one cause and mend that:\n${found.examples.map((e) => `- ${e}`).join("\n")}`, took: (task) => store.set(failureKey(failure), task) };
  }
  const wanted = [...new Set(ids.map(Number))], all = open(store), mine = wanted.map((id) => all.find((f) => f.id === id));
  const gone = wanted.filter((_, i) => mine[i] === undefined);
  if (gone.length > 0) throw new Refused([`not open in minor_findings: ${gone.join(", ")}`]);
  if (wanted.length > MOST) throw new Refused([`one task takes ${MOST} findings at most`]);
  const areas = [...new Set((mine as Finding[]).map((f) => areaOf(f.file)))];
  if (areas.length > 1) throw new Refused([`these are in ${areas.length} areas (${areas.join(", ")}). One task mends one area`]);
  return {
    words: `Reviewers noted these on changes that have landed. Look first whether each still holds, and leave alone what does not:\n${(mine as Finding[]).map((f) => `- [finding ${f.id}] ${f.file}:${f.line} ${f.problem} ${f.harm}`.trim()).join("\n")}`,
    took: (task) => wanted.forEach((id) => store.run("update findings set taken = ? where id = ?", task, id)),
  };
}
