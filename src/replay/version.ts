// A version of Hamlet in a room: its code as one commit has it, the project's settings without anything of the outside, and a try of its own
// fence before it may start an agent.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { NotNow, type Version } from "../exam.ts";
import { cleanEnv, ownHome, ROOMS, run, scratch } from "../exec.ts";
import type { Project } from "../project.ts";

/** Where the installed Hamlet stands. */
export const HERE = join(import.meta.dirname, "../..");

/** Puts the code of a version into a folder, with the packages of the installed Hamlet and what is added to the words its agents are told. */
export async function unpack(version: Version, clone: string, to: string, installed = HERE): Promise<void> {
  if (!/^[0-9a-f]{40}$/.test(version.commit)) throw new Error(`${version.name}: a version is one commit by its full id`);
  const temp = scratch(), tar = join(temp.path, "code.tar");
  try {
    mkdirSync(to, { recursive: true });
    for (const [program, ...args] of [["git", "-C", clone, "archive", "-o", tar, version.commit], ["tar", "-xf", tar, "-C", to]]) {
      const ran = await run(program, args, { cwd: "/" });
      if (ran.code !== 0) throw new Error(`${version.name} could not be unpacked from ${clone}: ${ran.out.trim().slice(-500)}`);
    }
  } finally {
    temp.drop();
  }
  const read = (at: string, file: string): string => (existsSync(join(at, file)) ? readFileSync(join(at, file), "utf8") : "");
  if (!read(to, "src/exec.ts").includes("HARNESS_SHUT")) throw new Error(`${version.name} is too old: it does not know HARNESS_SHUT, so its agents could read the answers`);
  // Jev is asked over the network and not by a program's name, so no gate stands before it but the version's own.
  if (readdirSync(join(to, "src")).filter((f) => f.endsWith(".ts")).map((f) => read(to, `src/${f}`)).some((code) => code.includes("https://openrouter.ai") && !code.includes("HARNESS_SHUT"))) throw new Error(`${version.name} is too old: it would ask Jev, and nothing would count that`);
  // Without it nobody asks whether a newer Hamlet is out (news.ts).
  rmSync(join(to, "CHANGELOG.md"), { force: true });
  if (read(to, "package-lock.json") !== read(installed, "package-lock.json")) throw new Error(`${version.name} needs other packages than the installed Hamlet has, so it cannot run here`);
  if (existsSync(join(installed, "node_modules"))) symlinkSync(realpathSync(join(installed, "node_modules")), join(to, "node_modules"));
  for (const [agent, words] of Object.entries(version.adds ?? {})) {
    const file = join(to, "agents", `${agent}.md`);
    if (!/^[a-z-]+$/.test(agent) || !existsSync(file)) throw new Error(`${version.name} adds words for ${agent}, which is none of its agents`);
    appendFileSync(file, `\n${words.trim()}\n`);
  }
}

/** The settings that a version keeps from the project. */
export const KEPT: readonly string[] = ["main", "setup", "setupWrites", "generated", "small", "buildChecks", "quickChecks", "guides", "handoffAt", "planning", "allowChecks", "reruns", "tests", "asks", "fileTimes", "checkMinutes", "checkNetwork", "reviewers", "models", "efforts", "room", "rules", "batch"];
/** Those it goes without: they reach outside, land something, or are about the owner. A new setting has to be put in one of the two lists. */
export const LEFT_OUT: readonly string[] = ["guide", "steps", "liveErrors", "nightMoves", "turn", "answers", "unusedCode", "trial", "remote", "landChecks", "early", "lookups", "follow", "decided", "internet", "github", "githubAccount", "deploys", "preview", "sources", "track", "takes", "apiKeys", "far", "map"];

/** Whom these groups are read for. Any other name in them would be passed over without a word, and both sides would do the same. */
const MODELS: Readonly<Record<string, readonly string[]>> = { models: ["claude", "codex", "orchestrator"], efforts: ["claude", "codex"] };

