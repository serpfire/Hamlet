// Reading public GitHub for a builder. The harness does the reading, with no sign-in and only ever a GET, so a builder can
// neither post nor push there and sees nothing private. GitHub's own hosts stay closed to a builder's commands.
import { Refused } from "./engine.ts";

const HOSTS = ["api.github.com", "raw.githubusercontent.com"];
const MOST = 60_000;
const SHAPES = "owner/repo, …/blob/<ref>/<file>, …/tree/<ref>/<folder>, …/issues/<n>, …/pull/<n>, …/issues?q=<words>, …/releases, …/releases/tag/<tag> or …/commit/<sha>";

type Read = Readonly<{ url: string; accept?: string; show: (body: string) => string }>;
type Get = (url: string, init: RequestInit) => Promise<Response>;

const api = (path: string, show: (data: any) => string): Read => ({ url: `https://api.github.com/${path}`, show: (body) => show(JSON.parse(body)) });
const said = (o: any): string => `${o.user?.login ?? "someone"}, ${o.created_at}:\n${o.body ?? ""}`;
const release = (r: any): string => `${r.tag_name} (${r.published_at})\n${r.body ?? ""}`;

/** What to fetch for one GitHub address. Only these shapes are read, so an address cannot carry anything else out. */
export function readsFor(page: string): readonly Read[] {
  const no = (): never => { throw new Refused([`${JSON.stringify(page.slice(0, 200))} is not a GitHub page this reads. Use ${SHAPES}`]); };
  const at = URL.parse(page.replace(/^(https:\/\/)?(github\.com\/)?/, "https://github.com/"));
  if (!at || page.length > 500 || at.host !== "github.com" || at.username !== "") return no();
  const [owner, repo, kind, ...rest] = at.pathname.split("/").filter((p) => p !== "");
  const name = /^[\w.-]+$/;
  if (!name.test(owner ?? "") || !name.test(repo ?? "")) return no();
  const home = `repos/${owner}/${repo}`, more = rest.join("/");
  if (kind === undefined) return [{ url: `https://api.github.com/${home}/readme`, accept: "application/vnd.github.raw+json", show: (b) => b }];
  if (kind === "blob" && rest.length > 1) return [{ url: `https://raw.githubusercontent.com/${owner}/${repo}/${more}`, show: (b) => b }];
  if (kind === "tree" && rest.length > 0) return [api(`${home}/contents/${rest.slice(1).join("/")}?ref=${rest[0]}`, (d) => [d].flat().map((f: any) => `${f.type} ${f.path}`).join("\n"))];
  if ((kind === "issues" || kind === "pull") && /^\d+$/.test(more)) return [
    api(`${home}/issues/${more}`, (d) => `${d.title} (${d.state})\n${said(d)}`),
    api(`${home}/issues/${more}/comments?per_page=50`, (d) => d.map(said).join("\n\n")),
  ];
  const words = at.searchParams.get("q");
  if (kind === "issues" && rest.length === 0 && words) return [api(`search/issues?per_page=20&q=${encodeURIComponent(`repo:${owner}/${repo} ${words}`)}`, (d) => d.items.map((i: any) => `#${i.number} ${i.title} (${i.state})`).join("\n") || "Nothing found.")];
  if (kind === "releases" && rest.length === 0) return [api(`${home}/releases?per_page=10`, (d) => d.map(release).join("\n\n") || "No releases.")];
  if (kind === "releases" && rest[0] === "tag" && rest.length > 1) return [api(`${home}/releases/tags/${rest.slice(1).join("/")}`, release)];
  if (kind === "commit" && /^[0-9a-f]{7,40}$/.test(more)) return [{ url: `https://api.github.com/${home}/commits/${more}`, accept: "application/vnd.github.diff", show: (b) => b }];
  return no();
}

export async function readGithub(page: string, get: Get = fetch): Promise<string> {
  const one = async ({ url, accept, show }: Read, hops = 2): Promise<string> => {
    let reply: Response, body: string;
    try {
      reply = await get(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "harness", ...(accept ? { accept } : {}) } });
      body = await reply.text();
    } catch (error) {
      throw new Refused([`GitHub could not be reached: ${(error as Error).message}`]);
    }
    const next = reply.status >= 300 && reply.status < 400 ? URL.parse(reply.headers.get("location") ?? "", url) : null;
    if (next && next.protocol === "https:" && HOSTS.includes(next.host) && hops > 0) return one({ url: next.href, accept, show }, hops - 1);
    if (reply.status === 404) throw new Refused(["GitHub has no such public page"]);
    if (reply.headers.get("x-ratelimit-remaining") === "0" && !reply.ok) throw new Refused(["GitHub allows no more reads for now. Files, by a blob address, can still be read"]);
    if (!reply.ok) throw new Refused([`GitHub answered ${reply.status}`]);
    return show(body);
  };
  const all = (await Promise.all(readsFor(page).map((r) => one(r)))).filter((t) => t !== "").join("\n\n");
  return all.length > MOST ? `${all.slice(0, MOST)}\n[cut here: ${all.length - MOST} more characters]` : all || "It is empty.";
}
