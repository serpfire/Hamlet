// Where the owner's API keys are kept: the keychain on a Mac, and on Linux a file of its own that only its owner can read, in the
// folder no agent can. A keyring is not used there, since servers and WSL seldom have one, and any program the owner runs can read it.
// On Linux, node src/keys.ts <name> asks for a key and keeps it.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

/** The names keys go by, in either place. */
export const ANTHROPIC = "hamlet-anthropic-api-key", OPENROUTER = "hamlet-openrouter-api-key";
const FOLDER = join(homedir(), ".harness", "keys");

/** A key, or null when none is kept. Said to the owner by whoever asks: that it is missing, and what to run. */
export function keyNamed(name: string): string | null {
  try {
    if (process.platform !== "darwin") return readFileSync(join(FOLDER, name), "utf8").trim() || null;
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", name, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim() || null;
  } catch {
    return null;
  }
}

/** The same for the service while it works, which goes on meanwhile: a locked keychain asks the owner first, for as long as that takes. */
export async function keyWhenAsked(name: string): Promise<string | null> {
  if (process.platform !== "darwin") return keyNamed(name);
  const found = await promisify(execFile)("/usr/bin/security", ["find-generic-password", "-s", name, "-w"]).catch(() => null);
  return found?.stdout.trim() || null;
}

/** The line the owner runs once in a terminal to keep a key. It is never typed as part of the line, which the shell would remember. */
export const howToKeep = (name: string): string => (process.platform === "darwin" ? `security add-generic-password -U -s ${name} -a "$USER" -w` : `node "${import.meta.filename}" ${name}`);

/** Keeps a key where only its owner can read it. */
export function keep(name: string, key: string): void {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  chmodSync(FOLDER, 0o700);
  const at = join(FOLDER, name), made = `${at}.${process.pid}`;
  writeFileSync(made, `${key}\n`, { mode: 0o600, flag: "wx" });
  renameSync(made, at);
}

/** Asks for one line without showing it. */
function ask(words: string): Promise<string> {
  const { stdin, stderr } = process;
  stderr.write(words);
  stdin.setRawMode?.(true);
  return new Promise((resolve) => {
    let typed = "";
    const end = (code?: number): void => {
      stdin.setRawMode?.(false);
      stderr.write("\n");
      if (code !== undefined) process.exit(code);
      stdin.destroy();
      resolve(typed.trim());
    };
    stdin.setEncoding("utf8").on("end", () => end()).on("data", (some: string) => {
      // What a terminal puts around pasted words is no part of them.
      for (const c of some.replace(/\x1b\[20[01]~/g, "")) {
        if (c === "\x03") return end(130);
        if (c === "\r" || c === "\n" || c === "\x04") return end();
        typed = c === "\x7f" || c === "\b" ? typed.slice(0, -1) : typed + c;
      }
    });
  });
}

if (import.meta.main) {
  const name = process.argv[2];
  if (process.platform === "darwin" || ![ANTHROPIC, OPENROUTER].includes(name)) {
    console.error(process.platform === "darwin" ? `On a Mac the keychain keeps it: ${howToKeep(ANTHROPIC)}` : `usage: node src/keys.ts ${ANTHROPIC} | ${OPENROUTER}`);
    process.exit(2);
  }
  const key = await ask("Paste the key and press Enter. It is not shown: ");
  if (!/^\S{8,}$/.test(key)) (console.error("That is no key, so nothing was kept."), process.exit(1));
  keep(name, key);
  console.log(`Kept in ${join(FOLDER, name)}, which only you can read.`);
}
