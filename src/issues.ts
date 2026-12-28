// GitHub Issues as the list of work, through the owner's own gh. An issue with sub-issues is an epic, and "blocked by" says what
// waits on what. Anyone may write an issue in a public repo, so one from a person who cannot push here is shown, says so, and is
// never started unasked.
import type { Part } from "./areas.ts";
import { Refused } from "./engine.ts";
import type { Piece } from "./order.ts";
import type { Exec, Item, Source } from "./sources.ts";

/** Every open issue is read a page at a time. Past this many, the rest are said to be missing and not left out in silence. */
const PAGES = 20, SHOWN = 100;
const FIELDS = `number title body url state stateReason closedAt updatedAt authorAssociation author{login} issueType{name}
  assignees(first:1){nodes{login}} labels(first:30){nodes{name}} parent{number state} subIssues(first:1){totalCount} blockedBy(first:50){nodes{number title state}}`;
const LIST = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){issues(first:100,states:OPEN,after:$after,orderBy:{field:CREATED_AT,direction:ASC}){totalCount pageInfo{hasNextPage endCursor} nodes{${FIELDS}}}}}`;
const ONE = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){${FIELDS}
  comments(last:50){nodes{createdAt author{login} body}} subs:subIssues(first:100){nodes{number title state closedAt}}}}}`;

