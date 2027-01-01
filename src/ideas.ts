// Finds new ideas for Hamlet itself: node src/ideas.ts <harness.json> ask | run --ask <number> [--sign-in <folder>] | show
// Code names the dearest loss that its own log can prove, an agent reads some of the tasks that had it and gives a few rival ideas, and
// the service looks each one up in the log before it writes it down. None is built by itself. The agent sees no hidden task, writes
// nowhere and has no tool of Hamlet, and what this writes down says nothing of what was hidden: agents can read the log.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { instructions } from "./agents.ts";
import { CAUSES, causeOf, type Cause } from "./audit/causes.ts";
import { openRecords } from "./audit/facts.ts";
import type { Loss } from "./audit/rule.ts";
import type { Tools } from "./control.ts";
import { askUse, untilStopped, useTool } from "./door.ts";
import { Refused } from "./engine.ts";
import { examFolder, holdRooms, isHidden, room, shutLater, signIn } from "./exam.ts";
import { ownHome } from "./exec.ts";
import type { Learning } from "./learn.ts";
import { PER_TASK, taskOf } from "./lesson-test.ts";
import type { Idea } from "./loop.ts";
import { modelWorkers, openMeter, printOf, Spent, useFile, uses, type Meter, type Most, type Plan, type Use } from "./model-use.ts";
import { nameOf, unsplit } from "./part-test.ts";
import { PLAN_RULES } from "./planning.ts";
import type { Worker } from "./ports.ts";
import { readProject, type Project } from "./project.ts";
import { BY_TYPE, type Reader, type Row, type Store } from "./store.ts";
import { entriesOf, gather, whyOf } from "./transcripts.ts";

const DAY = 86_400_000, HOUR = 3_600_000, DAYS = 7, LIMITS: Most = { calls: 2, tokens: 1_000_000, hours: 1 };
/** Tasks that one run reads, the dearest first, and characters of them in all. Each step of the agent reads again what it has read, so much more than this would use up its tokens before it answers. */
const TASKS = 6, TEXT = 240_000;
/** Ideas one run may give. */
const IDEAS = 4;
/** The share of words two titles have in common when they say the same thing. Rivals are against the same cause, so they share some. */
const SAME = 0.7;

/** What one run looks into: a loss as the audit names it, the cause that log entries show, and tasks that had it. */
export type Look = Readonly<{ loss: string; cause: Cause; tasks: readonly string[] }>;
type Given = Readonly<{ title: string; change: string; seqs: readonly number[]; measure: string; percent: number; worse: string; loosens: boolean; part: string | null }>;
export type Took = Readonly<{ written: readonly Readonly<{ improvement: number; title: string }>[]; refused: readonly Readonly<{ title: string; why: readonly string[] }>[] }>;

/** The cause that a log entry shows, read as the audit reads it (audit/facts.ts), or null when it is no setback. */
export function shows(e: Row): Cause | null {
  const d = JSON.parse(e.data);
  if (e.type === "turn.ended" ? d.outcome !== "waiting" || !e.ref.includes(":turn:") : e.type === "checks.ended" ? d.ok : e.type === "review.ended" ? typeof (d.send ?? d.why) !== "string" : !["attempt.failed", "task.sent-back"].includes(e.type)) return null;
  return causeOf(e.type, whyOf(e));
}
const proofs = (store: Reader, task: string, cause: Cause): number[] => entriesOf(store, task).filter((e) => shows(e) === cause).map((e) => e.seq);

// ---- Asking for a run ----

/** The dearest loss that can be looked into now, or null: its cause stands in the log, enough of its tasks can be read, and no idea against it waits to be decided. */
export function pick(store: Reader, name: string, first: readonly Loss[], runs: readonly Use[]): Look | null {
  for (const loss of first) {
    const cause = (Object.keys(CAUSES) as Cause[]).find((c) => c !== "unknown" && CAUSES[c].name === loss.name);
    if (cause === undefined) continue;
    if (store.one(`select 1 from events e join improvements i on i.id = cast(e.ref as integer) where e.${BY_TYPE} and e.type = 'idea.written' and json_extract(e.data, '$.cause') = ? and i.state = 'open'`, cause)) continue;
    if (runs.some((u) => u.kind === "ideas" && (u.run as Look)?.cause === cause && ["asked", "yes"].includes(u.state))) continue;
    // A task that Hamlet makes when an answer changes holds the brief and the title of the first one, which may be hidden.
    const tasks = loss.tasks.map((t) => t.id).filter((t) => !isHidden(name, t) && store.one("select 1 from tasks where id = ? and kind = 'redo'", t) === undefined && proofs(store, t, cause).length > 0).slice(0, TASKS);
    if (tasks.length >= 2) return { loss: loss.name, cause, tasks };
  }
  return null;
}

