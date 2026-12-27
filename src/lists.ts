// The files that a script of the project writes from the rest of its code, such as a table of routes or a digest. So the
// harness writes them: on a batch once its changes are laid together, on every tree that is tried to find a change at fault,
// and again when something is taken back out. A task's own commit never holds one, so it stays what was reviewed and said yes
// to.
import type { Ran } from "./exec.ts";
import { pathsOverlap } from "./plan.ts";
import type { Repo } from "./repo.ts";

/** `run` writes `files`, from what is under `paths`. It has to give the same bytes for the same code. */
export type Generated = Readonly<{ run: string; files: readonly string[]; paths: readonly string[] }>;
/** `files` are now other than in the worktree's commit. `failed` says why a script wrote nothing, for each that failed. */
export type Wrote = Readonly<{ files: readonly string[]; failed: readonly string[] }>;
/** Runs one command inside the fence, in a worktree. */
export type Fenced = (command: string, path: string, signal: AbortSignal) => Promise<Ran>;

/** A writer takes a second or two. One that takes this long hangs. */
const MOST_MS = 2 * 60_000;

export class Lists {
  private readonly repo: Repo;
  private readonly fenced: Fenced;
  private readonly note: (type: string, ref: string, data: object) => void;

  constructor(repo: Repo, fenced: Fenced, note: (type: string, ref: string, data: object) => void) {
    this.repo = repo;
    this.fenced = fenced;
    this.note = note;
  }

  private get all(): readonly Generated[] {
    return this.repo.project.generated ?? [];
  }

  /** Every file that is written this way. */
  get files(): string[] {
    return this.all.flatMap((g) => g.files);
  }

  /** Those that a change of these paths may make wrong. A change to the file itself counts: it may have been written by hand. */
  private touchedBy(changed: readonly string[]): readonly Generated[] {
    return this.all.filter((g) => [...g.paths, ...g.files].some((p) => changed.some((f) => pathsOverlap(p, f))));
  }

  /** Writes them in a worktree and stages what changed. A script that fails is run once more. When it fails again its files are left as
      the commit has them and that is told, so the project's own check of them still finds them wrong. One that does not finish says
      nothing about the code, so that is thrown, as for a check. Only for `anyway` it counts as failed: a rollback waits for no list. */
  async write(path: string, changed: readonly string[], signal: AbortSignal, anyway = false): Promise<Wrote> {
    const due = this.touchedBy(changed), failed: string[] = [];
    for (const { run, files } of due) {
      const once = (): Promise<Ran> => this.fenced(run, path, AbortSignal.any([signal, AbortSignal.timeout(MOST_MS)]));
      const cut = (r: Ran): boolean => Boolean(r.stopped) || r.code === null;
      let ran = await once();
      if (!cut(ran) && ran.code !== 0) {
        await this.repo.put(path, "HEAD", files);
        ran = await once();
      }
      if (ran.code === 0 && !cut(ran)) continue;
      signal.throwIfAborted();
      await this.repo.put(path, "HEAD", files);
      const why = cut(ran) ? "it did not finish" : `exit ${ran.code}: ${ran.out.trim().slice(-1000)}`;
      this.note("lists.failed", run, { why });
      if (cut(ran) && !anyway) throw new Error(`"${run}", which writes ${files.join(", ")}, did not finish`);
      failed.push(`"${run}", which writes ${files.join(", ")}, failed: ${why}`);
    }
    return { files: due.length === 0 ? [] : await this.repo.stage(path, due.flatMap((g) => g.files)), failed };
  }

  /** The same in a tree that is only tried. The commit that holds what the tree now does: `head`, or one on it that nothing keeps. Results
      are kept by commit and a second machine is given one, so neither may take code with new lists for the same code with old ones. */
  async dress(path: string, head: string, changed: readonly string[], signal: AbortSignal): Promise<string> {
    const { files } = await this.write(path, changed, signal);
    return files.length === 0 ? head : this.repo.staged(path, head, "with its lists");
  }

  /** The same, kept as a commit of its own on top. Its id, or null when nothing had to be written. */
  async commit(path: string, changed: readonly string[], message: string, signal: AbortSignal): Promise<Wrote & Readonly<{ head: string | null }>> {
    const wrote = await this.write(path, changed, signal);
    return { ...wrote, head: wrote.files.length === 0 ? null : await this.repo.commit(path, message) };
  }
}
