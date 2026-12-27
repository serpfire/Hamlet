// A second agent reads a large or risky plan against the code while it waits its turn, one plan at a time. It holds nothing up: it takes
// no place, begins only while this machine has room and new work is not paused, and a task whose turn comes starts whether it was read or not. What it finds
// goes to the orchestrator, which corrects the task, also while it is being built.
// It is no step of the engine, so nothing of it is left for a restart, or an older build, to carry out: what was cut off is read again.
import type { Engine } from "./engine.ts";
import type { Planning } from "./planning.ts";
import { HOW_TO_SEARCH } from "./ports.ts";
import type { Repo } from "./repo.ts";
import type { Reviews } from "./review.ts";
import { workPaused } from "./tuning.ts";

type Problem = Readonly<{ says: string; code: string; fix: string }>;

const TRIES = 2, MOST = 5;
const text = { type: "string" };
const object = (properties: object) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const FOUND = object({ problems: { type: "array", items: object({ says: text, code: text, fix: text }) } });

export class PlanReader {
  private readonly engine: Engine;
  private readonly planning: Planning;
  private readonly repo: Repo;
  private readonly reviews: Reviews;
  private going: AbortController | null = null;
  private last: Promise<unknown> = Promise.resolve();

  constructor(engine: Engine, planning: Planning, repo: Repo, reviews: Reviews) {
    this.engine = engine;
    this.planning = planning;
    this.repo = repo;
    this.reviews = reviews;
  }

  /** The builders' own model at their own effort, so that it stumbles where they would and does not fill a gap that they cannot. */
  private mind(): Readonly<{ provider: string; model?: string; effort?: string }> {
    const { project } = this.repo, { provider = project.rules.mainProvider, model = project.models[provider], effort } = project.planning!.reader!;
    return { provider, model, effort };
  }

  /** The first plan that waits and should be read, or null. */
  private due(): Readonly<{ id: string; weight: string }> | null {
    const waiting = this.engine.store.all(`select t.id from tasks t join swarms s on s.id = t.swarm where t.state = 'open' and t.attempt = 0 and s.state != 'done'
      and exists (select 1 from events where type = 'planning.made' and ref = t.id) and not exists (select 1 from events where type = 'planning.read' and ref = t.id)
      and (select count(*) from events where type = 'planning.read-failed' and ref = t.id) < ? order by t.rowid`, TRIES);
    for (const { id } of waiting) {
      const weight = this.planning.weight(id);
      if (weight !== null) return { id, weight };
    }
    return null;
  }

  /** Reads the next plan that is due, when there is room and nothing is being read. */
  async next(): Promise<void> {
    const { engine, planning } = this, reader = this.repo.project.planning?.reader;
    if (this.going !== null || !reader || !planning.on("reader") || workPaused(engine.store) || engine.crowded() !== null || engine.resting().has(this.mind().provider)) return;
    const task = this.due();
    if (task === null) return;
    const going = (this.going = new AbortController());
    this.last = this.read(task.id, task.weight, going.signal).catch((error) => {
      // One that was dropped on purpose is read again later, and does not count as a failure.
      if (!going.signal.aborted) engine.store.event("planning.read-failed", task.id, { why: (error instanceof Error ? error.message : String(error)).slice(0, 1000) });
    }).finally(() => (this.going = null));
    await this.last;
  }

  /** Drops what is being read and gives back once it has let go of the store. */
  async stop(): Promise<void> {
    this.drop();
    await this.last;
  }

  /** Ends what is being read, as when the owner changes the plan it is read on or the service stops. */
  drop(): void {
    this.going?.abort();
  }

  private async read(task: string, weight: string, signal: AbortSignal): Promise<void> {
    const { store } = this.engine, reader = this.repo.project.planning!.reader!, from = store.now();
    const row = store.one("select title, brief, files, checks, swarm from tasks where id = ?", task)!;
    const others = store.all("select t.id, t.title, exists (select 1 from deps where task = ? and needs = t.id) needed from tasks t where t.swarm = ? and t.id != ? and t.state != 'dropped' order by t.rowid", task, row.swarm, task);
    const cwd = await this.repo.at("plan-reader", await this.repo.upstreamNow());
    try {
      const { value, tokens } = await this.reviews.readAt(`${task}#0:plan`, this.mind(), this.ask(row, others), FOUND, cwd, `Reading a plan: ${row.title}`, AbortSignal.any([signal, AbortSignal.timeout(reader.minutes * 60_000)]));
      signal.throwIfAborted();
      if (!Array.isArray(value?.problems) || !value.problems.every((p: any) => [p?.says, p?.code, p?.fix].every((v) => typeof v === "string"))) throw new Error("its reply did not fit the format");
      const problems = (value.problems as Problem[]).slice(0, MOST), state = store.one("select state from tasks where id = ?", task)?.state;
      store.tx(() => {
        store.event("planning.read", task, { weight, state, problems, tokens, ms: store.now() - from });
        if (problems.length > 0 && ["open", "running", "waiting"].includes(state)) this.engine.toLead({ by: "harness", text: `[harness] A second agent read the plan of ${task} against the code${state === "open" ? ", before it starts" : ". It has started meanwhile"}. It says:
${problems.map((p, i) => `${i + 1}. The plan says: ${p.says}\n   The code: ${p.code}\n   To correct: ${p.fix}`).join("\n")}

Look at each one in the code. Where it holds, correct the task now with edit_task, which works while it is built too. Where it does not, leave it. This is yours to settle and not the owner's.` });
      });
    } finally {
      await this.repo.drop(cwd);
    }
  }

  private ask(row: Readonly<Record<string, any>>, others: readonly Readonly<Record<string, any>>[]): string {
    const list = (json: string): string => (JSON.parse(json) as string[]).map((f) => `- ${f}`).join("\n");
    return `Another agent, on the same model as you, will build the plan below, and knows only what it says. Read it as if you had to build it now, with the code here open, and ask of each part: could I build this without guessing?
Look for what would make its builder guess, build the wrong thing or get stuck:
- a place where you would have to guess what is meant, or stop and ask, because two readings lead to different work and neither the plan nor the code says which;
- a file, function, route, table or behavior that is not as the plan says;
- something else that uses the part it changes and that the plan does not name;
- what the plan marks as not verified: settle it from the code, and say so only where it changes the plan;
- a check that does not show the work is done.
Report only what you saw in the code, at most ${MOST}, the worst first. Style, wishes and what a builder finds out by itself in a minute are no problems. An empty list is a good answer.
- says: what the plan says or leaves out, in one line. code: what is so, with the file and line. fix: the words to put in the plan, in one or two lines.
Read and search only. Run no tests and change nothing. ${HOW_TO_SEARCH}

# ${row.title}

${row.brief}

Files it may change:
${list(row.files)}

Its checks:
${list(row.checks)}${others.length === 0 ? "" : `\n\nThe other tasks of its swarm, whose work is not in this code yet:\n${others.map((o) => `- ${o.id}: ${o.title}${o.needed === 1 ? " (done before this one starts)" : ""}`).join("\n")}`}`;
  }
}
