// Checks: each command's result is kept against the exact code it ran on, so the same code is never tested twice.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Bench, type Added } from "./bench.ts";
import { reachedFrom } from "./blame.ts";
import type { Ran } from "./exec.ts";
import { waiting } from "./clock.ts";
import { Away, firstRoom, type Place } from "./far.ts";
import { aloneCommand, countedOf, failedFiles, jev, kept as keptOf, MOST, namedFailed, passedAlone, redPart, starved, SURE, wrappersOf, type Alone, type Judge } from "./flaky.ts";
import { Lists } from "./lists.ts";
import type { Project } from "./project.ts";
import type { Repo } from "./repo.ts";
import { testCommand } from "./proofs.ts";
import type { Store } from "./store.ts";
import { fileTimes, KEPT_TIMES, limitsIn, over, type Slow } from "./times.ts";
import { widthOf, type Enter, type Landing } from "./zone.ts";

/** `unfinished` is neither pass nor fail: the machine, not the code, stopped it. It is never kept. `spoiled` marks a run the machine upset, also when it passed in the end. */
export type Checked = Readonly<{ command: string; state: "ok" | "red" | "unfinished"; output: string; reused: boolean; spoiled?: true;
  /** It is `unfinished` for a reason that passes by itself: it was stopped, or the machine left it no room to run. */
  cut?: true }>;

/** A check that gave no verdict, as the error that ends a move. `passes` when only its moment was bad: a setup that fails, a run that
    needs too much memory or a check that cannot judge does the same the next time. */
export class NoVerdict extends Error {
  readonly passes: boolean;
  constructor(r: Checked) {
    super(`"${r.command}" did not finish: ${tail(r.output, 10)}`);
    this.passes = r.cut === true;
  }
}

/** The exit code of a check that could not do its work: "try again later" in sysexits.h. */
const NO_VERDICT = 75;

/** How many failed runs are kept. */
const REDS = 1_000;

/** `noRoom` when it never began. */
export type Once = Readonly<{ passed: boolean | null; out: string; noRoom?: true; /** How long the command itself ran. */ ms?: number; /** The machine it ran on. */ on?: string }>;

/** A run that could not be made is no verdict. One a second machine lost is made again here instead. */
const cutShort = (error: Error): Ran => {
  if (error instanceof Away) throw error;
  return { code: null, out: error.message, stdout: "", ms: 0, stopped: true };
};

export class Checks {
  private readonly store: Store;
  private readonly repo: Repo;
  private readonly project: Project;

  private readonly judge: Judge;
  private readonly here: Place;
  private readonly far: readonly Place[];
  /** Writes the files that a script of the project makes. */
  readonly lists: Lists;

  /** `enter` waits until this machine has room for a run. `far` are other machines that may run a task's own checks. */
  constructor(store: Store, repo: Repo, judge: Judge = jev, enter: Enter = async () => () => {}, far: readonly Place[] = []) {
    const bench = new Bench(repo);
    this.judge = judge;
    this.here = { name: "here", enter, takes: () => true, setUp: bench.setUp.bind(bench), run: (command, path, _sha, signal, record) => bench.fenced(command, path, signal, record) };
    this.far = far;
    this.store = store;
    this.repo = repo;
    this.project = repo.project;
    this.lists = new Lists(repo, (command, path, signal) => bench.fenced(command, path, signal), (type, ref, data) => void store.event(type, ref, data));
  }

  /** `record` is a folder where Node leaves what each run loaded. Runs each command on the commit checked out at `path`, one after another, so one batch never crowds the machine. `landing` goes before every other run, and a check of what has landed right after that. */
  async all(path: string, sha: string, commands: readonly string[], signal: AbortSignal, fresh = false, record?: string, landing: Landing = true): Promise<Checked[]> {
    const tree = await this.repo.treeOf(sha);
    const results: Checked[] = [];
    for (const command of [...new Set(commands)]) results.push(await this.one(path, sha, tree, command, signal, landing, fresh, record));
    return results;
  }

  /** What these commands gave before on exactly this code, or null when any of them has not run on it. */
  async kept(sha: string, commands: readonly string[]): Promise<Checked[] | null> {
    const tree = await this.repo.treeOf(sha);
    const rows = commands.map((command) => ({ command, row: this.store.one("select ok, output from results where tree = ? and command = ?", tree, command) }));
    return rows.some((r) => r.row === undefined) ? null : rows.map(({ command, row }) => ({ command, state: row!.ok ? "ok" : "red", output: row!.output, reused: true }));
  }

