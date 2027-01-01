// The store: one SQLite file. Every change is one transaction that writes the event, the state it leads to and any
// work it triggers, so a crash leaves either all of a step or none of it.
import { DatabaseSync } from "node:sqlite";
import { SCHEMA as MACHINE } from "./pace.ts";
import { PULLS } from "./pulls.ts";

const SCHEMA = `
create table if not exists events (seq integer primary key autoincrement, at integer not null, type text not null, ref text not null, data text not null);
create table if not exists swarms (id text primary key, goal text not null, state text not null check (state in ('running','paused','done')));
create table if not exists tasks (
  id text primary key, swarm text not null references swarms(id), key text not null, title text not null, brief text not null,
  files text not null, checks text not null, kind text not null,
  state text not null check (state in ('open','running','waiting','checking','done','failed','dropped')),
  attempt integer not null default 0, provider text, unique (swarm, key));
create table if not exists deps (task text not null references tasks(id), needs text not null references tasks(id), primary key (task, needs));
create table if not exists attempts (
  id text primary key, task text not null references tasks(id), n integer not null, provider text not null,
  turns integer not null default 0, state text not null check (state in ('running','waiting','checking','passed','failed')), note text not null default '');
create table if not exists messages (
  id integer primary key autoincrement, swarm text not null, sender text not null, recipient text not null, kind text not null,
  body text not null, reply_to integer, turn text);
create table if not exists effects (
  key text primary key, kind text not null, ref text not null, data text not null,
  state text not null check (state in ('pending','started','done')), starts integer not null default 0,
  queued integer not null default 0, began integer, ended integer, outcome text, tokens integer, model text);
create table if not exists riding (batch text not null, task text not null, primary key (batch, task));
create table if not exists decisions (
  id text primary key, task text not null references tasks(id), question text not null, options text not null, recommended text not null,
  one_way integer not null, answer text, by text, message integer not null);
create table if not exists sessions (attempt text primary key, session text not null);
create table if not exists commits (task text primary key references tasks(id), base text not null, sha text not null, small integer not null default 0, paths text not null default '[]');
create table if not exists results (tree text not null, command text not null, ok integer not null, output text not null, ms integer not null, at integer not null, primary key (tree, command));
create table if not exists file_times (tree text not null, command text not null, times text not null, at integer not null, primary key (tree, command));
create table if not exists findings (
  id integer primary key autoincrement, task text not null, sha text not null, reviewer text not null, shadow integer not null, severity text not null,
  file text not null, line integer not null, problem text not null, harm text not null, proof text, answer text, verdict text,
  state text not null check (state in ('proven','unproven','false','minor','fixed','answered')));
create table if not exists looks (
  task text not null, look integer not null, tree text not null, path text not null, size text not null, file text not null, problems text not null, blocks text not null, at integer not null);
create table if not exists flakes (command text not null, tree text not null, at integer not null, primary key (command, tree));
create table if not exists alikes (print text primary key, a text not null, b text not null, score real not null, close real, sure real not null, part real, at integer not null);
create table if not exists shared (print text primary key, said text not null, at integer not null);
create table if not exists meanings (print text primary key, numbers blob not null);
create table if not exists reds (id integer primary key autoincrement, command text not null, tree text not null, output text not null, ms integer not null, at integer not null);
create table if not exists cars (
  task text primary key references tasks(id), sha text not null, state text not null check (state in ('queued','held','batched','landed','ejected','removed','reverted')),
  small integer not null default 0, rank integer not null default 0, ejects integer not null default 0, approved integer not null default 0,
  batch integer, landed text, note text not null default '');
create table if not exists batches (
  id integer primary key autoincrement, cars text not null, small integer not null default 0, bad text, out text, surfaces text not null default '[]', base text, head text, tries integer not null default 0,
  state text not null check (state in ('building','checking','blaming','pushing','deploying','waiting','reverting','done','split','failed')), note text not null default '');
create table if not exists memory (
  id integer primary key autoincrement, kind text not null check (kind in ('preference','fact','lesson')), text text not null, source text not null, at integer not null,
  measure text, before real, after real, tasks integer not null default 0, helped integer, state text not null default 'active' check (state in ('active','retired')), why text);
create table if not exists improvements (
  id integer primary key autoincrement, title text not null, why text not null, at integer not null, state text not null default 'open' check (state in ('open','accepted','declined')));
create table if not exists changes (
  id integer primary key autoincrement, title text not null, why text not null default '', does text not null default '', system text, measure text, problem text, trial text, proof text,
  at integer not null, improvement integer unique, undo integer);
create table if not exists files (id integer primary key autoincrement, name text not null, ext text not null, at integer not null);
create table if not exists comments (id integer primary key autoincrement, task text not null, message integer not null, spot text not null, at integer not null);
create table if not exists tours (task text primary key references tasks(id), about text not null, items text not null, at integer not null);
create table if not exists processes (pid integer primary key, started text not null, about text not null);
create table if not exists settings (key text primary key, value text not null);
create table if not exists wakes (id integer primary key autoincrement, at integer not null, why text not null, task text references tasks(id));
create table if not exists yeses (task text not null references tasks(id), part text not null, path text not null, print text not null, by text not null, words text not null, at integer not null, primary key (task, part, path, print));
create table if not exists requests (line integer primary key, what text not null, how text not null, task text references tasks(id), closed text);
create index if not exists messages_to on messages (recipient, turn);
create index if not exists events_of on events (ref, type, seq);
create index if not exists events_by on events (type, seq) where seq > 0;
`;

