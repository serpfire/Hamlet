// A bead tracker in memory, which answers what the harness asks br for in the form br answers in. Its items are made up.
import type { Exec } from "../src/sources.ts";

export type Bead = { id: string; title: string; description: string; status: string; issue_type: string; priority: number; assignee: string | null; labels: string[]; close_reason: string | null; closed_at: string | null; updated_at: string;
  deps: { id: string; type: string }[]; comments: { created_at: string; author: string; text: string }[] };
export type Tracker = Readonly<{ exec: Exec; beads: Map<string, Bead>; ran: string[][]; /** Set to make the next calls of this kind fail. */ breaks: Set<string> }>;

export function tracker(given: readonly (Partial<Bead> & { id: string; title: string; parent?: string; on?: string[] })[]): Tracker {
  const beads = new Map(given.map(({ parent, on = [], ...b }): [string, Bead] => [b.id, { description: "", status: "open", issue_type: "task", priority: 2, assignee: null, labels: [], close_reason: null, closed_at: null, updated_at: "2026-01-01T00:00:00Z", comments: [], ...b,
    deps: [...(b.deps ?? []), ...(parent ? [{ id: parent, type: "parent-child" }] : []), ...on.map((id) => ({ id, type: "blocks" }))] }]));
  const ran: string[][] = [], breaks = new Set<string>();
  const need = (id: string): Bead => { const b = beads.get(id); if (!b) throw new Error(`br: no issue ${id}`); return b; };
  const row = ({ deps: _, comments: __, ...b }: Bead): object => b;
  const link = (id: string, type: string): object => ({ id, title: need(id).title, status: need(id).status, dependency_type: type });
  const full = (b: Bead): object => ({ ...row(b), comments: b.comments, parent: b.deps.find((d) => d.type === "parent-child")?.id, dependencies: b.deps.filter((d) => beads.has(d.id)).map((d) => link(d.id, d.type)), dependents: [...beads.values()].flatMap((o) => o.deps.filter((d) => d.id === b.id).map((d) => link(o.id, d.type))) });
  const flag = (args: readonly string[], name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const exec: Exec = async (_command, args) => {
    ran.push([...args]);
    const [what, a, b, c] = args, open = (x: Bead): boolean => ["open", "in_progress"].includes(x.status);
    if (breaks.has(what) || breaks.has(`${what} ${a}`)) throw new Error(`br ${what}: the database is locked`);
    if (what === "list") return JSON.stringify([...beads.values()].filter((x) => args.includes("--all") || open(x)).map(row));
    if (what === "ready") return JSON.stringify([...beads.values()].filter((x) => open(x) && x.deps.every((d) => d.type !== "blocks" || !open(need(d.id)))).map(row));
    if (what === "show") return JSON.stringify(args.slice(1).filter((x) => !x.startsWith("--")).map((id) => full(need(id))));
    if (what === "create") {
      const id = `bd-new${beads.size}`;
      beads.set(id, { id, title: flag(args, "title")!, description: flag(args, "description")!, status: "in_progress", issue_type: b === "-t" ? c : "task", priority: 2, assignee: "harness", labels: [flag(args, "labels")!], close_reason: null, closed_at: null, updated_at: "", deps: [], comments: [] });
      return `${id}\n`;
    }
    if (what === "comments") return need(b).comments.push({ created_at: "2026-01-02T00:00:00Z", author: "harness", text: c }), "";
    if (what === "dep") {
      const type = flag(args, "type") ?? "blocks";
      if (a === "add" && !need(b).deps.some((d) => d.id === c && d.type === type)) need(b).deps.push({ id: need(c).id, type });
      // The br that is used, 0.1.13, takes no kind here.
      if (a === "remove" && args.includes("--type")) throw new Error("error: unexpected argument '--type' found");
      if (a === "remove") need(b).deps = need(b).deps.filter((d) => d.id !== c);
      return "";
    }
    if (what === "update") return Object.assign(need(a), { ...(flag(args, "priority") ? { priority: Number(flag(args, "priority")) } : {}), ...(args.includes("--claim") ? { status: "in_progress", assignee: "harness" } : {}) }), "";
    if (what === "close") return Object.assign(need(a), { status: "closed", close_reason: flag(args, "reason"), closed_at: "2026-01-02T00:00:00Z" }), "";
    if (what === "reopen") return Object.assign(need(a), { status: "open", close_reason: null, closed_at: null }), "";
    throw new Error(`br: no command ${args.join(" ")}`);
  };
  return { exec, beads, ran, breaks };
}
