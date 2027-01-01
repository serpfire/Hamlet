// The model gate inside a version of Hamlet. A version starts `claude` by its name, and finds this one first: it asks the meter before each
// call, counts what each step uses as it goes on, and ends the call at the limit. Other programs that reach outside only refuse.
import { spawn } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { examFolder } from "../exam.ts";
import { openMeter, Spent, type Kind, type Meter } from "../model-use.ts";

type Gate = Readonly<{ file: string; id: number; kind: Kind; real: string }>;
/** From this share of the plan on nothing new begins, as in model-use.ts: the rest is for the daily work. */
const LEAVE = 0.7;
/** How often a call that says nothing is held to its limits, and how long it may take to end. */
const LOOK_MS = 30_000, END_MS = 5_000;
const REFUSED = ["codex", "gh", "ssh", "br"];

const read = (gate: string, file: string): string | null => (existsSync(join(gate, file)) ? readFileSync(join(gate, file), "utf8") : null);
/** Why nothing more may begin in this run, as a call was told by the plan or the meter, or null. A version that is refused a call tries again and
    at last gives up, which would look like work it could not do. */
export const fullOf = (gate: string): string | null => read(gate, "full");
const noteFull = (gate: string, why: string): void => writeFileSync(join(gate, "full"), why, { mode: 0o600 });
/** Notes what the plan said of itself. */
export const noteLimit = (gate: string, blocked: boolean, used: number | null): void => {
  if (blocked || (used ?? 0) >= LEAVE) noteFull(gate, `the plan has ${blocked ? "nothing" : "too little"} left for this now. Start the same run again later`);
};
/** What the calls from a folder used so far. A version's own log says nothing of a call that was cut off. */
export const usedIn = (gate: string, folder: string): number => (read(gate, "used") ?? "").split("\n").filter((l) => l.slice(l.indexOf(" ") + 1).startsWith(`${folder}/`)).reduce((n, l) => n + Number(l.split(" ")[0]), 0);

/** Writes the folder that has to come first on PATH, for this run alone, and gives it. */
export function writeGate(name: string, meter: Meter, path = process.env.PATH ?? ""): string {
  const at = join(examFolder(name, "replay"), "gate");
  const real = path.split(":").filter((p) => p.startsWith("/")).map((p) => join(p, "claude")).find((p) => {
    try {
      return accessSync(p, constants.X_OK), statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (real === undefined) throw new Error("there is no claude on PATH");
  rmSync(at, { recursive: true, force: true }), mkdirSync(at, { mode: 0o700 });
  writeFileSync(join(at, "gate.json"), JSON.stringify({ file: meter.file, id: meter.id, kind: meter.plan.kind, real } satisfies Gate), { mode: 0o600 });
  const quoted = (words: string): string => `'${words.replaceAll("'", `'\\''`)}'`;
  writeFileSync(join(at, "claude"), `#!/bin/sh\nexec ${[process.execPath, "--no-warnings", import.meta.filename, join(at, "gate.json")].map(quoted).join(" ")} "$@"\n`, { mode: 0o700 });
  REFUSED.forEach((program) => writeFileSync(join(at, program), `#!/bin/sh\necho "${program} is not used here" >&2\nexit 1\n`, { mode: 0o700 }));
  return at;
}

type Usage = Readonly<Partial<Record<"input_tokens" | "cache_creation_input_tokens" | "cache_read_input_tokens" | "output_tokens", number>>>;
const sum = (u: Usage | undefined): number => (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.output_tokens ?? 0);

/** Counts what a stream of messages says was used. One step can be told in several messages, and is counted once. The whole count comes at
    the end, and what the steps did not say is counted then. */
export function counter(add: (tokens: number) => void): (message: any) => void {
  const steps = new Map<string, number>();
  let since = 0;
  const count = (tokens: number): void => { if (tokens > 0) (since += tokens), add(tokens); };
  return (m) => {
    if (m.type === "assistant" && m.message?.usage) {
      const id = String(m.message.id ?? m.uuid), used = sum(m.message.usage), had = steps.get(id) ?? 0;
      steps.set(id, Math.max(had, used)), count(used - had);
    } else if (m.type === "result") (count(sum(m.usage) - since), (since = 0));
  };
}

async function main(at: string, args: readonly string[]): Promise<number> {
  const { file, id, kind, real } = JSON.parse(readFileSync(at, "utf8")) as Gate;
  const free = (args[0] === "auth" && args[1] === "status") || (args[0] === "-p" && args[1] === "/usage");
  // A question about the plan gets nothing to read, or it could be one for the model.
  if (free) return new Promise((resolve, reject) => spawn(real, args, { stdio: ["ignore", "inherit", "inherit"] }).on("error", reject).on("close", (code) => resolve(code ?? 1)));
  if (!args.includes("-p") && !args.includes("--print")) throw new Error(`only a call that can be counted goes through here, and not claude ${args[0] ?? ""}`);
  const gate = dirname(at), full = fullOf(gate), told = (error: unknown): unknown => (error instanceof Spent && noteFull(gate, error.message), error);
  if (full !== null) throw new Spent(full);
  let meter: Meter;
  try {
    meter = openMeter(file, id, kind), meter.begin();
  } catch (error) {
    throw told(error);
  }

  const child = spawn(real, args, { stdio: ["inherit", "pipe", "inherit"] });
  // Whatever ends this gate ends what it let through, or that would go on uncounted.
  process.on("exit", () => child.kill("SIGKILL"));
  let over: Error | null = null;
  const hold = (tokens: number): void => {
    if (tokens > 0) appendFileSync(join(gate, "used"), `${tokens} ${process.cwd()}\n`, { mode: 0o600 });
    try {
      meter.add(tokens), meter.left();
    } catch (error) {
      if (over !== null) return;
      over = told(error) as Error;
      child.kill("SIGTERM"), setTimeout(() => child.kill("SIGKILL"), END_MS).unref();
    }
  };
  const count = counter(hold), looks = setInterval(() => hold(0), LOOK_MS), text = new StringDecoder("utf8");
  let rest = "";
  child.stdout.on("data", (chunk: Buffer) => {
    if (!process.stdout.write(chunk)) (child.stdout.pause(), process.stdout.once("drain", () => child.stdout.resume()));
    const lines = (rest + text.write(chunk)).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      let m: any;
      try { m = JSON.parse(line); } catch { continue; }
      if (m === null || typeof m !== "object") continue;
      if (m.type === "rate_limit_event") noteLimit(gate, m.rate_limit_info?.status === "rejected", m.rate_limit_info?.utilization ?? null);
      count(m);
    }
  });
  for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(name, () => child.kill(name));
  // Whoever reads it is gone, so nobody waits for the rest.
  process.stdout.on("error", () => child.kill("SIGTERM"));
  const code = await new Promise<number>((resolve, reject) => child.on("error", reject).on("close", (c, signal) => resolve(c ?? (signal === "SIGKILL" ? 137 : 143))));
  clearInterval(looks);
  if (over !== null) throw over;
  return code;
}

if (import.meta.main) {
  const [at, ...args] = process.argv.slice(2);
  process.exitCode = await main(at, args).catch((error: Error) => (console.error(error.message), 1));
}
