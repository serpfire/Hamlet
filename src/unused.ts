// Whether a batch left a test whose code nothing live loads. Such a test passes for ever and proves nothing about the app. The app's
// own script finds them. It is a step of its own after a batch has landed, in folders of its own, so it can neither hold a landing up nor
// stop one. Only what is new since the batch's base is told, to the orchestrator.
import type { Checks } from "./checks.ts";
import type { Engine } from "./engine.ts";
import type { Repo } from "./repo.ts";

/** The longest all of it may take, waiting for room included, and the longest one run of the script may. It takes seconds. A base to compare with is only made when it names something. */
const ALL_MS = 15 * 60_000, RUN_MS = 2 * 60_000, DAY = 86_400_000, SHOWN = 10;
const CODE = /\.(?:[cm]?[jt]sx?|vue)$/;
const LINE = /^(\S+) tests only code nothing live loads \((.+)\)/gm;
const OFF = "unused.off";

type Batch = Readonly<{ id: number; base: string; head: string; riders: readonly Readonly<{ task: string; paths: readonly string[] }>[] }>;
type Found = ReadonlyMap<string, readonly string[]>;

export class Unused {
  private readonly engine: Engine;
  private readonly repo: Repo;
  private readonly checks: Checks;

  constructor(engine: Engine, repo: Repo, checks: Checks) {
    this.engine = engine;
    this.repo = repo;
    this.checks = checks;
  }

  get on(): boolean {
    return Boolean(this.repo.project.unusedCode) && this.engine.store.setting(OFF) === null;
  }

  switch(on: boolean, by: string): void {
    const { store } = this.engine;
    store.tx(() => (store.set(OFF, on ? null : by), store.event("unused.switched", "main", { on, by })));
  }

  /** Whether a batch with these paths is looked at. */
  wants(paths: readonly string[]): boolean {
    return this.on && paths.some((p) => CODE.test(p));
  }

  /** Looks at a batch that has landed. Whatever goes wrong is written down, and is the end of this step alone. */
  async carry(key: string, batch: Batch, signal: AbortSignal): Promise<void> {
    const { store } = this.engine;
    try {
      const fresh = this.on ? await this.fresh(batch, AbortSignal.any([signal, AbortSignal.timeout(ALL_MS)])) : [];
      this.engine.finish(key, () => (fresh.length > 0 ? this.tell(batch, fresh) : undefined));
    } catch (error) {
      // A service that stops does this step again when it is back.
      if (signal.aborted && signal.reason?.name === "AbortError") return;
      this.engine.finish(key, () => store.event("unused.failed", String(batch.id), { why: (error instanceof Error ? error.message : String(error)).slice(0, 1000) }), "failed");
    }
  }

  private async fresh(batch: Batch, signal: AbortSignal): Promise<[string, readonly string[]][]> {
    const { store } = this.engine, now = await this.found(`unused-${batch.id}`, batch.head, signal);
    const told = new Set(store.all("select data from events where type = 'unused.told' and at >= ?", store.now() - DAY).flatMap((e) => JSON.parse(e.data).tests as string[]));
    const some = [...now].filter(([test]) => !told.has(test));
    if (some.length === 0) return [];
    const before = await this.found(`unused-base-${batch.id}`, batch.base, signal);
    return some.filter(([test]) => !before.has(test));
  }

  /** The tests the script names on this commit, each with the unused code it is about. */
  private async found(name: string, sha: string, signal: AbortSignal): Promise<Found> {
    const path = await this.repo.at(name, sha);
    try {
      const { passed, out } = await this.checks.once(path, this.repo.project.unusedCode!, signal, undefined, false, undefined, RUN_MS);
      const all = new Map([...out.matchAll(LINE)].map((m) => [m[1], m[2].split(", ")] as const));
      // It ends with a failure when it names one, and when it breaks.
      if (passed === null || (!passed && all.size === 0)) throw new Error(`the script did not judge: ${out.trim().slice(-600) || "it said nothing"}`);
      return all;
    } finally {
      await this.repo.drop(path);
    }
  }

  private tell({ id, riders }: Batch, fresh: readonly (readonly [string, readonly string[]])[]): void {
    const { store } = this.engine;
    const lines = fresh.slice(0, SHOWN).map(([test, code]) => {
      const by = riders.filter((r) => r.paths.some((p) => p === test || code.includes(p))).map((r) => r.task);
      return `- ${test}, about ${code.join(", ")}: ${by.length > 0 ? `from ${by.join(" and ")}` : "a change in this batch took away what used it"}`;
    });
    store.event("unused.told", String(id), { tests: fresh.map(([test]) => test) });
    this.engine.toLead({ by: "harness", text: `[harness] Batch ${id} (${riders.map((r) => r.task).join(", ")}) landed, and it leaves ${fresh.length === 1 ? "a test" : `${fresh.length} tests`} of code that nothing in the app uses:

${lines.join("\n")}${fresh.length > SHOWN ? `\n- and ${fresh.length - SHOWN} more` : ""}

When a later task of the same plan will use the code, there is nothing to do. Otherwise start a small task that connects the code, or takes out both the code and its test. This is a warning, and it is yours to settle and not the owner's.` });
  }
}