/** What the owner is asked. The hours are those of the tasks it names, since the audit's own would tell of the hidden ones too. */
export function planOf(look: Look, first: readonly Loss[]): Plan {
  const ms = first.find((l) => l.name === look.loss)!.tasks.filter((t) => look.tasks.includes(t.id)).reduce((n, t) => n + t.ms, 0);
  return { kind: "ideas", run: look, most: LIMITS, what: `Look for new ideas against one loss: ${look.loss[0].toLowerCase()}${look.loss.slice(1)}. ${look.tasks.length} tasks of the last ${DAYS} days lost ${(ms / HOUR).toFixed(1)} hours to it. One agent reads what was said and done in them, for about 20 minutes, and gives three or four rival ideas. It changes nothing, and none of them is built by itself.` };
}

// ---- The run ----

const text = { type: "string" };
const FORM = { type: "object", additionalProperties: false, required: ["ideas"], properties: { ideas: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "change", "seqs", "measure", "percent", "worse", "loosens", "part"],
  properties: { title: text, change: text, seqs: { type: "array", items: { type: "integer" } }, measure: text, percent: { type: "integer" }, worse: text, loosens: { type: "boolean" }, part: { anyOf: [{ type: "null" }, text] } } } } } };

/** The parts of Hamlet that a test can leave out for a task. */
const partsOf = (store: Reader, project: Pick<Project, "planning" | "reviewers">): string[] => [...PLAN_RULES.filter((r) => project.planning?.[r]), ...project.reviewers.map((r) => `reviewer:${r.name}`)].filter((p) => unsplit(store, project, p) === null);

/** The words of a text, each with its place. What is no word is passed over: a colour, a line break in quotes, a sign in an address. */
const wordsIn = (text: string): readonly Readonly<{ word: string; at: number; end: number }>[] =>
  [...text.matchAll(/\x1b\[[\d;]*m|\\[nrt]|%[\da-f]{2}|([\p{L}\p{N}]+)/giu)].flatMap((m) => (m[1] === undefined ? [] : [{ word: m[1].toLowerCase(), at: m.index, end: m.index + m[1].length }]));
/** What a builder was told that the tasks before its own had done, also as it stands in quotes when it was handed on. */
const HANDED = /(?<=Results this builds on:(?:\n|\\n))(?:[^]*(?=(?:\n|\\n){2}Files you may change:)|[^]*)/;
/** A swarm of one, which is mostly called by its own name alone. */
const ONE = /^(?:quick-\d+|commit-[\da-f]+|pull-\d+(?:-\d+)?)$/;
/** Something that a task is called by. `ends` says where it ends in a text that has its words from one place to another, or null when it is not meant there. */
type Name = Readonly<{ said: string; mine: boolean; ends: (text: string, from: number, to: number) => number | null }>;

/** A task's name in all its forms: with "--" in its folders, with "-" in its branch and in the copies where it is judged, and with the number of a try behind it. Never its key alone, which may be any word. */
function nameOfTask(said: string, mine: boolean): Name {
  const loose = (part: string): string => part.split(/([^\p{L}\p{N}]+)/u).map((w, i) => (i % 2 === 0 ? RegExp.escape(w) : `(?:${RegExp.escape(w)}|-)`)).join("");
  const like = new RegExp(`${said.split("/").map(loose).join("(?:/|--?|%2F)")}(?:[#-]\\d+)?(?![\\p{L}\\p{N}])`, "iuy");
  return { said, mine, ends: (text, from) => ((like.lastIndex = from), like.test(text) ? like.lastIndex : null) };
}
/** One of one or two words may be said by anyone, so it counts only at the end of a line that it begins, or after a colon, a bracket or the number of a commit. */
function titleOfTask(said: string, mine: boolean): Name {
  const long = wordsIn(said).length > 2;
  return { said, mine, ends: (text, from, to) => (long || (/(?:^|[:)\]]|\b[\da-f]{7,40})[^\p{L}\p{N}]*$/iu.test(text.slice(text.lastIndexOf("\n", from - 1) + 1, from)) && /^[^\p{L}\p{N}\n]*(?:\n|$)/u.test(text.slice(to))) ? to : null) };
}

