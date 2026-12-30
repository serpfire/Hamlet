// The audit of Hamlet itself: what matters most now, four numbers, where the time goes, what to fix first, and what past fixes did.
// No model has a part in it. The same records and the same span give the same bytes, so nothing here reads the clock. The Numbers
// page shows what this prints: `node src/audit/audit.ts <harness.json> --from <time> --to <time> [--json]`.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readProject } from "../project.ts";
import { gather, openRecords, type Facts } from "./facts.ts";
import { history, type Commit } from "./history.ts";
import { ENOUGH, total, type Figure, type Loss, type Rule } from "./rule.ts";
import { SINCE } from "./rules/past.ts";
import { WATCHED } from "./rules/quality.ts";

/** Goes up with every change to what a number means, so that two answers are only held against each other when it is the same. */
export const VERSION = 3;
const FIRST = 3, SHOWN = 20, BUGS = 5, STUCK = 2, MINUTE = 60_000;

export const RULES: readonly Readonly<{ key: string } & Rule>[] = await Promise.all(readdirSync(join(import.meta.dirname, "rules")).filter((f) => f.endsWith(".ts")).sort().map(async (f) => ({ key: f.slice(0, -3), ...(await import(`./rules/${f}`)).default })));

/** What it cost without its two costliest tasks. It is ranked by this, so that one or two stuck tasks never decide what to fix. */
const usual = (l: Loss): number => l.ms - total(l.tasks.slice(0, STUCK).map((t) => t.ms));
/** A loss without the tasks that lost less than a minute, so that its hours, its count and its ranking speak of the same tasks. */
const worth = (l: Loss): Loss => { const tasks = l.tasks.filter((t) => t.ms >= MINUTE); return { ...l, tasks, ms: total(tasks.map((t) => t.ms)) }; };
/** How many tasks hold half of the hours. */
const holdHalf = (l: Loss): number => { let sum = 0; return l.tasks.findIndex((t) => (sum += t.ms) >= l.ms / 2) + 1; };
const hours = (ms: number): string => (ms < 36_000_000 ? (ms / 3_600_000).toFixed(1) : Math.round(ms / 3_600_000).toLocaleString("en-US"));

/** The one sentence on top. Bugs come first when they are many, since quality is the floor, and otherwise what took the most time. */
export function mostNow(finished: number, quality: Figure, first: Loss | undefined): string {
  if (finished < ENOUGH) return `Only ${finished} ${finished === 1 ? "task" : "tasks"} finished in this time, too few to say what matters most.`;
  if (quality.value !== null && quality.of >= ENOUGH && quality.value >= BUGS) return `Bugs that get past Hamlet matter most now: at least ${quality.value.toFixed(1)} for every 100 changes.`;
  return first === undefined ? "Nothing stands out in this time." : `What matters most now: ${first.name[0].toLowerCase()}${first.name.slice(1)}. It took ${hours(first.ms)} hours over ${first.tasks.length} of ${finished} finished tasks.`;
}

export function audit(facts: Facts): Record<string, any> {
  const answers = Object.fromEntries(RULES.map((r) => [r.key, r.read(facts)])), losses = RULES.flatMap((r) => answers[r.key].losses ?? []).map(worth).filter((l) => usual(l) > 0).sort((a, b) => usual(b) - usual(a) || (a.name < b.name ? -1 : 1));
  const titles = new Map([...facts.landings ?? [], ...facts.all, ...facts.finished].map((t) => ["task" in t ? t.task : t.id, "task" in t ? t.words.split("\n")[0] : t.title]));
  const { causes, bugs, bars, parts, kinds, fixes } = Object.assign({}, ...Object.values(answers));
  return {
    version: VERSION, from: new Date(facts.from).toISOString(), to: new Date(facts.to).toISOString(), finished: facts.finished.length, enough: ENOUGH,
    most: mostNow(facts.finished.length, answers.quality.figure!, losses[0]),
    mostBy: `Bugs come first when there are at least ${BUGS} for every 100 changes. Otherwise it is the first of the things to fix below.`,
    figures: ["quality", "speed", "cost", "rework"].map((key) => { const { name, definition } = RULES.find((r) => r.key === key)!; return { key, name, definition, ...answers[key].figure!, few: answers[key].figure!.of < ENOUGH }; }),
    bars, first: losses.slice(0, FIRST).map((l) => ({ ...l, count: l.tasks.length, half: holdHalf(l), tasks: l.tasks.slice(0, SHOWN).map((t) => ({ ...t, title: titles.get(t.id) ?? t.id })) })),
    firstBy: `By the hours each took from finished tasks, which is the most a fix could save. Tasks that lost less than a minute are left out. Its two costliest tasks are left out of the ranking, so that a stuck one does not decide it. The hours of a setback are also in the bars above.`,
    fixes, causes, bugs: bugs?.map((b: any) => ({ ...b, title: titles.get(b.fix) ?? b.fix, of: titles.get(b.from) ?? b.from })) ?? [], tokens: { parts, kinds }, definitions: Object.fromEntries(RULES.map((r) => [r.name, r.definition])),
  };
}

