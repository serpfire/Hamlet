// Codex as a worker: `codex app-server` over stdio, one process per turn, JSON-RPC messages. A thread keeps its history
// on disk, so a later turn resumes it by id.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { cleanEnv, SECRETS, secretsFor } from "./exec.ts";
import { processes } from "./processes.ts";
import type { Worker, WorkerCall, WorkerReply } from "./ports.ts";

export type CodexOptions = Readonly<{ env?: () => Record<string, string>; effort?: string; sites?: readonly string[]; toolsUrl: (attempt: string) => string }>;
type Live = Readonly<{ steer: (text: string) => Promise<boolean> }>;

/** Codex's own profile for a worker: its worktree and temp folder, none of the owner's credentials, and no network but for a builder
    reading `sites`. Without its proxy the site list would not hold, so the two are only ever turned on together. It is given at
    launch, since the older sandbox setting, which cannot deny a read, would replace it. The apps connected to the owner's ChatGPT
    account are off: Codex has them on by default, and neither the profile nor its proxy holds what goes through them. */
export function codexArgs(mode: WorkerCall["mode"], given: readonly string[] = [], secrets: readonly string[] = SECRETS): string[] {
  const sites = mode === "build" ? given : [];
  const rules = [...secrets.map((p) => `${JSON.stringify(p)}="deny"`), '":slash_tmp"="deny"'].join(",");
  return ["app-server", "-c", "features.apps=false", "-c", 'default_permissions="harness"', "-c", `permissions.harness={extends="${mode === "build" ? ":workspace" : ":read-only"}",filesystem={${rules}},network=${sites.length > 0 ? `{enabled=true,mode="limited",domains={${sites.map((s) => `${JSON.stringify(s)}="allow"`).join(",")}}}` : "{enabled=false}"}}`, ...(sites.length > 0 ? ["-c", "features.network_proxy.enabled=true"] : [])];
}

/** The tools of one thread: the harness's own, and none that the owner gave their own Codex, in its settings, the project's or a plugin.
    Each server is switched off by its name, since an empty list of them would only be added to theirs. */
function toolsOnly(theirs: unknown, ours: object): object {
  if (theirs === null || typeof theirs !== "object") throw new Error("it did not say which MCP servers its settings hold, so none could be switched off");
  return { "features.plugins": false, mcp_servers: { ...Object.fromEntries(Object.keys(theirs).map((name) => [name, { enabled: false }])), ...ours } };
}

const input = (text: string) => [{ type: "text", text, text_elements: [] }];

