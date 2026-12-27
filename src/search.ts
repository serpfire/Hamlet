// Search over everything the harness knows. What is in its own store answers at once; the files on main and each source
// answer on their own, so a slow one never holds the rest back.
import type { Repo } from "./repo.ts";
import type { Sources } from "./sources.ts";
import type { Store } from "./store.ts";
import { isSession, named } from "./who.ts";

/** One thing found. `kind` and `id` are the address the page opens; `part` is the tab inside it. */
export type Hit = Readonly<{ group: string; kind: string; id: string; part?: string; title: string; note: string; text: string; at: number | null }>;
const MOST = 40;

const wordsIn = (asked: string): string[] => [...new Set(asked.toLowerCase().split(/\s+/).filter((w) => w !== ""))].slice(0, 8);

/** The part of a text that holds the words, in one line. */
export function snippet(text: string, words: readonly string[], size = 180): string {
  const flat = text.replace(/\[\[file:\d+ ([^\]\n]+)\]\]/g, "$1").replace(/`|\*\*/g, "").replace(/\s+/g, " ").trim(), low = flat.toLowerCase();
  const at = Math.max(0, Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), flat.length) - 50);
  const from = at >= flat.length ? 0 : at;
  return `${from > 0 ? "…" : ""}${flat.slice(from, from + size)}${from + size < flat.length ? "…" : ""}`;
}

type Shelf = Readonly<{ group: string; sql: string; hit: (row: any) => Omit<Hit, "group" | "text"> }>;
/** Each query gives rows with `name`, what is matched first, and `body`, the rest of it. */
const SHELVES: readonly Shelf[] = [
  { group: "Tasks", sql: "select t.id, t.id || ' ' || t.title name, t.brief || ' ' || coalesce((select note from attempts a where a.task = t.id and a.n = t.attempt), '') body, t.title, t.state, c.state car, (select max(at) from events where ref = t.id) at from tasks t left join cars c on c.task = t.id",
    hit: (r) => ({ kind: "task", id: r.id, title: r.title, note: `${r.id}, ${r.car === "landed" ? "shipped" : r.state}`, at: r.at }) },
  { group: "Swarms", sql: "select id, id || ' ' || goal name, '' body, goal title, state, (select max(at) from events where ref = swarms.id) at from swarms where hidden is not 'deleted' and id not like 'quick-%'",
    hit: (r) => ({ kind: "page", id: `swarms/${r.id}`, title: r.title, note: `${r.id}, ${r.state}`, at: r.at }) },
  { group: "Chat", sql: "select seq id, '' name, json_extract(data, '$.text') body, type, json_extract(data, '$.from') who, at from events where type in ('chat.line', 'chat.reply') and coalesce(json_extract(data, '$.from'), '') <> 'harness'",
    hit: (r) => ({ kind: "line", id: String(r.id), title: r.type === "chat.reply" ? "Hamlet" : r.who === "owner" ? "You" : "Claude session", note: "", at: r.at }) },
  { group: "Choices", sql: "select d.task id, d.question name, d.options || ' ' || coalesce(d.answer, '') body, d.question title, d.answer, d.by, d.stage, (select max(at) from events where ref = d.id) at from decisions d",
    hit: (r) => ({ kind: "task", id: r.id, title: r.title, note: r.answer === null ? (r.stage === "owner" ? "waiting for you" : "with Hamlet") : `${r.by === "owner" ? "you chose" : isSession(r.by ?? "") ? `chosen by ${named(r.by)}` : "decided for you"}: ${r.answer}`, at: r.at }) },
  { group: "Memory", sql: "select id, text name, coalesce(why, '') body, text title, kind, state, replaced_by, at from memory",
    hit: (r) => ({ kind: "page", id: "memory", title: r.title, note: r.state === "retired" ? `${r.kind}, ${r.replaced_by === null ? "forgotten" : "replaced"}` : r.kind, at: r.at }) },
  { group: "Agent messages", sql: "select case when instr(m.sender, '/') then m.sender else m.recipient end id, '' name, m.body, m.sender, m.recipient, null at from messages m",
    hit: (r) => ({ kind: "task", id: r.id, part: "messages", title: `${isSession(r.sender) ? named(r.sender) : r.sender} to ${r.recipient}`, note: "", at: null }) },
  { group: "Attached files", sql: "select id, name, '' body, name title, at from files", hit: (r) => ({ kind: "file", id: String(r.id), title: r.title, note: "", at: r.at }) },
];

export class Search {
  private readonly store: Store;
  private readonly repo: Repo;
  private readonly sources: Sources;

  constructor(store: Store, repo: Repo, sources: Sources) {
    this.store = store;
    this.repo = repo;
    this.sources = sources;
  }

  /** Every place that answers by itself. The page asks each one, and shows what has come. */
  places(): string[] {
    return ["harness", "files", ...this.sources.all.keys()];
  }

  async find(place: string, asked: string): Promise<readonly Hit[]> {
    const words = wordsIn(asked);
    if (words.length === 0) return [];
    return place === "harness" ? this.here(words) : place === "files" ? this.files(asked.trim(), words) : this.sources.find(place, asked.trim());
  }

  /** Rows that hold every word: those with them all in the name first, then the newest. */
  private here(words: readonly string[]): Hit[] {
    const has = (column: string): string => words.map(() => `instr(lower(${column}), ?) > 0`).join(" and ");
    return SHELVES.flatMap(({ group, sql, hit }) =>
      this.store.all(`select *, (${has("name")}) named from (${sql}) where ${has("name || ' ' || body")} order by named desc, at desc, id desc limit ${MOST}`, ...words, ...words)
        .map((r): Hit => ({ group, ...hit(r), text: r.body && !r.named ? snippet(r.body, words) : "" })));
  }

  private async files(asked: string, words: readonly string[]): Promise<Hit[]> {
    const hit = (path: string, line = "", text = ""): Hit => ({ group: "Files", kind: "doc", id: line ? `${path}:${line}` : path, title: path.split("/").at(-1)!, note: line ? `${path}, line ${line}` : path, text, at: null });
    const named = (await this.repo.listMain()).filter((p) => words.every((w) => p.toLowerCase().includes(w))).sort((a, b) => a.length - b.length).slice(0, 15);
    const inside = asked.length < 3 ? [] : (await this.repo.grepMain(asked)).filter((m) => !named.includes(m.path)).slice(0, MOST - named.length);
    return [...named.map((p) => hit(p)), ...inside.map((m) => hit(m.path, m.line, snippet(m.text, words)))];
  }
}
