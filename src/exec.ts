// Runs one program with an argument list, never through a shell.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { processes, type About } from "./processes.ts";

/** How the name of a GitHub relay's folder in SCRATCH begins (github-relay.ts). */
export const RELAYS = "gh-";

/** Where a run puts its temp files: short, since a socket's path may be no longer than 104 letters, and named so Spotlight leaves
    it alone. Each run gets a folder of its own, which goes when the run ends. */
export const SCRATCH = `/tmp/hamlet-${process.getuid?.() ?? 0}.noindex`;
export function scratch(): Readonly<{ path: string; drop: () => void }> {
  mkdirSync(SCRATCH, { recursive: true, mode: 0o700 });
  const path = mkdtempSync(join(realpathSync(SCRATCH), "r-"));
  return { path, drop: () => rmSync(path, { recursive: true, force: true, maxRetries: 3 }) };
}

/** `out` is the end of everything it printed. `stdout` is the end of its answer alone. */
export type Ran = Readonly<{ code: number | null; out: string; stdout: string; ms: number; stopped: boolean }>;
const KEEP = 200_000;

/** Paths whose contents would let a worker act as the owner. No worker's shell or file tool may read them. */
export const SECRETS: readonly string[] = [
  ".ssh", ".aws", ".azure", ".okta", ".oci", ".kube", ".docker", ".gnupg", ".vault-token", ".terraform.d", ".terraformrc", ".password-store", ".boto", ".s3cfg", ".databrickscfg",
  ".config/gcloud", ".config/gh", ".config/hub", ".config/glab-cli", ".config/git/credentials", ".config/op", ".config/containers", ".config/doctl", ".config/heroku", ".config/stripe", ".config/.wrangler", ".wrangler", "Library/Preferences/.wrangler",
  ".git-credentials", ".netrc", ".npmrc", ".yarnrc.yml", ".pypirc", ".gem/credentials", ".cargo/credentials", ".cargo/credentials.toml", ".m2/settings.xml", ".gradle/gradle.properties", ".pgpass", ".my.cnf", ".env",
  ".codex", ".claude.json", ".claude/.credentials.json", ".claude/history.jsonl", ".harness", ".bash_history", ".zsh_history", ".zsh_sessions",
  "Library/Keychains", "Library/Application Support", "Library/Cookies", "Library/Safari", "Library/Mail", "Library/Messages", "Library/Containers", "Library/Group Containers", "Library/Mobile Documents", "Library/CloudStorage",
].map((p) => join(homedir(), p));

/** A command that runs code an agent wrote, fenced in: it cannot read those paths, writes only in `cwd`, temp folders and `also`, and
    reaches this machine alone unless `network`. It sees no other program's variables either, since an agent's process holds sign-ins
    that its own commands never see, and it cannot speak to a GitHub relay. Refused where nothing can fence it. */
export function guarded(command: string, args: readonly string[], cwd: string, network = false, also: readonly string[] = [], never: readonly string[] = []): readonly [string, readonly string[]] {
  const open = [...new Set([cwd, tmpdir(), "/tmp", ...also.filter((p) => existsSync(p))].map((p) => realpathSync(p)))];
  if (process.platform === "darwin") {
    const rules = SECRETS.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
    const writes = open.map((p) => `(subpath ${JSON.stringify(p)})`).join(" ");
    const net = network ? "" : '(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))';
    // Neither rule stops it alone: macOS gives out another program's variables while one of the two still allows it.
    const others = '(deny process-info-pidinfo)(allow process-info-pidinfo (target same-sandbox))(deny sysctl-read (sysctl-name-prefix "kern.procargs"))';
    const relays = `(deny network-outbound (remote unix-socket (path-regex #"^(/private)?${SCRATCH.replaceAll(".", "\\.")}/${RELAYS}")))(deny file-read* file-write* (regex #"^(/private)?${SCRATCH.replaceAll(".", "\\.")}/${RELAYS}"))`;
    const shut = never.map((p) => `(deny file-write* (subpath ${JSON.stringify(existsSync(p) ? realpathSync(p) : p)}))`).join("");
    // The last rule that matches wins, so the secrets come after what is allowed.
    return ["/usr/bin/sandbox-exec", ["-p", `(version 1)(allow default)(deny file-write*)(allow file-write* ${writes} (subpath "/dev"))${net}${others}${relays}${shut}(deny file-read* file-write* ${rules})`, command, ...args]];
  }
  if (!existsSync("/usr/bin/bwrap")) throw new Error("bubblewrap is not installed, so agents' code cannot be run safely: install bwrap");
  const hide = SECRETS.filter((p) => existsSync(p)).flatMap((p) => (statSync(p).isDirectory() ? ["--tmpfs", p] : ["--ro-bind", "/dev/null", p]));
  return ["/usr/bin/bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...open.flatMap((p) => ["--bind", p, p]), ...never.filter((p) => existsSync(p)).flatMap((p) => ["--ro-bind", p, p]), ...hide, ...(network ? [] : ["--unshare-net"]), "--die-with-parent", "--", command, ...args]];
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
    const add = (chunk: Buffer): void => {
      out = ended(out + chunk.toString());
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
    child.stdout.on("data", (chunk: Buffer) => ((stdout = ended(stdout + chunk.toString())), add(chunk)));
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