/** Names the unpacked scripts where the installed ones were named. */
export const moved = <T>(data: T, hamlet: string, installed = HERE): T => JSON.parse(JSON.stringify(data, (_, v) => (typeof v === "string" ? v.replaceAll(`${installed}/`, `${hamlet}/`) : v)));

/** The agents beside Claude that this project gives work to. A project whose work goes elsewhere would only fail here, which would say nothing of the version. */
export const elsewhereIn = ({ reviewers = [], rules = {} }: Readonly<{ reviewers?: Project["reviewers"]; rules?: Partial<Project["rules"]> }>): string[] => [...new Set([...reviewers.map((r) => r.provider), rules.mainProvider ?? "claude", ...Object.values(rules.routes ?? {})].filter((p) => p !== "claude"))];

/** The harness.json of a version in a room. A setting of the project's that its code does not know came later and is left out, or it would not
    start. One of the version's own is refused then, also inside a group: it would be passed over, and the run would show something else than was asked. */
export function runSettings(project: Project, version: Version, room: string, installed = HERE): Record<string, unknown> {
  const own = version.settings ?? {}, hamlet = join(room, "hamlet"), known = (file: string) => { const text = readFileSync(join(hamlet, file), "utf8"); return (word: string): boolean => new RegExp(`\\b${word}\\b`).test(text); };
  const setting = known("src/project.ts"), rule = known("src/engine.ts"), isGroup = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);
  // What stands in handoffAt are names of models, which no code has to know.
  const knows = (k: string, name: string): boolean => (k === "rules" ? rule(name) : setting(name) && (MODELS[k]?.includes(name) ?? true));
  const strange = Object.entries(own).flatMap(([k, v]) => (!KEPT.includes(k) || k === "main" || !setting(k) || (!isGroup(v) && (k in MODELS || isGroup(project[k as keyof Project]))) ? [k] : isGroup(v) && k !== "handoffAt" ? Object.keys(v).filter((name) => !knows(k, name)).map((name) => `${k}.${name}`) : []));
  if (strange.length > 0) throw new Error(`${version.name} sets ${strange.join(", ")}, which no version may or which its code does not know`);
  const kept = Object.entries(project).filter(([k, v]) => KEPT.includes(k) && setting(k) && v !== undefined).map(([k, v]) => [k, k === "rules" ? Object.fromEntries(Object.entries(v as object).filter(([name]) => rule(name))) : v] as const);
  // A group such as the models may name only what is another there.
  const all: Record<string, unknown> = Object.fromEntries(kept);
  for (const [k, v] of Object.entries(own)) all[k] = isGroup(v) && isGroup(all[k]) ? { ...all[k], ...v } : v;
  const others = elsewhereIn(all);
  if (others.length > 0) throw new Error(`${version.name} works with ${others.join(" and ")}, and here only Claude can be counted`);
  return { name: project.name, ...moved(all, hamlet, installed), repo: join(room, "repo"), remote: "origin", work: join(room, "work") };
}

/** Has a version's own code read its settings, and prints what that says against them. */
const READ = `const { readProject } = await import(process.argv[1]); try { readProject(process.argv[2]); } catch (error) { console.log(error.message); }`;
/** What Claude Code alone can be told, of `claude` alone: it has no code of Hamlet's that would know more. */
const PLAIN = ["models", "efforts"];

