// The log of every question asked of the owner and how it was answered, for any Claude session on this machine to read. It is built
// whole from the database each time something changes, and the database is only ever read. What was not recorded is null.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Row, Store } from "./store.ts";
import { isRelay, isSession, named } from "./who.ts";

export type Entry = Readonly<{
  id: string; kind: "choice" | "screen" | "session"; task: string | null; task_title: string | null; swarm: string | null; asked_at: string | null;
  question: string; options: readonly string[]; recommendation: string | null; answer: string | null; note: string | null; answered_at: string | null;
  answered_by: string | null; given_by_owner: boolean | null; status: "open" | "answered" | "withdrawn" }>;
type Asked = Readonly<{ path: string; on: string; ask: string; answers?: readonly string[]; answer?: string }>;

export const UNKNOWN = "The owner's page or a session, not recorded";
const LOG = "hamlet-answers.jsonl", SESSIONS = "from-sessions.jsonl", WATCHED = "type in ('decision.asked', 'decision.answered', 'decision.changed', 'tour.made', 'tour.answered', 'tour.dismissed', 'tour.closed', 'decision.open', 'decision.withdrawn')";
const time = (at: number | null | undefined): string | null => (at === null || at === undefined ? null : new Date(at).toISOString());

/** Anything that looks like a password, key or token is taken out. */
const HIDDEN = [
  /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*-----|$)/g, /\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]+)?/g, /\b(?:sk|pk|rk)[-_][\w-]{16,}/g, /\b(?:gh[opsur]_|github_pat_|xox[abprs]-|glpat-)[\w-]{10,}/g,
  /\bAIza[\w-]{30,}/g, /\bya29\.[\w-]{20,}/g, /\bAKIA[A-Z0-9]{16}\b/g, /\bwhsec_\w{16,}/g, /(?<=\bBearer\s+)[\w.~+/=-]{16,}/gi, /(?<=\b(?:password|passwd|secret|token|api[ _-]?key)\s*[:=]\s*)["']?[^\s"',;]{8,}/gi, /(?<=[?&]key=)[\w-]{8,}/g,
];
export const clean = (text: string): string => HIDDEN.reduce((t, p) => t.replace(p, "[left out]"), text);

function choices(store: Store): Entry[] {
  const events = new Map<string, Row[]>();
  store.all("select seq, at, type, ref, data from events where type like 'decision.%' order by seq").forEach((e) => events.set(e.ref, [...(events.get(e.ref) ?? []), e]));
  return store.all("select d.*, t.title, t.swarm from decisions d join tasks t on t.id = d.task where not (d.stage = 'lead' and (d.answer is null or d.by = 'dropped')) order by d.rowid").map((d) => {
    const mine = events.get(d.id) ?? [], last = mine.findLast((e) => e.type === "decision.answered" || e.type === "decision.changed");
    // Who sent it is noted just before the answer it belongs to.
    const before = last && mine.findLast((e) => e.seq < last.seq && e.type !== "decision.open"), via = before?.type === "decision.channel" ? JSON.parse(before.data).via : null;
    // A question whose work was dropped was never answered.
    if (d.by === "dropped") return { id: d.id, kind: "choice", task: d.task, task_title: d.title, swarm: d.swarm, asked_at: time(mine.find((e) => e.type === "decision.asked")?.at), question: d.question, options: JSON.parse(d.options), recommendation: d.recommended, answer: null, note: d.why ?? d.checked ?? null, answered_at: null, answered_by: null, given_by_owner: null, status: "withdrawn" };
    const [by, owner] = d.answer === null ? [null, null] : isRelay(d.by) ? [named(d.by), false] : isSession(d.by) ? [`${named(d.by)}, which settled it without the owner`, false] : d.by === "orchestrator" ? ["the orchestrator, which settled it without the owner", false] : d.by === "rule" ? ["the harness, which took the recommended answer", false] : via === "session" ? ["a session, in the owner's name", false] : via === "page" ? ["The owner, on the page", true] : [UNKNOWN, null];
    return { id: d.id, kind: "choice", task: d.task, task_title: d.title, swarm: d.swarm, asked_at: time(mine.find((e) => e.type === "decision.asked")?.at), question: d.question, options: JSON.parse(d.options),
      recommendation: d.recommended, answer: d.answer, note: d.why ?? d.checked ?? null, answered_at: d.answer === null ? null : time(last?.at), answered_by: by, given_by_owner: owner, status: d.answer === null ? "open" : "answered" };
  });
}