  /** Checks of what lands that may go side by side, `most` at once. Each still waits for room, and every one of them runs. */
  async beside(path: string, sha: string, commands: readonly string[], most: number, signal: AbortSignal): Promise<Checked[]> {
    const left = [...new Set(commands)];
    const lane = async (): Promise<Checked[]> => {
      const command = left.shift();
      return command === undefined ? [] : [...(await this.all(path, sha, [command], signal)), ...(await lane())];
    };
    return (await Promise.all(Array.from({ length: Math.min(most, left.length) }, lane))).flat();
  }

  /** A task's own checks while it is built. Only here may a failure be judged flaky: what lands has really passed. */
  async whileBuilding(path: string, sha: string, commands: readonly string[], signal: AbortSignal): Promise<Checked[]> {
    const tree = await this.repo.treeOf(sha);
    const results: Checked[] = [];
    for (const command of [...new Set(commands)]) results.push(await this.one(path, sha, tree, command, signal, false, false, undefined, true));
    return results;
  }

  private async one(path: string, sha: string, tree: string, command: string, signal: AbortSignal, landing: Landing, fresh: boolean, record?: string, judged = false, far = judged ? this.far.filter((p) => p.takes(command)) : []): Promise<Checked> {
    const kept = fresh ? undefined : this.store.one("select ok, output from results where tree = ? and command = ?", tree, command);
    if (kept) return { command, state: kept.ok ? "ok" : "red", output: kept.output, reused: true };
    // Its time starts once there is room, so waiting costs it nothing.
    const room = await waiting(signal, () => firstRoom([...far, this.here], widthOf(command, this.project.room), landing, signal, command, basename(path)));
    if (room === null) return { command, state: "unfinished", output: "it was stopped while it waited for room on this machine", reused: false, cut: true };
    const { place, leave } = room;
    let spoiled: boolean | null = null;
    try {
      const got = await this.now(place, path, sha, tree, command, signal, record, judged);
      // One that was stopped on purpose says nothing about the machine.
      if (!signal.aborted) spoiled = got.spoiled === true || got.state === "unfinished";
      if (place !== this.here) this.store.event("far.ran", command, { on: place.name, state: got.state });
      return got;
    } catch (error) {
      if (!(error instanceof Away)) throw error;
      this.store.event("far.failed", command, { on: place.name, why: error.message });
    } finally {
      leave(spoiled);
    }
    return this.one(path, sha, tree, command, signal, landing, fresh, record, judged, []);
  }

