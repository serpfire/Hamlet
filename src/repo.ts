// Git: one worktree per task, one commit per task, and the moves the land queue makes. Only this service commits or pushes.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { cleanEnv, guarded, run, type Ran } from "./exec.ts";
import { Refused } from "./engine.ts";
import { pathsOverlap } from "./plan.ts";
import { isScript, isTest, showsTheSame } from "./unseen.ts";
import type { Project } from "./project.ts";

export class GitError extends Error {}
export type Built = Readonly<{ base: string; head: string; landed: Readonly<Record<string, string | null>>; conflicts: readonly Readonly<{ task: string; files: readonly string[] }>[]; waits: readonly string[] }>;
/** `runs` marks a test file that the app may run. */
export type FileDiff = Readonly<{ path: string; added: number; removed: number; patch: string; runs?: true }>;

/** The files that can bring in another by its name. */
const CODE = ["js", "mjs", "cjs", "ts", "mts", "cts", "jsx", "tsx", "vue", "svelte", "html", "json", "sh"].map((e) => `*.${e}`);

const slug = (task: string): string => task.replace("/", "--");
const lines = (text: string): string[] => text.split("\n").filter((l) => l !== "");

/** A file's name for `git add`, with nothing in it read as a pattern. Said with each name, so that a guard around Git sees it too. */
const literal = (file: string): string => `:(literal)${file}`;
/** The most bytes of names that one command is given. Linux takes far more, and a Mac 1 MB with the environment in it. */
const MOST_NAMED = 200_000;
const handfuls = (files: readonly string[]): string[][] => {
  const all: string[][] = [];
  let room = 0;
  for (const f of files) {
    const size = Buffer.byteLength(f) + 1;
    if (size > room) (all.push([]), (room = MOST_NAMED));
    all.at(-1)!.push(f);
    room -= size;
  }
  return all;
};

/** The lines in which a function, class or type is defined, in the common languages: with its own word, as a name that is set, or as a part of a class. Git finds them by
    the first list, and the second takes the name out. */
const OWN = "(function|def|class|interface|type|enum|struct|trait|func|fun|fn)", BEFORE = "((export|default|declare|pub|public|private|protected|static|abstract|final|async|override|inline|get|set)[[:space:]]+)*";
const DEFINES = [`^[[:space:]]*${BEFORE}${OWN}[[:space:]*]+[(A-Za-z_$]`, "^(export[[:space:]]+)?(const|let|var)[[:space:]]+[A-Za-z_$]", "^[[:space:]]+(const|let|var)[[:space:]]+[A-Za-z_$][A-Za-z0-9_$]*[[:space:]]*=[[:space:]]*(async[[:space:]]*)?([(].*=>|[(][^)]*$|function)",
  `^[[:space:]]+${BEFORE}[A-Za-z_$][A-Za-z0-9_$]*[(][^)]*[)][^;=]*[{][[:space:]]*$`, "^[[:space:]]*create[[:space:]]+(or[[:space:]]+replace[[:space:]]+)?(function|procedure)[[:space:]]"];