/** Takes out of a text what is not mine. Of those that begin at one word the longest counts, so that a task of the run is not taken for a shorter one. */
function without(names: readonly Name[]): (text: string) => string {
  const by = Map.groupBy(names, (n) => wordsIn(n.said).map((w) => w.word).join(" ")), begins = new Set([...by.keys()].flatMap((k) => k.split(" ").map((_, i, all) => all.slice(0, i).join(" "))));
  return (text) => {
    const words = wordsIn(text);
    let out = "", from = 0;
    words.forEach(({ word, at }, i) => {
      if (at < from) return;
      let best: Readonly<{ mine: boolean; end: number }> | null = null;
      for (let j = i, said = word; ; said += ` ${words[j].word}`) {
        const found = (by.get(said) ?? []).flatMap((n) => { const end = n.ends(text, at, words[j].end); return end === null ? [] : [{ mine: n.mine, end }]; });
        best = found.find((f) => f.mine) ?? found[0] ?? best;
        if (!begins.has(said) || (j += 1) === words.length) break;
      }
      if (best !== null) out += text.slice(from, at) + (best.mine ? text.slice(at, best.end) : "another-task"), from = best.end;
    });
    return out + text.slice(from);
  };
}
/** Takes the name and the title of every task but these out of a text, and what one handed on. Of every one and not only of the hidden ones, or what stands in their place would mark them. */
function cleaner(store: Reader, tasks: readonly string[]): (text: string) => string {
  const rows = store.all("select id, title from tasks").map((t) => ({ id: t.id as string, title: t.title as string, mine: tasks.includes(t.id) }));
  const names = without(rows.flatMap(({ id, mine }) => [id, ...[id.split("/")[0]].filter((s) => ONE.test(s))].map((n) => nameOfTask(n, mine)))), titles = without(rows.map(({ title, mine }) => titleOfTask(title, mine)));
  // Titles first: one may hold a name.
  return (text) => names(titles(text.replace(HANDED, "[left out]")));
}

type How = Readonly<{ /** Hamlet's log, open only until the agent begins: held open, it could not be tidied up meanwhile. */ open: () => Reader & Readonly<{ close: () => void }>; /** The folders of the sign-ins, whose sessions are read. */ folders: readonly string[]; signal: AbortSignal; workers?: (meter: Meter) => Record<string, Worker>; offer?: (run: number, ideas: string) => Promise<unknown>; rooms?: string; say?: (line: string) => void }>;
/** Carries out the run that the owner allowed: one agent, once. No other run has its room meanwhile. */
export async function find(project: Project, id: number, how: How): Promise<Took> {
  const free = holdRooms(7);
  try {
    return await carryOut(project, id, how);
  } finally {
    free();
  }
}