  private async now(place: Place, path: string, sha: string, tree: string, command: string, signal: AbortSignal, record: string | undefined, judged: boolean): Promise<Checked> {
    const late = AbortSignal.any([signal, AbortSignal.timeout(this.project.checkMinutes * 60_000)]);
    const setup = await place.setUp(path, late);
    if (setup !== null) return { command, state: "unfinished", output: setup, reused: false };
    const began = this.store.now();
    const go = (): Promise<Ran> => place.run(command, path, sha, late, record).catch(cutShort);
    let ran = await go();
    // The shell's own words for a program that is not there, which is mostly a package folder that was emptied. The setup is
    // made again first, so that a gap in the worktree is not kept as a verdict on the code.
    if (ran.code === 127) {
      const again = await place.setUp(path, late, true);
      if (again !== null) return { command, state: "unfinished", output: again, reused: false };
      ran = await go();
    }
    // The run says nothing about the code, so it is made once more, and is no verdict when that one is starved too.
    const hungry = ran.code !== 0 && starved(ran.out);
    if (hungry) {
      this.store.event("check.starved", command, { tree, red: this.keepRed(command, tree, ran) });
      ran = await go();
      if (ran.code !== 0 && starved(ran.out)) return { command, state: "unfinished", output: ran.out.slice(-4000), reused: false, cut: true };
    }
    const noted = [...ran.out.matchAll(/^noted: (.+)$/gm)].map((m) => m[1]);
    if (noted.length > 0) this.store.event("check.noted", command, { tree, noted });
    // What it calls broken stays on the page until a run of it finds nothing broken.
    if (!ran.stopped && ran.code !== null) {
      const broken = [...ran.out.matchAll(/^broken: (.+)$/gm)].map((m) => m[1]), key = `broken.${command}`, now = broken.length > 0 ? JSON.stringify(broken) : null;
      if (now !== this.store.setting(key)) this.store.tx(() => (this.store.set(key, now), this.store.event("check.broken", command, { tree, broken })));
    }
    // It says itself that it could not judge, so it is no pass, and no change is at fault.
    if (ran.code === NO_VERDICT) return { command, state: "unfinished", output: ran.out.slice(-4000), reused: false };
    if (ran.stopped || ran.code === null) {
      const big = this.store.one("select json_extract(data, '$.memory') memory from events where type = 'session.too-big' and ref = ? and at >= ? order by seq desc limit 1", basename(path), began);
      const why = big ? `it was ended for using ${(big.memory / 1e9).toFixed(0)} GB: a session here may use ${this.project.room.sessionGb} GB (room.sessionGb)\n\n` : "";
      return { command, state: "unfinished", output: why + ran.out.slice(-4000), reused: false, ...(big ? {} : { cut: true as const }) };
    }
    const flaky = ran.code === 0 || !judged ? null : await this.flaky(place, path, sha, tree, command, ran.out, late);
    if (flaky?.cut) return { command, state: "unfinished", output: ran.out.slice(-4000), reused: false, cut: true };
    const ok = ran.code === 0 || flaky?.ok === true;
    const whole = ran.out.trimEnd() + (flaky ? `\n\n${flaky.said}\n` : "\n"), output = ok ? whole.slice(-20_000) : keptOf(whole, 20_000, countedOf(command, this.project.reruns));
    const times = ran.code === 0 && this.project.fileTimes !== null ? fileTimes(ran.out, await this.repo.list(sha)) : {};
    this.store.tx(() => {
      if (Object.keys(times).length > 0) {
        this.store.run("insert or replace into file_times (tree, command, times, at) values (?, ?, ?, ?)", tree, command, JSON.stringify(times), this.store.now());
        this.store.run("delete from file_times where rowid not in (select rowid from file_times order by at desc, rowid desc limit ?)", KEPT_TIMES);
      }
      if (ran.code !== 0) this.keepRed(command, tree, ran);
      const before = this.store.one("select ok from results where tree = ? and command = ?", tree, command);
      if (flaky?.ok || (before && Boolean(before.ok) !== ok)) {
        this.store.run("insert or ignore into flakes (command, tree, at) values (?, ?, ?)", command, tree, this.store.now());
        // Its results row holds one run only, so the failed one is told by its row in `reds`.
        const red = this.store.one("select id, output from reds where command = ? and tree = ? order by id desc limit 1", command, tree);
        this.store.event("check.flaky", command, { tree, ...(red ? { red: red.id, files: namedFailed(red.output) } : {}), ...(flaky?.ok ? { files: flaky.files, sure: flaky.sure } : {}) });
      }
      // A judgement is no pass, so it is not kept: landing the same code runs the check in full.
      if (flaky?.ok) return;
      // A pass on this exact code stands: a flaky failure after it proves nothing about the code.
      this.store.run("insert into results (tree, command, ok, output, ms, at) values (?, ?, ?, ?, ?, ?) on conflict do update set ok = max(ok, excluded.ok), output = excluded.output, ms = excluded.ms, at = excluded.at",
        tree, command, ok ? 1 : 0, output, ran.ms, this.store.now());
    });
    return { command, state: ok ? "ok" : "red", output, reused: false, ...(hungry || flaky?.ok ? { spoiled: true as const } : {}) };
  }

  private keepRed(command: string, tree: string, ran: Ran): number {
    this.store.run("insert into reds (command, tree, output, ms, at) values (?, ?, ?, ?, ?)", command, tree, redPart(ran.out), ran.ms, this.store.now());
    const id = Number(this.store.one("select max(id) id from reds")!.id);
    this.store.run("delete from reds where id <= ?", id - REDS);
    return id;
  }

