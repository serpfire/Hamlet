// One edit to one protected file. Builders cannot write under .claude: their sandbox refuses it, and that stays so. The orchestrator may
// grant one task one edit to one named file there, and Hamlet itself then writes the text the builder hands in, into that task's worktree
// and nowhere else. The change is checked, reviewed and held for the owner as any other, so a grant lets nothing land.
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean } from "./answers.ts";
import { Refused, type Engine } from "./engine.ts";
import { pathsOverlap } from "./plan.ts";
import { needPower, powerOn, usedPower } from "./powers.ts";
import type { Project } from "./project.ts";
import type { Store } from "./store.ts";

type Grant = Readonly<{ file: string; why: string; seq: number }>;
const key = (task: string): string => `grant.${task}`, LONGEST = 200_000;
/** Text that agents read. What runs, guards, permits or limits is in other folders, and none of those is here. */
const OPEN = [".claude/skills/**", ".claude/agents/**", ".claude/commands/**", ".claude/reference/**", ".claude/lessons/**", ".claude/patterns/**", ".claude/design/**"];
const SECRET = /secret|credential|password|token|private|permission|settings|approval|\.env|\.pem$|\.key$/i;
/** A Mac's disk takes `Skill.md` and `SKILL.md` for one file, so names are held against each other without their case. */
const low = (text: string): string => text.normalize("NFC").toLowerCase();
/** Whether this is a plain file under `root` by exactly that name, reached through no link: null when there is none. */
function plain(root: string, file: string): boolean | null {
  const at = join(realpathSync.native(root), file);
  try {
    return lstatSync(at).isFile() && realpathSync.native(at) === at;
  } catch {
    return null;
  }
}

/** Why this file is not one a grant can be for, or null. */
export function notGrantable(file: string, project: Project): string | null {
  const name = low(file);
  if (!/^\.claude\/(?:[\w-][\w.-]*\/)+[\w-][\w.-]*$/.test(file) || file.split("/").includes("..")) return "name one file under .claude by its exact path: no folder and no pattern";
  if (!/\.md$/i.test(file)) return "only a text that agents read (.md) can be granted, and nothing that runs or sets anything";
  if (!OPEN.some((p) => pathsOverlap(p, name))) return `it is outside what can be granted: ${OPEN.join(", ")}`;
  if (SECRET.test(file)) return "its name speaks of secrets, settings or permissions";
  if (project.rules.oneWay.paths.some((p) => pathsOverlap(low(p), name))) return "it is one of the files the owner guards";
  // Whatever the settings of Hamlet name is a rule, a guard or a check that Hamlet itself goes by.
  if (low(JSON.stringify(project)).includes(name) || project.guides.skills.some((s) => name.startsWith(`${low(s).replace(/\/$/, "")}/`))) return "Hamlet's own settings go by it, so it is one of the rules that hold you";
  return null;
}

export function grantEdit(engine: Engine, project: Project, task: string, file: string, why: string, by: string): string {
  const { store } = engine;
  needPower(store, "edit-protected", by);
  const no = notGrantable(file, project), row = store.one("select state from tasks where id = ?", task);
  if (no !== null) throw new Refused([`${file}: ${no}`]);
  // The repo's own copy may be older than main, so one that is missing there is looked at when the edit comes.
  if (existsSync(project.repo ?? "") && plain(project.repo, file) === false) throw new Refused([`${file} is not a plain file by exactly that name. Give its path as it stands on the disk, letter for letter`]);
  if (!row || !["open", "running", "waiting"].includes(row.state)) throw new Refused([row ? `${task} is ${row.state}: a grant is for a task that is still to be done` : `no task ${task}`]);
  if (why.trim().length < 15) throw new Refused(["why says what the edit is for, for the owner to read"]);
  if (open(store, task) !== null) throw new Refused([`${task} has a grant already. One at a time`]);
  // Refused when another unfinished task may change it.
  engine.takeFiles(task, [file], why);
  store.tx(() => {
    store.set(key(task), JSON.stringify({ file, why: why.trim(), seq: store.one("select max(seq) seq from events")!.seq } satisfies Grant));
    usedPower(store, "edit-protected", task, `Let it make one edit to ${file}: ${why.trim()}`, { file });
  });
  engine.send(by, task, "note", `You may change ${file} once, for this: ${why.trim()}\nYour own Edit and Write cannot reach it. Read it, then hand in its whole new text with edit_protected. That works once, and only while you are on this task.`);
  return `Granted. It ends when it is used or when ${task} ends.`;
}