const DEFINED = [/^\s*(?:[a-z]+\s+)*?(?:function|def|class|interface|type(?=\s+[\w$]+\s*(?:[=<{]|struct\b|interface\b|$))|enum|struct|trait|func|fun|fn)[\s*]+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/, /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, /^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+(?:\w+\.)?["`[]?([A-Za-z_]\w*)/i, /^\s+(?:[a-z]+\s+)*?([A-Za-z_$][\w$]*)\((?![^)]*\bfunction\b)/];
/** Where a sentence can look like a definition, or a copy of one stands. */
const NO_CODE = ["md", "mdx", "markdown", "txt", "rst"].map((e) => `:(exclude,icase)*.${e}`);
/** How long the definitions are looked for. Those who compare items wait for it. */
const DEFINES_MS = 20_000, DEFINES_AGAIN_MS = 600_000;
const NO_NAME = new Set(["if", "for", "while", "switch", "catch", "function", "return", "constructor", "with", "else"]);

/** What git answers is used as data, where a cut list or diff reads as a whole one, so far more is kept than of a test's output. */
const MOST_KEPT = 50_000_000;
/** Begins the last line of a commit in which the harness wrote a batch's lists (lists.ts). */
export const LISTS_MARK = "Harness-Lists";

/** What Git says when it meets a worktree that is only half written down. */
const HALF_MADE = /^fatal: .*\/worktrees\/.*\/commondir\b/m;
/** For each repo, the last of those who wait to change Git's list of its worktrees. */
const LISTING = new Map<string, Promise<unknown>>();
/** What `drawn` gives for a task that has changed nothing anyone sees yet, so its screens are those of main. */
export const UNTOUCHED = createHash("sha1").update("").digest("hex");

export class Repo {
  readonly project: Project;
  private readonly trees: string;
  /** The worktrees being made now, each with how many calls are at it, and who waits for one to be whole. */
  private readonly beingMade = new Map<string, number>();
  private readonly made: (() => void)[] = [];

  constructor(project: Project) {
    this.project = project;
    // Spotlight skips a folder whose name ends in .noindex, and there is a worktree's worth of files changing in here all day.
    this.trees = join(project.work, "trees.noindex");
    const old = join(project.work, "trees");
    if (existsSync(old) && !existsSync(this.trees)) {
      renameSync(old, this.trees);
      const moved = readdirSync(this.trees).map((n) => join(this.trees, n));
      if (moved.length > 0) execFileSync("git", ["worktree", "repair", ...moved], { cwd: project.repo, env: cleanEnv(), stdio: "ignore" });
    }
    mkdirSync(this.trees, { recursive: true });
  }

  /** The Git folder this service made for a task's worktree, found from the repo's side, or null for the repo itself. An agent can write
      in its worktree, so what the worktree says of its own Git folder, or a repository put inside it, is never gone by: its
      settings could name a program to run. For the same reason Git runs there in the agent's own fence, without hooks. */
  private gitFolder(cwd: string): Readonly<{ dir: string; common: string }> | null {
    if (dirname(cwd) !== this.trees) return null;
    const common = realpathSync(join(this.project.repo, ".git")), all = join(common, "worktrees"), whole = (p: string): string => (existsSync(dirname(p)) ? join(realpathSync(dirname(p)), basename(p)) : p);
    const mine = whole(join(cwd, ".git"));
    const holds = (n: string): boolean => existsSync(join(all, n, "gitdir")) && whole(readFileSync(join(all, n, "gitdir"), "utf8").trim()) === mine;
    // Git names it as the worktree is named, with a number behind it when that is taken, so there is seldom a need to read hundreds.
    const name = holds(basename(cwd)) ? basename(cwd) : (existsSync(all) ? readdirSync(all) : []).find(holds);
    if (name === undefined) throw new GitError(`${basename(cwd)} is not a worktree of this repo any more`);
    return { dir: join(all, name), common };
  }

  private async raw(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<Ran> {
    const id = { GIT_AUTHOR_NAME: "harness", GIT_AUTHOR_EMAIL: "harness@localhost", GIT_COMMITTER_NAME: "harness", GIT_COMMITTER_EMAIL: "harness@localhost", GIT_TERMINAL_PROMPT: "0" };
    const own = this.gitFolder(cwd), plain = ["-c", "core.quotepath=off", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
    const [program, given, env] = own === null ? ["git", [...plain, ...args], cleanEnv(id)] as const
      : [...guarded("git", [`--git-dir=${own.dir}`, `--work-tree=${cwd}`, ...plain, ...args], cwd, false, [own.common], ["config", "config.worktree", "hooks", "info/attributes"].map((f) => join(own.common, f))), cleanEnv({ ...id, GIT_COMMON_DIR: own.common })] as const;
    for (let wait = 20; ; wait *= 2) {
      const ran = await run(program, given, { cwd, env, keep: MOST_KEPT, ...(signal ? { signal } : {}) });
      if (ran.out.length >= MOST_KEPT) throw new GitError(`git ${args[0]} answered more than this can hold, so none of it is used`);
      // Git looks through all worktrees before it makes or removes one, or fetches, and gives up at one that another Git is writing down or taking away just then.
      // It has done nothing yet, so it is asked again, for up to about five seconds in all.
      if (ran.code === 0 || wait > 2560 || signal?.aborted || !HALF_MADE.test(ran.out)) return ran;
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  async git(cwd: string, ...args: string[]): Promise<string> {
    const ran = await this.raw(cwd, args);
    if (ran.code !== 0) throw new GitError(`git ${args.join(" ").slice(0, 300)} (exit ${ran.code}): ${ran.out.trim().slice(-1500)}`);
    return ran.out.trimEnd();
  }

  /** While a command runs in Claude Code's fence on Linux, empty files that nobody may write stand where it may make none, such as .bashrc
      and .mcp.json, and one that is cut off leaves them there. They are no part of the work. */
  private async standIns(path: string): Promise<string[]> {
    if (process.platform !== "linux") return [];
    const stands = (f: string): boolean => {
      const at = lstatSync(join(path, f), { throwIfNoEntry: false });
      return at !== undefined && at.isFile() && at.size === 0 && (at.mode & 0o222) === 0;
    };
    return (await this.git(path, "ls-files", "-z", "--others", "--exclude-standard")).split("\0").filter((f) => f !== "" && stands(f));
  }

  /** What a worktree holds other than its index does: files that are gone from it, and all others. A name that is in neither place is not
      given, since Git fails on it. */
  private async unstaged(path: string): Promise<Readonly<{ gone: string[]; there: string[] }>> {
    const kept = new Set(await this.standIns(path)), args = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=dirty"];
    const ran = await this.raw(path, args);
    if (ran.code !== 0) throw new GitError(`git ${args.join(" ")} (exit ${ran.code}): ${ran.out.trim().slice(-1500)}`);
    // Two letters and a space come before each name. The second letter is for the worktree against the index.
    const all = ran.stdout.split("\0").filter((e) => e !== "" && e[1] !== " " && !kept.has(e.slice(3)));
    // One in a conflict is left to `add`, which settles it as the file stands.
    const isGone = (e: string): boolean => e[1] === "D" && e[0] !== "U" && e[0] !== "D";
    return { gone: all.filter(isGone).map((e) => e.slice(3)), there: all.filter((e) => !isGone(e)).map((e) => e.slice(3)) };
  }

  /** Puts all that a worktree holds in its index. Each file is named, and as an argument, since a machine may have a guard around Git that
      refuses to stage a whole tree at once, or a list that it cannot read. What is gone is taken out first and by itself: a folder or a link
      may stand in its place now, and `add` would go into the one and fail on the other. Files may come and go meanwhile, as a dev server's
      do, and then what is there now is taken instead. The taking out is by force, since Git else refuses
      what an earlier look had staged. With `--cached` no file is touched. */
  private async addAll(path: string): Promise<void> {
    let work = await this.unstaged(path);
    for (let tries = 1; ; tries += 1) {
      try {
        for (const some of handfuls(work.gone.map(literal))) await this.git(path, "rm", "--quiet", "--cached", "--force", "--ignore-unmatch", "--", ...some);
        for (const some of handfuls(work.there.map(literal))) await this.git(path, "add", "--", ...some);
        if (work.gone.length === 0 || tries === 3) return;
        // One that came back before it was taken out is there, and no longer in the index.
        work = await this.unstaged(path);
        if (work.gone.length + work.there.length === 0) return;
      } catch (error) {
        const now = await this.unstaged(path);
        if (tries === 3 || JSON.stringify(now) === JSON.stringify(work)) throw error;
        work = now;
      }
    }
  }

  private get upstream(): string {
    return `refs/remotes/${this.project.remote}/${this.project.main}`;
  }

  /** What main is at the remote now, asked without a fetch, or null when the remote does not answer. */
  private async there(): Promise<string | null> {
    const ran = await this.raw(this.project.repo, ["ls-remote", "--quiet", this.project.remote, `refs/heads/${this.project.main}`]);
    return ran.code === 0 ? ran.stdout.split("\t")[0] : null;
  }

  /** Whether the remote answers now. */
  async reachable(): Promise<boolean> {
    return (await this.there()) !== null;
  }

  async fetchMain(): Promise<string> {
    const { repo, remote, main } = this.project;
    await this.git(repo, "fetch", "--quiet", remote, `+refs/heads/${main}:${this.upstream}`);
    const now = await this.git(repo, "rev-parse", this.upstream);
    this.newest = now;
    // The looks that wait share the next turn, so that a checkout that hangs holds none of them up for long.
    await (this.following = this.waiting ??= this.following.then(() => ((this.waiting = null), this.follow(this.newest))));
    return now;
  }

  private following: Promise<void> = Promise.resolve();
  private waiting: Promise<void> | null = null;
  private newest = "";
  /** The followed checkouts whose copy of main could not be brought up to date. */
  private readonly stale = new Set<string>();
  /** The longest that one round of a followed checkout may take. */
  followMs = 60_000;
  /** Hears once of a followed checkout that falls behind. */
  onStale: (at: string, why: string) => void = () => {};

  /** Brings the copy of main in the checkouts that lookups and the tracker read up to `now`, from this repo and not over the network. One
      that holds a newer main already keeps it. A failure stops nothing here, and `onStale` hears of it. */
  private async follow(now: string): Promise<void> {
    for (const at of this.project.follow) {
      const over = AbortSignal.timeout(this.followMs);
      try {
        const has = await this.raw(at, ["merge-base", "--is-ancestor", now, this.upstream], over);
        const got = has.code === 0 ? has : await this.raw(at, ["fetch", "--quiet", "--no-tags", resolve(this.project.repo), `+${this.upstream}:${this.upstream}`], over);
        if (got.code !== 0) throw new GitError(got.stopped ? `it took longer than ${this.followMs / 1000} seconds` : got.out.trim().slice(-1500));
        this.stale.delete(at);
      } catch (error) {
        const why = (error as Error).message;
        console.error(`the copy of main in ${at} was not brought up to date:`, why);
        if (this.stale.has(at)) continue;
        try {
          this.onStale(at, why);
          this.stale.add(at);
        } catch (fault) {
          console.error("nobody was told of that:", fault);
        }
      }
    }
  }

  tree(task: string): string {
    return join(this.trees, slug(task));
  }
  /** Says of a task whether it has a worktree now, for whoever asks of very many. */
  kept(): (task: string) => boolean {
    const there = new Set(existsSync(this.trees) ? readdirSync(this.trees) : []);
    return (task) => there.has(slug(task));
  }

  /** Marks a worktree as being made until `work` ends. It may hold others of its kind, as redo() holds open(). */
  private async making<T>(path: string, work: () => Promise<T>): Promise<T> {
    this.beingMade.set(path, (this.beingMade.get(path) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = this.beingMade.get(path)! - 1;
      if (left > 0) this.beingMade.set(path, left);
      else {
        this.beingMade.delete(path);
        this.made.splice(0).forEach((tell) => tell());
      }
    }
  }

  /** Whether a task's worktree is being taken away or made again now. Its packages may be gone while it still says it is set up. */
  unmade(task: string): boolean {
    return this.beingMade.has(this.tree(task));
  }

  /** Waits until a task's worktree is whole. */
  async whole(task: string): Promise<void> {
    while (this.unmade(task)) await new Promise<void>((tell) => this.made.push(tell));
  }

  /** Runs `work` once no other Git of this service puts a worktree on Git's list or takes one off. Git guards neither: one that takes the
      last off also takes away the folder where another is just writing. Only short work belongs here, so files are made and deleted outside. */
  private listing<T>(work: () => Promise<T>): Promise<T> {
    const { repo } = this.project, mine = (LISTING.get(repo) ?? Promise.resolve()).then(work);
    LISTING.set(repo, mine.catch(() => {}));
    return mine;
  }

  /** Takes a worktree away, whatever is left of it. One whose making was cut off is still locked, so that is said twice to Git, and one that
      Git does not know is only a folder. */
  private async clear(path: string): Promise<void> {
    await rm(path, { recursive: true, force: true, maxRetries: 3 });
    const ran = await this.listing(() => this.raw(this.project.repo, ["worktree", "remove", "--force", "--force", path]));
    if (ran.code !== 0 && !/is not a working tree/.test(ran.out)) throw new GitError(`git worktree remove (exit ${ran.code}): ${ran.out.trim().slice(-1500)}`);
  }

  /** A new worktree in place of whatever is there. A check on a second machine is a process of its own, which listing() does not hold
      back, so what fails is done again from the start, twice at most. */
  private async fresh(path: string, at: string, left = 2): Promise<void> {
    try {
      await this.clear(path);
      await this.listing(() => this.git(this.project.repo, "worktree", "add", "--quiet", "--force", "--force", "--detach", "--no-checkout", path, at));
      await this.git(this.project.repo, "-C", path, "reset", "--quiet", "--hard", "--no-recurse-submodules");
    } catch (error) {
      if (left === 0) throw error;
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 200));
      return this.fresh(path, at, left - 1);
    }
  }

  /** The task's worktree: current main plus the work it builds on that has not landed. An existing one is kept as it is. */
  async open(task: string, needs: readonly string[]): Promise<Readonly<{ path: string; base: string; made: boolean }>> {
    const path = this.tree(task);
    const mark = `refs/harness/base/${slug(task)}`;
    const kept = await this.raw(this.project.repo, ["rev-parse", "--verify", "--quiet", `${mark}^{commit}`]);
    if (existsSync(join(path, ".git")) && kept.code === 0) return { path, base: kept.stdout.trim(), made: false };
    return this.making(path, () => this.anew(path, mark, kept.code === 0, needs));
  }

  private async anew(path: string, mark: string, marked: boolean, needs: readonly string[]): Promise<Readonly<{ path: string; base: string; made: boolean }>> {
    if (marked) await this.git(this.project.repo, "update-ref", "-d", mark);
    await this.fresh(path, await this.fetchMain());
    for (const sha of needs) {
      const picked = await this.pick(path, sha);
      if (picked !== true) throw new GitError(`the work it builds on (${sha.slice(0, 9)}) no longer fits on main: ${picked.join(", ")}`);
    }
    const base = await this.git(path, "rev-parse", "HEAD");
    // The mark comes last, so a crash before it leaves a tree that open() rebuilds.
    await this.git(path, "update-ref", mark, base);
    return { path, base, made: true };
  }

  /** Which of these commits main holds. One that git does not know, or a main that cannot be read, is an error and not a no. */
  async onMainOf(shas: readonly string[]): Promise<ReadonlySet<string>> {
    const asked = await Promise.all(shas.map(async (sha) => ({ sha, ran: await this.raw(this.project.repo, ["merge-base", "--is-ancestor", sha, this.upstream]) })));
    const odd = asked.find(({ ran }) => ran.code !== 0 && ran.code !== 1);
    if (odd) throw new Error(`main could not be read for ${odd.sha.slice(0, 9)}: ${odd.ran.out.trim().slice(-200)}`);
    return new Set(asked.filter(({ ran }) => ran.code === 0).map(({ sha }) => sha));
  }

  /** A commit by its full id, with when it was made and its message. */
  async commitOf(sha: string): Promise<Readonly<{ sha: string; at: number; words: string }>> {
    if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new Refused([`${JSON.stringify(sha.slice(0, 60))} is not a commit's id`]);
    const ran = await this.raw(this.project.repo, ["log", "-1", "--format=%H%n%ct%n%B", `${sha}^{commit}`]);
    if (ran.code !== 0) throw new Refused([`there is no one commit ${sha} here`]);
    const [full, at, ...words] = ran.out.split("\n");
    return { sha: full, at: Number(at) * 1000, words: words.join("\n") };
  }

  /** Whether a later commit on main took this one back out: by Git's own words, or by Hamlet's for one change or a whole batch. `baseOf` gives
      what a batch was built on. */
  async takenBack(sha: string, baseOf: (batch: number) => string | null): Promise<boolean> {
    const { repo } = this.project, range = `${sha}..${this.upstream}`;
    const said = lines(await this.git(repo, "log", "--format=%B", "--extended-regexp", "--grep=^(Harness-Revert|Harness-Undo): ", "--grep=^This reverts commit ", "--grep=^Reverts [^ ]*#[0-9]+", range));
    if (said.length === 0) return false;
    // The merge that brought it in, and its pull request, can be what was taken out.
    const next = lines(await this.git(repo, "log", "--merges", "--first-parent", "--ancestry-path", "--reverse", "--format=%H %s", range))[0] ?? "", id = next.slice(0, 40);
    // The next merge brought it in only when main did not have it just before.
    const merged = next !== "" && !(await this.holds(`${id}^1`, sha)), inIt = merged ? [sha, id] : [sha];
    const pull = (merged ? /^\S+ Merge pull request #(\d+) /.exec(next) : /\(#(\d+)\)$/.exec(await this.git(repo, "log", "-1", "--format=%s", sha)))?.[1];
    // A batch's own head stands before the commits that were taken out of it, and says nothing by itself.
    const out = (l: string): string => (/^(?:This reverts commit|Harness-Undo:) (.*)$/.exec(l) ?? /^Harness-Revert: batch \d+ \S+ (.*)$/.exec(l))?.[1] ?? "";
    if (said.some((l) => inIt.some((s) => out(l).includes(s.slice(0, 12))) || (pull !== undefined && new RegExp(`^Reverts \\S*#${pull}\\b`).test(l)))) return true;
    for (const [, batch, head] of said.flatMap((l) => { const m = /^Harness-Revert: batch (\d+) ([0-9a-f]+) whole$/.exec(l); return m ? [m] : []; })) {
      const base = baseOf(Number(batch));
      if ((await this.holds(head, sha)) && !(base && (await this.holds(base, sha)))) return true;
    }
    return false;
  }

  /** Whether this version of the code has that commit in it. */
  async holds(head: string, sha: string): Promise<boolean> {
    const ran = await this.raw(this.project.repo, ["merge-base", "--is-ancestor", sha, head]);
    if (ran.code !== 0 && ran.code !== 1) throw new Error(`${head.slice(0, 9)} could not be read: ${ran.out.trim().slice(-200)}`);
    return ran.code === 0;
  }

  /** The task's tree made again on current main with its commit's change on top, conflicts left marked for its agent. */
  async redo(task: string, sha: string, needs: readonly string[]): Promise<Readonly<{ path: string; base: string; fits: boolean }>> {
    return this.making(this.tree(task), () => this.again(task, sha, needs));
  }

  private async again(task: string, sha: string, needs: readonly string[]): Promise<Readonly<{ path: string; base: string; fits: boolean }>> {
    await this.close(task);
    const { path, base } = await this.open(task, needs);
    const ran = await this.raw(path, ["cherry-pick", "--no-commit", sha]);
    if (ran.code !== 0 && lines(await this.git(path, "diff", "--name-only", "--diff-filter=U")).length === 0) {
      throw new GitError(`git cherry-pick --no-commit ${sha}: ${ran.out.trim().slice(-1500)}`);
    }
    await this.addAll(path);
    return { path, base, fits: ran.code === 0 };
  }

  /** Changed files that still hold conflict marks. */
  async marked(task: string, base: string): Promise<string[]> {
    const ran = await this.raw(this.tree(task), ["diff", "--cached", "--check", base]);
    return [...new Set(lines(ran.out).filter((l) => l.includes("leftover conflict marker")).map((l) => l.split(":")[0]))];
  }

  /** What the commits on main that name this item changed, newest first, as one patch. */
  async told(trailer: string, id: string): Promise<string> {
    const named = `^${trailer}: ${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
    const shas = lines(await this.git(this.project.repo, "log", "--extended-regexp", `--grep=${named}`, "--format=%H", "--max-count=20", this.upstream));
    return (await Promise.all(shas.map((sha) => this.git(this.project.repo, "show", "--format=", "--no-color", "--find-renames", sha)))).filter((p) => p !== "").map((p) => `${p}\n`).join("");
  }

  /** Applies one commit. The files that conflict when it does, with the tree put back. A commit already there changes nothing. */
  private async pick(cwd: string, sha: string): Promise<true | string[]> {
    const ran = await this.raw(cwd, ["cherry-pick", "--allow-empty", sha]);
    if (ran.code === 0) return true;
    const files = lines(await this.git(cwd, "diff", "--name-only", "--diff-filter=U"));
    // Git stops at a commit that is there already. `--empty=drop` passes over it, but only from Git 2.45, which many Linux systems do not have.
    if (files.length === 0 && (await this.raw(cwd, ["rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD"])).code === 0 && (await this.raw(cwd, ["diff", "--cached", "--quiet", "HEAD"])).code === 0) {
      await this.git(cwd, "cherry-pick", "--skip");
      return true;
    }
    if (files.length === 0) throw new GitError(`git cherry-pick ${sha}: ${ran.out.trim().slice(-1500)}`);
    await this.git(cwd, "cherry-pick", "--abort");
    return files;
  }

  /** Every file the task changed that it was not given. */
  async strays(task: string, base: string, files: readonly string[]): Promise<string[]> {
    const path = this.tree(task);
    await this.addAll(path);
    const changed = lines(await this.git(path, "diff", "--cached", "--name-only", "--no-renames", base));
    return changed.filter((c) => !files.some((f) => pathsOverlap(f, c)));
  }

  /** The task's work as one commit on its base, or null when it changed nothing. */
  async seal(task: string, base: string, message: string): Promise<string | null> {
    return this.sealAt(this.tree(task), base, message, `refs/harness/task/${slug(task)}`);
  }

  /** All that a worktree holds as one commit on its base, kept by `ref`. Null when that is nothing new. */
  private async sealAt(path: string, base: string, message: string, ref: string): Promise<string | null> {
    await this.addAll(path);
    const tree = await this.git(path, "write-tree");
    if (tree === (await this.git(path, "rev-parse", `${base}^{tree}`))) return null;
    const sha = await this.git(path, "commit-tree", tree, "-p", base, "-m", message);
    await this.git(path, "reset", "--quiet", "--soft", sha);
    await this.git(path, "update-ref", ref, sha);
    return sha;
  }

  /** What is in the task's worktree now, as the commit `seal` would make of it, but one that nothing keeps. Null when it changed nothing. */
  async asItStands(task: string): Promise<string | null> {
    const base = await this.git(this.project.repo, "rev-parse", `refs/harness/base/${slug(task)}`), tree = await this.snapshot(task);
    return tree === (await this.treeOf(base)) ? null : this.git(this.project.repo, "commit-tree", tree, "-p", base, "-m", `${task} as it stands`);
  }

  /** The id of exactly what is in the task's worktree now. */
  async snapshot(task: string): Promise<string> {
    await this.addAll(this.tree(task));
    return this.git(this.tree(task), "write-tree");
  }

  /** Makes the worktree hold exactly what a snapshot held. */
  async restore(task: string, tree: string): Promise<void> {
    await this.addAll(this.tree(task));
    await this.git(this.tree(task), "read-tree", "--reset", "-u", tree);
  }

  /** The folder goes even when a server was still writing in it, or git no longer knows it. */
  async close(task: string): Promise<void> {
    await this.clear(this.tree(task));
  }

  /** Current main with each commit on top, in order. One that conflicts is left out and named, and what builds on it waits; the rest go on. */
  async build(batch: number, cars: readonly Readonly<{ task: string; sha: string; needs?: readonly string[] }>[]): Promise<Built> {
    const base = await this.fetchMain();
    const path = this.batchTree(batch);
    await this.fresh(path, base);
    const landed: Record<string, string | null> = {};
    const conflicts: { task: string; files: string[] }[] = [];
    const waits: string[] = [];
    for (const car of cars) {
      // Without the change it builds on it cannot be judged, and must not land.
      if ((car.needs ?? []).some((n) => waits.includes(n) || conflicts.some((c) => c.task === n))) {
        waits.push(car.task);
        continue;
      }
      const before = await this.git(path, "rev-parse", "HEAD"), picked = await this.pick(path, car.sha);
      if (picked !== true) {
        conflicts.push({ task: car.task, files: picked });
        continue;
      }
      // One that adds nothing is on main already, and has no commit here, or one before it in this batch brought the same, and that commit is its own too.
      const now = await this.git(path, "rev-parse", "HEAD"), own = now !== before ? now : await this.broughtBy([base, ...Object.values(landed).filter((c) => c !== null)], car.sha);
      landed[car.task] = own === base ? null : own;
    }
    const head = await this.git(path, "rev-parse", "HEAD");
    await this.git(path, "update-ref", `refs/harness/batch/${batch}`, head);
    return { base, head, landed, conflicts, waits };
  }

  /** The first of these commits, each built on the one before it, that holds what this one changes. */
  private async broughtBy(line: readonly string[], sha: string): Promise<string | null> {
    for (const on of line) {
      const put = await this.onto(on, sha);
      if ("head" in put && (await this.treeOf(put.head)) === (await this.treeOf(on))) return on;
    }
    return null;
  }

  /** Gives the repo's own folder the files it lacks, and changes none that is there. A second machine's copy was made for its worktrees
      alone, so it held nothing itself, and tests that look at the primary checkout failed there and nowhere else. What it lacks still. */
  async fillOwn(waitMs = 60_000): Promise<string[]> {
    const { repo } = this.project, head = await this.raw(repo, ["ls-tree", "--name-only", "HEAD"]);
    if (head.code !== 0) return [];
    const lacks = (): string[] => lines(head.stdout).filter((n) => !existsSync(join(repo, n)));
    for (const until = Date.now() + waitMs; lacks().length > 0 && Date.now() < until; ) {
      // Several runs may find it empty at once. Git lets one of them make the list of files, and what another has just written is left as it is.
      if (!existsSync(join(repo, ".git", "index"))) await this.raw(repo, ["read-tree", "HEAD"]);
      await this.raw(repo, ["checkout-index", "--all", "--quiet"]);
      if (lacks().length > 0) await new Promise((r) => setTimeout(r, 500));
    }
    return lacks();
  }

  /** Main as it was last fetched. */
  upstreamNow(): Promise<string> {
    return this.git(this.project.repo, "rev-parse", this.upstream);
  }

  /** A commit put on another as the land queue would, without touching any worktree: the commit it makes, or the files that clash. */
  async onto(on: string, sha: string): Promise<Readonly<{ head: string } | { files: readonly string[] }>> {
    const ran = await this.raw(this.project.repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", `--merge-base=${sha}^`, on, sha]);
    if (ran.code === 1) return { files: lines(ran.stdout).slice(1) };
    if (ran.code !== 0) throw new GitError(`git merge-tree: ${ran.out.trim().slice(-500)}`);
    return { head: await this.git(this.project.repo, "commit-tree", lines(ran.stdout)[0], "-p", on, "-m", `${sha.slice(0, 12)} on ${on.slice(0, 12)}`) };
  }

  batchTree(batch: number): string {
    return join(this.trees, `batch-${batch}`);
  }

  async at(name: string, sha: string): Promise<string> {
    const path = join(this.trees, name);
    await this.fresh(path, sha);
    return path;
  }

  /** Gives a worktree these files as a commit has them, and takes away those it does not have. The commit it makes of that, which no branch holds. */
  async bring(path: string, sha: string, files: readonly string[]): Promise<string> {
    const there = new Set(await this.list(sha)), some = files.filter((f) => there.has(f)), gone = files.filter((f) => !there.has(f));
    // What goes away goes first: a folder may stand where a file stood.
    if (gone.length > 0) await this.git(path, "--literal-pathspecs", "rm", "--quiet", "--ignore-unmatch", "--", ...gone);
    if (some.length > 0) await this.git(path, "--literal-pathspecs", "checkout", "--quiet", sha, "--", ...some);
    const head = await this.git(path, "commit-tree", await this.git(path, "write-tree"), "-p", "HEAD", "-m", `the tests of ${sha.slice(0, 12)} without its change`);
    await this.git(path, "reset", "--quiet", "--soft", head);
    return head;
  }

  /** Gives a worktree these files as a commit has them, staged too. One the commit does not have goes away. */
  async put(path: string, sha: string, files: readonly string[]): Promise<void> {
    const there = new Set(lines(await this.git(path, "--literal-pathspecs", "ls-tree", "-r", "--name-only", sha, "--", ...files))), some = files.filter((f) => there.has(f)), gone = files.filter((f) => !there.has(f));
    if (some.length > 0) await this.git(path, "--literal-pathspecs", "checkout", "--quiet", sha, "--", ...some);
    if (gone.length > 0) await this.git(path, "--literal-pathspecs", "rm", "--quiet", "--force", "--ignore-unmatch", "--", ...gone);
    gone.forEach((f) => rmSync(join(path, f), { force: true }));
  }

  /** Stages these files. Those of them that are now other than in the worktree's commit. */
  async stage(path: string, files: readonly string[]): Promise<string[]> {
    const there = files.filter((f) => existsSync(join(path, f)));
    if (there.length > 0) await this.git(path, "add", "--force", "--", ...there.map(literal));
    return lines(await this.git(path, "--literal-pathspecs", "diff", "--cached", "--name-only", "--no-renames", "HEAD", "--", ...files));
  }

  /** What is staged in a worktree, as one commit on what it stands on. */
  async commit(path: string, message: string): Promise<string> {
    await this.git(path, "commit", "--quiet", "--no-verify", "-m", message);
    return this.git(path, "rev-parse", "HEAD");
  }

  /** The same, put into the commit the worktree stands on. */
  async amend(path: string): Promise<string> {
    await this.git(path, "commit", "--quiet", "--no-verify", "--amend", "--no-edit");
    return this.git(path, "rev-parse", "HEAD");
  }

  /** The commit a batch ends in, once more was put on top of it. */
  async headOf(batch: number, head: string): Promise<void> {
    await this.git(this.project.repo, "update-ref", `refs/harness/batch/${batch}`, head);
  }

  /** What a task's worktree holds now as a commit on its base, which nothing keeps: its sealed work with the written files beside it. */
  async dressed(task: string, base: string): Promise<string> {
    return this.staged(this.tree(task), base, `${task} with its lists`);
  }

  /** What a worktree has staged, as a commit on this one that nothing keeps. */
  async staged(path: string, on: string, message: string): Promise<string> {
    return this.git(path, "commit-tree", await this.git(path, "write-tree"), "-p", on, "-m", message);
  }

  /** Clears away the worktrees whose name begins so, which a run that was cut off left behind. Only for the start, when none is in use. */
  async sweep(prefix: string): Promise<void> {
    for (const name of readdirSync(this.trees).filter((n) => n.startsWith(prefix))) await this.clear(join(this.trees, name));
    await this.listing(() => this.git(this.project.repo, "worktree", "prune"));
  }

  /** Saves a file of Hamlet's own as an agent's work is saved, in a worktree of its own, so that a computer that refuses it says so before an
      agent has worked for nothing. What refused it, or null. */
  async cannotSave(): Promise<string | null> {
    // A name that nobody can have taken, by a link that leads elsewhere either.
    const path = join(this.trees, "trial-save"), { repo } = this.project, file = `trial [save] ${randomUUID()}.txt`, ref = "refs/harness/trial-save";
    try {
      const had = await this.raw(repo, ["rev-parse", "--verify", "--quiet", `${this.upstream}^{commit}`]), at = had.code === 0 ? had.stdout.trim() : await this.fetchMain();
      await this.fresh(path, at);
      writeFileSync(join(path, file), "Hamlet tries whether it can save work here.\n", { flag: "wx" });
      await this.addAll(path);
      // The project may ignore such a file, and then nothing was tried yet.
      await this.stage(path, [file]);
      await this.sealAt(path, at, "a trial", ref);
      // No part of saving, so what goes wrong here refuses no work.
      await this.git(repo, "update-ref", "-d", ref).catch((error) => console.error("the commit of the trial save:", error));
      return null;
    } catch (error) {
      return (error as Error).message;
    } finally {
      await this.clear(path).catch((error) => console.error("the worktree of the trial save:", error));
    }
  }

  async drop(path: string): Promise<void> {
    if (existsSync(path)) await this.clear(path);
  }

  /** Never forced. "moved" when someone else landed first; a push that already went through reads as pushed. `wanted` is asked at the
      last moment, once it is known that this has not gone through before. */
  async push(head: string, wanted: () => boolean = () => true): Promise<"pushed" | "moved" | "unwanted"> {
    const { repo, remote, main } = this.project;
    // A fetch can fail where the remote still answers, as on a lock. When main there is this very commit, that says enough.
    const look = (): Promise<string> => this.fetchMain().catch(async (error) => { if ((await this.there()) === head) return head; throw error; });
    const now = await look();
    if ((await this.raw(repo, ["merge-base", "--is-ancestor", head, now])).code === 0) return "pushed";
    if ((await this.raw(repo, ["merge-base", "--is-ancestor", now, head])).code !== 0) return "moved";
    if (!wanted()) return "unwanted";
    const ran = await this.raw(repo, ["push", "--quiet", remote, `${head}:refs/heads/${main}`]);
    if (ran.code === 0) return "pushed";
    // The remote may have taken it and only the answer was lost. Then it is ours that moved main.
    const after = await look();
    if (after !== now) return (await this.raw(repo, ["merge-base", "--is-ancestor", head, after])).code === 0 ? "pushed" : "moved";
    throw new GitError(`the push was refused: ${ran.out.trim().slice(-1500)}`);
  }

  /** The tree of `on` with these commits taken out again, the newest first, or the files where later work stands in the way. No worktree is touched. */
  async without(on: string, commits: readonly string[]): Promise<Readonly<{ tree: string } | { files: readonly string[] }>> {
    let tree = "", at = on;
    for (const sha of commits) {
      const ran = await this.raw(this.project.repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", `--merge-base=${sha}`, at, `${sha}^`]);
      if (ran.code === 1) return { files: lines(ran.stdout).slice(1) };
      if (ran.code !== 0) throw new GitError(`git merge-tree: ${ran.out.trim().slice(-500)}`);
      tree = lines(ran.stdout)[0];
      at = await this.git(this.project.repo, "commit-tree", tree, "-p", at, "-m", `without ${sha.slice(0, 12)}`);
    }
    return { tree };
  }

  /** Takes these commits out of main as one, the newest first. Null when later work stands in the way. `mark` lets a restart see
      that it already did, and `notes` tell a later rollback of their batches what is gone. */
  async takeOut(mark: string, commits: readonly string[], why: string, notes: readonly string[], more: (sha: string) => Promise<string> = async (sha) => sha): Promise<string | null> {
    for (let tries = 0; tries < 5; tries += 1) {
      const now = await this.fetchMain(), done = await this.git(this.project.repo, "log", "--format=%H", "--fixed-strings", `--grep=${mark}`, `${commits.at(-1)}..${now}`);
      if (done !== "") return lines(done)[0];
      const left = await this.without(now, commits);
      if ("files" in left) return null;
      const sha = await this.git(this.project.repo, "commit-tree", left.tree, "-p", now, "-m", `Undo ${commits.length === 1 ? "one change" : `${commits.length} changes`}\n\n${why}\n\n${[mark, ...notes].join("\n")}`).then(more);
      if ((await this.push(sha)) === "pushed") return sha;
    }
    throw new GitError("main kept moving while a change was taken out");
  }

  /** Takes commits of a landed batch back out of main, all of them or only some, and before them those of later batches `on` top. Its trailer lets a restart see that it already did. */
  async revert(batch: number, base: string, head: string, why: string, only?: readonly string[], more: (path: string) => Promise<unknown> = async () => {}, on: Readonly<{ commits: readonly string[]; notes: readonly string[] }> = { commits: [], notes: [] }): Promise<string> {
    // Nothing of it is left on main.
    if (only?.length === 0) return this.fetchMain();
    const trailer = `Harness-Revert: batch ${batch} ${head}${only ? ` ${only.map((c) => c.slice(0, 12)).join(" ")}` : " whole"}`;
    for (let tries = 0; tries < 5; tries += 1) {
      const now = await this.fetchMain();
      const done = await this.git(this.project.repo, "log", "--format=%H", "--fixed-strings", `--grep=${trailer}`, `${head}..${now}`);
      if (done !== "") return lines(done)[0];
      // A commit of lists is not taken out: a later batch wrote them again, so it would conflict. `more` writes them for what is left.
      // Part of the batch may have come out before. Taking that out again would put it back or conflict.
      const parts = lines(await this.git(this.project.repo, "log", "--format=%B", "--fixed-strings", `--grep=Harness-Revert: batch ${batch} ${head} `, `${head}..${now}`));
      const gone = parts.filter((l) => l.startsWith(`Harness-Revert: batch ${batch} ${head} `)).flatMap((l) => l.split(" ").slice(4));
      const left = (only ? [...only].reverse() : lines(await this.git(this.project.repo, "rev-list", "--invert-grep", `--grep=^${LISTS_MARK}: `, `${base}..${head}`))).filter((c) => !gone.includes(c.slice(0, 12)));
      if (left.length === 0) return now;
      const path = await this.at(`revert-${batch}`, now);
      await this.git(path, "revert", "--no-commit", ...on.commits, ...left);
      await more(path);
      await this.git(path, "commit", "--quiet", "-m", `Revert ${only ? "part of " : ""}batch ${batch}\n\n${why}\n\n${[trailer, ...on.notes].join("\n")}`);
      const sha = await this.git(path, "rev-parse", "HEAD");
      const pushed = await this.push(sha);
      await this.drop(path);
      if (pushed === "pushed") return sha;
    }
    throw new GitError("main kept moving while reverting");
  }

  async diff(from: string, to: string): Promise<FileDiff[]> {
    const files = this.files(await this.git(this.project.repo, "diff", "--no-color", "--no-ext-diff", "--no-renames", from, to));
    const runs = await this.runsTests(to, files.map((f) => f.path).filter(isTest));
    return files.map((f) => (runs(f.path) ? { ...f, runs: true } : f));
  }

  /** Which of these test files the app may run: code that is no test holds their name in a quoted text, or a test file that the app may run
      does. That of another file with the same name is enough to say yes. All of them, when it could not be found out. One that is loaded by a pattern
      alone, or only from beside it in a `__tests__` folder, is not found. */
  private async runsTests(sha: string, tests: readonly string[]): Promise<(path: string) => boolean> {
    // What stands outside a folder of tests can only name what is in it with the folder.
    const named = (path: string): string => (/(?:^|\/)(__tests__\/.*)$/.exec(path)?.[1] ?? basename(path)).replace(/\.\w+$/, "").replace(/\/index$/, "");
    // The longest name first, or one that begins another would be found in its place.
    const holders = new Map<string, string[]>();
    for (let ask = [...tests]; ask.length > 0; ask = [...new Set(ask.flatMap((t) => holders.get(t)!))].filter((p) => isTest(p) && !holders.has(p))) {
      const ran = await this.raw(this.project.repo, ["grep", "-I", "-o", "-P", "-e", `(?:${[...new Set(ask.map(named))].sort((a, b) => b.length - a.length).map((n) => n.replace(/[^\w/-]/g, "\\$&")).join("|")})(?=[^"'\x60]*["'\x60])`, sha, "--", ...CODE]);
      if (ran.code !== 0 && ran.code !== 1) {
        console.error("which tests the app runs could not be found out:", ran.out.trim().slice(-500));
        return () => true;
      }
      const found = [...new Set(lines(ran.stdout))].map((l) => l.slice(sha.length + 1)).map((l) => [l.slice(0, l.lastIndexOf(":")), l.slice(l.lastIndexOf(":") + 1)]);
      ask.forEach((t) => holders.set(t, found.filter(([path, name]) => name === named(t) && path !== t).map(([path]) => path)));
    }
    const runs = new Set<string>();
    for (let was = -1; was !== runs.size; ) {
      was = runs.size;
      holders.forEach((by, t) => { if (by.some((p) => !isTest(p) || runs.has(p))) runs.add(t); });
    }
    return (path) => runs.has(path);
  }

  /** Whether a component's change stays inside its scripts, so nothing it is drawn from has changed. A file that is new or gone is
      never that, and neither is one whose scripts now bring in another drawn file: that one is new on this page. */
  async scriptOnly(from: string, to: string, path: string): Promise<boolean> {
    if (!/\.(?:vue|svelte)$/.test(path)) return false;
    const at = await Promise.all([from, to].map((sha) => this.raw(this.project.repo, ["show", `${sha}:${path}`])));
    const [was, is] = at.map((r) => r.out.replace(/^<script\b[\s\S]*?^<\/script>/gm, "<script>"));
    const drawn = at.map((r) => new Set((r.out.match(/["'`][^"'`\n]*\.(?:vue|svelte|css|scss|less|svg|png|jpe?g|gif|webp|html)(?:\?[^"'`\n]*)?["'`]/g) ?? []).map((f) => f.slice(1, -1))));
    return at.every((r) => r.code === 0) && was === is && [...drawn[1]].every((f) => drawn[0].has(f));
  }

  /** Those of these new components that no page loads yet: no code outside them and their tests holds their name, which an import of
      them must. Another file that holds it, even in a comment, or code that loads components by a pattern, is enough to say no. */
  async unmounted(from: string, to: string, paths: readonly string[]): Promise<ReadonlySet<string>> {
    const at = (sha: string, path: string): Promise<boolean> => this.text(sha, path).then((t) => t !== null);
    const fresh = (await Promise.all(paths.filter((p) => /\.(?:vue|svelte)$/.test(p)).map(async (p) => ({ p, was: await at(from, p), is: await at(to, p) })))).filter((f) => !f.was && f.is).map((f) => f.p);
    if (fresh.length === 0) return new Set();
    const holds = async (...find: string[]): Promise<string[]> => {
      const ran = await this.raw(this.project.repo, ["grep", "-l", ...find, to, "--", ...CODE]);
      if (ran.code > 1) throw new GitError(`git grep (exit ${ran.code}): ${ran.out.trim().slice(-500)}`);
      return lines(ran.out).map((l) => l.slice(to.length + 1)).filter((p) => !isTest(p));
    };
    if ((await holds("-P", "-e", `import\\.meta\\.glob(?:Eager)?\\((?!\\s*["'][^"']*\\.(?:md|json)["'])|require\\.context\\(|import\\((?:\\s*/\\*.*?\\*/)?\\s*\x60`)).length > 0) return new Set();
    const named = await Promise.all(fresh.map(async (path) => ({ path, by: await holds("-F", "-e", basename(path).replace(/\.\w+$/, "")) })));
    let left = named;
    for (;;) {
      const next = left.filter((f) => f.by.every((b) => left.some((l) => l.path === b)));
      if (next.length === left.length) return new Set(left.map((f) => f.path));
      left = next;
    }
  }

  /** Whether a change to these files leaves what they draw as it was: components by their scripts
      alone or because no page has them yet, plain scripts by what they do. */
  async drawsTheSame(from: string, to: string, paths: readonly string[]): Promise<boolean> {
    const at = async (sha: string, path: string): Promise<string | null> => {
      const { code, out } = await this.raw(this.project.repo, ["show", `${sha}:${path}`]);
      return code === 0 ? out : null;
    };
    const scripts = await Promise.all(paths.filter(isScript).map(async (path) => ({ path, was: await at(from, path), is: await at(to, path) })));
    const unmounted = await this.unmounted(from, to, paths);
    const others = await Promise.all(paths.filter((p) => !isScript(p)).map(async (p) => unmounted.has(p) || (await this.scriptOnly(from, to, p))));
    return others.every(Boolean) && showsTheSame(scripts, (path) => this.project.preview?.steers.includes(path) ?? false);
  }

  /** A task's worktree on current main with another branch's whole change in it, conflicts left marked. */
  async adopt(task: string, ref: string): Promise<void> {
    const { repo, remote } = this.project;
    const mine = `refs/harness/taken/${slug(task)}`;
    await this.git(repo, "fetch", "--quiet", remote, `+${ref}:${mine}`);
    await this.close(task);
    const { path } = await this.open(task, []);
    const ran = await this.raw(path, ["merge", "--squash", "--no-commit", mine]);
    if (ran.code !== 0 && lines(await this.git(path, "diff", "--name-only", "--diff-filter=U")).length === 0) throw new GitError(`git merge --squash ${ref}: ${ran.out.trim().slice(-1500)}`);
    await this.addAll(path);
  }

  /** What a commit says of itself, or all of them after `from` up to it, oldest first. */
  async message(sha: string, from?: string): Promise<string> {
    return this.git(this.project.repo, "log", "--reverse", "--format=%B", ...(from ? [`${from}..${sha}`] : ["-1", sha]));
  }

  /** The whole change from one commit to a later one, as a single commit. */
  async joined(from: string, sha: string): Promise<string> {
    const { repo } = this.project;
    if ((await this.raw(repo, ["merge-base", "--is-ancestor", from, sha])).code !== 0) throw new Refused([`${sha.slice(0, 12)} was not built on ${from.slice(0, 12)}`]);
    return this.git(repo, "commit-tree", await this.treeOf(sha), "-p", from, "-m", `${from.slice(0, 12)} to ${sha.slice(0, 12)}`);
  }

  /** The files a commit changes against the main it was built on. */
  async changed(sha: string): Promise<string[]> {
    return lines(await this.git(this.project.repo, "diff", "--name-only", "--no-renames", await this.before(sha), sha));
  }

  /** The commit of main that this one was built on, or itself once it has landed. */
  before(sha: string): Promise<string> {
    return this.git(this.project.repo, "merge-base", this.upstream, sha);
  }

  /** What a file held at a commit, or null when it was not there. */
  async text(sha: string, path: string): Promise<string | null> {
    return (await this.git(this.project.repo, "ls-tree", "--name-only", sha, "--", path)) === "" ? null : this.git(this.project.repo, "show", `${sha}:${path}`);
  }

  /** Every file a commit holds. */
  async list(sha: string): Promise<string[]> {
    return lines(await this.git(this.project.repo, "ls-tree", "-r", "--name-only", sha));
  }

  listMain(): Promise<string[]> {
    return this.list(this.upstream);
  }

  private defined: { sha: string; names: Promise<ReadonlyMap<string, string>>; again?: number } | null = null;
  /** The one file on main that each function, class or type is defined in, in whatever language it is written. One that several files define says nothing, but
      what is there for tests only does not count beside the real one. The same map is given while nothing in it has changed. When main cannot be read, the last one
      counts, and it is tried again after a while. */
  async definesMain(): Promise<ReadonlyMap<string, string>> {
    const sha = await this.upstreamNow();
    if (this.defined?.sha === sha && !(this.defined.again! <= Date.now())) return this.defined.names;
    const before = this.defined?.names, mine: NonNullable<Repo["defined"]> = { sha, names: null as never }, names = this.definedIn(sha).catch((error: Error) => (console.error("the functions on main could not be looked up:", error.message), (mine.again = Date.now() + DEFINES_AGAIN_MS), null))
      .then(async (now) => { const was = (await before) ?? new Map<string, string>(); return now === null || (was.size === now.size && [...now].every(([n, f]) => was.get(n) === f)) ? was : now; });
    return (this.defined = Object.assign(mine, { names })).names;
  }

  private async definedIn(sha: string): Promise<ReadonlyMap<string, string>> {
    // In brackets, since git searches the rest of a file again for each pattern of a plain list. And what the owner set for their own searches does not count here.
    const ran = await this.raw(this.project.repo, ["grep", "--no-line-number", "--no-column", "--no-color", "-I", "-i", "-E", "-z", "(", ...DEFINES.flatMap((d) => ["-e", d]), ")", sha, "--", ".", ...NO_CODE], AbortSignal.timeout(DEFINES_MS));
    if (ran.stopped) throw new GitError(`git grep took over ${DEFINES_MS / 1000} seconds`);
    if (ran.code !== 0 && ran.code !== 1) throw new GitError(`git grep: ${ran.out.trim().slice(-500)}`);
    const found = new Map<string, Set<string>>(), names = new Map<string, string>();
    for (const l of lines(ran.stdout)) {
      const [at, text = ""] = l.split("\0"), name = DEFINED.map((d) => d.exec(text)?.[1]).find(Boolean);
      if (name && !NO_NAME.has(name)) (found.get(name) ?? found.set(name, new Set()).get(name)!).add(at.slice(sha.length + 1));
    }
    for (const [name, all] of found) { const real = [...all].filter((f) => !isTest(f) && !/(?:^|\/)(?:tests?|spec|fixtures|mocks?)\//.test(f)), files = real.length > 0 ? real : [...all]; if (files.length === 1) names.set(name, files[0]); }
    return names;
  }

  /** The first line of each file on main that holds these exact words, in any case. */
  async grepMain(words: string): Promise<Readonly<{ path: string; line: string; text: string }>[]> {
    const ran = await this.raw(this.project.repo, ["grep", "-I", "-i", "-n", "-F", "-z", "--max-count=1", "-e", words, this.upstream]);
    // 1 means nothing matched.
    if (ran.code !== 0 && ran.code !== 1) throw new GitError(`git grep: ${ran.out.trim().slice(-500)}`);
    return lines(ran.stdout).flatMap((l) => {
      const [path, line, text] = l.split("\0");
      return text === undefined ? [] : [{ path: path.slice(this.upstream.length + 1), line, text }];
    });
  }

  /** The commit that others make on top of one, in order, or null when they do not fit there. No worktree is made. */
  async stacked(sha: string, on: readonly string[]): Promise<string | null> {
    let head = sha;
    for (const commit of on) {
      const put = await this.onto(head, commit);
      if (!("head" in put)) return null;
      head = put.head;
    }
    return head;
  }

  /** A worktree at a commit with others on top, in order. Its head is null when they do not fit there. */
  async stack(name: string, sha: string, on: readonly string[]): Promise<Readonly<{ path: string; head: string | null }>> {
    const path = await this.at(name, sha);
    for (const commit of on) if ((await this.pick(path, commit)) !== true) return { path, head: null };
    return { path, head: await this.git(path, "rev-parse", "HEAD") };
  }

  /** Every file on main as it is now. */
  async onMain(): Promise<string[]> {
    await this.fetchMain();
    return this.list(this.upstream);
  }

  /** One file as main has it now, whole and by its exact path. */
  onUpstream(path: string): Promise<string> {
    return this.git(this.project.repo, "show", `${this.upstream}:${path}`);
  }

  /** The files in which a commit no longer fits on main as it was last fetched, found as the land queue would: `needs`, the
     work it builds on that has not landed, goes on first, and then only what the commit itself changed. The queue fetches
     main at every step, and a fetch here could meet one of its own. */
  async clashes(sha: string, needs: readonly string[] = []): Promise<readonly string[]> {
    let on = await this.upstreamNow();
    for (const commit of [...needs, sha]) {
      const put = await this.onto(on, commit);
      if ("files" in put) return commit === sha ? put.files : this.torn(sha);
      on = put.head;
    }
    return [];
  }

  /** The same with the commit's whole history, for when what it builds on does not fit itself: that may hide a clash of its own. */
  private async torn(sha: string): Promise<readonly string[]> {
    const ran = await this.raw(this.project.repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", this.upstream, sha]);
    if (ran.code > 1) throw new GitError(`git merge-tree: ${ran.out.trim().slice(-500)}`);
    return ran.code === 0 ? [] : lines(ran.stdout).slice(1);
  }

  /** One file as main has it. A path that main does not have is matched by its end, when only one file fits. */
  async doc(asked: string): Promise<Readonly<{ path: string; text: string }>> {
    const { repo } = this.project;
    const all = await this.list(this.upstream);
    const ends = all.filter((p) => p === asked || p.endsWith(`/${asked}`));
    const path = all.includes(asked) ? asked : ends.length === 1 ? ends[0] : null;
    if (path === null || asked === "") throw new Refused([ends.length > 1 ? `${ends.length} files on main are called ${asked}: ${ends.slice(0, 5).join(", ")}` : `${asked} is not on main. It may be part of a change that has not landed.`]);
    const text = await this.git(repo, "show", `${this.upstream}:${path}`);
    if (text.includes("\0")) throw new Refused([`${path} is not a text file`]);
    return { path, text: text.slice(0, 2_000_000) };
  }

  /** Puts a commit on a branch of its own. Never forced, and never main. */
  async publish(sha: string, branch: string): Promise<void> {
    if (branch === this.project.main) throw new GitError("main is landed on, never published to");
    await this.git(this.project.repo, "push", "--quiet", this.project.remote, `${sha}:refs/heads/${branch}`);
  }

  /** What an agent has changed so far, new files included, without touching its worktree's index. */
  async live(task: string): Promise<FileDiff[]> {
    const path = this.tree(task);
    if (!existsSync(join(path, ".git"))) return [];
    const base = await this.git(path, "rev-parse", `refs/harness/base/${slug(task)}`);
    const known = await this.git(path, "diff", "--no-color", "--no-ext-diff", "--no-renames", base);
    const kept = new Set(await this.standIns(path)), fresh = lines(await this.git(path, "ls-files", "--others", "--exclude-standard")).filter((f) => !kept.has(f));
    const added = await Promise.all(fresh.map((f) => this.raw(path, ["diff", "--no-color", "--no-index", "--", "/dev/null", f])));
    return this.files([known, ...added.map((a) => a.out.trimEnd())].filter((p) => p !== "").join("\n"));
  }

  /** A patch, split into its files. */
  files(text: string): FileDiff[] {
    return text === "" ? [] : text.split(/^(?=diff --git )/m).map((patch) => {
      const body = patch.split("\n");
      const name = body.find((l) => l.startsWith("+++ b/"))?.slice(6) ?? body.find((l) => l.startsWith("--- a/"))?.slice(6) ?? body[0].replace(/^diff --git a\/(.*) b\/.*$/, "$1");
      const count = (mark: string): number => body.filter((l) => l.startsWith(mark) && !l.startsWith(mark.repeat(3))).length;
      return { path: name, added: count("+"), removed: count("-"), patch };
    });
  }

  /** What a task has made of the files `shows` picks, as one short id. Work that others landed, and a move to a newer main, change nothing in it. */
  async drawn(task: string, tree: string, shows: (path: string) => boolean): Promise<string> {
    const out = await this.git(this.project.repo, "-c", "core.quotepath=off", "diff-tree", "-r", "--no-renames", `refs/harness/base/${slug(task)}^{tree}`, tree);
    const files = lines(out).map((l) => l.split("\t")).filter(([, path]) => shows(path)).map(([about, path]) => `${path} ${about.split(" ")[3]}`);
    return createHash("sha1").update(files.join("\n")).digest("hex");
  }

  treeOf(sha: string): Promise<string> {
    return this.git(this.project.repo, "rev-parse", `${sha}^{tree}`);
  }
}