/** Its answer is kept until the service has taken it, so that one that was paid for is not asked for twice. */
async function carryOut(project: Project, id: number, { open, folders, signal, workers = modelWorkers, offer = (run, ideas) => useTool(project.name, "offer_ideas", { run, ideas }), rooms, say = console.log }: How): Promise<Took> {
  const kept = join(examFolder(project.name, "."), `ideas-${id}.json`), file = useFile(project.name);
  if (!existsSync(kept)) {
    const meter = openMeter(file, id, "ideas"), look = meter.plan.run as Look, { most } = meter.plan;
    // More may have been hidden since it was asked for.
    const tasks = look.tasks.filter((t) => !isHidden(project.name, t));
    if (tasks.length < 2) throw new Error("too few of its tasks can be read by now. Stop this run and ask again");
    const cwd = room(7, rooms);
    try {
      shutLater(project);
      process.env.HARNESS_SHUT += folders.map((f) => `:${join(f, "projects")}`).join("");
      const { prompt, missing } = prepare(open(), project, look, tasks, folders, cwd);
      if (missing.length > 0) say(`Transcripts that are not there any more, so Hamlet's log stands in: ${missing.join(", ")}`);
      const reply = await workers(meter).claude.run({ attempt: `ideas-${project.name}-${id}-${most.calls - meter.left().calls}`, mode: "review", alone: true, cwd, prompt, model: project.models.claude, session: null, save: () => {}, schema: FORM, about: "Looking for ideas",
        onEvent: (kind, words) => say(`${kind}: ${words.split("\n")[0].slice(0, 160)}`), onLimit: () => {} }, AbortSignal.any([signal, AbortSignal.timeout(most.hours * HOUR)]));
      if (!reply.ok) throw new Error(`the agent broke off: ${reply.text.slice(0, 500)}`);
      const { ideas } = JSON.parse(reply.text);
      if (!Array.isArray(ideas)) throw new Error("its answer did not fit the form");
      writeFileSync(kept, JSON.stringify(ideas), { mode: 0o600 });
    } finally {
      room(7, rooms);
    }
  }
  const took = (await offer(id, readFileSync(kept, "utf8"))) as Took;
  rmSync(kept);
  try {
    openMeter(file, id, "ideas").end(`${took.written.length} ideas written down, ${took.refused.length} refused`);
  } catch (error) {
    // It is over already when its answer took the last of its tokens or hours.
    if (!(error instanceof Spent)) throw error;
  }
  return took;
}

/** Fills the room and says what the agent is told. */
function prepare(store: ReturnType<How["open"]>, project: Project, look: Look, tasks: readonly string[], folders: readonly string[], cwd: string): Readonly<{ prompt: string; missing: readonly string[] }> {
  try {
    const clean = cleaner(store, tasks), { files, missing } = gather(store, folders, tasks, cwd, TEXT, clean);
    return { prompt: promptFor(store, project, look, files, clean), missing };
  } finally {
    store.close();
  }
}

function promptFor(store: Reader, project: Project, look: Look, files: readonly Readonly<{ name: string; task: string }>[], clean: (text: string) => string): string {
  const old = dropped(store).slice(0, 40);
  return `${instructions("idea-finder", project, { measures: PER_TASK.map((m) => `  - ${m}: ${nameOf(m)}`).join("\n"), parts: partsOf(store, project).map((p) => `  - ${p}`).join("\n") })}

# The problem

${look.loss}. ${CAUSES[look.cause].means}

The files, each with the log entries that show it:
${files.map(({ name, task }) => `- ${name}: ${proofs(store, task, look.cause).map((s) => `#${s}`).join(", ")}`).join("\n")}${old.length === 0 ? "" : `\n\nThese ideas were declined, or tested already. Do not give them again:\n${clean(old.map((t) => `- ${t.replace(/\s+/g, " ")}`).join("\n"))}`}`;
}

/** The titles of ideas that were declined or whose test is over, the newest first. */
const dropped = (store: Reader): string[] => store.all("select title from improvements i where state = 'declined' or exists (select 1 from events where ref = 'idea:' || i.id and type = 'part.ended' and json_extract(data, '$.state') != 'stopped') order by id desc").map((i) => i.title);

// ---- What the service does with the answer ----

