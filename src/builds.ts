// Handing a change to Hamlet out to be built. One is built at a time. A build ends at a pull request: merging it, and
// switching it on, stay with whoever does that today. Where Hamlet is installed as a clone of its own code, it builds there
// itself, and a build ends at a commit (self-build.ts).
import { Refused } from "./engine.ts";
import { BY_TYPE, type Row, type Store } from "./store.ts";

/** Where one stands. `run` is the number of the tap it belongs to, so a second try is never taken for the first. */
export type Stage = Readonly<{ stage: "handed" | "building" | "asks" | "ready" | /** Put in where Hamlet itself is installed, and live with its next start (self-build.ts). */ "in" | "stopped" | "withdrawn"; since: number; run: number; note?: string }>;
const STAGES = ["handed", "building", "asks", "ready", "in", "stopped", "withdrawn"] as const, WORKING = ["building", "asks"], DAY = 86_400_000;
/** The job asks every minute. Quiet for longer than this, the computer that builds sleeps or the job is off. */
const QUIET = 5 * 60_000;

export class Builds {
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }

  /** The last word on each one that was ever handed out. */
  stages(): ReadonlyMap<number, Stage> {
    const rows = this.store.all(`select ref, type, data, seq, at from events where ${BY_TYPE} and type in (${STAGES.map((s) => `'improvement.${s}'`).join(", ")}) order by seq`);
    return new Map(rows.map((e) => {
      const { run, note } = JSON.parse(e.data), stage = e.type.slice("improvement.".length);
      return [Number(e.ref), { stage, since: e.at, run: run ?? e.seq, ...(note ? { note } : {}) }];
    }));
  }

  /** When the computer that builds last asked, and whether that was just now. Null when none ever did, so nothing can be handed out. */
  builder(): Readonly<{ seen: number; awake: boolean }> | null {
    const seen = this.store.setting("builds.seen");
    return seen === null ? null : { seen: Number(seen), awake: this.store.now() - Number(seen) < QUIET };
  }

  /** The owner's own tap. It starts work with the owner's own Claude account, so words that someone passes on are not enough. */
  hand(id: number, by: string): void {
    this.store.tx(() => {
      if (by !== "owner") throw new Refused(["only the owner hands a change to Hamlet out to be built, with the button on its page"]);
      if (this.builder() === null) throw new Refused(["nothing takes builds yet: the job on the computer that builds is not switched on"]);
      if (!this.waits(id)) throw new Refused([`improvement ${id} is not waiting to be built`]);
      const now = this.stages().get(id)?.stage;
      if (now && now !== "stopped" && now !== "withdrawn") throw new Refused([now === "ready" || now === "in" ? `improvement ${id} is built already and waits to go live` : `improvement ${id} is handed out already`]);
      this.store.event("improvement.handed", String(id));
    });
  }

  /** The owner takes it back. A session that is at work on it is stopped by the job, and what it wrote stays on the computer that builds. */
  withdraw(id: number, by: string): void {
    this.store.tx(() => {
      if (by !== "owner") throw new Refused(["only the owner stops a build that the owner handed out, with the button on its page"]);
      const at = this.stages().get(id);
      if (!at || !["handed", ...WORKING].includes(at.stage)) throw new Refused([`improvement ${id} is not being built`]);
      this.note(id, "withdrawn", at.run);
    });
  }

  /** What the job asks: which build it has to look after, which sessions it has to stop, and else the one to begin, which is then its. */
  take(): Readonly<{ going?: { id: number; run: number }; take?: { id: number; run: number; title: string; why: string }; stop: readonly { id: number; run: number }[] }> {
    return this.store.tx(() => {
      this.store.set("builds.seen", String(this.store.now()));
      const all = [...this.stages()].map(([id, s]) => ({ id, ...s }));
      // Declined, or marked as built by someone else, while it was at work.
      for (const s of all) if (["handed", ...WORKING].includes(s.stage) && !this.waits(s.id)) this.note(s.id, "withdrawn", s.run);
      const stop = this.store.all(`select ref, data from events where ${BY_TYPE} and type = 'improvement.withdrawn' and at >= ?`, this.store.now() - DAY).map((e) => ({ id: Number(e.ref), run: JSON.parse(e.data).run }));
      const mine = all.filter((s) => this.waits(s.id)), going = mine.find((s) => WORKING.includes(s.stage));
      if (going) return { going: { id: going.id, run: going.run }, stop };
      const next = mine.filter((s) => s.stage === "handed").sort((a, b) => a.run - b.run)[0];
      if (!next) return { stop };
      this.note(next.id, "building", next.run);
      const { title, why } = this.store.one("select title, why from improvements where id = ?", next.id)!;
      return { take: { id: next.id, run: next.run, title, why }, stop };
    });
  }

  /** How the job says it goes. Told again, the same changes nothing, and what was withdrawn stays so. */
  tell(id: number, run: number, stage: string, note = ""): void {
    if (!["building", "asks", "ready", "stopped"].includes(stage)) throw new Refused(["state is building, asks, ready or stopped"]);
    if (stage === "ready" && !/^(?:https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+|[0-9a-f]{40})$/.test(note)) throw new Refused(["a build that is ready names its pull request, or its commit when it was built where Hamlet is installed"]);
    this.store.tx(() => {
      const at = this.stages().get(id);
      if (!at || at.run !== run) throw new Refused([`improvement ${id} has no build ${run}`]);
      if (!WORKING.includes(at.stage) || (at.stage === stage && (at.note ?? "") === note)) return;
      this.note(id, stage, run, note.trim().slice(0, 500));
    });
  }

  /** What became of one that was ready here: it is put in, or it is out of the way so that it can be built again. */
  settle(id: number, run: number, stage: "in" | "stopped", note: string): void {
    this.store.tx(() => {
      const at = this.stages().get(id);
      if (!at || at.run !== run || !["ready", "in"].includes(at.stage)) throw new Refused([`improvement ${id} has no build ${run} that is ready`]);
      this.note(id, stage, run, note.slice(0, 500));
    });
  }

  private note(id: number, stage: string, run: number, note = ""): void {
    this.store.event(`improvement.${stage}`, String(id), { run, ...(note ? { note } : {}) });
  }

  /** Whether it is still wanted: accepted, and not built yet. */
  waits(id: number): boolean {
    return this.store.one("select 1 from improvements where id = ? and state = 'accepted' and built is null", id) !== undefined;
  }
}

/** What the page shows of it: nothing for one that was never handed out, or was taken back. */
export const shownStage = (s: Stage | undefined): Row => (s && s.stage !== "withdrawn" ? { stage: s.stage, since: s.since, ...(s.note ? { note: s.note } : {}) } : {});