/** The grant of a task that can still be used. One ends with its task: finished, failed or dropped since, it is over, also when the task is
    taken up again. */
function open(store: Store, task: string): Grant | null {
  const kept: Grant | null = JSON.parse(store.setting(key(task)) ?? "null");
  return kept === null || store.one("select 1 from events where ref = ? and type in ('task.done', 'task.failed', 'task.dropped') and seq > ? limit 1", task, kept.seq) ? null : kept;
}

/** What an edit leaves as it was. The head of a skill, command or agent says what it may use and on which model, and is read here both to a
    line of its own and to the first --- at all. The rest are the shell commands that run by themselves when the text is opened: Claude Code
    takes them from anywhere in a line, also in a list or a quote. A short one it takes only after white space, which pairs the marks in
    another way than a plain search does, so both are held. */
const RIGHTS = [/^\s*---\s*\n[\s\S]*?\n[^\S\n]*---[^\S\n]*(?=\n|$)/g, /^\s*---\s*\n[\s\S]*?---/g, /```!\s*\n?[\s\S]*?\n?```/g, /^[^\S\n]*```+[^\S\n]*!.*(?:\n[\s\S]*?^[^\S\n]*```+)?/gm, /!`[^`]*`/g, /(?<=^|\s)!`[^`]+`/gm];
const rights = (text: string): string => JSON.stringify(RIGHTS.map((r) => [...text.replace(/\r\n?/g, "\n").matchAll(r)].map((m) => m[0])));

/** Writes the file for the task's own builder, once. `tree` is that task's worktree. */
export function editProtected(store: Store, project: Project, task: string, tree: string, file: string, text: string): string {
  const grant = open(store, task);
  if (grant === null || grant.file !== file) throw new Refused([grant === null ? "you have no grant to change a protected file. Ask the orchestrator with ask_lead" : `your grant is for ${grant.file} and no other file`]);
  // Asked again, since the owner may have switched it off, or changed what is guarded, after it was given.
  const no = powerOn(store, "edit-protected") ? notGrantable(file, project) : "The owner has switched this off";
  if (no !== null) throw new Refused([`${file}: ${no}`]);
  if (store.one("select state from tasks where id = ?", task)?.state !== "running") throw new Refused(["your task is not being worked on"]);
  // A link in its place, or in the place of a folder above it, could lead out of the worktree, and a name in another case is another file's.
  const at = join(realpathSync.native(tree), file);
  if (plain(tree, file) !== true) throw new Refused([`${file} is not a plain file in your worktree. A grant changes a file that is there`]);
  const was = readFileSync(at, "utf8");
  if (text.trim() === "" || text.length > LONGEST) throw new Refused([text.trim() === "" ? "text is the whole new text of the file, and it is empty" : `text is over ${LONGEST} letters`]);
  if (/\r(?!\n)/.test(text)) throw new Refused(["it ends a line with a lone carriage return, which hides the lines at its top. End lines as the file does"]);
  if (text === was) throw new Refused(["that is the text it has now, so your edit is still open"]);
  if (clean(text) !== text && clean(was) === was) throw new Refused(["it would hold something that looks like a password, key or token"]);
  if (rights(text) !== rights(was)) throw new Refused(["it changes the lines between --- at its top, or a command that runs by itself (!`…`). A grant is for the words alone: leave those as they were"]);
  store.tx(() => {
    // Used up first: a write that is cut off is not tried again.
    store.set(key(task), null);
    store.event("grant.used", task, { file, was: was.length, now: text.length });
  });
  writeFileSync(at, text);
  return `${file} is changed. That was your one edit.`;
}
