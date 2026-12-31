// GitHub on the Settings page: signing in to gh on this machine, from any browser, and whether the Work page shows what is on GitHub.
// The sign-in is gh's own and stays with it. No token is read here.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { homedir } from "node:os";
import { Refused } from "./engine.ts";
import { cleanEnv, run } from "./exec.ts";
import { processes } from "./processes.ts";
import type { Sources } from "./sources.ts";
import type { Store } from "./store.ts";

/** What of GitHub the Work page can show. */
export const ON_GITHUB: readonly string[] = ["issue", "pull"];
type State = "ready" | "sign-in" | "no-gh" | "elsewhere" | "failed";
type Seen = Readonly<{ state: State; who: string | null; why?: string }>;

const env = (): Record<string, string> => cleanEnv({ GH_PROMPT_DISABLED: "1", ...(process.env.GH_TOKEN ? { GH_TOKEN: process.env.GH_TOKEN } : {}) });
const LATE_MS = 15 * 60_000;

export class GithubLogin {
  private readonly store: Store;
  private readonly sources: Pick<Sources, "all" | "turn">;
  private readonly place: Readonly<{ repo: string; remote: string }>;
  private signing: { child: ChildProcessWithoutNullStreams; url: string; code: string } | null = null;
  private reading: Promise<void> | null = null;

  constructor(store: Store, sources: Pick<Sources, "all" | "turn">, place: Readonly<{ repo: string; remote: string }>) {
    this.store = store;
    this.sources = sources;
    this.place = place;
  }

  private get seen(): Seen | null {
    return JSON.parse(this.store.setting("github.seen") ?? "null");
  }

  page(): object {
    const seen = this.seen;
    return { state: seen?.state ?? null, who: seen?.who ?? null, why: seen?.why ?? null, signing: this.signing && this.signing.url !== "" ? { url: this.signing.url, code: this.signing.code } : null, on: ON_GITHUB.some((name) => this.sources.all.has(name)) };
  }

  refresh(): Promise<void> {
    return (this.reading ??= this.read().catch((error: Error): Seen => ({ state: "failed", who: null, why: error.message.slice(0, 300) }))
      .then((seen) => this.store.tx(() => (this.store.set("github.seen", JSON.stringify(seen)), this.store.event("github.read", "service", { state: seen.state })))).finally(() => (this.reading = null)));
  }

  private async read(): Promise<Seen> {
    const opts = { cwd: this.place.repo, env: env(), signal: AbortSignal.timeout(30_000) };
    const at = await run("git", ["remote", "get-url", this.place.remote], opts);
    if (!/(^|[/@.])github\.com[:/]/.test(at.stdout.trim())) return { state: "elsewhere", who: null };
    const has = await run("gh", ["--version"], opts).then((r) => r.code === 0, () => false);
    if (!has) return { state: "no-gh", who: null };
    const who = await run("gh", ["api", "user", "--jq", ".login"], opts);
    if (who.code === 0) return { state: "ready", who: who.stdout.trim() };
    // gh says so when it has no sign-in, and GitHub when it no longer takes the one it has. Anything else is no reason to sign in again.
    return /gh auth login|HTTP 401|Bad credentials/i.test(who.out) ? { state: "sign-in", who: null } : { state: "failed", who: null, why: who.out.trim().slice(-300) };
  }

  /** Asks GitHub for a one-time code, which is typed on GitHub's own page in any browser. Done, the Work page shows GitHub. */
  begin(): Promise<void> {
    this.cancel();
    const child = processes.start("gh", ["auth", "login", "--hostname", "github.com", "--web"], { cwd: homedir(), env: env(), stdio: ["pipe", "pipe", "pipe"] }, { what: "Signing in to GitHub", ref: "github" }) as ChildProcessWithoutNullStreams;
    const at = { child, url: "", code: "" };
    this.signing = at;
    child.stdin.on("error", () => {});
    child.stdin.end();
    const late = setTimeout(() => child.kill("SIGTERM"), LATE_MS);
    return new Promise((resolve, reject) => {
      let said = "";
      const heard = (d: Buffer): void => {
        said = (said + d.toString().replace(/\x1b\[[\d;]*m/g, "")).slice(-4000);
        const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(said)?.[0], url = /https:\/\/github\.com\/\S+/.exec(said)?.[0];
        if (at.url !== "" || !code || !url) return;
        [at.code, at.url] = [code, url];
        this.store.event("github.signing", "service");
        resolve();
      };
      child.stdout.on("data", heard);
      child.stderr.on("data", heard);
      child.on("error", () => reject(new Refused(["GitHub's command line tool, gh, is not on this computer. Get it at https://cli.github.com"])));
      child.on("close", (code) => {
        clearTimeout(late);
        const mine = this.signing === at;
        if (mine) this.signing = null;
        reject(new Refused([`the sign-in ended before it began: ${said.trim().slice(-300) || "gh said nothing"}`]));
        if (mine) void this.refresh().then(() => { if (code === 0 && this.seen?.state === "ready") this.show(true, "owner"); }).catch((error) => console.error("github:", error));
      });
    });
  }

  cancel(): void {
    this.signing?.child.kill("SIGTERM");
    this.signing = null;
  }

  show(on: boolean, by: string): void {
    if (on && this.seen?.state !== "ready") throw new Refused(["GitHub is not signed in to on this computer yet"]);
    this.sources.turn(ON_GITHUB, on, by);
  }
}