  /** Runs each failed test file by itself, and asks the judge when all of them pass there. Null when the output does not say
      which files failed, or the project not how to run one. `said` goes to whoever reads the failure. */
  private async flaky(place: Place, path: string, sha: string, tree: string, command: string, output: string, signal: AbortSignal): Promise<Readonly<{ ok: boolean; said: string; files: readonly string[]; sure?: number; cut?: boolean }> | null> {
    const files = failedFiles(output, wrappersOf(command, this.project.reruns));
    if (files === null || files.length > MOST) return null;
    const commands = files.map((file) => aloneCommand(command, file, this.project.reruns));
    if (commands.some((c) => c === null)) return null;
    const alone: Alone[] = [];
    for (const [i, file] of files.entries()) {
      const ran = await place.run(commands[i]!, path, sha, signal).catch(cutShort);
      if (ran.stopped) return { ok: false, said: "", files, cut: true };
      // One that fails on plain main there too fails for that machine and not for this change, so the whole run is made here.
      if (ran.code !== 0 && place !== this.here && (await this.onMainToo(place, path, file, commands[i]!, signal))) throw new Away(`${file} fails there on main too, without this change`);
      if (ran.code !== 0 || !passedAlone(ran.out)) return this.judged(command, tree, files, { ok: false, said: `Run again by itself, ${file} ${ran.code === 0 ? "showed no test that passed" : "failed too"}, so this is a real failure.` });
      alone.push({ file, output: ran.out });
    }
    const names = files.join(", ");
    try {
      const changed = (await this.repo.changed(sha)).filter((p) => p !== "");
      const all = await this.repo.list(sha);
      const tests = files.flatMap((f) => all.filter((p) => p === f || p.endsWith(`/${f}`)));
      const reach = reachedFrom(tests, all, (p) => readFileSync(join(path, p), "utf8"));
      const sure = await this.judge({ command, output, alone, changed, reached: changed.filter((p) => reach.has(p)) }, signal);
      const ok = sure >= SURE, chance = `${Math.round(sure * 100)}%`;
      return this.judged(command, tree, files, { ok, sure, said: ok ? `Flaky: ${names} passed when run alone, and Jev is ${chance} sure the code is not at fault.` : `${names} passed when run alone, but Jev is only ${chance} sure it was flaky, so it stands. Look for tests that disturb each other, or a wait that is too short.` });
    } catch (error) {
      if (signal.aborted) return { ok: false, said: "", files, cut: true };
      const why = error instanceof Error ? error.message : String(error);
      return this.judged(command, tree, files, { ok: false, why, said: `${names} passed when run alone, but it could not be judged flaky, so it stands: ${why}` });
    }
  }

  /** The test files of `touched` that took too long in these passed runs, and again when each was run by itself: a busy machine alone
      is never held against a change. Any other file over its limit is only told. It runs nothing when no touched file was too slow,
      and an error here is told and stops nothing, since every test has passed. */
  async tooSlow(path: string, sha: string, commands: readonly string[], touched: readonly string[], signal: AbortSignal, landing: Landing): Promise<Slow[]> {
    const { fileTimes: at } = this.project;
    if (at === null) return [];
    try {
      // The limits as they were before this change, so no change can give itself more time.
      const [tree, base] = [await this.repo.treeOf(sha), await this.repo.before(sha)], text = await this.repo.text(base, at), limits = limitsIn(text, at);
      if (limits === null) return [];
      const all = commands.map((c) => this.store.one("select times from file_times where tree = ? and command = ?", tree, c)).flatMap((r) => (r ? [JSON.parse(r.times) as Record<string, number>] : []));
      const times = all.reduce((sum, t) => ({ ...sum, ...Object.fromEntries(Object.entries(t).map(([f, ms]) => [f, Math.max(ms, sum[f] ?? 0)])) }), {});
      const before = new Set(await this.repo.list(base)), slow = over(times, limits, before);
      if (landing !== false) this.tellSlow(slow.filter((s) => !touched.includes(s.file)));
      const again: Slow[] = [];
      for (const s of slow.filter((x) => touched.includes(x.file))) {
        const command = testCommand(this.project, s.file);
        const alone = command === null ? null : await this.once(path, command, signal, undefined, landing);
        const still = alone?.passed ? over(fileTimes(alone.out, [s.file]), limits, before) : [];
        this.store.event("test.slow", s.file, { ...s, alone: still[0]?.took ?? null, landing: landing !== false });
        again.push(...still);
      }
      return again;
    } catch (error) {
      if (signal.aborted) throw error;
      this.store.event("times.failed", sha, { why: error instanceof Error ? error.message : String(error) });
      return [];
    }
  }

  /** Files that are too slow and that no change here touched, told once until another joins them. */
  private tellSlow(slow: readonly Slow[]): void {
    const last = this.store.one("select data from events where type = 'tests.slow' order by seq desc limit 1"), known: string[] = last ? JSON.parse(last.data).files.map((s: Slow) => s.file) : [];
    if (slow.some((s) => !known.includes(s.file))) this.store.event("tests.slow", "main", { files: slow });
  }