const shown = (f: Figure): string => (f.value === null ? "Not measured" : f.unit === "ms" ? `${Math.round(f.value / 60_000)} min` : f.unit === "share" ? `${Math.round(100 * f.value)}%` : f.unit === "tokens" ? `${(f.value / 1e6).toFixed(1)}M tokens` : `at least ${f.value.toFixed(1)} for every 100 changes`);

/** The same answer for a terminal. */
export function text(a: Record<string, any>): string {
  const all = total(a.bars.map((b: any) => b.wait + b.work)) || 1, share = (ms: number): string => `${Math.round((100 * ms) / all)}%`;
  const states: Record<string, string> = { early: "Too early to tell", kept: "As promised", partly: "Less than promised", missed: "Not seen", unjudged: "Shown, not judged" };
  return [
    a.most, "", `${a.from} to ${a.to}, ${a.finished} finished tasks, definitions ${a.version}`, "",
    ...a.figures.map((f: any) => `${f.name}: ${shown(f)}${f.few && f.value !== null ? " (too few to go by)" : ""}. ${f.note}`), "",
    "Where the time goes", ...a.bars.map((b: any) => `  ${b.name}: ${share(b.wait + b.work)} (${hours(b.wait)} h waiting, ${hours(b.work)} h working)`), "",
    "Fix these first", ...a.first.map((l: any, i: number) => `  ${i + 1}. ${l.name}: ${hours(l.ms)} h over ${l.count} tasks, half of it in ${l.half}. To check a fix: ${l.check}\n     ${l.tasks.slice(0, 3).map((t: any) => t.id).join(", ")}`), "",
    "Past fixes", ...a.fixes.map((f: any) => `  ${f.name}\n     Promised: ${f.said}. ${states[f.state]}, with ${f.done} finished tasks made since${f.state === "early" ? ` (needs ${f.needs})` : ""}.`), "",
    "Why work was held up", ...a.causes.map((c: any) => `  ${c.name}: ${c.times}`), "",
  ].join("\n");
}

/** Reads the records and the app's history, and answers. A history that cannot be read leaves out only what needs it, and says so. */
export async function auditOf(db: string, repo: string, ref: string, from: number, to: number): Promise<Record<string, any>> {
  const store = openRecords(db, to);
  try {
    // Two days more than is counted, so that a line is not laid at the wrong change for want of the one that wrote it.
    const start = Math.min(from, SINCE), commits: Commit[] | null = await history(repo, ref, start - WATCHED, to).catch((error) => (console.error("the app's history could not be read:", error), null));
    return audit(gather(store, commits, from, to, start));
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2), given = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined), [file] = args;
  const from = Date.parse(given("--from") ?? ""), to = Date.parse(given("--to") ?? "");
  if (!file || file.startsWith("--") || !(from < to)) (console.error("usage: node src/audit/audit.ts <harness.json> --from 2026-12-21T00:00Z --to 2026-12-28T00:00Z [--json] [--db <file>]"), process.exit(2));
  const project = readProject(file), answer = await auditOf(given("--db") ?? join(project.work, "harness.db"), project.repo, `refs/remotes/${project.remote}/${project.main}`, from, to);
  process.stdout.write(args.includes("--json") ? `${JSON.stringify(answer).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n` : text(answer));
}
