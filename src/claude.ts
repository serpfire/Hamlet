// Claude as a worker: one headless `claude -p` process per turn, JSON lines in and out. The session id is made from the
// attempt, so a turn cut off by a restart is found again without anything having been saved.
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { cleanEnv, secretsFor } from "./exec.ts";
import { GITHUB_WORDS } from "./github-account.ts";
import type { Relay } from "./github-relay.ts";
import { processes } from "./processes.ts";
import type { Worker, WorkerCall, WorkerReply } from "./ports.ts";

export type ClaudeOptions = Readonly<{ env?: () => Record<string, string>; effort?: string; sites?: readonly string[]; lingerMs?: number;
  /** Gives reviewers the harness's tool to try a proof. A replay has no harness to ask. */
  reviewTools?: boolean;
  /** Lets the agents' commands use GitHub as the owner, without the sign-in (github-relay.ts). */
  github?: Relay | null; toolsUrl: (attempt: string) => string }>;

export function sessionId(attempt: string, part = 0): string {
  const h = createHash("sha256").update(`harness:${attempt}${part > 0 ? `~${part}` : ""}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Asked before each shell command: see suites.ts. */
const BEFORE_BASH = { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `"${process.execPath}" "${join(import.meta.dirname, "suites.ts")}"`, timeout: 20 }] }] };

/** A test or a set of pictures can take longer than the minute Claude Code gives a tool over HTTP. */
const TOOL_MS = 20 * 60_000;

/** Only a builder's commands may reach `sites`, and no other host. Every role's may speak to the GitHub relay at `github`, when there is one. The orchestrator may read their pages with the tool for that alone. */
function settings(cwd: string, readOnly: boolean, sites: readonly string[], pages: readonly string[], github: string | null): object {
  const inside = `/${cwd}/**`, secrets = secretsFor(cwd);
  return {
    hooks: BEFORE_BASH,
    sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, ...(process.platform === "linux" ? { credentials: { envVars: [{ name: "ANTHROPIC_API_KEY", mode: "deny" }] } } : {}), ...(sites.length > 0 || github ? { network: { ...(sites.length > 0 ? { allowedDomains: sites } : {}), ...(github ? { allowUnixSockets: [github] } : {}) } } : {}), filesystem: { denyRead: secrets, ...(readOnly ? { denyWrite: [cwd] } : {}) } },
    permissions: {
      allow: ["Bash", "Read", "Glob", "Grep", "mcp__harness", ...(readOnly ? [] : [`Edit(${inside})`, `Write(${inside})`]), ...pages.map((s) => `WebFetch(domain:${s})`)],
      deny: [...secrets.flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`]), ...(github ? [] : ["Bash(git push:*)"]), "Bash(git commit:*)"],
    },
  };
}

export function claudeArgs(call: WorkerCall, resume: boolean, options: ClaudeOptions): string[] {
  const review = call.mode === "review", github = options.github?.socket ?? null;
  const id = sessionId(call.attempt, call.part), sites = call.mode === "build" ? options.sites ?? [] : [], pages = review ? [] : options.sites ?? [];
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "dontAsk",
    // No user or project settings: another harness's hooks must not run inside this one's workers.
    "--setting-sources", "", "--strict-mcp-config",
    "--mcp-config", JSON.stringify({ mcpServers: review && !options.reviewTools ? {} : { harness: { type: "http", url: options.toolsUrl(call.attempt), timeout: TOOL_MS } } }),
    "--settings", JSON.stringify(settings(call.cwd, call.mode !== "build", sites, pages, github)),
    ...(github ? ["--append-system-prompt", GITHUB_WORDS] : []),
    "--tools", call.mode === "build" ? `Bash,Read,Edit,Write,Glob,Grep${sites.length > 0 ? ",WebFetch" : ""}` : `Bash,Read,Glob,Grep${pages.length > 0 ? ",WebFetch" : ""}`,
    ...(call.model ? ["--model", call.model] : []), ...(call.effort ?? options.effort ? ["--effort", (call.effort ?? options.effort)!] : []),
    ...(review ? ["--json-schema", JSON.stringify(call.schema)] : []),
    ...(resume ? ["--resume", id] : ["--session-id", id]),
  ];
}

/** Claude Code holds a turn open while a command it moved to the background goes on. One look-up that hung kept an answer the owner waited
 *  for from coming out, and every line behind it. The orchestrator only looks things up, so its commands end at their time limit, which it cannot
 *  raise: Claude Code gives a command two minutes, and by itself lets the model ask for ten. */
const LOOKUP_MS = String(2 * 60_000);
const environment = (call: WorkerCall, env: Record<string, string>): Record<string, string> => (call.mode === "orchestrate" ? { ...env, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", BASH_DEFAULT_TIMEOUT_MS: LOOKUP_MS, BASH_MAX_TIMEOUT_MS: LOOKUP_MS } : env);

const line = (text: string): string => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;

export function claudeWorker(options: ClaudeOptions): Worker {
  const live = new Map<string, ChildProcess>();

  const once = (call: WorkerCall, resume: boolean, signal: AbortSignal): Promise<WorkerReply & { missing: boolean }> =>
    new Promise((resolve, reject) => {
      // Its key opens the relay for as long as this process goes on.
      const github = options.github?.open(call.attempt);
      const child = processes.start("claude", claudeArgs(call, resume, options), { cwd: call.cwd, env: { ...environment(call, options.env?.() ?? cleanEnv()), ...github?.env }, stdio: ["pipe", "pipe", "pipe"] }, { what: call.about, ref: call.attempt, model: call.model ?? "claude" }) as ChildProcessWithoutNullStreams;
      let stderr = "";
      let reply: (WorkerReply & { missing: boolean }) | null = null;
      let limited = false, ran: string | undefined;
      const stop = (): void => void processes.close(child.pid!).catch((error) => console.error("claude:", error));
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      // Its answer is in, but a command it left running in the background can keep it open for ever.
      let left: NodeJS.Timeout | undefined;
      const linger = (): void => (clearTimeout(left), void (left = setTimeout(stop, options.lingerMs ?? 60_000)));
      live.set(call.attempt, child);
      child.stdin.on("error", () => {});
      child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
      createInterface({ input: child.stdout }).on("line", (raw) => {
        if (reply !== null) linger();
        const m = parse(raw);
        if (m === null) return;
        if (m.type === "system" && m.subtype === "init") (ran = m.model, call.save(m.session_id));
        if (m.type === "assistant") {
          const u = m.message.usage;
          // Each step sends the whole conversation, so its size is that step's input and what it said. A helper's steps are its own.
          if (u && !m.parent_tool_use_id) call.onContext?.((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), null);
          for (const c of m.message.content) {
            if (c.type === "text") call.onEvent("said", c.text);
            if (c.type === "tool_use") call.onEvent("used", `${c.name} ${c.input.file_path ?? c.input.command ?? c.input.pattern ?? ""}`);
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
          reply = { limited: limited && m.is_error === true, ok: m.is_error !== true, text, turns: m.num_turns ?? 0, tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), fresh: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0), said: u.output_tokens ?? 0, ...(ran === undefined ? {} : { ran }), missing: /No conversation found/i.test(text) };
          // The turn is over: closing its input is what lets the process end.
          live.delete(call.attempt);
          child.stdin!.end();
          linger();
        }
      });
      child.on("error", (error) => (github?.close(), reject(error)));
      child.on("close", (code) => {
        clearTimeout(left);
        github?.close();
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
