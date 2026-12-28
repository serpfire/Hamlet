// What Linux does another way than macOS, WSL2 on a Windows PC with it: the fence around code an agent wrote, and what is known of running programs.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";

/** Where Linux programs keep sign-ins, in the home folder: browsers, keyrings, mail and chat, and the histories of shells. */
export const LINUX_SECRETS: readonly string[] = [
  ".mozilla", ".config/mozilla", ".librewolf", ".waterfox", ".zen", ".config/google-chrome", ".config/google-chrome-beta", ".config/google-chrome-unstable", ".config/chromium", ".config/BraveSoftware", ".config/microsoft-edge", ".config/vivaldi", ".config/opera",
  ".cache/mozilla", ".cache/google-chrome", ".cache/chromium", ".cache/BraveSoftware", ".cache/microsoft-edge", "snap", ".var/app",
  ".local/share/keyrings", ".local/share/kwalletd", ".local/share/password-store", ".local/share/gnupg", ".pki", ".config/keepassxc", ".config/KeePass", ".config/1Password", ".config/Bitwarden", ".config/Bitwarden CLI", ".config/sops", ".config/age",
  ".thunderbird", ".config/evolution", ".local/share/evolution", ".config/Slack", ".config/discord", ".config/Signal", ".local/share/TelegramDesktop", ".config/Code/User/globalStorage",
  ".config/rclone", ".config/pip", ".config/filezilla", ".config/remmina", ".local/share/remmina", ".smbcredentials", ".vnc",
  ".local/share/fish", ".local/share/atuin", ".local/state/bash", ".local/state/zsh", ".histfile", ".python_history", ".node_repl_history", ".psql_history", ".mysql_history",
];

/** The same places where the owner moved them with XDG_CONFIG_HOME and its like. */
export function moved(secrets: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return [["XDG_CONFIG_HOME", ".config/"], ["XDG_DATA_HOME", ".local/share/"], ["XDG_CACHE_HOME", ".cache/"], ["XDG_STATE_HOME", ".local/state/"]].flatMap(([name, usual]) => {
    const to = env[name], at = usual.slice(0, -1);
    return to?.startsWith("/") && join(to) !== join(homedir(), at) ? secrets.filter((s) => s.startsWith(usual)).map((s) => join(to, s.slice(usual.length))) : [];
  });
}

