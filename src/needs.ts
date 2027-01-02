// What needs the owner, as cards: what happened in plain words, each choice with what it does, the one to take, and what happens
// when nothing is chosen. A thing that settles itself, or that someone did on purpose, needs nobody and is no card.
import { retryHelps, type Engine } from "./engine.ts";
import type { Queue } from "./queue.ts";
import { redOnMain } from "./red.ts";
import { openRequests, type Request } from "./requests.ts";
import type { Sources } from "./sources.ts";
import { LEFT, type Row, type Store } from "./store.ts";
import { named, ownersWord } from "./who.ts";

/** One of `tool`, `say` and `open` is what pressing it does: an action, a line to the orchestrator, or a page to read. */
export type Choice = Readonly<{ label: string; does: string; recommended?: boolean; tool?: string; args?: object; needs?: string; say?: string; open?: object }>;
export type Need = Readonly<{ id: string; title: string; why: string; choices: readonly Choice[]; otherwise: string; more?: string; task?: string; decision?: string; /** The request that an answer in the chat settles. */ request?: number }>;

const list = (json: string): string[] => JSON.parse(json);
const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** The first line, cut at a word, for a reason that may be pages of output. */
function brief(text: string): string {
  const line = text.replace(/^failed: /, "").split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  return line.length <= 180 ? line : `${line.slice(0, line.lastIndexOf(" ", 180))}…`;
}

function decision(engine: Engine, d: Row): Need {
  const held = engine.store.one("select count(*) n from deps where needs = ?", d.task)!.n;
  const effects: string[] = JSON.parse(d.effects ?? "[]"), covers = (JSON.parse(d.covers ?? "[]") as { task: string }[]).map((c) => engine.store.one("select title from tasks where id = ?", c.task)?.title ?? c.task);
  const [title, ...rest] = d.question.trim().split(/\n\s*\n/);
  return {
    id: d.id, decision: d.id, task: d.task, title, why: rest.join("\n\n"),
    ...(d.checked ? { more: `What was checked first:\n${d.checked}${covers.length > 0 ? `\n\nWhat goes live with “${d.go}”:\n${covers.map((c) => `- ${c}`).join("\n")}` : ""}` } : {}),
    choices: [d.recommended, ...list(d.options).filter((o) => o !== d.recommended)].map((o) => ({ label: o, does: effects[list(d.options).indexOf(o)] ?? "", recommended: o === d.recommended, tool: "answer", args: { decision: d.id, answer: o } })),
    otherwise: `This task waits for your answer${held > 0 ? `, and so ${held === 1 ? "does" : "do"} ${some(held, "other", "others")}` : ""}.`,
  };
}

function failed(engine: Engine, t: Row): Need {
  const wanted = engine.store.one("select count(*) n from deps d join tasks n on n.id = d.task where d.needs = ? and n.state not in ('done','dropped')", t.id)!.n;
  return {
    id: `failed:${t.id}`, task: t.id, title: `“${t.title}” could not be finished.`, why: `It stopped after ${some(t.attempt, "try", "tries")}. The last reason: ${brief(t.note)}`, more: t.note,
    choices: [
      ...(retryHelps(t.note ?? "") ? [{ label: "Try again", does: "A new agent starts, and is told what went wrong.", recommended: true, tool: "retry_task", args: { task: t.id } }]
        : [{ label: "Clear what stops it", does: "The orchestrator finds what stands in its way and settles that first. Trying again as it is would end the same.", recommended: true, say: `${t.id} cannot go on as it is, and a new agent would end the same. Find out what stands in its way, settle that, and only then try it again.` }]),
      { label: "Try again with a hint", does: "The same, with your words on what to do differently.", tool: "retry_task", args: { task: t.id }, needs: "advice" },
      ...(wanted > 0 ? [] : [{ label: "Leave it out", does: "This piece is not built. The rest goes on without it.", tool: "drop_task", args: { task: t.id } }]),
    ],
    otherwise: wanted > 0 ? `${some(wanted, "task that needs it waits", "tasks that need it wait")}. Everything else goes on.` : "Nothing else waits on it.",
  };
}