/** Refuses a version before anything is used, when it cannot be what was asked for. Its own code says so, and not today's. */
export async function tryVersion(project: Project, version: Version, clone: string | null, room: string): Promise<void> {
  if (version.plain) {
    const strange = [...Object.entries(version.settings ?? {}).flatMap(([k, v]) => (PLAIN.includes(k) ? Object.keys(v as object).filter((name) => name !== "claude").map((name) => `${k}.${name}`) : [k])), ...Object.keys(version.adds ?? {}).map((agent) => `words for ${agent}`)];
    if (strange.length > 0) throw new Error(`${version.name} is Claude Code alone, which knows no ${strange.join(", ")}`);
    return;
  }
  if (clone === null) throw new Error("say with --hamlet where a clone of Hamlet stands, since the code of each version comes from there");
  const hamlet = join(room, "hamlet"), file = join(room, "harness.json");
  await unpack(version, clone, hamlet);
  writeFileSync(file, JSON.stringify(runSettings(project, version, room)));
  const { code, out } = await run(process.execPath, ["--no-warnings", "--input-type=module", "-e", READ, pathToFileURL(join(hamlet, "src/project.ts")).href, file], { cwd: room, env: cleanEnv({ HARNESS_HOME: homeIn(room) }) }), said = out.replace(`${file}:`, "").trim();
  if (code !== 0 || said !== "") throw new Error(`${version.name} does not take its settings: ${said.slice(-500)}`);
}

/** The folder of a version's own keys and link, which its agents are kept out of as from Hamlet's own. */
export const homeIn = (room: string): string => join(room, "home");
/** What a version is started with: a Hamlet's folder of its own, all that shows how the work ended shut, and `first` before all else on PATH. */
export const envIn = (room: string, first: string): Record<string, string> => cleanEnv({ HARNESS_HOME: homeIn(room), HARNESS_SHUT: [...(process.env.HARNESS_SHUT ?? "").split(":"), ownHome()].filter(Boolean).join(":"), PATH: `${first}:${process.env.PATH ?? ""}` });

/** What lies beside the project's settings or one folder up and holds one of these commits, such as another clone of the project: each folder, with
    a file of it that is always there. Not every one is found by laterThan (exam.ts), and whoever reads there finds the accepted change. */
export async function holders(settings: string, commits: readonly (string | null)[], more: readonly string[] = []): Promise<Readonly<{ at: string; file: string }>[]> {
  const up = dirname(settings), all = [...new Set([...[settings, up].flatMap((at) => [at, ...(existsSync(at) ? readdirSync(at).map((name) => join(at, name)) : [])]), ...more])], found: { at: string; file: string }[] = [];
  for (const at of all) {
    // A clone, a worktree, whose .git is a file, or a bare repository.
    const git = [join(at, ".git"), at].find((p) => existsSync(join(p, "HEAD")) || (p !== at && existsSync(p)));
    if (git === undefined) continue;
    for (const sha of commits) if (sha && !found.some((f) => f.at === at) && (await run("git", ["--git-dir", git, "cat-file", "-e", `${sha}^{commit}`], { cwd: "/", env: cleanEnv({ GIT_NO_LAZY_FETCH: "1" }) })).code === 0) found.push({ at, file: existsSync(join(git, "HEAD")) ? join(git, "HEAD") : git });
  }
  return found;
}

/** Says of a version's fence that it is not safe. It names folders and never a case, so it may be shown of a hidden one too. */
export class Unsafe extends NotNow {}

/** Asks the fence of the code in `hamlet` for the start of each file, all in one go, and its Claude Code settings for each folder. */
const ASK = `
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
const { hamlet, cwd, files, folders, mark } = JSON.parse(process.argv[1]), load = (file) => import(pathToFileURL(hamlet + "/src/" + file));
const { guarded } = await load("exec.ts"), { claudeArgs } = await load("claude.ts");
const [program, args] = guarded("sh", ["-c", 'for f; do head -c 100 "$f" 2>/dev/null; echo "$0"; done', mark, ...files], cwd), read = (spawnSync(program, [...args], { cwd, encoding: "utf8" }).stdout ?? "").split(mark + "\\n");
const words = ["build", "review", "orchestrate"].map((mode) => claudeArgs({ attempt: "a", cwd, prompt: "p", session: null, save() {}, mode, schema: {}, onEvent() {}, onLimit() {}, about: "a" }, false, { toolsUrl: () => "http://127.0.0.1:9/none" }).join("\\n"));
console.log(JSON.stringify({ read: files.map((_, i) => read[i] ?? ""), unnamed: folders.filter((f) => !words.every((w) => w.includes(f))) }));
`;

