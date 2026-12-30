// What a finished change does that may be the owner's to decide, read from the change itself and not from the names of its files. The
// project's own script says it, as main has it, so a change cannot alter the rule that judges it. Database changes are read here too.
import { createHash } from "node:crypto";
import { cleanEnv, run } from "./exec.ts";
import { pathsOverlap } from "./plan.ts";
import type { Project } from "./project.ts";
import type { FileDiff, Repo } from "./repo.ts";
import { isTest } from "./unseen.ts";

/** `part` is a part of the rule in rule.ts. `clear` is false when the thing done is the owner's whatever the reason, such as deleting
    data. When it is true the change may only fix or tighten what it touches, and that can be judged. */
export type Flag = Readonly<{ part: string; path: string; why: string; clear: boolean }>;
export type AskRule = Readonly<{
  /** A script in the repo that is given a base and a commit, and prints `ask: <class> <path> — <why>` for each thing it finds. */
  script: string;
  /** What each class it prints means here. Null is one that is not the owner's. One that is not listed is held. */
  classes: Readonly<Record<string, Readonly<{ part: string; clear: boolean;
    /** A file it names only for what is defined there can be cleared, though what the script finds in a line cannot. */
    named?: true }> | null>>;
  /** Files read here statement by statement, so that a word in a comment holds nothing: the script's own word on lost data is left out for them. */
  migrations: readonly string[];
  /** The same for files that say what the database looks like and are never run on it. */
  mirrors: readonly string[];
}>;

/** Makes something new that holds nothing. */
const EMPTY = /^create\s+(?:unique\s+)?(?:table|index)\b(?!\s+(?:if\s+not\s+exists\s+)?\S+\s+as\b)/i;
/** Cannot change a row that is there, though it touches more than something new: a second reader may clear it. */
const KEEPS = /^(?:alter\s+table\s+\S+\s+add\b|create\s+(?:temp\s+|temporary\s+)?view\b|create\s+virtual\s+table\b|insert\s+into\b(?![\s\S]*\bdo\s+update\b)|pragma\s+(?:defer_foreign_keys|foreign_keys|optimize)\b)/i;

/** The statements of an SQL text, without its comments. A mark inside quotes is neither the start of a comment nor the end of a
    statement, or one could be hidden behind it. Null when a quote or a comment is never closed. What was quoted is left empty. */
export function statements(sql: string): string[] | null {
  const all: string[] = [], close: Readonly<Record<string, string>> = { "'": "'", '"': '"', "`": "`", "[": "]" };
  let now = "";
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if (two === "--") {
      const end = sql.indexOf("\n", i);
      i = end < 0 ? sql.length : end;
      now += " ";
    } else if (two === "/*") {
      const end = sql.indexOf("*/", i + 2);
      if (end < 0) return null;
      i = end + 1;
      now += " ";
    } else if (c in close) {
      // A quote written twice inside quotes ends one text and begins the next, which comes to the same here.
      const end = sql.indexOf(close[c], i + 1);
      if (end < 0) return null;
      i = end;
      now += c + close[c];
    } else if (c === ";") {
      all.push(now);
      now = "";
    } else now += c;
  }
  return [...all, now].map((s) => s.trim().replace(/\s+/g, " ")).filter((s) => s !== "");
}

/** The statements of a migration that do more than make something new and empty. Landed migrations run with nobody watching, so
    whatever is not known here to leave every row as it is waits for the owner: an update, a delete, an insert that updates or
    replaces, a trigger, which writes later on, and any change to a migration that was there before. */
export function migrationFlags(files: readonly FileDiff[], paths: readonly string[]): Flag[] {
  return files.filter((f) => /\.sql$/i.test(f.path) && paths.some((p) => pathsOverlap(p, f.path))).flatMap((f): Flag[] => {
    const flag = (why: string, clear = false): Flag => ({ part: "data", path: f.path, why, clear });
    if (!/^--- \/dev\/null$/m.test(f.patch.split(/^@@/m)[0])) return [flag("changes a migration that was there already")];
    const lines = f.patch.split("\n"), at = lines.findIndex((l) => l.startsWith("@@"));
    const does = at < 0 ? null : statements(lines.slice(at + 1).filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n"));
    if (does === null) return [flag("cannot be read, so nobody can say what it does to the database")];
    return does.filter((s) => !EMPTY.test(s)).map((s) => flag(`runs "${s.slice(0, 80)}" on the database`, KEEPS.test(s)));
  });
}

/** What the script printed. A run that ended any other way says nothing, and that is held too. */
export function readAsks(ran: Readonly<{ code: number | null; out: string; stdout: string }>, rule: AskRule): Flag[] {
  const said = ran.stdout.split("\n").flatMap((l) => { const m = /^ask: (\S+) (.+?) — (.+)$/.exec(l); return m ? [{ name: m[1], path: m[2], why: m[3] }] : []; });
  if (ran.code === 0 && said.length === 0) return [];
  if (ran.code !== 1 || said.length === 0) return [{ part: "unknown", path: "", why: `it could not be told what it does: ${ran.out.trim().slice(-300) || "the script gave no answer"}`, clear: true }];
  const readHere = [...rule.migrations, ...rule.mirrors];
  return said.flatMap(({ name, path, why }) => {
    if (name === "deletes-data" && path.endsWith(".sql") && readHere.some((p) => pathsOverlap(p, path))) return [];
    const kind = Object.hasOwn(rule.classes, name) ? rule.classes[name] : { part: "unknown", clear: false };
    return kind === null ? [] : [{ part: kind.part, clear: kind.clear || ("named" in kind && kind.named === true && why.startsWith("changes a file")), path, why }];
  });
}

/** Null when the project has no such rule, and then its guarded paths alone hold a change. */
export async function flagsOf(project: Project, repo: Repo, base: string, sha: string, files: readonly FileDiff[], signal?: AbortSignal): Promise<Flag[] | null> {
  const { asks } = project;
  if (asks === null) return null;
  const ran = await repo.onUpstream(asks.script).then((script) => run("bash", ["-s", base, sha], { cwd: project.repo, env: cleanEnv(), input: script, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(120_000)]) })).catch((error: Error) => ({ code: null, out: error.message, stdout: "" }));
  const all = [...readAsks(ran, asks), ...migrationFlags(files, asks.migrations)];
  return [...new Map(all.map((f) => [JSON.stringify(f), f])).values()];
}

/** The change itself as one short id: the lines it adds and removes in each file. A move to a newer main does not alter it. */
export function printOf(files: readonly FileDiff[]): string {
  const lines = [...files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => {
    const all = f.patch.split("\n"), at = all.findIndex((l) => l.startsWith("@@"));
    // A file with no lines to show, such as a picture, is known by its header, which names its content.
    return [f.path, ...(at < 0 ? all : all.slice(at).filter((l) => /^[+-]/.test(l)))].join("\n");
  });
  return createHash("sha256").update(lines.join("\0")).digest("hex");
}

/** The same id without the change's test files, or null when it is nothing but those. A test file that the app itself brings in is not
    left out (Repo.diff). Two versions with one core do the same to the app. */
export function coreOf(files: readonly FileDiff[]): string | null {
  const own = files.filter((f) => f.runs || !isTest(f.path));
  return own.length === 0 ? null : printOf(own);
}

/** Whether what a change was found to do is outside its test files, so that a yes to it holds as long as the core is the same. */
export const inCore = (f: Pick<Flag, "path">): boolean => f.path !== "" && !isTest(f.path);

export const said = (flags: readonly Flag[]): string => flags.map((f) => `${f.path === "" ? "" : `${f.path}: `}${f.why}`).join("; ");
