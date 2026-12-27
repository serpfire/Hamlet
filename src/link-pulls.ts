// link-pulls <harness.json> <links.json> [write]: says, once, which pull request each older task brought, from a list that a person
// checked. Each row is held against its task and main first, and one that is not as the list says is left out and named. Without the
// word write it only looks. What had landed by then is marked `hand`: only the owner's button closes it on GitHub.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readProject, type Project } from "./project.ts";
import { link } from "./pulls.ts";
import { Repo } from "./repo.ts";
import { Store } from "./store.ts";

export type Row = Readonly<{ pull: number; task: string; landed?: string; changed?: boolean }>;
export type Checked = Readonly<{ row: Row; wrong: string | null; hand: boolean }>;

/** Reads only, so it can be tried beside a Hamlet that is running. */
export async function check(db: DatabaseSync, repo: Pick<Repo, "onMainOf">, rows: readonly Row[]): Promise<Checked[]> {
  return Promise.all(rows.map(async (row): Promise<Checked> => {
    const t = db.prepare("select t.state, c.state car, c.landed from tasks t left join cars c on c.task = t.id where t.id = ?").get(row.task) as { state: string; car: string | null; landed: string | null } | undefined;
    const no = (wrong: string): Checked => ({ row, wrong, hand: false });
    if (!t) return no("there is no such task");
    if (t.state === "dropped") return no("its task was dropped");
    if (row.landed === undefined && t.car !== "landed") return { row, wrong: null, hand: false };
    if (t.car !== "landed" || !t.landed) return no(`the list says it landed, and its task is ${t.car ?? t.state}`);
    if (row.landed !== undefined && !t.landed.startsWith(row.landed)) return no(`it landed as ${t.landed.slice(0, 9)}, not ${row.landed}`);
    return (await repo.onMainOf([t.landed])).has(t.landed) ? { row, wrong: null, hand: true } : no(`${t.landed.slice(0, 9)} is not on main`);
  }));
}

/** Writes the rows that hold, each as it was found. Again does no harm. */
export function write(store: Store, checked: readonly Checked[]): void {
  store.tx(() => checked.filter((c) => c.wrong === null).forEach(({ row, hand }) => link(store, row.task, [row.pull], { hand, changed: row.changed })));
}

if (process.argv[1] === import.meta.filename) {
  const [settings, list, word] = process.argv.slice(2);
  if (!settings || !list) throw new Error("usage: node src/link-pulls.ts <harness.json> <links.json> [write]");
  const project: Project = readProject(settings), at = join(project.work, "harness.db");
  if (!existsSync(at)) throw new Error(`no store at ${at}`);
  const db = new DatabaseSync(at, { readOnly: true }), checked = await check(db, new Repo(project), JSON.parse(readFileSync(list, "utf8")));
  db.close();
  checked.forEach(({ row, wrong, hand }) => console.log(`${row.pull} ${row.task}: ${wrong === null ? (hand ? "on main, closed by hand only" : "in progress") : `LEFT OUT, ${wrong}`}`));
  if (word === "write") {
    const store = new Store(at, Date.now);
    write(store, checked);
    store.close();
    console.log(`${checked.filter((c) => c.wrong === null).length} written`);
  }
  if (checked.some((c) => c.wrong !== null)) process.exitCode = 1;
}
