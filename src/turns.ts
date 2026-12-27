// Takes turns with another queue that lands on the same main: when one lands while the other tests, that test run is void.
// The project names a program that waits for its turn, prints "ours" once it has it, and gives it back on "give". When
// its input closes with no word, this harness restarts or has died: the program keeps the turn long enough for a restart.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { cleanEnv } from "./exec.ts";
import { commandWords } from "./project.ts";

export class Turn {
  private readonly command: string | null;
  private holder: ChildProcessWithoutNullStreams | null = null;

  constructor(command: string | null) {
    this.command = command;
  }

  get ours(): boolean {
    return this.command === null || this.holder !== null;
  }

  /** Resolves once the turn is ours, and at once when it already is. Throws when the program ends without it. */
  async take(signal: AbortSignal): Promise<void> {
    if (this.ours) return;
    const [program, ...args] = commandWords(this.command!);
    const child = spawn(program, args, { env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"], detached: true }); // Ending this harness must not end it.
    const stop = (): void => void child.stdin.end("give\n");
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    child.stdin.on("error", () => {});
    try {
      await new Promise<void>((resolve, reject) => {
        let out = "", said = "";
        child.stdout.on("data", (d: Buffer) => /^ours$/m.test(out += d) && resolve());
        child.stderr.on("data", (d: Buffer) => void (said = (said + d).slice(-500)));
        child.on("error", reject);
        child.on("close", (code) => {
          if (this.holder === child) this.holder = null;
          reject(new Error(`the turn to land was not given (exit ${code}): ${said.trim()}`));
        });
      });
      // One that ended in the same moment holds nothing.
      if (child.exitCode !== null || signal.aborted) throw new Error("the turn to land was not given: it was stopped");
      this.holder = child;
    } catch (error) {
      stop();
      throw error;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  give(): void {
    this.holder?.stdin.end("give\n");
    this.holder = null;
  }
}