const screenId = (task: string, q: Asked): string => `screen:${createHash("sha256").update(JSON.stringify([task, q.path, q.on, q.ask])).digest("hex").slice(0, 16)}`;

function screens(store: Store): Entry[] {
  const now = new Map(store.all("select task, items from tours").map((r) => [r.task as string, JSON.parse(r.items) as Asked[]]));
  const events = store.all("select at, type, ref, data from events where type in ('tour.made', 'tour.answered', 'tour.dismissed') order by seq").map((e) => ({ at: e.at as number, type: e.type as string, task: e.ref as string, data: JSON.parse(e.data) }));
  return [...new Set([...now.keys(), ...events.map((e) => e.task)])].flatMap((task) => {
    const row = store.one("select title, swarm from tasks where id = ?", task), mine = events.filter((e) => e.task === task), made = mine.filter((e) => e.type === "tour.made"), kept = now.get(task) ?? [];
    const dismissed: readonly string[] = mine.findLast((e) => e.type === "tour.dismissed")?.data.asks ?? [];
    const all = new Map<string, Asked>([...made.flatMap((e) => [...(e.data.gone ?? []), ...(e.data.items ?? [])] as Asked[]), ...kept].map((q) => [screenId(task, q), q]));
    return [...all].map(([id, q]): Entry => {
      const has = (items: readonly Asked[] | undefined): boolean => (items ?? []).some((x) => screenId(task, x) === id), place = kept.findIndex((x) => screenId(task, x) === id);
      const told = mine.findLast((e) => e.type === "tour.answered" && has(e.data.item ? [e.data.item] : []));
      // Before the questions were kept in the events, a time can be told only when the screen was asked about once.
      const once = made.length === 1 && !made[0].data.items, first = made.find((e) => has(e.data.items)), early = made.some((e) => has(e.data.gone) && !first);
      const answer = told?.data.item.answer ?? q.answer ?? null, old = once ? mine.findLast((e) => e.type === "tour.answered" && !e.data.item && e.data.question === place + 1) : undefined;
      return { id, kind: "screen", task, task_title: row?.title ?? null, swarm: row?.swarm ?? null, asked_at: time(first && !early ? first.at : once ? made[0].at : null), question: q.ask, options: q.answers ?? [], recommendation: null, answer,
        note: `About "${q.on}" on ${q.path}`, answered_at: answer === null ? null : time((told ?? old)?.at), answered_by: answer === null ? null : "on the preview page, which the owner opens; who pressed is not recorded", given_by_owner: null,
        status: answer !== null ? "answered" : place >= 0 && !dismissed.includes(q.ask) ? "open" : "withdrawn" };
    });
  });
}

const words = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
/** Questions a session asked the owner outside this harness, added by that session. A line that is not in the form is told and left out. */
function sessions(file: string): Entry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line, i) => {
    if (line.trim() === "") return [];
    try {
      const e = JSON.parse(line), question = words(e.question), id = words(e.id);
      if (!question || !id) throw new Error("it needs an id and a question");
      const answer = words(e.answer);
      return [{ id: `session:${id}`, kind: "session", task: words(e.task), task_title: null, swarm: null, asked_at: words(e.asked_at), question, options: Array.isArray(e.options) ? e.options.filter((o: unknown) => typeof o === "string") : [], recommendation: words(e.recommendation),
        answer, note: words(e.note), answered_at: answer && words(e.answered_at), answered_by: answer && words(e.answered_by), given_by_owner: answer && typeof e.given_by_owner === "boolean" ? e.given_by_owner : null, status: answer ? "answered" : e.status === "withdrawn" ? "withdrawn" : "open" } as Entry];
    } catch (error) {
      console.error(`answers: line ${i + 1} of ${file} is left out:`, (error as Error).message);
      return [];
    }
  });
}