/** The Windows drives that WSL shows, such as /mnt/c. The person's Windows sign-ins are on them, and Windows programs, which no fence here holds. */
export function windowsDrives(mounts: string): string[] {
  return mounts.split("\n").flatMap((line) => {
    const [mount, fs] = line.split(" - "), at = mount?.split(" ")[4], [kind, source, options] = fs?.split(" ") ?? [];
    if (at === undefined || at === "/" || !(kind === "drvfs" || /(^|[,;])aname=drvfs/.test(options ?? "") || (kind === "virtiofs" && /^drvfs/.test(source ?? "")))) return [];
    return [at.replace(/\\(\d{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))];
  });
}

/** Folders that hold other programs' sockets. Whoever reaches one can have a program outside the fence act for it: the session bus and
    Docker start programs, a tmux server types into the owner's shell, and WSL's sockets run Windows ones. A folder that is
    open to read is enough to speak to a socket in it, so these are gone from sight. */
const SOCKETS: readonly string[] = ["/run", "/tmp", "/mnt/wsl", "/mnt/wslg", "/var/snap/lxd/common", "/var/lib/lxd", "/var/lib/incus"];

const within = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}${sep}`);
const real = (path: string): string => (existsSync(path) ? realpathSync(path) : path);

/** bubblewrap's arguments for a command that writes only in `open`, less what is in `shut`, reads none of `secrets`, sees no other
    program, and reaches no network unless `network`. */
export function fence(command: string, args: readonly string[], opts: Readonly<{ open: readonly string[]; shut: readonly string[]; secrets: readonly string[]; network: boolean; mounts?: string }>): readonly [string, readonly string[]] {
  if (!existsSync("/usr/bin/bwrap")) throw new Error("bubblewrap is not installed, so agents' code cannot be run safely: install bubblewrap");
  const drives = windowsDrives(opts.mounts ?? readFileSync("/proc/self/mountinfo", "utf8"));
  // Behind a link is where the thing is. bubblewrap puts nothing on a link itself.
  const gone = [...new Set([...SOCKETS, ...drives].filter((p) => existsSync(p)).map(real))].filter((p, _, all) => !all.some((o) => o !== p && within(p, o)));
  // Names are looked up by a file that is often in one of those folders. NixOS has every program behind a link in /run.
  const needed = [real("/etc/resolv.conf"), "/run/current-system", "/run/booted-system"].filter((p) => existsSync(p) && gone.some((g) => within(p, g)));
  // Temp files go to a /tmp of its own. A temp folder elsewhere is the owner's choice, and open.
  const temp = real(tmpdir()), open = [...new Set([...opts.open.filter((p) => existsSync(p)).map(real), ...(gone.some((g) => within(temp, g)) ? [] : [temp])])].filter((p) => !gone.includes(p));
  const agent = process.env.SSH_AUTH_SOCK, secrets = [...new Set([...opts.secrets, ...(agent ? [agent] : [])].filter((p) => existsSync(p)).map(real))].filter((p) => !gone.some((g) => within(p, g)) || open.some((o) => within(p, o)));
  return ["/usr/bin/bwrap", [
    "--ro-bind", "/", "/", "--dev", "/dev",
    // A folder comes before what is in it, or it would cover that.
    ...[...gone.map((p) => [p, "--tmpfs", p]), ...open.map((p) => [p, "--bind", p, p])].sort(([a], [b]) => a.length - b.length).flatMap(([, ...how]) => how),
    ...(gone.some((g) => temp !== g && within(temp, g)) ? ["--dir", temp] : []), ...needed.flatMap((p) => ["--ro-bind", real(p), p]),
    // What is not there yet cannot be made: an empty file stands in its place.
    ...opts.shut.flatMap((p) => (existsSync(p) ? ["--ro-bind", real(p), real(p)] : ["--ro-bind", "/dev/null", join(real(dirname(p)), basename(p))])),
    ...secrets.flatMap((p) => (statSync(p).isDirectory() ? ["--tmpfs", p] : ["--ro-bind", "/dev/null", p])),
    // Root would keep its powers in there, and could take these covers away. Anyone else has none, and an older bubblewrap refuses to be asked.
    ...(process.getuid?.() === 0 ? ["--cap-drop", "ALL"] : []),
    ...(opts.network ? [] : ["--unshare-net"]), "--unshare-pid", "--unshare-ipc", "--proc", "/proc", "--die-with-parent", "--", command, ...args,
  ]];
}

/** One program of this machine, told apart from a later one with its number by when it `started`. `cpu` is the share of a core since it was last asked, in percent. */
export type Seen = Readonly<{ pid: number; parent: number; group: number; memory: number; cpu: number; started: string }>;
const read = (pid: number | string, what: string): string | null => {
  try {
    return readFileSync(`/proc/${pid}/${what}`, "utf8");
  } catch {
    return null; // It has ended since it was listed, or is another user's.
  }
};
let before = { at: 0, spent: new Map<string, number>() }, page = 0;

/** Every program now, from /proc: `ps` need not be installed, gives the processor's share over a whole life, and gives a start that shifts by a second. */
export function look(): Seen[] {
  page ||= Number(execFileSync("getconf", ["PAGESIZE"], { encoding: "utf8" }));
  const up = Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]), boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().slice(0, 8), spent = new Map<string, number>();
  const all = readdirSync("/proc").filter((n) => /^\d+$/.test(n)).flatMap((n) => {
    const stat = read(n, "stat");
    // The name is in brackets and may hold any letters, brackets too.
    const f = stat?.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (!f || f[0] === "Z") return [];
    const began = Number(f[19]) / 100, started = `${boot}:${f[19]}`, key = `${n}@${started}`, used = (Number(f[11]) + Number(f[12])) / 100, was = before.spent.get(key);
    spent.set(key, used);
    const over = was === undefined ? Math.max(1, up - began) : Math.max(1, up - before.at);
    return [{ pid: +n, parent: +f[1], group: +f[2], memory: +f[21] * page, cpu: over > 0 ? Math.max(0, (100 * (used - (was ?? 0))) / over) : 0, started }];
  });
  // Time is counted in hundredths, so a share over less than a second says nothing: that call is measured from the same start as the last.
  if (up - before.at >= 1) before = { at: up, spent };
  return all;
}

/** Programs that have lost their parent, with their command. What takes them in is not always number 1: a desktop's systemd does, and in WSL its own init. */
export function orphans(): { pid: number; command: string }[] {
  return look().flatMap(({ pid, parent }) => {
    if (parent !== 1 && !/^(systemd|init|SessionLeader|Relay\(.*)$/.test(read(parent, "comm")?.trim() ?? "")) return [];
    const command = read(pid, "cmdline")?.replace(/\0/g, " ").trim();
    return command ? [{ pid, command }] : [];
  });
}

/** One variable a program was started with. */
export const variable = (pid: number, name: string): string | undefined => read(pid, "environ")?.split("\0").find((v) => v.startsWith(`${name}=`))?.slice(name.length + 1);
