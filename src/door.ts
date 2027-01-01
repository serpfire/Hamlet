// How a command of the improvement loop speaks to the Hamlet that runs beside it: as a session, never as the owner. And how it is told to stop.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ownHome } from "./exec.ts";
import type { Plan } from "./model-use.ts";

/** Uses one of Hamlet's tools. */
export async function useTool(name: string, tool: string, args: object): Promise<unknown> {
  const file = join(ownHome(), `${name}.url`);
  if (!existsSync(file)) throw new Error(`Hamlet is not running for ${name}: ${file} is not there`);
  const link = new URL(readFileSync(file, "utf8").trim());
  const answer = await fetch(new URL("/api/do", link), { method: "POST", headers: { "x-harness": "1", "content-type": "application/json", cookie: `harness=${link.searchParams.get("key")}` }, body: JSON.stringify({ from: "session", session: process.env.CLAUDE_CODE_SESSION_ID, tool, args }) });
  const said = (await answer.json()) as { result?: unknown; error?: string };
  if (!answer.ok) throw new Error(said.error ?? `Hamlet answered ${answer.status}`);
  return said.result;
}

/** Puts a plan before the owner, on the Progress page, and gives its number. */
export const askUse = async (name: string, { kind, what, run, most }: Plan): Promise<number> => Number(await useTool(name, "ask_model_use", { kind, what, run: JSON.stringify(run), ...most }));

/** Ends when the command is told to stop, also when its terminal closes: an agent it started would else go on, and nothing would count it. */
export function untilStopped(): AbortSignal {
  const over = new AbortController();
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => over.abort(new Error("it was stopped. The same command goes on from there")));
  // Nobody reads what it says then, and that may not end it before its agents are.
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
  return over.signal;
}