  /** Whether a test file that main has fails on main as well, in the same place. */
  private async onMainToo(place: Place, path: string, file: string, command: string, signal: AbortSignal): Promise<boolean> {
    const main = await this.repo.upstreamNow();
    if (!(await this.repo.list(main)).some((p) => p === file || p.endsWith(`/${file}`))) return false;
    const ran = await place.run(command, path, main, signal).catch(cutShort);
    return !ran.stopped && ran.code !== null && ran.code !== 0;
  }

  private judged<T extends Readonly<{ ok: boolean; said: string }>>(command: string, tree: string, files: readonly string[], verdict: T): T & { files: readonly string[] } {
    this.store.event("check.judged", command, { tree, files, ...verdict });
    return { ...verdict, files };
  }

  /** One command on a commit, on a second machine or not at all: what is only looked at early never takes this one's room. Nothing is
      kept, so it can never stand in for a check that lands something. Null when no other machine ran it to its end. */
  async away(sha: string, command: string, signal: AbortSignal, width = widthOf(command, this.project.room)): Promise<Readonly<{ command: string; ok: boolean; output: string; ms: number }> | null> {
    const place = this.far.find((p) => p.takes(command));
    const leave = place && await place.enter(width, false, signal, command);
    if (!place || !leave) return null;
    try {
      const ran = await place.run(command, "", sha, AbortSignal.any([signal, AbortSignal.timeout(this.project.checkMinutes * 60_000)]));
      // 127 is a program that is not there, which says nothing about the code.
      const told = !ran.stopped && ran.code !== null && ran.code !== 127 && !(ran.code !== 0 && starved(ran.out));
      this.store.event("far.ran", command, { on: place.name, early: true, state: !told ? "unfinished" : ran.code === 0 ? "ok" : "red" });
      return told ? { command, ok: ran.code === 0, output: keptOf(ran.out, 20_000, countedOf(command, this.project.reruns)), ms: ran.ms } : null;
    } catch (error) {
      if (!(error instanceof Away)) throw error;
      this.store.event("far.failed", command, { on: place.name, why: error.message });
      return null;
    } finally {
      leave(null);
    }
  }

  /** Runs one command with nothing kept: `passed` is null when it did not finish. `there` says what a second machine needs to make
      the same run: the commit, and the files that were added to it. With `on` it runs on that machine or on none. `wait` is the longest it waits for room, and `most` the longest it may run. */
  async once(path: string, command: string, signal: AbortSignal, there?: Readonly<{ sha: string; files: Added; on?: string }>, landing: Landing = false, wait?: number, most = Infinity): Promise<Once> {
    const far = there ? this.far.filter((p) => p.takes(command)) : [], places = [...far, this.here].filter((p) => there?.on === undefined || p.name === there.on), gone: Once = { passed: null, out: `${there?.on} does not answer`, noRoom: true };
    if (places.length === 0) return gone;
    const until = wait === undefined ? signal : AbortSignal.any([signal, AbortSignal.timeout(wait)]);
    const room = await waiting(signal, () => firstRoom(places, widthOf(command, this.project.room), landing, until, command, basename(path)));
    if (room === null) return { passed: null, out: "it was stopped while it waited for room on this machine", noRoom: true };
    const { place, leave } = room;
    try {
      const late = AbortSignal.any([signal, AbortSignal.timeout(Math.min(most, this.project.checkMinutes * 60_000))]);
      const setup = await place.setUp(path, late);
      if (setup !== null) return { passed: null, out: setup };
      const ran = await place.run(command, path, there?.sha ?? "", late, undefined, there?.files);
      const passed = ran.stopped || ran.code === null ? null : ran.code === 0;
      if (place !== this.here) this.store.event("far.ran", command, { on: place.name, proof: true, state: passed === null ? "unfinished" : passed ? "ok" : "red" });
      return { passed, out: ran.out, ms: ran.ms, on: place.name };
    } catch (error) {
      if (!(error instanceof Away)) throw error;
      this.store.event("far.failed", command, { on: place.name, why: error.message });
    } finally {
      leave(null);
    }
    return there?.on === undefined ? this.once(path, command, signal, undefined, landing, wait, most) : gone;
  }
}

export const tail = (text: string, n = 60): string => text.trimEnd().split("\n").slice(-n).join("\n");