function held(engine: Engine, queue: Queue, c: Row): Need {
  const back: Choice = { label: "Send it back", does: "Its agent changes what you say, and it comes back here.", tool: "send_back", args: { task: c.task }, needs: "words" };
  const read: Choice = { label: "Read the change first", does: "Shows exactly what it changes. You can approve it after.", recommended: true, open: { kind: "task", id: c.task, tab: "diff" } };
  // Whoever held it had a reason, so letting it land is never what the card advises.
  if (!queue.needsOwner(c.task)) {
    const { store } = engine, by = holder(store, c.task), hours = by === null ? 0 : Math.floor((store.now() - by.at) / 3_600_000);
    const ways: Choice[] = [{ label: "Let it land all the same", does: "It goes in with the next batch and goes live, although it was held back for this.", tool: "release_change", args: { task: c.task } }, back, { label: "Take it out", does: "It does not land. The work is kept.", tool: "remove_change", args: { task: c.task } }];
    return by === null
      ? { id: `held:${c.task}`, task: c.task, title: `“${c.title}” is finished but held back.`, why: `The reason given: ${brief(c.note)}`, choices: [{ ...read, does: "Shows exactly what it changes. You can let it land after." }, ...ways], otherwise: "It stays out. Everything else goes on." }
      : { id: `held:${c.task}`, task: c.task, title: `“${c.title}” has been held back for ${hours} hours.`, why: `The reason ${named(by.who)} gave: ${brief(c.note)}`,
        choices: [{ label: "Ask whether that is over", does: "The orchestrator looks, and lets it land if it is.", recommended: true, say: `${c.task} has been held back for ${hours} hours: “${brief(c.note)}”. Look whether that is over. If it is, let it land. If not, tell me in one line what it waits for.` }, ...ways],
        otherwise: "It stays out until the orchestrator lets it go. Everything else goes on." };
  }
  const commit = engine.store.one("select paths, sha from commits where task = ?", c.task)!, flags = queue.flags(c.task);
  const reasons = flags.slice(0, 3).map((f) => `${f.path === "" ? "" : `${f.path} `}${f.path === "" ? f.why : `(${f.why})`}`);
  const notes = engine.store.one("select count(*) n from findings where task = ? and sha = ? and shadow = 0 and state = 'minor'", c.task, commit.sha)!.n;
  return {
    id: `held:${c.task}`, task: c.task, title: `Can “${c.title}” go live?`,
    why: `It is built, tested and reviewed${notes > 0 ? `, with ${some(notes, "small note", "small notes")} from the reviewers` : ""}. It needs your yes because of ${reasons.join(", ")}${flags.length > 3 ? ` and ${flags.length - 3} more` : ""}.`,
    choices: [read, { label: "Approve it", does: "It lands with the next batch and goes live.", tool: "release_change", args: { task: c.task } }, back],
    otherwise: "It stays out. Everything else goes on.",
  };
}

/** Something only the owner can do, which the orchestrator asked for in the chat. */
const asked = (r: Request): Need => ({
  id: `request:${r.line}`, request: r.line, title: r.what, why: r.how, ...(r.task ? { task: r.task } : {}),
  choices: [
    { label: "Done", does: "Hamlet goes on from there.", recommended: true, say: `> ${r.what}\n\nDone.` },
    { label: "Open it in the chat", does: "Shows the message this comes from.", open: { kind: "line", id: String(r.line) } },
  ],
  otherwise: "What needs it waits. Everything else goes on.",
});

/** Who holds back a change that has nothing of the owner's in it, and since when. Null when it is the owner, or a pull request on GitHub. */
function holder(store: Store, task: string): { who: string; at: number } | null {
  const last = store.one("select at, json_extract(data, '$.by') who from events where type = 'queue.hold' and ref = ? order by seq desc limit 1", task);
  return !last?.who || ownersWord(last.who) || store.setting(`pull.${task}`) !== null ? null : { who: last.who, at: last.at };
}

/** How long the orchestrator has to settle a held change, or to ask about it properly, before it is a card as it stands. One that it held back
    itself, for a reason of its own, is its own to let go: it is a card only when it seems forgotten. */
