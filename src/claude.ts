// Claude as a worker: one headless `claude -p` process per turn, JSON lines in and out. The session id is made from the
// attempt, so a turn cut off by a restart is found again without anything having been saved.
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ENDED, GRACE_MS } from "./closing.ts";
import { asked, contextWords, PAGES, toolRules, WEB_WORDS, type ContextMode, type Opened } from "./context-mode.ts";
import { cleanEnv, secretsFor } from "./exec.ts";
import { GITHUB_WORDS } from "./github-account.ts";
import type { Relay } from "./github-relay.ts";
import { processes } from "./processes.ts";
import type { Worker, WorkerCall, WorkerReply } from "./ports.ts";

export type ClaudeOptions = Readonly<{ env?: () => Record<string, string>; effort?: string; sites?: readonly string[]; lingerMs?: number; /** After how long a builder's command goes to the background, and how long its turn stays open for one after its closing words. */ handedBackMs?: number; graceMs?: number;
  /** Gives reviewers the harness's tool to try a proof. A replay has no harness to ask. */
  reviewTools?: boolean;
  /** Lets the agents' commands use GitHub as the owner, without the sign-in (github-relay.ts). */
  github?: Relay | null;
  /** Gives the orchestrator the context-mode plugin, in a fence, and its page reader in place of WebFetch (context-mode.ts). */
  context?: ContextMode | null; toolsUrl: (attempt: string) => string }>;