const wordsOf = (title: string): string[] => [...new Set(title.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [])];
function alike(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  return x.filter((w) => y.includes(w)).length >= SAME * Math.max(x.length, y.length, 1);
}
const filled = (value: unknown, most: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= most;

/** What is wrong with one idea, or nothing. Never says of a task that it is hidden: whoever cites one hears what holds for any other task that was not given. */
function faults(store: Reader, project: Project, look: Look, tasks: readonly string[], idea: Given, before: readonly string[]): string[] {
  if (!filled(idea?.title, 200) || !filled(idea.change, 4000) || !filled(idea.worse, 1000) || !Array.isArray(idea.seqs) || idea.seqs.length > 100 || !idea.seqs.every(Number.isSafeInteger) || typeof idea.loosens !== "boolean") return ["it is not in its form: title, change, seqs, measure, percent, worse, loosens and part"];
  const rows = idea.seqs.map((seq) => ({ seq, e: store.one("select seq, type, ref, data from events where seq = ?", seq) })), mine = rows.flatMap(({ e }) => (e && tasks.includes(taskOf(e.ref)) ? [e] : [])), others = rows.filter(({ e }) => e && !mine.includes(e)), wrong = mine.filter((e) => shows(e) !== look.cause);
  const twin = before.find((t) => alike(t, idea.title));
  return [
    ...(rows.some(({ e }) => !e) ? [`the log has no entry ${rows.filter(({ e }) => !e).map((r) => r.seq).join(", ")}`] : []),
    ...(others.length > 0 ? [`entry ${others.map((r) => r.seq).join(", ")} belongs to none of the tasks it was given`] : []),
    ...(wrong.length > 0 ? [`entry ${wrong.map((e) => e.seq).join(", ")} does not show the cause: ${CAUSES[look.cause].name}`] : []),
    ...(new Set(mine.filter((e) => !wrong.includes(e)).map((e) => taskOf(e.ref))).size < 2 ? ["what it cites comes from fewer than two of the tasks"] : []),
    ...(PER_TASK.includes(idea.measure) ? [] : [`${idea.measure} is no measure that names a task`]),
    ...(Number.isInteger(idea.percent) && idea.percent >= 1 && idea.percent <= 90 ? [] : ["percent is a whole number from 1 to 90"]),
    ...(idea.part === null || partsOf(store, project).includes(idea.part) ? [] : [`${idea.part} is no part that a test can leave out`]),
    ...(idea.part !== null && store.one("select 1 from events where ref = ? and type = 'part.ended' and json_extract(data, '$.state') != 'stopped'", String(idea.part)) ? [`doing without ${idea.part} was tested already`] : []),
    ...(twin === undefined ? [] : [`it repeats an idea that was declined, tested or given before: ${twin}`]),
  ];
}

type Service = Readonly<{ store: Store; project: Project; learning: Pick<Learning, "suggest">; runs: () => readonly Use[] }>;
/** Takes the answer of one run, once. Each idea is looked up by itself, so a bad one costs the good ones nothing. */
export function take({ store, project, learning, runs }: Service, run: number, given: string): Took {
  const use = runs().find((u) => u.id === run && u.kind === "ideas"), look = use?.run as Look | undefined;
  if (use === undefined || !["yes", "ended"].includes(use.state)) throw new Refused([`run ${run} is none that looks for ideas and that the owner allowed`]);
  if (!Array.isArray(look?.tasks) || !Object.hasOwn(CAUSES, look.cause)) throw new Refused([`run ${run} does not say what it looks into`]);
  const had = store.one("select json_extract(data, '$.print') print from events where ref = ? and type = 'ideas.taken'", String(run)), print = printOf(given);
  // The command may have been stopped before it heard that they were taken.
  if (had?.print === print) return tookOf(store, run);
  if (had) throw new Refused([`run ${run} has given its ideas already`]);
  let ideas: Given[];
  try { ideas = JSON.parse(given); } catch { throw new Refused(["ideas is not JSON"]); }
  if (!Array.isArray(ideas)) throw new Refused(["ideas is a list"]);
  store.event("ideas.taken", String(run), { print });
  const tasks = look.tasks.filter((t) => !isHidden(project.name, t)), before = dropped(store), written: { improvement: number; title: string }[] = [], refused: { title: string; why: string[] }[] = [];
  for (const [i, idea] of ideas.entries()) {
    const why = i >= IDEAS ? [`a run gives ${IDEAS} ideas at most`] : faults(store, project, look, tasks, idea, before), title = String(idea?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (why.length > 0) {
      store.event("idea.refused", String(run), { title, why }), refused.push({ title, why });
      continue;
    }
    const { change, seqs, measure, percent, worse, part } = idea;
    const improvement = learning.suggest(title, `${change.trim()}

What shows the problem (${look.loss}): log entries ${seqs.join(", ")}.
It is to lower ${measure} (${nameOf(measure)}) by ${percent}%, and is judged by that.
What it could make worse: ${worse.trim()}
${part === null ? "Build it so that it acts on a task only when partOn (src/part-test.ts) says so for `idea:<the number of this improvement>` and that task, asked last. It is then tested on every second task." : `Nothing needs to be built to try it: ${part} can be left out of every second task, under Parts of Hamlet on the Progress page.`}`,
      // To do without a part is to take out a check, whatever the agent calls it.
      idea.loosens || part !== null);
    store.event("idea.written", String(improvement), { measure, percent, worse: worse.trim(), part: part ?? `idea:${improvement}`, seqs, cause: look.cause, run } satisfies Idea & { cause: Cause; run: number });
    before.unshift(title), written.push({ improvement, title });
  }
  return { written, refused };
}

export const ideaTools = (service: Service): Tools => ({
  offer_ideas: { about: "Hand in the ideas that one run of the idea finder gave. Each is looked up in the log and written down as a suggestion, or refused with the reason. The command src/ideas.ts does this by itself.", ownerOnly: true, sessions: true, args: { run: { type: "integer", about: "the number of the run that the owner allowed" }, ideas: { type: "string", about: "the ideas, as JSON" } }, run: (a) => take(service, a.run, a.ideas) },
});

/** What came of a run that gave its ideas, by the log. */
const tookOf = (store: Reader, run: number): Took => ({
  written: store.all(`select e.ref improvement, i.title from events e join improvements i on i.id = cast(e.ref as integer) where e.${BY_TYPE} and e.type = 'idea.written' and json_extract(e.data, '$.run') = ? order by e.seq`, run).map((i) => ({ improvement: Number(i.improvement), title: i.title })),
  refused: store.all("select data from events where ref = ? and type = 'idea.refused' order by seq", String(run)).map((e) => JSON.parse(e.data)),
});
const lines = ({ written, refused }: Took): string[] => [...written.map((i) => `  Improvement ${i.improvement}: ${i.title}`), ...refused.map((r) => `  Refused: ${r.title}: ${r.why.join("; ")}`)];

/** What came of each run, for a terminal. */
export function show(store: Reader, runs: readonly Use[]): string {
  const all = runs.filter((u) => u.kind === "ideas");
  return all.length === 0 ? "No ideas were looked for yet." : all.map((u) => [`Run ${u.id}, ${u.state}, ${(u.tokens / 1e6).toFixed(2)} million tokens: ${(u.run as Look).loss}${u.note === "" ? "" : ` (${u.note})`}`, ...lines(tookOf(store, u.id))].join("\n")).join("\n\n");
}

if (import.meta.main) {
  const [settings, verb, ...rest] = process.argv.slice(2), given = (name: string): string | undefined => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined), id = Number(given("--ask"));
  if (!settings || !["ask", "run", "show"].includes(verb) || (verb === "run" && !Number.isSafeInteger(id))) (console.error("usage: node src/ideas.ts <harness.json> ask | run --ask <number> [--sign-in <folder>] | show"), process.exit(2));
  const project = readProject(settings), db = join(project.work, "harness.db"), now = Date.now();
  const read = <T>(work: (store: Reader) => T): T => { const store = openRecords(db, now); try { return work(store); } finally { store.close(); } };
  try {
    const runs = uses(useFile(project.name));
    if (verb === "show") console.log(read((store) => show(store, runs)));
    else if (verb === "ask") {
      const { auditOf } = await import("./audit/audit.ts"), { first } = await auditOf(db, project.repo, `refs/remotes/${project.remote}/${project.main}`, now - DAYS * DAY, now), look = read((store) => pick(store, project.name, first, runs));
      if (look === null) console.log("There is nothing to look into now. Of the dearest losses none has a cause that enough tasks show in the log, or a run or ideas against it wait already.");
      else {
        const asked = await askUse(project.name, planOf(look, first));
        console.log(`Run ${asked} waits for the owner's yes on the Progress page. After that: node src/ideas.ts ${settings} run --ask ${asked}`);
      }
    } else {
      const plans = join(ownHome(), "plans"), to = given("--sign-in"), more = existsSync(plans) ? readdirSync(plans).filter((n) => n.startsWith("claude-")).map((n) => join(plans, n)) : [];
      const folders = [...new Set([join(homedir(), ".claude"), process.env.CLAUDE_CONFIG_DIR || undefined, ...more])].filter((f) => f !== undefined);
      if (to) signIn(resolve(to));
      // Stopped, it still ends its agent and empties its room.
      console.log(lines(await find(project, id, { open: () => openRecords(db, now), folders, signal: untilStopped() })).join("\n"));
    }
  } catch (error) {
    console.error((error as Error).message), (process.exitCode = 1);
  }
}
