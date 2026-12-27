// The checks that main itself fails, before any new change. They blame no change and stop no landing, so they are a list that is
// told. One leaves it only when it has passed on main: a batch runs the checks its own changes call for, so a clean one says
// nothing of the others. So each time main moves, the listed checks are run on it, as a step of its own that holds nothing up.
import { isTest } from "./blame.ts";
import type { Checks } from "./checks.ts";
import type { Engine } from "./engine.ts";
import type { Repo } from "./repo.ts";
import type { Store } from "./store.ts";

const KEY = "main.red";

export const redOnMain = (store: Store): string[] => JSON.parse(store.setting(KEY) ?? "[]");

/** Whether a check names a test file, by its path in the repo or the end of it, that main has no more. It can never pass again. */
function outlived(command: string, files: readonly string[]): boolean {
  const named = command.split(/\s+/).filter((w) => /^\w[\w@.+/-]*\.[a-z]+$/.test(w) && isTest(w));
  return named.some((w) => !files.some((f) => f === w || f.endsWith(`/${w}`)));
}

export class Red {
  private readonly engine: Engine;
  private readonly repo: Repo;
  private readonly checks: Checks;

  constructor(engine: Engine, repo: Repo, checks: Checks) {
    this.engine = engine;
    this.repo = repo;
    this.checks = checks;
  }

  /** What a batch found main to fail joins what is known. Call inside a transaction. */
  found(base: string, commands: readonly string[]): void {
    if (commands.length === 0) return;
    const { store } = this.engine;
    store.event("main.red", base, { checks: commands });
    store.set(KEY, JSON.stringify([...new Set([...redOnMain(store), ...commands])]));
  }

  /** Main has moved. One look that has not begun yet is enough, since it reads main when it begins. Call inside a transaction. */
  look(): void {
    const { store } = this.engine;
    if (redOnMain(store).length === 0 || store.one("select 1 from effects where kind = 'red' and state = 'pending'")) return;
    this.engine.effect(`red:${store.one("select count(*) n from effects where kind = 'red'")!.n + 1}`, "red", "main");
  }

  /** Runs the listed checks on main as it is now. Whatever goes wrong is written down, and the list stays until the next look. */
  async carry(key: string, signal: AbortSignal): Promise<void> {
    const { store } = this.engine;
    try {
      const sha = await this.repo.fetchMain(), over = await this.over(key, sha, redOnMain(store), signal);
      this.engine.finish(key, () => {
        // Main moved while this ran, so what it saw is old, and the look that follows says how it is now.
        if (over.length === 0 || store.one("select 1 from effects where kind = 'red' and state != 'done'")) return;
        const left = redOnMain(store).filter((c) => !over.includes(c));
        store.set(KEY, left.length === 0 ? null : JSON.stringify(left));
        store.event("main.mended", sha, { checks: over, left });
      });
    } catch (error) {
      // A service that stops does this step again when it is back.
      if (signal.aborted && signal.reason?.name === "AbortError") return;
      this.engine.finish(key, () => store.event("red.failed", "main", { why: (error instanceof Error ? error.message : String(error)).slice(0, 1000) }), "failed");
    }
  }

  /** Those that are no longer red on this commit. One that did not finish says nothing, so it stays. */
  private async over(key: string, sha: string, commands: readonly string[], signal: AbortSignal): Promise<string[]> {
    if (commands.length === 0) return [];
    const path = await this.repo.at(key.replace(":", "-"), sha);
    try {
      // What still waits to land goes first.
      const ran = await this.checks.all(path, sha, commands, signal, false, undefined, "landed"), files = await this.repo.list(sha);
      return ran.filter((r) => r.state === "ok" || (r.state === "red" && outlived(r.command, files))).map((r) => r.command);
    } finally {
      await this.repo.drop(path);
    }
  }
}