export function codexWorker(options: CodexOptions): Worker {
  const live = new Map<string, Live>();

  const run = (call: WorkerCall, signal: AbortSignal): Promise<WorkerReply> =>
    new Promise((resolve, reject) => {
      const child = processes.start("codex", codexArgs(call.mode, options.sites, secretsFor(call.cwd)), { cwd: call.cwd, env: options.env?.() ?? cleanEnv(), stdio: ["pipe", "pipe", "pipe"] }, { what: call.about, ref: call.attempt, model: call.model ?? "codex" }) as ChildProcessWithoutNullStreams;
      const waiting = new Map<number, Readonly<{ ok: (v: any) => void; no: (e: Error) => void }>>();
      let next = 0;
      let said = "";
      let tokens = 0;
      let steps = 0;
      let stderr = "";
      let settled = false;
      let effort = call.effort ?? options.effort, ran = call.model;
      let version: string | undefined;
      const send = (m: object): void => void child.stdin.write(`${JSON.stringify(m)}\n`);
      const ask = (method: string, params: object): Promise<any> =>
        new Promise((ok, no) => {
          next += 1;
          waiting.set(next, { ok, no });
          send({ id: next, method, params });
        });
      const end = (reply: WorkerReply): void => {
        if (settled) return;
        settled = true;
        live.delete(call.attempt);
        signal.removeEventListener("abort", stop);
        // Asked first, then made to: it may be waiting on a command it started.
        void processes.close(child.pid!).catch((error) => console.error("codex:", error));
        resolve({ ...reply, ...(ran ? { ran } : {}), ...(effort ? { effort } : {}), ...(version === undefined ? {} : { version }) });
      };
      const stop = (): void => end({ ok: false, text: "stopped", tokens, turns: steps });
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) return stop();
      child.stdin.on("error", () => {});
      child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
      child.on("error", reject);
      child.on("close", (code) => {
        waiting.forEach((w) => w.no(new Error(`codex ended (exit ${code})`)));
        end({ ok: false, text: `codex ended (exit ${code}) mid-turn: ${stderr.trim().slice(-1000)}`, tokens, turns: steps });
      });

      const heard = (method: string, p: any): void => {
        if (method === "item/completed") {
          const { item } = p;
          steps += item.type === "agentMessage" ? 0 : 1;
          if (item.type === "agentMessage") {
            said = item.text;
            call.onEvent("said", item.text);
          } else if (item.type === "commandExecution") call.onEvent("used", `shell ${item.command}`);
          else if (item.type === "fileChange") call.onEvent("used", `edit ${item.changes.map((c: any) => c.path).join(", ")}`);
          else if (item.type === "mcpToolCall") call.onEvent("used", `${item.server}.${item.tool}`);
        } else if (method === "thread/tokenUsage/updated") {
          tokens = p.tokenUsage?.last?.totalTokens ?? p.tokenUsage?.total?.totalTokens ?? tokens;
          if (p.tokenUsage?.last) call.onContext?.(p.tokenUsage.last.totalTokens, p.tokenUsage.modelContextWindow ?? null);
        } else if (method === "account/rateLimits/updated") {
          for (const key of ["primary", "secondary"]) {
            const w = p.rateLimits?.[key];
            if (w) call.onLimit({ window: `${Math.round((w.windowDurationMins ?? 0) / 60)}h`, used: w.usedPercent / 100, resetsAt: w.resetsAt ?? null, blocked: w.usedPercent >= 100 });
          }
        } else if (method === "turn/completed") {
          const { status, error } = p.turn;
          end({ limited: error?.codexErrorInfo === "usageLimitExceeded", ok: status === "completed", text: status === "completed" ? said : `codex ${status}: ${error?.message ?? "no reason given"}`, tokens, turns: steps });
        }
      };

      createInterface({ input: child.stdout }).on("line", (raw) => {
        const m = JSON.parse(raw);
        if (m.method === undefined) {
          const w = waiting.get(m.id);
          waiting.delete(m.id);
          if (m.error) w?.no(new Error(m.error.message));
          else w?.ok(m.result);
        } else if (m.id !== undefined) {
          // It asked for an approval nobody is there to give.
          send({ id: m.id, error: { code: -32601, message: "this session is unattended" } });
        } else heard(m.method, m.params);
      });

      const begin = async (): Promise<void> => {
        const review = call.mode === "review";
        // It names itself as harness/0.80.0 (Mac OS 26.1; arm64), with its own version after the slash.
        const own = await ask("initialize", { clientInfo: { name: "harness", title: null, version: "0.1.0" }, capabilities: null });
        version = /^[^/\s]+\/(\d\S*)/.exec(String(own?.userAgent ?? ""))?.[1];
        send({ method: "initialized" });
        const { config: theirs } = await ask("config/read", { cwd: call.cwd });
        // With no model or effort of Hamlet's own, those in the owner's settings hold.
        const given = effort ?? null;
        ran ??= theirs?.model ?? undefined, effort ??= theirs?.model_reasoning_effort ?? undefined;
        const shared = {
          cwd: call.cwd, approvalPolicy: "never", model: call.model ?? null,
          config: toolsOnly(theirs.mcp_servers, review ? {} : { harness: { url: options.toolsUrl(call.attempt), default_tools_approval_mode: "approve" } }),
        };
        const { thread } = call.session === null ? await ask("thread/start", shared) : await ask("thread/resume", { ...shared, threadId: call.session, excludeTurns: true });
        call.save(thread.id);
        const { turn } = await ask("turn/start", { threadId: thread.id, input: input(call.prompt), effort: given, ...(review ? { outputSchema: call.schema } : {}) });
        if (!settled) live.set(call.attempt, { steer: (text) => ask("turn/steer", { threadId: thread.id, expectedTurnId: turn.id, input: input(text) }).then(() => true, () => false) });
      };
      begin().catch((error: Error) => end({ ok: false, text: `codex: ${error.message}`, tokens, turns: steps, ...(call.session !== null && /no rollout found|thread not found/i.test(error.message) ? { lost: true } : {}) }));
    });

  return { run, steer: async (attempt, text) => (await live.get(attempt)?.steer(text)) ?? false };
}