/** Made once the columns below are there. Each line of the chat is looked up by effects_line, and only where a question says `queued >= 0`, which holds for
    every effect: without that, SQLite would also take this index where other effects of the chat are listed, and give them in its order. */
const LATER = `
create index if not exists effects_line on effects (json_extract(data, '$.line')) where kind = 'chat' and queued >= 0;
create index if not exists looks_of on looks (task, look, at);
create index if not exists effects_left on effects (kind, state) where state != 'done' and queued >= 0;
create index if not exists tasks_left on tasks (state) where state not in ('done', 'dropped') and attempt >= 0;
`;

/** Columns added since a table was first made. An older file gains them when it is opened. */
const ADDED: readonly (readonly [table: string, column: string, type: string])[] = [
  ["alikes", "close", "real"], ["alikes", "part", "real"],
  ["swarms", "hidden", "text"],
  ["looks", "phone", "text"],
  ["tasks", "source", "text"], ["batches", "surfaces", "text not null default '[]'"], ["batches", "out", "text"], ["batches", "why", "text"], ["batches", "proof", "text"], ["effects", "queued", "integer not null default 0"], ["effects", "began", "integer"], ["effects", "ended", "integer"],
  ["decisions", "stage", "text not null default 'owner'"], ["decisions", "touches", "text not null default '[]'"], ["decisions", "asks", "integer not null default 0"], ["decisions", "why", "text"], ["decisions", "checked", "text"], ["decisions", "effects", "text"], ["decisions", "part", "text"],
  ["decisions", "covers", "text not null default '[]'"], ["decisions", "go", "text"], ["decisions", "closes", "text"], ["commits", "asks", "text"], ["commits", "print", "text"], ["commits", "core", "text"], ["yeses", "core", "text"], ["changes", "promised", "integer"], ["improvements", "owner", "integer not null default 0"], ["improvements", "said", "text"], ["improvements", "built", "text"], ["looks", "screen", "text"], ["memory", "replaced_by", "integer"], ["memory", "planner", "integer not null default 0"], ["memory", "tested", "text"], ["memory", "figures", "text"], ["findings", "short", "text"], ["findings", "taken", "text"], ["findings", "before", "text"], ["improvements", "rank", "integer not null default 0"], ["improvements", "part", "text"], ["wakes", "happens", "text"], ["wakes", "seq", "integer"], ["wakes", "gap", "integer"], ["wakes", "again", "integer not null default 0"], ["looks", "outside", "integer not null default 0"], ["effects", "outcome", "text"], ["effects", "tokens", "integer"], ["effects", "model", "text"],
];

/** Said in a query for all events of one type, this lets it use the index for that, events_by. It holds for every event. Without it SQLite would also take that index where events are looked for by type and part of a ref, which is a thousand times slower. */
export const BY_TYPE = "seq > 0";
/** The same for the few effects that are not done, for what is asked again and again: this and no other question takes effects_left. */
export const LEFT = "state != 'done' and queued >= 0";

export type Row = Record<string, any>;
/** What only reads needs of a store. */
export type Reader = Pick<Store, "all" | "one" | "now">;

export class Store {
  readonly db: DatabaseSync;
  readonly now: () => number;

  constructor(path: string, now: () => number) {
    this.db = new DatabaseSync(path);
    this.now = now;
    this.db.exec("pragma journal_mode = wal; pragma synchronous = full; pragma foreign_keys = on; pragma busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    this.db.exec(MACHINE);
    ADDED.filter(([t, c]) => !this.all(`pragma table_info(${t})`).some((x) => x.name === c)).forEach(([t, c, type]) => this.db.exec(`alter table ${t} add column ${c} ${type}`));
    this.db.exec(LATER);
    // Links from before this table, each kind filled in once only, since a link may be taken away again: a task that was taken in as a
    // pull request says so in its source, and one that went up as one in its setting.
    const linked = this.one("select 1 from sqlite_master where type = 'table' and name = 'pulls'") !== undefined;
    this.db.exec(PULLS);
    if (!linked) this.db.exec("insert or ignore into pulls (task, number, at) select id, cast(substr(source, 6) as integer), 0 from tasks where source glob 'pull:[0-9]*'");
    if (this.setting("linked.opened") === null) this.tx(() => {
      this.run("insert or ignore into pulls (task, number, at) select t.id, cast(s.value as integer), 0 from settings s join tasks t on s.key = 'pull.' || t.id");
      this.set("linked.opened", "1");
    });
  }

  all(sql: string, ...args: (string | number | null)[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }

  one(sql: string, ...args: (string | number | null)[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }

  run(sql: string, ...args: (string | number | null | Uint8Array<ArrayBuffer>)[]): number {
    return Number(this.db.prepare(sql).run(...args).changes);
  }

  setting(key: string): string | null {
    return this.one("select value from settings where key = ?", key)?.value ?? null;
  }

  /** Null removes it. */
  set(key: string, value: string | null): void {
    if (value === null) this.run("delete from settings where key = ?", key);
    else this.run("insert into settings (key, value) values (?, ?) on conflict do update set value = excluded.value", key, value);
  }

  /** The plan a provider uses now. `main` is the sign-in its CLI already had. */
  /** The plan a provider uses now, or "" when the owner stopped using any. */
  plan(provider: string): string {
    return this.setting(`plan.${provider}`) ?? "main";
  }

  event(type: string, ref: string, data: unknown = {}): void {
    this.run("insert into events (at, type, ref, data) values (?, ?, ?, ?)", this.now(), type, ref, JSON.stringify(data));
  }

  tx<T>(work: () => T): T {
    this.db.exec("begin immediate");
    try {
      const value = work();
      this.db.exec("commit");
      return value;
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
