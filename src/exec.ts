// Runs one program with an argument list, never through a shell.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fence, LINUX_SECRETS, moved, windowsDrives } from "./linux.ts";
import { processes, type About } from "./processes.ts";

/** How the name of a GitHub relay's folder in SCRATCH begins (github-relay.ts). */
export const RELAYS = "gh-";

/** Where a run puts its temp files: short, since a socket's path may be no longer than 104 letters, and named so Spotlight leaves
    it alone. Each run gets a folder of its own, which goes when the run ends. */
export const SCRATCH = `/tmp/hamlet-${process.getuid?.() ?? 0}.noindex`;
/** SCRATCH, made if need be. Everyone can write in /tmp, so one that another user put there first is not used. */
export function scratchFolder(): string {
  mkdirSync(SCRATCH, { recursive: true, mode: 0o700 });
  const at = lstatSync(SCRATCH);
  if (!at.isDirectory() || at.uid !== (process.getuid?.() ?? at.uid) || (at.mode & 0o022) !== 0) throw new Error(`${SCRATCH} belongs to someone else, or others can write in it. Take it away and start Hamlet again`);
  return realpathSync(SCRATCH);
}
export function scratch(): Readonly<{ path: string; drop: () => void }> {
  const path = mkdtempSync(join(scratchFolder(), "r-"));
  return { path, drop: () => clear(path) };
}

/** Takes a run's folder away, also when a command left a folder in it that may not be written. It never throws: it runs as a run ends, where
    that would end this whole service. */
export function clear(path: string): void {
  const remove = (): void => rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  const open = (dir: string): void => {
    if (!lstatSync(dir).isDirectory()) return;
    chmodSync(dir, 0o700);
    readdirSync(dir).forEach((name) => open(join(dir, name)));
  };
  try {
    remove();
  } catch {
    try {
      open(path), remove();
    } catch (error) {
      console.error("a temp folder could not be cleared:", error);
    }
  }
}

/** `out` is the end of everything it printed. `stdout` is the end of its answer alone. */
export type Ran = Readonly<{ code: number | null; out: string; stdout: string; ms: number; stopped: boolean }>;
const KEEP = 200_000;

/** A path, and where it leads: behind a link is where the thing is, and macOS goes by that. */
const both = (p: string | undefined): string[] => (p?.startsWith("/") ? [...new Set([join(p), existsSync(p) ? realpathSync(p) : join(p)])] : []);

/** Where Claude Code and Codex keep their sign-ins when the owner has moved their folders. They are told of it (cleanEnv), so an agent's command could look there. */
const movedSignIns = ({ CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex }: NodeJS.ProcessEnv): string[] => {
  return [...both(claude).flatMap((c) => [".credentials.json", ".claude.json", "history.jsonl"].map((f) => join(c, f))), ...both(codex)];
};

/** Paths whose contents would let a worker act as the owner. No worker's shell or file tool may read them. */
export const SECRETS: readonly string[] = [...[
  ".ssh", ".aws", ".azure", ".okta", ".oci", ".kube", ".docker", ".gnupg", ".vault-token", ".terraform.d", ".terraformrc", ".password-store", ".boto", ".s3cfg", ".databrickscfg",
  ".config/gcloud", ".config/gh", ".config/hub", ".config/glab-cli", ".config/git/credentials", ".config/op", ".config/containers", ".config/doctl", ".config/heroku", ".config/stripe", ".config/.wrangler", ".wrangler", "Library/Preferences/.wrangler",
  ".git-credentials", ".netrc", ".npmrc", ".yarnrc.yml", ".pypirc", ".gem/credentials", ".cargo/credentials", ".cargo/credentials.toml", ".m2/settings.xml", ".gradle/gradle.properties", ".pgpass", ".my.cnf", ".env",
  ".codex", ".claude.json", ".claude/.credentials.json", ".claude/history.jsonl", ".harness", ".bash_history", ".zsh_history", ".zsh_sessions",
  ...(process.platform === "linux" ? [...LINUX_SECRETS] : []),
  "Library/Keychains", "Library/Application Support", "Library/Cookies", "Library/Safari", "Library/Mail", "Library/Messages", "Library/Containers", "Library/Group Containers", "Library/Mobile Documents", "Library/CloudStorage",
].flatMap((p) => [join(homedir(), p), ...(process.platform === "linux" ? moved([p]) : [])]), ...movedSignIns(process.env)];

/** The same, with the Windows drives of WSL, for a worker's own fence. A drive that holds the worktree itself stays open. */
const DRIVES: readonly string[] = process.platform === "linux" ? windowsDrives(readFileSync("/proc/self/mountinfo", "utf8")) : [];
export const secretsFor = (cwd: string): readonly string[] => [...SECRETS, ...DRIVES.filter((d) => !`${cwd}/`.startsWith(`${d}/`)), ...shutTo(cwd)];

