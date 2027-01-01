// What was said and done in past tasks, copied into one folder for an agent that has to find out why they went wrong (ideas.ts). It is
// shut out of the transcripts and of Hamlet's log themselves, so it sees the tasks it is given and no others.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sessionId } from "./claude.ts";
import type { Reader, Row } from "./store.ts";

/** The most of one thing that was said or that a tool gave back, of why one setback came, and of why any other log entry was written. */
const LONG = 4000, WHY = 1000, SHORT = 200;
/** The entries that say what sent work back or held it up, by which the audit names a cause (audit/facts.ts). */
export const SETBACKS: readonly string[] = ["attempt.failed", "task.sent-back", "checks.ended", "review.ended", "turn.ended"];
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)} [cut, ${text.length - most} more characters]` : text);
const said = (value: unknown): string => (typeof value === "string" ? value : "");

/** The log's entries of a task and of its tries, in order. What its agents said and used is left to their sessions. */
export const entriesOf = (store: Reader, task: string): Row[] => store.all("select seq, type, ref, data from events where (ref = ? or (ref > ? and ref < ?)) and type not in ('worker.said', 'worker.used') order by seq", task, `${task}#`, `${task}$`);

/** Why a log entry was written, in its own words. */
export function whyOf(e: Row): string {
  const d = JSON.parse(e.data);
  if (Array.isArray(d.failures)) return d.failures.join("\n\n");
  return [d.send, d.stuck, d.why, d.said, d.problem, d.text].map(said).find((t) => t !== "") ?? "";
}

/** One line of a session as Claude Code writes it, or nothing: it holds other kinds of lines too, and may hold newer ones. */
function lineOf(raw: string, short: (text: string) => string): string[] {
  let line: any;
  try {
    line = JSON.parse(raw);
  } catch {
    return [];
  }
  if (line?.type !== "user" && line?.type !== "assistant") return [];
  const { content } = line.message ?? {}, who = line.type === "user" ? "told" : "said";
  if (typeof content === "string") return [`${who}: ${short(content)}`];
  return !Array.isArray(content) ? [] : content.flatMap((b: any) => {
    if (b?.type === "text") return [`${who}: ${short(said(b.text))}`];
    if (b?.type === "tool_use") return [`used ${b.name}: ${short(JSON.stringify(b.input ?? {}))}`];
    if (b?.type !== "tool_result") return [];
    return [`got: ${short(typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => said(c?.text)).join("\n") : "")}`];
  });
}

export type Gathered = Readonly<{ /** Each file's name with its task. */ files: readonly Readonly<{ name: string; task: string }>[]; /** The sessions that are not there any more. */ missing: readonly string[]; characters: number }>;
/** Writes one text file for each task: what it was for, its log entries as `#seq type why`, and each session of its builders and reviewers in order.
    `folders` are the folders of the sign-ins, each with its `projects`. No more than `most` characters in all, and the same share for each task. All that others wrote goes through `clean`, before any of it is cut: half of a name would not be known for one. */
export function gather(store: Reader, folders: readonly string[], tasks: readonly string[], to: string, most: number, clean: (text: string) => string = String): Gathered {
  const places = folders.map((f) => join(f, "projects")).filter((p) => existsSync(p)).flatMap((p) => readdirSync(p).map((d) => join(p, d))), missing: string[] = [], short = (text: string, most = LONG): string => cut(clean(text), most);
  let characters = 0;
  const files = tasks.map((task, i) => {
    const share = Math.floor((most - characters) / (tasks.length - i)), row = store.one("select title, brief from tasks where id = ?", task), end = "\n[The rest is left out here, since there is too much.]\n";
    // Half of the share at most, or a task with much in the log would leave no room for what was said.
    const log = cut(entriesOf(store, task).map((e) => `#${e.seq} ${e.type} ${short(whyOf(e), SETBACKS.includes(e.type) ? WHY : SHORT)}`.trimEnd()).join("\n"), Math.floor(share / 2));
    let text = `# ${task}: ${clean(row?.title ?? "")}\n\n${short(row?.brief ?? "")}\n\n# What Hamlet's log says of it\n\n${log}\n`;
    for (const call of callsOf(store, task)) {
      // What is cut away in the end is not read.
      if (text.length > share) break;
      for (let part = 0, parts = Number(store.one("select value from settings where key = ?", `part.${call}`)?.value ?? 0); part <= parts; part += 1) {
        const found = places.map((p) => join(p, `${sessionId(call, part)}.jsonl`)).filter((f) => existsSync(f));
        const lines = found.flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((l) => lineOf(l, short)));
        text += `\n# Session ${call}${part > 0 ? `, part ${part + 1}` : ""}\n\n`;
        if (lines.length > 0) text += `${lines.join("\n")}\n`;
        else (missing.push(`${call}${part > 0 ? `~${part}` : ""}`), text += `Its transcript is missing.${part > 0 ? "" : ` This is what Hamlet's log kept of it:\n${store.all("select type, data from events where ref = ? and type in ('worker.said', 'worker.used') order by seq", call).map((e) => `${e.type.slice(7)}: ${short(said(JSON.parse(e.data).text))}`).join("\n")}`}\n`);
      }
    }
    const kept = text.length > share ? `${text.slice(0, Math.max(0, share - end.length))}${end}`.slice(0, share) : text, name = `${i + 1}-${task.replaceAll("/", "--")}.txt`;
    writeFileSync(join(to, name), kept, { mode: 0o600 });
    characters += kept.length;
    return { name, task };
  });
  return { files, missing, characters };
}

/** What each session of a task is known by: its tries, each with the reviewers that read it after it. */
const callsOf = (store: Reader, task: string): string[] => store.all("select id from attempts where task = ? order by n", task)
  .flatMap(({ id }) => [id as string, ...store.all("select json_extract(data, '$.reviewer') name, min(seq) seq from events where ref = ? and type = 'worker.review' group by name order by seq", id).map((r) => `${id}:${r.name}`)]);
