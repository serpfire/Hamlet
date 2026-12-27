// How Claude and Codex are signed in to on this Mac, and how much of a plan is left. Hamlet uses the sign-in that each command already
// has. It never signs anyone in, reads or keeps a sign-in, or changes from one account to another. Claude can also be
// paid for by an API key from the keychain: `apiKeys` in harness.json turns that on.
import { execFileSync, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { Refused, type Engine } from "./engine.ts";
import { cleanEnv, run } from "./exec.ts";
import type { Project } from "./project.ts";
import type { Store } from "./store.ts";

export type Level = Readonly<{ name: string; used: number; resets: string }>;
export type PlanView = Readonly<{ provider: string; name: string; active: boolean; signIn: string; signedIn: boolean | null; tier: string | null; levels: readonly Level[]; note: string | null; at: number | null;
  /** Whose it is, kept in this harness's own store and nowhere else, and when its sign-in ends, when the provider says. */
  email: string | null; until: string | null;
  /** Whether it is paid for by an API key and not by a plan. */
  key: boolean }>;
type Reading = Pick<PlanView, "signedIn" | "tier" | "levels" | "note"> & Readonly<{ email?: string | null; until?: string | null }>;

const PROVIDERS: readonly string[] = ["claude", "codex"];
const EVERY_MS = 5 * 60_000;
export const MAIN = "main";
/** The keychain item that holds the Anthropic API key. */
export const KEYCHAIN = "hamlet-anthropic-api-key";

/** A conversation belongs to the sign-in it was held on, by the name that sign-in goes by here. */
const sessionKey = (store: Store, provider: string, attempt: string): string => `${attempt}@${store.plan(provider)}`;
export const sessionOf = (store: Store, provider: string, attempt: string): string | null => store.one("select session from sessions where attempt = ?", sessionKey(store, provider, attempt))?.session ?? null;
export function keepSession(store: Store, provider: string, attempt: string): (session: string) => void {
  const key = sessionKey(store, provider, attempt);
  return (session) => void store.run("insert into sessions (attempt, session) values (?, ?) on conflict do update set session = excluded.session", key, session);
}

/** Claude's own usage page, in the words its CLI prints. Lines it does not know are left out, never guessed at. */
export function claudeLevels(text: string): Level[] {
  return [...text.matchAll(/^Current ([^:\n]+): (\d+(?:\.\d+)?)% used(.*)$/gm)].map(([, name, used, rest]) => ({
    name: name[0].toUpperCase() + name.slice(1), used: Number(used), resets: /resets (.+)$/.exec(rest)?.[1] ?? "",
  }));
}

export function codexLevels(reply: any): Level[] {
  return ["primary", "secondary"].flatMap((key) => {
    const w = reply?.rateLimits?.[key];
    if (typeof w?.usedPercent !== "number") return [];
    const hours = (w.windowDurationMins ?? 0) / 60;
    return [{ name: hours >= 168 ? "Current week" : `Current ${hours} hours`, used: w.usedPercent, resets: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : "" }];
  });
}

/** The API key in this Mac's keychain, or null when it holds none. */
export function keyFromKeychain(): string | null {
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim() || null;
  } catch {
    return null; // Said to the owner by whoever asks: the key is missing, and what to run.
  }
}

export class Plans {
  private readonly engine: Engine;
  private readonly keyed: ReadonlySet<string>;
  private readonly providers: readonly string[];
  private readonly width: Record<string, string>;
  private readonly key: () => string | null;
  private timer: NodeJS.Timeout | undefined;

  constructor(engine: Engine, project: Pick<Project, "room" | "rules" | "apiKeys">, key: () => string | null = keyFromKeychain) {
    this.engine = engine;
    this.key = key;
    this.keyed = new Set(project.apiKeys);
    this.providers = Object.keys(project.rules.providers).filter((p) => PROVIDERS.includes(p));
    // Tests an agent runs itself start few workers: several agents test at once, and none of them asks the zone.
    this.width = project.room.widthEnv ? { [project.room.widthEnv]: String(Math.ceil(project.room.testWidth / 2)) } : {};
  }

  private known(provider: string, name = MAIN): void {
    if (!this.providers.includes(provider) || name !== MAIN) throw new Refused([`there is no ${provider} sign-in called ${name}`]);
  }

