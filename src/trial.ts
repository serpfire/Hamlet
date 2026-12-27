// A trial of extra rules for builders: every second suitable task gets them, until each side has enough. Which tasks had
// them is kept as an event, so the two sides can be set beside each other afterwards (trial-report.ts).
import { existsSync, readFileSync } from "node:fs";
import { pathsIn, pathsOverlap } from "./plan.ts";
import { withoutLists } from "./marks.ts";
import type { TurnInput } from "./engine.ts";
import type { Project } from "./project.ts";
import type { Store } from "./store.ts";

export type Trial = NonNullable<Project["trial"]>;
type Asked = Readonly<{ kind: string; title: string; brief: string; files: readonly string[] }>;

const KINDS: readonly string[] = ["build", "quick", "bug"];
/** Work a trial stays away from. Looked for in a task's title and opening alone, since most briefs name such things somewhere, if only to rule them out. */
const NOT = /\b(live fault|urgent\w*|asap|outage|incident|emergency|hotfix|p0|sign(ed|ing|s)?[- ]?(in|up|out|on)|log(ged|ging|s)?[- ]?(in|out)|auth|authenti\w*|authori[sz]\w*|oauth|roles?|view-only|passwords?|sessions?|tokens?|secrets?|credentials?|permissions?|tenants?|bill(ing|ed|s)?|stripe|checkout|pay(s|ing|ments?)?|paid|pric(e|es|ing)|(free|paid|offered?|three|which|their|own)[- ]plans?|plans? (on offer|cards?|grid|choice|page|limits?)|trials?|invoices?|subscri\w*|refunds?|delet\w*|purg\w*|eras\w*|wip(e|es|ed|ing)|drop(s|ped|ping)? (the )?(table|column|data|rows?)|(?<!\bno )migrat\w*)\b/i;
/** Said this often anywhere in a brief, one of these is what the work is about. */
const OFTEN = /\b(sign(ed|ing|s)?[- ]?(in|up)|log(ged|ging|s)?[- ]?in|auth|authenti\w*|authori[sz]\w*|oauth|roles?|passwords?|credentials?|permissions?|tenants?|bill(ing|ed)|stripe|checkout|subscri\w*|refunds?|delet\w*|purg\w*|eras\w*)\b/gi;
const TIMES = 3;
/** A file whose name says that it is about such work. */
const FILE = /auth|log-?in|sign-?(in|up)|session|token|credential|password|secret|permission|role|invite|billing|checkout|stripe|pric(e|ing)|paid|trial|subscri|refund|coupon|delet|purge|eras|migration|\/router\./i;

/** Which kind of work a task is, or null when it is not for a trial: when in doubt it stays out. The two sides are kept even within each kind. */
export function kindOf(task: Asked, project: Pick<Project, "rules" | "preview">): string | null {
  const opening = task.brief.trim().split(/\n\s*\n/)[0].slice(0, 500);
  if (!KINDS.includes(task.kind) || NOT.test(`${task.title}\n${opening}`) || (task.brief.match(OFTEN) ?? []).length >= TIMES) return null;
  // A quick change may touch any file, so the paths its brief names stand for its files.
  const files = task.files.includes("**") ? pathsIn(task.brief) : task.files;
  const over = (paths: readonly string[] = []): boolean => files.some((f) => paths.some((p) => pathsOverlap(f, p)));
  if (over(project.rules.oneWay.paths) || files.some((f) => FILE.test(f))) return null;
  return task.kind === "quick" ? "quick" : over(project.preview?.paths) ? "screen" : "other";
}

/** The trial's rules when this task is one that gets them, or "". A task keeps its side for good, and one that had begun before the trial is never in it. */
export function trialRules(store: Store, project: Pick<Project, "trial" | "rules" | "preview">, input: Pick<TurnInput, "task" | "attempt" | "first" | "resumed">): string {
  const { trial } = project;
  if (!trial) return "";
  if (!existsSync(trial.rules)) return store.event("trial.no-rules", input.task, { file: trial.rules }), "";
  // Emptying the file ends the trial at once, for tasks that are being built too.
  const text = readFileSync(trial.rules, "utf8").trim();
  if (text === "") return "";
  const entered = store.all("select ref, json_extract(data, '$.kind') kind, json_extract(data, '$.has') has from events where type = 'trial.entered' and json_extract(data, '$.trial') = ?", trial.name);
  const mine = entered.find((e) => e.ref === input.task);
  if (mine) return mine.has === 1 ? text : "";
  if (!input.first || input.resumed || !input.attempt.endsWith("#1")) return "";
  const row = store.one("select kind, title, brief, files from tasks where id = ?", input.task)!;
  const kind = kindOf({ kind: row.kind, title: row.title, brief: withoutLists(row.brief), files: JSON.parse(row.files) }, project);
  if (kind === null) return "";
  const count = (has: number, of = entered): number => of.filter((e) => e.has === has).length, alike = entered.filter((e) => e.kind === kind);
  const room = [1, 0].filter((has) => count(has) < trial.each);
  if (room.length === 0) return "";
  // The side with fewer of its kind, then the side with fewer in all, then the one with the rules.
  const has = [...room].sort((a, b) => count(a, alike) - count(b, alike) || count(a) - count(b) || b - a)[0];
  store.event("trial.entered", input.task, { trial: trial.name, has, kind });
  return has === 1 ? text : "";
}
