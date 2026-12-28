// Where one command of the project's runs: a worktree that is set up, and a fence around the program. checks.ts keeps what
// came of it. Both ends of a second machine use it, so a test runs there as it does here.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { cleanEnv, guarded, run, scratch, type Ran } from "./exec.ts";
import { commandWords } from "./project.ts";
import type { Repo } from "./repo.ts";
import { widthOf } from "./zone.ts";

/** Enough for all a whole suite prints, since what failed may stand near its start. */
const WHOLE = 8_000_000;

/** Files a reviewer's proof brings with it. */
export type Added = readonly Readonly<{ path: string; text: string }>[];

/** Puts the files of a proof into a worktree. False, and nothing is written, when one would leave it or change what is there. */
export function addFiles(tree: string, files: Added): boolean {
  const root = realpathSync(tree);
  // A folder in the worktree can be a link, as node_modules is to packages that others share.
  const inside = (at: string): boolean => (existsSync(at) ? `${realpathSync(at)}${sep}`.startsWith(`${root}${sep}`) : inside(dirname(at)));
  if (files.some((f) => f.path.startsWith("/") || f.path.split("/").includes("..") || existsSync(join(tree, f.path)) || !inside(dirname(join(tree, f.path))))) return false;
  files.forEach((f) => (mkdirSync(dirname(join(tree, f.path)), { recursive: true }), writeFileSync(join(tree, f.path), f.text)));
  return true;
}

/** Where package managers keep what they fetched. A setup may add to these and to its own worktree, and reaches the internet. */
const CACHES: readonly string[] = [".npm", ".cache", ".yarn", ".pnpm-store", ".bun/install/cache", ".local/share/pnpm", "Library/Caches", "Library/pnpm"].map((p) => join(homedir(), p));

/** The worktrees being set up now. A turn, a preview and the checks may all ask for the same one at once. */
const settingUp = new Map<string, Promise<string | null>>();

export class Bench {
  private readonly repo: Repo;

  constructor(repo: Repo) {
    this.repo = repo;
  }

  /** One command, fenced in, with temp files that go when it ends. A worktree keeps its objects with the repo, so a check
      that saves one, as `git commit-tree` does, may add to that store and to nothing else there. `record` is a folder where Node leaves what it loaded. */
  async fenced(command: string, path: string, signal: AbortSignal, record?: string): Promise<Ran> {
    const { project } = this.repo, { room } = project, [program, ...args] = commandWords(command), temp = scratch();
    // The project's tests start no more workers than they were given room for.
    const width = room.widthEnv ? { [room.widthEnv]: String(widthOf(command, room)) } : {};
    try {
      return await run(...guarded(program, args, path, project.checkNetwork, [join(project.repo, ".git", "objects"), temp.path, ...(record ? [record] : [])]), { cwd: path, signal, keep: WHOLE, env: cleanEnv({ TMPDIR: temp.path, ...width, ...(record ? { NODE_V8_COVERAGE: record } : {}) }), about: { what: `Test: ${command.slice(0, 120)}`, ref: basename(path) } });
    } finally {
      temp.drop();
    }
  }

  /** The project's setup, once per worktree unless it is asked for `again`. The words that stopped it, or null. */
  async setUp(path: string, signal: AbortSignal, again = false): Promise<string | null> {
    const going = settingUp.get(path);
    if (going) {
      // How it ended is told to whoever began it. This one then looks for itself.
      await going.catch(() => {});
      return this.setUp(path, signal, again);
    }
    const mine = this.prepare(path, signal, again);
    settingUp.set(path, mine);
    try {
      return await mine;
    } finally {
      settingUp.delete(path);
    }
  }

  private async prepare(path: string, signal: AbortSignal, again: boolean): Promise<string | null> {
    const mark = join(await this.repo.git(path, "rev-parse", "--absolute-git-dir"), "harness-setup");
    if (existsSync(mark) && !again) return null;
    for (const command of this.repo.project.setup) {
      const [program, ...args] = commandWords(command);
      const temp = scratch();
      const ran = await run(...guarded(program, args, path, true, [...CACHES, ...this.repo.project.setupWrites, temp.path]), { cwd: path, signal, env: cleanEnv({ TMPDIR: temp.path, HUSKY: "0", npm_config_userconfig: "/dev/null" }), about: { what: `Setting up: ${command}`, ref: basename(path) } }).finally(() => temp.drop());
      if (ran.code !== 0) return `setup "${command}" failed: ${ran.out.slice(-2000)}`;
    }
    writeFileSync(mark, "");
    return null;
  }
}