  /** What a provider's command is started with. With a key, Claude Code keeps it from every command an agent runs. A missing key
      stops the work: falling back on the plan would spend what the owner chose not to. */
  envNow(provider: string): Record<string, string> {
    if (provider !== "claude" || !this.keyed.has("claude")) return cleanEnv(this.width);
    const key = this.key();
    if (key === null) throw new Error(`the keychain holds no Anthropic API key. Run this in a terminal: ${this.signIn("claude")}`);
    return cleanEnv({ ...this.width, ANTHROPIC_API_KEY: key, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" });
  }

  /** The line the owner runs once in a terminal. What is typed there stays between the owner, the provider and the keychain. */
  private signIn(provider: string): string {
    if (this.keyed.has(provider)) return `security add-generic-password -U -s ${KEYCHAIN} -a "$USER" -w`;
    return provider === "claude" ? "claude auth login" : "codex login";
  }

  /** Stops using a provider. What it is doing ends now and goes back in line until it is started again. */
  rest(provider: string): void {
    this.known(provider);
    const { store } = this.engine;
    store.tx(() => {
      store.set(`plan.${provider}`, "");
      store.event("plan.stopped", provider);
      this.engine.putDown(provider);
    });
  }

  /** Starts using a provider again after `rest`. */
  use(provider: string, name: string): void {
    this.known(provider, name);
    const { store } = this.engine;
    if (this.reading(provider)?.signedIn === false) throw new Refused([`${provider} is not signed in. Run this in a terminal first: ${this.signIn(provider)}`]);
    store.tx(() => {
      store.set(`plan.${provider}`, name);
      store.event("plan.started", provider);
      this.engine.schedule();
    });
  }

  private reading(provider: string): (Reading & { at: number }) | null {
    const kept = this.engine.store.setting(`level.${provider}.${MAIN}`);
    return kept === null ? null : JSON.parse(kept);
  }

  list(): PlanView[] {
    return this.providers.map((provider) => {
      const seen = this.reading(provider);
      return { provider, name: MAIN, active: this.engine.store.plan(provider) === MAIN, key: this.keyed.has(provider), signIn: this.signIn(provider), signedIn: seen?.signedIn ?? null, tier: seen?.tier ?? null,
        levels: seen?.levels ?? [], note: seen?.note ?? null, at: seen?.at ?? null, email: seen?.email ?? null, until: seen?.until ?? null };
    });
  }

  /** Asks every provider how it is signed in and what is left. */
  async refresh(): Promise<void> {
    await Promise.all(this.providers.map((p) => this.read(p)));
  }

  /** One that cannot be read says why, and never shows as full or empty. */
  private async read(provider: string): Promise<void> {
    const { store } = this.engine, before = this.reading(provider);
    const seen = await (provider === "claude" ? this.claude() : this.codex())
      .catch((error: Error): Reading => ({ signedIn: null, tier: before?.tier ?? null, email: before?.email, until: before?.until, levels: [], note: `Its level could not be read: ${error.message.slice(0, 200)}` }));
    store.tx(() => {
      store.set(`level.${provider}.${MAIN}`, JSON.stringify({ ...seen, at: store.now() }));
      store.event("plan.read", `${provider}.${MAIN}`);
    });
    // Work sent to a provider that nobody is signed in to would fail again and again, so it waits.
    if (seen.signedIn === false && store.plan(provider) === MAIN) this.rest(provider);
  }

  private async claude(): Promise<Reading> {
    // A key has no levels to read. That it is there is all that can be said without spending anything.
    if (this.keyed.has("claude")) return { signedIn: this.key() !== null, tier: null, levels: [], note: null };
    const opts = { cwd: homedir(), env: cleanEnv(this.width), signal: AbortSignal.timeout(60_000) };
    const auth = JSON.parse((await run("claude", ["auth", "status"], opts)).stdout);
    if (!auth.loggedIn) return { signedIn: false, tier: null, levels: [], note: null };
    // Signed in through the Console, it is paid for by use and has no levels either.
    if (auth.authMethod !== undefined && auth.authMethod !== "claude.ai") return { signedIn: true, email: auth.email ?? null, tier: null, levels: [], note: "Paid for by use" };
    const page = await run("claude", ["-p", "/usage", "--setting-sources", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}'], opts);
    const levels = claudeLevels(page.out);
    return { signedIn: true, email: auth.email ?? null, until: auth.loginExpiresAt ?? null, tier: auth.planTier ?? auth.subscriptionType ?? null, levels, note: levels.length > 0 ? null : "Claude did not say how much is used" };
  }

  private codex(): Promise<Reading> {
    return new Promise((resolve, reject) => {
      const child = spawn("codex", ["app-server"], { cwd: homedir(), env: cleanEnv(this.width), stdio: ["pipe", "pipe", "ignore"] });
      const waiting = new Map<number, (m: any) => void>();
      let next = 0;
      const ask = (method: string, params: object): Promise<any> =>
        new Promise((ok, no) => {
          next += 1;
          waiting.set(next, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result)));
          child.stdin.write(`${JSON.stringify({ id: next, method, params })}\n`);
        });
      const late = setTimeout(() => end(() => reject(new Error("codex did not answer"))), 30_000);
      const end = (then: () => void): void => {
        clearTimeout(late);
        child.kill("SIGTERM");
        then();
      };
      child.stdin.on("error", () => {});
      child.on("error", (error) => end(() => reject(error)));
      createInterface({ input: child.stdout }).on("line", (line) => {
        const m = JSON.parse(line);
        if (m.method === undefined) waiting.get(m.id)?.(m);
      });
      const read = async (): Promise<Reading> => {
        await ask("initialize", { clientInfo: { name: "harness", title: null, version: "0.1.0" }, capabilities: null });
        child.stdin.write('{"method":"initialized"}\n');
        const { account } = await ask("account/read", { refreshToken: false });
        if (!account) return { signedIn: false, tier: null, levels: [], note: null };
        if (account.type === "apiKey") return { signedIn: true, tier: null, levels: [], note: "Paid for by an API key" };
        return { signedIn: true, email: account.email ?? null, tier: account.planType ?? null, levels: codexLevels(await ask("account/rateLimits/read", {})), note: null };
      };
      read().then((seen) => end(() => resolve(seen)), (error) => end(() => reject(error)));
    });
  }

  start(): void {
    const go = (): void => void this.refresh().catch((error) => console.error("plans:", error));
    go();
    this.timer = setInterval(go, EVERY_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