const SETTLE_MS = 30 * 60_000, FORGOTTEN_MS = 12 * 3_600_000;
function beingSettled(engine: Engine, queue: Queue, task: string): boolean {
  const { store } = engine;
  if (!queue.needsOwner(task)) {
    const by = holder(store, task);
    return by !== null && (store.now() - by.at < FORGOTTEN_MS || store.one("select 1 from wakes where task = ?", task) !== undefined);
  }
  const since = store.one("select max(at) at from events where type = 'car.joined' and ref = ?", task)?.at;
  if (store.one("select 1 from decisions d, json_each(d.covers) c where d.answer is null and json_extract(c.value, '$.task') = ?", task)) return true;
  if (store.one("select 1 from effects where kind = 'judge' and ref = ? and state != 'done'", task)) return true;
  return since !== undefined && since !== null && store.now() - since < SETTLE_MS;
}

const ejected = (c: Row): Need => ({
  id: `ejected:${c.task}`, task: c.task, title: `“${c.title}” keeps failing when it lands.`, why: `It was sent back to its agent ${some(c.ejects, "time", "times")}. The last reason: ${brief(c.note)}`, more: c.note,
  choices: [
    { label: "Send it back with a hint", does: "Its agent tries once more with your words.", recommended: true, tool: "send_back", args: { task: c.task }, needs: "words" },
    { label: "Try it as it is", does: "It joins the next batch unchanged. Good when something else was at fault.", tool: "requeue_change", args: { task: c.task } },
    { label: "Take it out", does: "It does not land. The work is kept.", tool: "remove_change", args: { task: c.task } },
  ],
  otherwise: "It stays out. Everything else goes on.",
});

/** A plan that was made to be read first: nothing of it has begun, and nobody paused it since. One that someone paused is no question. */
function draft(engine: Engine, w: Row): Need {
  const n = engine.store.one("select count(*) n from tasks where swarm = ? and state != 'dropped'", w.id)!.n, goal = w.goal.replace(/\s+/g, " ").trim().replace(/[.]$/, "");
  const short = goal.length <= 60 ? goal : `${goal.slice(0, goal.lastIndexOf(" ", 60))}…`;
  return {
    id: `plan:${w.id}`, title: `Start the plan “${short}”?`, why: `${short === goal ? "" : `${goal}. `}It has ${some(n, "task", "tasks")}, and none has begun.`,
    choices: [
      { label: "Read the plan", does: "Shows what is built side by side and what waits. You can start it there.", recommended: true, open: { kind: "page", id: `work/swarms/${w.id}` } },
      { label: "Start it", does: "Agents begin with it.", tool: "resume_swarm", args: { swarm: w.id } },
      { label: "Dismiss", does: "It goes off your list. Nothing of it is built, and the plan is kept.", tool: "dismiss_swarm", args: { swarm: w.id } },
    ],
    otherwise: "Nothing of it starts. Everything else goes on.",
  };
}