export function sessionId(attempt: string, part = 0): string {
  const h = createHash("sha256").update(`harness:${attempt}${part > 0 ? `~${part}` : ""}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const SAYS_FIRST = (file: string): string => `"${process.execPath}" "${join(import.meta.dirname, file)}"`;
/** Asked when a builder is about to finish: see closing.ts. */
const BEFORE_CLOSING = { Stop: [{ hooks: [{ type: "command", command: SAYS_FIRST("closing.ts"), timeout: 20 }] }] };
/** Asked before each shell command: see suites.ts. */
const beforeBash = (context: boolean) => ({ PreToolUse: [{ matcher: context ? "Bash|mcp__context-mode__.*" : "Bash", hooks: [{ type: "command", command: SAYS_FIRST("suites.ts"), timeout: 20 }] }] });

/** Said beside all that comes from the web: see outside.ts. */
const AFTER_WEB = { PostToolUse: [{ matcher: `WebSearch|WebFetch|mcp__${PAGES}__.*`, hooks: [{ type: "command", command: SAYS_FIRST("outside.ts"), timeout: 20 }] }] };

/** A test or a set of pictures can take longer than the minute Claude Code gives a tool over HTTP. */
const TOOL_MS = 20 * 60_000;

/** Only a builder's commands may reach `sites`, and no other host. Every role's may speak to the GitHub relay at `github`, when there is one. A builder may read their pages with WebFetch. The orchestrator (`web`) may search the web, and reads any public page with context-mode's tool for that alone, or those of `sites` with WebFetch where there is no `context`. */
function settings(cwd: string, readOnly: boolean, sites: readonly string[], pages: readonly string[], github: string | null, context: boolean, web: boolean): object {
  const inside = `/${cwd}/**`, secrets = secretsFor(cwd), rules = context ? toolRules(web) : { allow: pages.map((s) => `WebFetch(domain:${s})`), deny: [] };
  return {
    hooks: { ...beforeBash(context), ...(web ? AFTER_WEB : {}), ...(readOnly ? {} : BEFORE_CLOSING) },
    sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, ...(process.platform === "linux" ? { credentials: { envVars: [{ name: "ANTHROPIC_API_KEY", mode: "deny" }] } } : {}), ...(sites.length > 0 || github ? { network: { ...(sites.length > 0 ? { allowedDomains: sites } : {}), ...(github ? { allowUnixSockets: [github] } : {}) } } : {}), filesystem: { denyRead: secrets, ...(readOnly ? { denyWrite: [cwd] } : {}) } },
    permissions: {
      allow: ["Bash", "Read", "Glob", "Grep", "mcp__harness", ...(readOnly ? [] : [`Edit(${inside})`, `Write(${inside})`, "TaskStop"]), ...rules.allow, ...(web ? ["WebSearch"] : [])],
      deny: [...rules.deny, ...secrets.flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`]), ...(github ? [] : ["Bash(git push:*)"]), "Bash(git commit:*)"],
    },
  };
}

export function claudeArgs(call: WorkerCall, resume: boolean, options: ClaudeOptions, context: Opened | null = null): string[] {
  const review = call.mode === "review", github = call.bare ? null : options.github?.socket ?? null;
  const id = sessionId(call.attempt, call.part), sites = call.mode === "build" ? options.sites ?? [] : [], pages = review ? [] : options.sites ?? [], web = call.mode === "orchestrate" && pages.length > 0;
  const words = [...(github ? [GITHUB_WORDS] : []), ...(context ? [contextWords(web)] : []), ...(web ? [WEB_WORDS] : [])];
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk",
    // No user or project settings: another harness's hooks must not run inside this one's workers.
    "--setting-sources", "", "--strict-mcp-config",
    "--mcp-config", JSON.stringify({ mcpServers: call.alone || call.bare || (review && !options.reviewTools) ? {} : { harness: { type: "http", url: options.toolsUrl(call.attempt), timeout: TOOL_MS }, ...context?.servers } }),
    "--settings", JSON.stringify(settings(call.cwd, call.mode !== "build", sites, pages, github, context !== null, web)),
    ...(words.length > 0 ? ["--append-system-prompt", words.join("\n\n")] : []),
    "--tools", call.bare ? "" : call.mode === "build" ? `Bash,Read,Edit,Write,Glob,Grep,TaskStop${sites.length > 0 ? ",WebFetch" : ""}` : `Bash,Read,Glob,Grep${web ? ",WebSearch" : ""}${web && !context ? ",WebFetch" : ""}`,
    ...(call.model ? ["--model", call.model] : []), ...(call.effort ?? options.effort ? ["--effort", (call.effort ?? options.effort)!] : []),
    ...(review ? ["--json-schema", JSON.stringify(call.schema)] : []),
    ...(resume ? ["--resume", id] : ["--session-id", id]),
  ];
}

/** Claude Code moves a command that passes its limit to the background, and holds the turn open until that ends too, also when the agent
 *  has given its closing words. One look-up that hung kept an answer the owner waited for from coming out, and every line behind it. The
 *  orchestrator only looks things up, so it has none in the background, and its commands end at their time limit, which it cannot raise.
 *  A builder runs tests, which may take long. A command of its goes to the background after two minutes, whatever limit it asked for, so
 *  that it can go on, read what came out so far, and end what hangs. */
export const LOOKUP_LIMIT_MS = 2 * 60_000;
const LOOKUP_MS = String(LOOKUP_LIMIT_MS), HANDED_BACK_MS = 2 * 60_000;
const environment = (call: WorkerCall, env: Record<string, string>, handedBack = HANDED_BACK_MS): Record<string, string> => call.mode === "orchestrate" ? { ...env, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", BASH_DEFAULT_TIMEOUT_MS: LOOKUP_MS, BASH_MAX_TIMEOUT_MS: LOOKUP_MS }
  : call.mode === "build" ? { ...env, CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS: String(handedBack) } : env;

const line = (text: string): string => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;

export function claudeWorker(options: ClaudeOptions): Worker {
  const live = new Map<string, ChildProcess>();

  const once = (call: WorkerCall, resume: boolean, signal: AbortSignal): Promise<WorkerReply & { missing: boolean }> =>
    new Promise((resolve, reject) => {
      // Its key opens the relay for as long as this process goes on.
      const github = call.bare ? undefined : options.github?.open(call.attempt);
      // Without it the orchestrator still works, so a fault here is told and stops no turn.
      let context: Opened | null = null;
      try {
        if (call.mode === "orchestrate") context = options.context?.open(call.cwd, (options.sites ?? []).length > 0) ?? null;
      } catch (error) {
        console.error("context-mode did not start:", error);
      }
      const child = processes.start("claude", claudeArgs(call, resume, options, context), { cwd: call.cwd, env: { ...environment(call, options.env?.() ?? cleanEnv(), options.handedBackMs), ...github?.env }, stdio: ["pipe", "pipe", "pipe"] }, { what: call.about, ref: call.attempt, model: call.model ?? "claude" }) as ChildProcessWithoutNullStreams;
      let stderr = "";
      let reply: (WorkerReply & { missing: boolean }) | null = null;
      let limited = false, ran: string | undefined, version: string | undefined;
      const stop = (): void => void processes.close(child.pid!).catch((error) => console.error("claude:", error));
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      // Its answer is in, but a command it left running in the background can keep it open for ever.
      let left: NodeJS.Timeout | undefined, open: readonly string[] = [], ended = false, again = false;
      const waits = (): boolean => open.length > 0 && call.mode === "build" && !ended;
      const done = (): void => (live.delete(call.attempt), void child.stdin.end());
      /** Has Claude Code end what a builder left running, and tells the builder, whose words after that are its last. */
      const endThem = (): void => {
        ended = true;
        open.forEach((id) => child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: `end-${id}`, request: { subtype: "stop_task", task_id: id } })}\n`));
        child.stdin.write(line(ENDED));
        left = setTimeout(stop, options.graceMs ?? GRACE_MS);
      };
      const linger = (): void => (clearTimeout(left), void (left = waits() ? setTimeout(endThem, options.graceMs ?? GRACE_MS) : setTimeout(stop, options.lingerMs ?? 60_000)));
      live.set(call.attempt, child);
      child.stdin.on("error", () => {});
      child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
      createInterface({ input: child.stdout }).on("line", (raw) => {
        const m = parse(raw);
        // It says every 30 seconds that it is still there.
        if (m === null || m.type === "keep_alive") return;
        if (m.type === "system" && m.subtype === "background_tasks_changed") open = (m.tasks ?? []).map((t: { task_id: string }) => t.task_id);
        // At work again, after what it waited for or was told: its new words count, and they come with a result of their own. Until then
        // nothing here ends it, however long it thinks: the turn's own limit does.
        if (reply !== null && (m.type === "assistant" || (m.type === "system" && m.subtype === "init"))) again = true;
        if (again) clearTimeout(left);
        else if (reply !== null) linger();
        if (m.type === "system" && m.subtype === "init") {
          (ran = m.model, version = m.claude_code_version, call.save(m.session_id));
          for (const s of context ? m.mcp_servers ?? [] : []) if (s.status === "failed") console.error(`${s.name} did not start, so the orchestrator goes without it this turn`);
        }
        if (m.type === "assistant") {
          const u = m.message.usage;
          // Each step sends the whole conversation, so its size is that step's input and what it said. A helper's steps are its own.
          if (u && !m.parent_tool_use_id) call.onContext?.((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), null);
          for (const c of m.message.content) {
            if (c.type === "text") call.onEvent("said", c.text);
            if (c.type === "tool_use") call.onEvent("used", `${c.name} ${c.input.file_path ?? c.input.command ?? c.input.pattern ?? (c.name.includes("__ctx_") ? asked(c.input) : "")}`);
          }
        }
        if (m.type === "rate_limit_event") {
          const { status, resetsAt, rateLimitType, utilization, overageStatus, isUsingOverage } = m.rate_limit_info;
          limited = status === "rejected";
          call.onLimit({ window: rateLimitType ?? "plan", used: utilization ?? null, resetsAt: resetsAt ?? null, blocked: status === "rejected", extra: isUsingOverage === true ? true : typeof overageStatus === "string" ? overageStatus !== "rejected" : null });
        }
        if (m.type === "result") {
          const u = m.usage ?? {};
          const window = Math.max(0, ...Object.values(m.modelUsage ?? {}).map((x: any) => x.contextWindow ?? 0));
          if (window > 0) call.onContext?.(0, window);
          const text = m.structured_output !== undefined ? JSON.stringify(m.structured_output) : String(m.result ?? (m.errors ?? []).join("; "));
          reply = { limited: limited && m.is_error === true, ok: m.is_error !== true, text, turns: m.num_turns ?? 0, tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0), said: u.output_tokens ?? 0, ...(ran === undefined ? {} : { ran }), ...(version === undefined ? {} : { version }), ...(call.effort ?? options.effort ? { effort: call.effort ?? options.effort } : {}), missing: /No conversation found/i.test(text) };
          // The turn is over: closing its input is what lets the process end. It stays open for a command that still runs.
          again = false;
          if (!waits()) done();
          linger();
        }
      });
      child.on("error", (error) => (github?.close(), context?.close(), reject(error)));
      child.on("close", (code) => {
        clearTimeout(left);
        github?.close();
        context?.close();
        signal.removeEventListener("abort", stop);
        live.delete(call.attempt);
        const missing = /No conversation found/i.test(stderr);
        resolve(reply ?? { ok: false, text: `claude ended (exit ${code}) with no result: ${stderr.trim().slice(-1000)}`, tokens: 0, turns: 0, missing });
      });
      child.stdin.write(line(call.prompt));
    });

  return {
    async run(call, signal) {
      const first = await once(call, call.session !== null, signal);
      // A review asks again in full. Any other work is sent back for its brief, since only the next words were given here.
      if (first.missing) return call.mode === "review" ? once(call, false, signal) : { ...first, lost: true };
      // Cut off after its session began but before it was saved: that session is there, so go on with it.
      if (!first.ok && call.session === null && /already in use/i.test(first.text)) return once(call, true, signal);
      return first;
    },
    async steer(attempt, text) {
      const child = live.get(attempt);
      if (!child?.stdin?.writable) return false;
      return new Promise((resolve) => child.stdin!.write(line(text), (error) => resolve(!error)));
    },
  };
}

function parse(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return null; // A line that is not JSON is a notice the CLI printed; the result line is what counts.
  }
}