const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];
const trusted = (i: any): boolean => TRUSTED.includes(i.authorAssociation);
const labels = (i: any): string[] => (i.labels?.nodes ?? []).map((l: any) => l.name);
const open = (i: any): boolean => i.state === "OPEN";
const waits = (i: any): any[] => (i.blockedBy?.nodes ?? []).filter(open);
const epic = (i: any): boolean => (i.subIssues?.totalCount ?? 0) > 0;
/** From a label such as P1, priority-1 or "priority: high". The middle when none says. */
export function priorityOf(names: readonly string[]): number {
  for (const n of names) {
    const m = /^(?:p|priority[\s:/-]*)([0-4]|urgent|critical|high|medium|low)$/i.exec(n.trim());
    if (m) return ({ urgent: 0, critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>)[m[1].toLowerCase()] ?? Number(m[1]);
  }
  return 2;
}

export function issues(cwd: string, exec: Exec): Source {
  let place: Promise<{ owner: string; name: string }> | null = null;
  const repo = (): Promise<{ owner: string; name: string }> => (place ??= exec("gh", ["repo", "view", "--json", "owner,name"], cwd)
    .then((out) => { const r = JSON.parse(out); return { owner: r.owner.login as string, name: r.name as string }; })
    .catch((error) => { place = null; throw error; }));
  const query = async (text: string, more: readonly string[]): Promise<any> => {
    const { owner, name } = await repo();
    return JSON.parse(await exec("gh", ["api", "graphql", "-f", `query=${text}`, "-f", `owner=${owner}`, "-f", `name=${name}`, ...more], cwd)).data.repository;
  };
  const number = (id: string): string => {
    if (!/^[1-9]\d{0,9}$/.test(id)) throw new Refused([`${id.slice(0, 80)} is not the number of an issue here`]);
    return id;
  };
  const one = async (id: string): Promise<any> => {
    const found = (await query(ONE, ["-F", `number=${number(id)}`])).issue;
    if (!found) throw new Refused([`there is no issue ${id}`]);
    return found;
  };
  const all = async (): Promise<{ found: any[]; total: number }> => {
    const found: any[] = [];
    let after: string | null = null, total = 0;
    for (let page = 0; page < PAGES; page += 1) {
      const { issues: got }: any = await query(LIST, after === null ? [] : ["-f", `after=${after}`]);
      found.push(...got.nodes), (total = got.totalCount);
      if (!got.pageInfo.hasNextPage) break;
      after = got.pageInfo.endCursor;
    }
    return { found, total };
  };
  const item = (i: any): Item => ({ id: String(i.number), title: i.title, body: i.body ?? "", url: i.url,
    note: [i.issueType?.name?.toLowerCase() ?? (epic(i) ? "epic" : "issue"), `priority ${priorityOf(labels(i))}`, ...(trusted(i) ? [] : [`written by ${i.author?.login ?? "someone"}, who cannot push here`])].join(", ") });

  return {
    name: "issue",
    asksFirst: true,
    trailer: "Issue",
    mark: "https://github\\.com/[\\w.-]+/[\\w.-]+/issues/[0-9]+",
    list: async () => (await all()).found.filter((i) => waits(i).length === 0).slice(0, SHOWN).map(item),
    page: async () => {
      const { found, total } = await all(), ready = found.filter((i) => waits(i).length === 0);
      return { items: ready.slice(0, SHOWN).map((i) => ({ ...item(i), more: { epic: epic(i), begun: 0 } })), total: ready.length, lacks: found.length < total ? `${total - found.length} of ${total} open issues` : null };
    },
    find: async (words) => JSON.parse(await exec("gh", ["issue", "list", "--state", "all", "--limit", "30", "--search", words, "--json", "number,title,body,url,state"], cwd))
      .map((i: any): Item => ({ id: String(i.number), title: i.title, body: i.body ?? "", url: i.url, note: `issue, ${i.state.toLowerCase()}` })),
    get: async (id) => item(await one(id)),
    read: async (id) => {
      const i = await one(id);
      return {
        id: String(i.number), title: i.title, type: i.issueType?.name ?? (epic(i) ? "epic" : "issue"), status: i.state.toLowerCase(), priority: priorityOf(labels(i)), assignee: i.assignees.nodes[0]?.login ?? null,
        author: i.author?.login ?? null, authorCanPush: trusted(i), updated: i.updatedAt, labels: labels(i), parent: i.parent ? String(i.parent.number) : null,
        waitsOn: waits(i).map((d) => ({ id: String(d.number), title: d.title, status: "open" })), openParts: i.subs.nodes.filter(open).map((d: any) => ({ id: String(d.number), title: d.title, status: "open" })), text: i.body ?? "",
        comments: i.comments.nodes.map((c: any) => ({ at: c.createdAt, by: c.author?.login ?? null, text: c.body })), closed: open(i) ? null : i.stateReason,
      };
    },
    // What may start unasked is taken from these, so one that an outsider wrote is not among them.
    pieces: async () => {
      const { found, total } = await all();
      if (found.length < total) throw new Error(`GitHub gave ${found.length} of ${total} open issues, so their order cannot be told`);
      return found.filter(trusted).map((i): Piece => ({
        id: String(i.number), title: i.title, status: i.assignees.nodes.length > 0 ? "in_progress" : "open", priority: priorityOf(labels(i)), epic: epic(i), assignee: i.assignees.nodes[0]?.login ?? null, labels: labels(i),
        parent: i.parent ? String(i.parent.number) : null, parked: false, deps: (i.blockedBy?.nodes ?? []).map((d: any) => ({ id: String(d.number), open: open(d) })),
      }));
    },
    inside: async (ids) => {
      const parts = new Map<string, Part>();
      for (let level = [...new Set(ids)]; level.length > 0;) {
        const shown = await Promise.all(level.map(one));
        shown.forEach((i) => parts.set(String(i.number), { id: String(i.number), title: i.title, closed: !open(i), parent: i.parent ? String(i.parent.number) : null, at: i.closedAt ? Date.parse(i.closedAt) : null }));
        level = [...new Set(shown.flatMap((i) => i.subs.nodes.map((s: any) => String(s.number)) as string[]))].filter((id) => !parts.has(id));
      }
      return [...parts.values()];
    },
    // Closed as completed. One closed as not planned or as a double did not go live.
    finished: async (since) => JSON.parse(await exec("gh", ["issue", "list", "--state", "closed", "--limit", "200", "--search", `reason:completed closed:>=${new Date(since).toISOString().slice(0, 10)} sort:updated-desc`, "--json", "number,title,closedAt"], cwd))
      .map((i: any) => ({ id: String(i.number), title: i.title, at: Date.parse(i.closedAt) })).filter((i: { at: number }) => i.at >= since).sort((a: { at: number }, b: { at: number }) => b.at - a.at),
    file: async ({ title, body, label }) => {
      const url = (await exec("gh", ["issue", "create", `--title=${title}`, `--body=${body}`, ...(label ? [`--label=${label}`] : []), "--assignee=@me"], cwd)).trim().split("\n").at(-1) ?? "";
      const made = /\/issues\/(\d+)$/.exec(url)?.[1];
      if (!made) throw new Error(`gh did not say which issue it made: ${url.slice(0, 200)}`);
      return made;
    },
    tell: async (id, news, words) => {
      if (news === "started") return void (await exec("gh", ["issue", "edit", number(id), "--add-assignee", "@me"], cwd));
      if (!open(await one(id))) return;
      await exec("gh", ["issue", "close", number(id), "--reason", "completed", "--comment", words], cwd);
    },
  };
}
