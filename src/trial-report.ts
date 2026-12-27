// What a trial shows, read from the records and from git, and changing neither: node src/trial-report.ts <harness.json> [days]
// Earlier tasks of the same kinds, from as many days before the trial, stand beside its two sides.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { at } from "./measure.ts";
import { readProject, type Project } from "./project.ts";
import { kindOf } from "./trial.ts";

type Row = Record<string, any>;
export type Size = Readonly<{ added: number; removed: number; tests: number }>;
export type Line = Readonly<{ task: string; side: "with" | "without" | "earlier"; kind: string; state: string; minutes: number; turns: number; tokens: number; red: number; back: number; out: number; undone: number; size: Size | null }>;

const isTest = (path: string): boolean => /(^|\/)(__tests__|tests?|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);

/** Lines of a finished change, tests apart. Null when git no longer holds it. */
export function sizeOf(repo: string, base: string, sha: string): Size | null {
  if (!base || !sha) return null;
  try {
    const rows = execFileSync("git", ["-C", repo, "diff", "--numstat", "--no-renames", base, sha], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").filter(Boolean).map((l) => l.split("\t"));
    const sum = (list: string[][], i: number): number => list.reduce((n, r) => n + (Number(r[i]) || 0), 0), code = rows.filter((r) => !isTest(r[2]));
    return { added: sum(code, 0), removed: sum(code, 1), tests: sum(rows.filter((r) => isTest(r[2])), 0) };
  } catch {
    return null; // Shown in the report as a change with no size.
  }
}

export function lines(db: Pick<DatabaseSync, "prepare">, project: Pick<Project, "trial" | "rules" | "preview">, days: number, size: (base: string, sha: string) => Size | null): Line[] {
  const all = (sql: string, ...args: (string | number)[]): Row[] => db.prepare(sql).all(...args) as Row[], n = (sql: string, task: string): number => all(sql, task)[0].n;
  const entered = new Map(all("select ref, at, json_extract(data, '$.has') has, json_extract(data, '$.kind') kind from events where type = 'trial.entered' and json_extract(data, '$.trial') = ? order by seq", project.trial?.name ?? "").map((e) => [e.ref as string, e]));
  const start = Math.min(...[...entered.values()].map((e) => e.at), Date.now());
  const earlier = all("select t.*, (select min(e.at) from events e where e.type = 'task.started' and e.ref = t.id) began from tasks t where t.state = 'done'").filter((t) => t.began !== null && t.began < start && t.began >= start - days * 86_400_000 && !entered.has(t.id))
    .map((t) => ({ t, side: "earlier" as const, kind: kindOf({ kind: t.kind, title: t.title, brief: t.brief, files: JSON.parse(t.files) }, project) })).filter((x) => x.kind !== null);
  const tried = [...entered].map(([id, e]) => ({ t: all("select * from tasks where id = ?", id)[0], side: e.has === 1 ? "with" as const : "without" as const, kind: e.kind as string }));
  return [...tried, ...earlier].map(({ t, side, kind }) => {
    const turns = all("select ended - began ms, tokens from effects where kind = 'turn' and substr(ref, 1, ?) = ? and ended is not null and began is not null", t.id.length + 1, `${t.id}#`), commit = all("select base, sha from commits where task = ?", t.id)[0];
    const back = (type: string, where: string): number => all(`select count(*) n from events where type = ? and substr(ref, 1, ?) = ? and ${where}`, type, t.id.length + 1, `${t.id}#`)[0].n;
    const after = "(json_extract(data, '$.why') like 'It landed and was taken%' or json_extract(data, '$.why') like 'The owner had it taken%')";
    return {
      task: t.id, side, kind: kind!, state: t.state, turns: turns.length, minutes: turns.reduce((s, r) => s + r.ms, 0) / 60_000, tokens: turns.reduce((s, r) => s + (r.tokens ?? 0), 0),
      red: back("checks.ended", "json_extract(data, '$.ok') = 0"), back: back("review.ended", "json_extract(data, '$.send') is not null"),
      out: n(`select count(*) n from events where type = 'car.ejected' and ref = ? and not ${after}`, t.id),
      undone: n(`select count(*) n from events where ref = ? and ((type = 'car.ejected' and ${after}) or (type = 'change.undone' and json_extract(data, '$.after') != 'fix'))`, t.id),
      size: commit ? size(commit.base, commit.sha) : null,
    };
  });
}

/** One row a side and kind. Only finished tasks count, and the number that is not finished is said. Middle values, since one long task would carry an average. */
export function table(all: readonly Line[]): string {
  const row = (side: string, kind: string, of: readonly Line[]): string => {
    const done = of.filter((l) => l.state === "done"), sized = done.flatMap((l) => (l.size ? [l.size] : []));
    const mid = (list: readonly number[]): string => (list.length === 0 ? "-" : String(Math.round(at(list, 0.5) * 10) / 10)), sum = (pick: (l: Line) => number): number => done.reduce((s, l) => s + pick(l), 0);
    return [side, kind, `${done.length} of ${of.length}`, mid(done.map((l) => l.minutes)), mid(done.map((l) => l.turns)), mid(done.map((l) => l.tokens / 1000)), mid(sized.map((s) => s.added)), mid(sized.map((s) => s.removed)), mid(sized.map((s) => s.tests)), sum((l) => l.red), sum((l) => l.back), sum((l) => l.out), sum((l) => l.undone)].join(" | ");
  };
  const sides = ["with", "without", "earlier"], kinds = [...new Set(all.map((l) => l.kind))].sort();
  return ["side | kind | finished | build minutes | turns | thousand tokens | code added | code removed | test lines added | red checks | sent back by review | put out of a batch | taken out after landing",
    ...["all", ...kinds].flatMap((kind) => sides.map((side) => ({ side, kind, of: all.filter((l) => l.side === side && (kind === "all" || l.kind === kind)) })).filter((r) => r.of.length > 0).map((r) => row(r.side, r.kind, r.of)))].join("\n");
}

if (import.meta.main) {
  const [file, days = "2"] = process.argv.slice(2), project = readProject(file);
  const db = new DatabaseSync(join(project.work, "harness.db"), { readOnly: true });
  db.exec("pragma busy_timeout = 5000");
  const all = lines(db, project, Number(days), (base, sha) => sizeOf(project.repo, base, sha));
  console.log(table(all));
  console.log(all.filter((l) => l.side !== "earlier").map((l) => `${l.side} | ${l.kind} | ${l.state} | ${l.task}`).join("\n"));
}