/** Hamlet's own folder, with its keys, the yes to each model run and the cases of the exams. */
export const ownHome = (env: NodeJS.ProcessEnv = process.env): string => env.HARNESS_HOME ?? join(homedir(), ".harness");
/** Where the exams do past work again, each in a room of its own. */
export const ROOMS = join(homedir(), ".hamlet-rooms.noindex");
/** What else is shut to whoever works in `cwd`: Hamlet's own folder where it was moved, the rooms of the exams, and what HARNESS_SHUT names,
    with a colon between two. An exam names there all that shows how the work ended. What holds `cwd` stays open, or nobody could work there. */
export function shutTo(cwd: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const at = both(cwd), open = (p: string): boolean => at.some((c) => `${c}/`.startsWith(`${p}/`));
  const rooms = existsSync(ROOMS) && both(ROOMS).some(open) ? readdirSync(ROOMS).map((n) => join(ROOMS, n)) : [ROOMS];
  return [...new Set([env.HARNESS_HOME, ...rooms, ...(env.HARNESS_SHUT ?? "").split(":")].flatMap(both))].filter((p) => !open(p));
}

/** A command that runs code an agent wrote, fenced in: it cannot read those paths, writes only in `cwd`, temp folders and `also`, and
    reaches this machine alone unless `network`. It sees no other program's variables either, since an agent's process holds sign-ins
    that its own commands never see, and it cannot speak to a GitHub relay. Refused where nothing can fence it. */
export function guarded(command: string, args: readonly string[], cwd: string, network = false, also: readonly string[] = [], never: readonly string[] = []): readonly [string, readonly string[]] {
  if (process.platform === "linux") return fence(command, args, { open: [cwd, ...also], shut: never, secrets: [...SECRETS, ...shutTo(cwd)], network });
  if (process.platform !== "darwin") throw new Error("agents' code cannot be run safely on this system");
  const open = [...new Set([cwd, tmpdir(), "/tmp", ...also.filter((p) => existsSync(p))].map((p) => realpathSync(p)))];
  const rules = [...SECRETS, ...shutTo(cwd)].map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
  const writes = open.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
  const net = network ? "" : '(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))';
  // Neither rule stops it alone: macOS gives out another program's variables while one of the two still allows it.
  const others = '(deny process-info-pidinfo)(allow process-info-pidinfo (target same-sandbox))(deny sysctl-read (sysctl-name-prefix "kern.procargs"))';
  const relays = `(deny network-outbound (remote unix-socket (path-regex #"^(/private)?${SCRATCH.replaceAll(".", "\\.")}/${RELAYS}")))(deny file-read* file-write* (regex #"^(/private)?${SCRATCH.replaceAll(".", "\\.")}/${RELAYS}"))`;
  const shut = never.map((p) => `(deny file-write* (subpath ${JSON.stringify(existsSync(p) ? realpathSync(p) : p)}))`).join("");
  // The last rule that matches wins, so the secrets come after what is allowed.
  return ["/usr/bin/sandbox-exec", ["-p", `(version 1)(allow default)(deny file-write*)(allow file-write* ${writes} (subpath "/dev"))${net}${others}${relays}${shut}(deny file-read* file-write* ${rules})`, command, ...args]];
}

/** The only variables a child sees: no token or key this service holds reaches a worker or a check. */
export function cleanEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const names = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TZ", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"];
  return { ...Object.fromEntries(names.flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]!]]))), ...extra };
}

export function run(command: string, args: readonly string[], opts: Readonly<{ cwd: string; signal?: AbortSignal; env?: Record<string, string>; input?: string; keep?: number; about?: About }>): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const from = Date.now();
    const how = { cwd: opts.cwd, env: opts.env ?? cleanEnv(), stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"], detached: true };
    const child = (opts.about ? processes.start(command, args, how, opts.about) : spawn(command, [...args], how)) as ChildProcessWithoutNullStreams;
    const keep = opts.keep ?? KEEP;
    let out = "";
    let stdout = "";
    let stopped = false;
    // Cut only now and then, since each cut copies all that is kept.
    const ended = (text: string): string => (text.length > 2 * keep ? text.slice(-keep) : text);
    const add = (chunk: string): void => {
      out = ended(out + chunk);
    };
    // The whole process group goes, so a stopped test run leaves no children behind.
    const stop = (): void => {
      stopped = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch (error) {
        // ESRCH: the group is gone. macOS answers EPERM for a group whose last member has exited but is not yet reaped.
        const { code } = error as NodeJS.ErrnoException;
        if (code !== "ESRCH" && code !== "EPERM") throw error;
        if (code === "EPERM") child.kill("SIGKILL");
      }
    };
    // A letter of several bytes may be cut in two by a chunk's end, so the stream puts it together.
    child.stdout.setEncoding("utf8"), child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => ((stdout = ended(stdout + chunk)), add(chunk)));
    child.stderr.on("data", add);
    child.stdin.on("error", () => {});
    child.stdin.end(opts.input ?? "");
    child.on("error", reject);
    if (opts.signal?.aborted) stop();
    opts.signal?.addEventListener("abort", stop, { once: true });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", stop);
      // Colour codes are for a terminal; everywhere here the words are read as they are.
      resolve({ code, out: out.slice(-keep).replace(/\x1b\[[\d;]*m/g, ""), stdout: stdout.slice(-keep), ms: Date.now() - from, stopped });
    });
  });
}