export function needs(engine: Engine, queue: Queue, sources?: Sources): Need[] {
  const { store } = engine, stop = queue.stop, broken = queue.broken, red = redOnMain(store);
  return [
    ...store.all("select * from decisions where answer is null and stage = 'owner' order by rowid").map((d) => decision(engine, d)),
    ...openRequests(store).map(asked),
    ...(engine.cannotSave === null ? [] : [{
      id: "save", title: "This computer refuses to save work.", why: `So no agent starts, and finished work waits to be checked. Nothing is lost. Hamlet tried to save a file of its own, and this is the answer: ${brief(engine.cannotSave)}`, more: engine.cannotSave,
      choices: [{ label: "Ask what to repair", does: "The orchestrator says what refused it and what you can do.", recommended: true, say: `Hamlet tried to save a file of its own on this computer, and could not:\n${engine.cannotSave}\nTell me in plain words what refused it and what I can do about it.` }],
      otherwise: "Hamlet tries again every minute, and all of it goes on by itself once work can be saved.",
    }]),
    ...(stop === null ? [] : [{
      id: "queue", title: "Finished work has stopped going live.", why: `Batch ${stop.batch} was tried ${some(stop.tries, "time", "times")}, and ${stop.why}. ${stop.over ? "That is settled since, and only what comes after it still waits." : stop.landed ? "Its code is on main, but may not be live." : "None of it landed, and nothing is lost."}`, more: stop.more,
      choices: [
        { label: stop.over ? "Go on" : "Try it again", does: stop.over ? "Finished work lands again." : stop.landed ? "Goes on from the step that failed." : "Tests the batch again, then puts it live.", recommended: true, tool: "resume_queue", args: {} },
        ...(stop.state === "deploying" && !stop.over ? [{ label: "Skip this deploy", does: "The code stays on main and goes live with the next deploy.", tool: "skip_deploy", args: { batch: stop.batch } }] : []),
      ],
      otherwise: "Agents go on building, but nothing they finish goes live.",
    }]),
    ...(broken.length === 0 ? [] : [{
      id: "guards", title: `${broken.length === 1 ? "A guard" : `${broken.length} guards`} of the app's code cannot run.`, why: `What ${broken.length === 1 ? "it looks" : "they look"} for goes unread until this is fixed. ${broken.join(" ")}`,
      choices: [{ label: "Have it fixed", does: "An agent finds out why and repairs it.", recommended: true, say: `These guards cannot run: ${broken.join("; ")}. Start a task that finds out why and repairs it, without making any guard weaker.` }],
      otherwise: stop === null ? "Work goes on landing without that guard." : "Landing has stopped, as the card beside this one says.",
    }]),
    ...(red.length === 0 ? [] : [{
      id: "main", title: "The app's own tests fail, before any new change.", why: `No change is blamed for it, and it stops nothing from landing. But new faults that these checks would catch can slip through until they pass: ${red.join(", ")}`,
      choices: [{ label: "Have it fixed", does: "An agent finds out why and repairs it.", recommended: true, say: `Main already fails these checks: ${red.join(", ")}. Start a task that finds out why and repairs it, and let it land first.` }],
      otherwise: stop === null ? "Finished work still lands and goes live. This card goes by itself once they pass on main." : "Landing has stopped, as the card beside this one says.",
    }]),
    // The orchestrator is told first and usually settles it, so it is the owner's only once it has had its say, and not while it waits for a time it set or for what it asked the owner to do.
    // The tasks come first, by tasks_left, since only a few of all that there are have failed.
    ...store.all(`select t.id, t.title, t.attempt, a.note from tasks t cross join attempts a on a.task = t.id and a.n = t.attempt where t.state = 'failed' and t.state not in ('done', 'dropped') and t.attempt >= 0 and not exists (select 1 from effects where kind = 'chat' and ${LEFT}) and not exists (select 1 from wakes w where w.task = t.id) and not exists (select 1 from requests r where r.task = t.id and r.closed is null) order by t.id`).map((t) => failed(engine, t)),
    ...store.all("select c.*, t.title from cars c join tasks t on t.id = c.task where c.state = 'held' order by c.rowid").filter((c) => !beingSettled(engine, queue, c.task)).map((c) => held(engine, queue, c)),
    ...queue.stuck().map(ejected),
    ...store.all(`select s.id, s.goal from swarms s where s.state = 'paused' and s.hidden is null and not exists (select 1 from events e where e.ref = s.id and e.type in ('swarm.paused', 'swarm.running'))
      and exists (select 1 from tasks t where t.swarm = s.id and t.state = 'open') and not exists (select 1 from tasks t where t.swarm = s.id and t.state not in ('open', 'dropped')) order by s.rowid`).map((w) => draft(engine, w)),
    ...store.all("select id, coalesce(proof, note) note from batches where coalesce(proof, note) like 'its slow checks never finished%' order by id desc limit 3").map((b) => ({
      id: `slow:${b.id}`, title: `Batch ${b.id} landed, but its longest tests never finished.`, why: "So nobody knows yet whether it broke something they would have caught.", more: b.note,
      choices: [{ label: "Have them run again", does: "An agent runs them on main and fixes what fails.", recommended: true, say: `Batch ${b.id} landed, but its slow checks never finished. Start a task that runs them on current main and repairs whatever fails.` }],
      otherwise: "The next batch that touches the same code runs them anyway.",
    })),
    ...(sources?.untold() ?? []).map(({ item, why }) => ({
      id: `untold:${item}`, title: `The tracker still shows ${item.slice(item.indexOf(":") + 1)} as unfinished.`, why: `The work is live, but the tracker could not be told. The last reason: ${brief(why)}`, more: why,
      choices: [{ label: "Tell it again", does: "Closes the item in the tracker.", recommended: true, tool: "tell_again", args: { item } }],
      otherwise: "Only the tracker is wrong. The app is not affected.",
    })),
  ];
}