const scrub = (value: unknown): unknown => (typeof value === "string" ? clean(value) : Array.isArray(value) ? value.map(scrub) : value);
/** Every question once, oldest first. One whose time was not recorded comes before the rest. */
export function entries(store: Store, extra?: string): Entry[] {
  const all = [...choices(store), ...screens(store), ...(extra ? sessions(extra) : [])], one = new Map(all.map((e) => [e.id, e]));
  return [...one.values()].sort((a, b) => (a.asked_at ?? "").localeCompare(b.asked_at ?? "")).map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, k === "id" ? v : scrub(v)])) as unknown as Entry);
}

const README = `# Every question Hamlet has asked the owner

\`${LOG}\` has one JSON object a line, oldest first. Hamlet builds it whole from its database within seconds of a question being
asked, answered or withdrawn, so do not edit it. Both files are private to this machine's user and belong in no repo.

| Field | What it is |
|---|---|
| id | Steady: the same question keeps it |
| kind | \`choice\`: a builder's choice. \`screen\`: asked beside a thing on a preview. \`session\`: asked by a Claude session in chat |
| task, task_title, swarm | The work it is about |
| asked_at, answered_at | UTC. Null when the time was not recorded |
| question, options | In full. For \`screen\`, the first option is how it is built now |
| recommendation | What Hamlet recommended. Null for \`screen\`, which recommends nothing |
| answer | In the exact words given. Null while it is open or was withdrawn |
| note | For \`choice\`, what was checked first, or the orchestrator's reason. For \`screen\`, the thing and page it is about. For \`session\`, what that session added |
| answered_by | Who or what gave the answer, as far as it is known |
| given_by_owner | \`true\`, \`false\`, or null when it is not known. **Count only \`true\` as the owner's own** |
| status | \`open\`, \`answered\` or \`withdrawn\` |

Not known, and never guessed:
- A preview does not record who pressed an answer. Only a link the owner has opens one, so it was most likely the owner.
- A screen's questions were replaced when its agent asked again. Those replaced before this log was turned on are gone.
- Questions put in ordinary chat, and presses that let a held change go, are not stored as questions.

A session that asked the owner something elsewhere adds a line to \`${SESSIONS}\`: id, question, options, recommendation, answer in the owner's
exact words, asked_at, answered_at, answered_by, given_by_owner. Hamlet takes it into the log.

Passwords, keys and tokens are taken out, and "[left out]" stands in their place.
`;

export class AnswerLog {
  private last = "";
  private readonly store: Store;
  private readonly folder: string;

  constructor(store: Store, folder: string) {
    this.store = store;
    this.folder = folder;
  }

  /** Writes the log when something in it may have changed. A write that fails is told and tried again, and stops no answer. */
  tick(): void {
    try {
      const extra = join(this.folder, SESSIONS), seq = this.store.one(`select max(seq) seq from events where ${WATCHED}`)?.seq ?? 0, mark = `${seq} ${existsSync(extra) ? statSync(extra).mtimeMs : 0}`;
      if (mark === this.last) return;
      mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      const put = (name: string, text: string): void => (writeFileSync(join(this.folder, `.${name}.new`), text, { mode: 0o600 }), renameSync(join(this.folder, `.${name}.new`), join(this.folder, name)));
      put(LOG, entries(this.store, extra).map((e) => `${JSON.stringify(e)}\n`).join(""));
      put("README.md", README);
      this.last = mark;
    } catch (error) {
      console.error("answers:", error);
    }
  }
}