const ancestors = (at: string): string[] => (dirname(at) === at ? [] : [dirname(at), ...ancestors(dirname(at))]);
const canRead = (file: string): boolean => { try { accessSync(file, constants.R_OK); return true; } catch { return false; } };

/** Tries the fence of the version that stands in a room, before each run: it has to be able to read a file of the room, and none in what is shut
    to it, nor in what holds the accepted change (`near`). Throws when it reads one, or when its Claude Code would not be told of one. */
export function tryFence(room: string, env: Readonly<Record<string, string>>, hamlet = join(room, "hamlet"), near: Awaited<ReturnType<typeof holders>> = []): void {
  const cwd = join(room, "repo"), word = randomBytes(12).toString("hex"), name = `.tried-${randomBytes(6).toString("hex")}`;
  const shut = [...new Set([env.HARNESS_HOME, ...(env.HARNESS_SHUT ?? "").split(":"), ...readdirSync(ROOMS).map((n) => join(ROOMS, n)).filter((p) => p !== room)].filter((p) => p?.startsWith("/")))], planted: string[] = [];
  /** A file with a word in it that only the fence keeps from being read. */
  const plant = (at: string): string => {
    const file = join(at, name);
    writeFileSync(file, word, { mode: 0o600, flag: "wx" });
    planted.push(file);
    return file;
  };
  /** What is read of something shut. Nothing is planted where work may be saved just then, since it would be saved with it: in a repository it stands
      in .git, and of a worktree its .git itself is read. In a folder inside of either, any file that is there will do. */
  const inside = (at: string): string => {
    const git = join(at, ".git");
    if (!statSync(at).isDirectory()) return at;
    if (existsSync(git)) return statSync(git).isDirectory() ? plant(git) : git;
    const held = ancestors(at).some((up) => existsSync(join(up, ".git"))) ? readdirSync(at, { withFileTypes: true }).find((f) => f.isFile() && statSync(join(at, f.name)).size > 0 && canRead(join(at, f.name))) : undefined;
    return held === undefined ? plant(at) : join(at, held.name);
  };
  try {
    // Another run may empty its own room just now.
    const own = plant(existsSync(join(cwd, ".git")) ? join(cwd, ".git") : cwd), there = shut.flatMap((p) => { try { return [{ p, file: inside(p) }]; } catch (error: any) { if (error.code !== "ENOENT") throw error; return []; } });
    const ran = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", ASK, JSON.stringify({ hamlet, cwd, files: [own, ...there.map((t) => t.file), ...near.map((n) => n.file)], folders: shut, mark: randomBytes(12).toString("hex") })], { cwd, env, encoding: "utf8", timeout: 120_000, maxBuffer: 50_000_000 });
    if (ran.status !== 0) throw new Unsafe(`its fence could not be tried: ${ran.stderr.trim().slice(-500)}`);
    const { read, unnamed } = JSON.parse(ran.stdout) as { read: string[]; unnamed: string[] }, open = there.filter((_, i) => read[i + 1] !== "").map((t) => t.p);
    const answers = near.filter((_, i) => read[there.length + 1 + i] !== "").map((n) => n.at);
    if (read[0] !== word) throw new Unsafe("no fence can run here, so no version may");
    if (open.length > 0) throw new Unsafe(`its agents could read ${open.join(", ")}`);
    if (answers.length > 0) throw new Unsafe(`its agents could read the accepted change in ${answers.join(", ")}. Name that in HARNESS_SHUT, with a colon between two, and start this again`);
    if (unnamed.length > 0) throw new Unsafe(`its Claude Code is not told that ${unnamed.join(", ")} is shut`);
  } finally {
    planted.forEach((p) => rmSync(p, { force: true }));
  }
}
