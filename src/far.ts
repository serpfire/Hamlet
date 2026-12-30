// A second machine that runs tests, reached by ssh. This end sends the exact commit and asks for a run; far-end.ts there
// makes a worktree of it, runs the command in the same fence, and answers. The second machine keeps nothing that matters: when
// it sleeps or goes away, the run is made here instead. Only a task's own checks and reviewers' proofs go there. What lands is tested here.
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import type { Added } from "./bench.ts";
import { cleanEnv, run, type Ran } from "./exec.ts";
import type { Repo } from "./repo.ts";
import { Zone, type Enter, type Landing, type Limits, type Reading } from "./zone.ts";

/** `home` is this harness's own code there, and `project` its harness.json, with the repo beside it. `skip` are the starts of commands that need something only this machine has. */
export type FarSetting = Readonly<{ name: string; ssh: string; home: string; project: string; loadPerCore: number; skip: readonly string[] }>;

/** The second machine did not answer or broke off. It says nothing about the code. */
export class Away extends Error {}

/** One place a command can run. */
export type Place = Readonly<{
  name: string;
  enter: Enter;
  takes(command: string): boolean;
  setUp(path: string, signal: AbortSignal, again?: boolean): Promise<string | null>;
  run(command: string, path: string, sha: string, signal: AbortSignal, record?: string, files?: Added): Promise<Ran>;
}>;

export type Answer = Readonly<{ reading: Reading } | { ran: Ran } | { failed: string }>;
/** What the other end's answer begins with, so that whatever else its shell prints is passed over. */
export const SAYS = "hamlet:";
const GONE: Reading = { one: Infinity, five: Infinity, cores: 1, freeMemory: 0 };
const AWAY_MS = 5 * 60_000, READ_MS = 10_000, HEAD_START_MS = 3_000;
const LINK = ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"];

/** Asks the other end one thing. Closing the line is what tells it to stop, so it is held open until it has answered. */
export function askOver(command: string, args: readonly string[], question: object, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    // The other end is given time to stop the run and clear up. A line that is dead cannot tell it, so that is cut.
    let cut: NodeJS.Timeout | undefined;
    const stop = (): void => (child.stdin.end(), void (cut = setTimeout(() => child.kill("SIGKILL"), 10_000)));
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.stdin.on("error", () => {});
    // A letter of several bytes may be cut in two by a chunk's end, so the stream puts it together.
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-1000)));
    child.on("error", (error) => reject(new Away(error.message)));
    child.on("close", (code) => {
      clearTimeout(cut);
      signal.removeEventListener("abort", stop);
      const line = out.split("\n").find((l) => l.startsWith(SAYS));
      if (line) return resolve(JSON.parse(line.slice(SAYS.length)));
      reject(new Away(`no answer (exit ${code}): ${err.trim() || "it said nothing"}`));
    });
    if (!signal.aborted) child.stdin.write(`${JSON.stringify(question)}\n`);
  });
}

export function farPlace(far: FarSetting, limits: Limits, repo: Repo, note: (type: string, data: object) => void, now: () => number = Date.now): Place {
  // The words of a task never reach a shell there: they go in as JSON. It runs behind whatever that machine's owner is doing.
  const ask = (question: object, signal: AbortSignal): Promise<Answer> => askOver("ssh", [...LINK, far.ssh, `zsh -l -c 'exec nice -n 10 node ${far.home}/src/far-end.ts ${far.project}'`], question, signal);
  let away = 0, last: Readonly<{ at: number; reading: Reading }> | null = null;
  // One commit is sent at a time. Two proofs of one change sent it at once, the second was refused, and that put this machine out of use for five minutes.
  let sending: Promise<unknown> = Promise.resolve();
  const send = (sha: string, signal: AbortSignal): Promise<Ran> => {
    const sent = sending.then(() => run("git", ["push", "--quiet", "--force", "--no-verify", `${far.ssh}:${dirname(far.project)}/repo`, `${sha}:refs/hamlet/${sha}`], { cwd: repo.project.repo, signal, env: cleanEnv({ GIT_SSH_COMMAND: ["ssh", ...LINK].join(" ") }) }));
    sending = sent.catch(() => {});
    return sent;
  };
  const read = async (): Promise<Reading> => {
    if (now() < away) return GONE;
    if (last && now() - last.at < READ_MS) return last.reading;
    const got = await ask({ ask: "reading" }, AbortSignal.timeout(READ_MS)).catch((error: Error): Answer => ({ failed: error.message }));
    if (!("reading" in got)) {
      away = now() + AWAY_MS;
      note("far.away", { name: far.name, why: "failed" in got ? got.failed : "no reading" });
      return GONE;
    }
    last = { at: now(), reading: got.reading };
    return got.reading;
  };
  // Its own line, and its own notes: how this machine copes is measured from this machine's runs alone.
  const zone = new Zone({ ...limits, loadPerCore: far.loadPerCore }, (type, data) => note(type.replace("zone.", "far."), { name: far.name, ...data }), read, now);
  setInterval(() => void zone.look(), READ_MS).unref();
  return {
    name: far.name, enter: zone.enter,
    takes: (command) => !far.skip.some((s) => command.startsWith(s)),
    setUp: () => Promise.resolve(null),
    async run(command, _path, sha, signal, _record, files = []) {
      const lost = (why: string): Away => ((away = now() + AWAY_MS), new Away(why));
      const sent = await send(sha, signal);
      if (signal.aborted) return { ...sent, code: null, stopped: true };
      if (sent.code !== 0) throw lost(`the commit could not be sent: ${sent.out.trim().slice(-500)}`);
      const got = await ask({ ask: "run", sha, command, files }, signal).catch((error: Error): Answer => ({ failed: error.message }));
      if (signal.aborted) return { code: null, out: "", stdout: "", ms: 0, stopped: true };
      if (!("ran" in got)) throw lost("failed" in got ? got.failed : "it gave no result");
      return got.ran;
    },
  };
}

/** Room in whichever place has it first. A second machine is asked a moment earlier, so this one stays free for what lands. */
export async function firstRoom(places: readonly Place[], width: number, landing: Landing, signal: AbortSignal, command: string, who = ""): Promise<Readonly<{ place: Place; leave: (spoiled: boolean | null) => void }> | null> {
  if (places.length === 1) {
    const leave = await places[0].enter(width, landing, signal, command, who);
    return leave && { place: places[0], leave };
  }
  const settled = new AbortController(), either = AbortSignal.any([signal, settled.signal]);
  return new Promise((resolve, reject) => {
    let open = places.length;
    places.forEach(async (place, i) => {
      try {
        if (i > 0) await new Promise<void>((go) => { const t = setTimeout(go, HEAD_START_MS); either.addEventListener("abort", () => (clearTimeout(t), go()), { once: true }); });
        const leave = either.aborted ? null : await place.enter(width, landing, either, command, who);
        // Both may find room at once: the later one gives it back.
        if (leave && settled.signal.aborted) leave(null);
        else if (leave) (settled.abort(), resolve({ place, leave }));
        open -= 1;
        if (open === 0 && !settled.signal.aborted) resolve(null);
      } catch (error) {
        settled.abort();
        reject(error);
      }
    });
  });
}
